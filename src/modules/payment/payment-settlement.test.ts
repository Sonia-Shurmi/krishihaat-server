import assert from "node:assert/strict";
import { test } from "node:test";
import {
  recordVerifiedPaymentFailure,
  settleValidatedPayment,
  type PaymentSettlementStore,
  type SettlementOrder,
  type SettlementPaymentIdentity,
} from "./payment-settlement.js";

type FakeSession = Record<string, never>;

class FakeSettlementStore implements PaymentSettlementStore<FakeSession> {
  order: SettlementOrder = {
    tranId: "KH-test-1",
    batchId: "batch-test-1",
    quantityKg: 4,
    totalAmount: 420,
    status: "pending",
    paymentStatus: "unpaid",
  };
  payment: SettlementPaymentIdentity | null = null;
  readonly failurePayments = new Set<string>();
  availableKg = 10;
  failConfirmationOnce = false;
  private transactionTail: Promise<void> = Promise.resolve();

  get savedPayment(): SettlementPaymentIdentity | null {
    return this.payment;
  }

  async transaction<T>(work: (session: FakeSession) => Promise<T>): Promise<T> {
    let release!: () => void;
    const previous = this.transactionTail;
    this.transactionTail = new Promise<void>((resolve) => { release = resolve; });
    await previous;
    const snapshot = {
      order: { ...this.order },
      payment: this.payment ? { ...this.payment } : null,
      failurePayments: new Set(this.failurePayments),
      availableKg: this.availableKg,
    };

    try {
      return await work({});
    } catch (error) {
      this.order = snapshot.order;
      this.payment = snapshot.payment;
      this.failurePayments.clear();
      snapshot.failurePayments.forEach((status) => this.failurePayments.add(status));
      this.availableKg = snapshot.availableKg;
      throw error;
    } finally {
      release();
    }
  }

  async findOrder(_session: FakeSession, tranId: string) {
    return tranId === this.order.tranId ? this.order : null;
  }

  async findValidPayment(_session: FakeSession, tranId: string) {
    return tranId === this.order.tranId ? this.payment : null;
  }

  async insertValidPayment(_session: FakeSession, record: Record<string, unknown>) {
    this.payment = {
      provider: String(record.provider),
      valId: String(record.valId ?? ""),
      gatewayRef: String(record.gatewayRef ?? ""),
      amount: Number(record.amount),
      currency: String(record.currency),
    };
  }

  async findPayment(_session: FakeSession, _tranId: string, status: "FAILED" | "CANCELLED") {
    return this.failurePayments.has(status);
  }

  async insertPayment(_session: FakeSession, record: Record<string, unknown>) {
    this.failurePayments.add(String(record.status));
  }

  async markOrderFailedOrCancelled(
    _session: FakeSession,
    _tranId: string,
    status: "failed" | "cancelled",
  ) {
    this.order.status = status;
  }

  async reserveInventory(_session: FakeSession, order: SettlementOrder) {
    if (this.availableKg < order.quantityKg) return false;
    this.availableKg -= order.quantityKg;
    return true;
  }

  async markRefundPending(_session: FakeSession, tranId: string) {
    if (tranId !== this.order.tranId) return false;
    this.order.status = "cancelled";
    this.order.paymentStatus = "refund_pending";
    return true;
  }

  async confirmOrder(_session: FakeSession, tranId: string) {
    if (this.failConfirmationOnce) {
      this.failConfirmationOnce = false;
      throw new Error("Simulated process interruption before transaction commit.");
    }
    if (tranId !== this.order.tranId || this.order.status !== "pending") return false;
    this.order.status = "confirmed";
    this.order.paymentStatus = "paid";
    return true;
  }
}

const paymentInput = {
  tranId: "KH-test-1",
  provider: "sslcommerz",
  valId: "SSL-validation-1",
  amount: 420,
  currency: "BDT",
  record: {
    tranId: "KH-test-1",
    provider: "sslcommerz",
    valId: "SSL-validation-1",
    amount: 420,
    currency: "BDT",
  },
};

test("retries after a settlement interruption without double-reserving stock", async () => {
  const store = new FakeSettlementStore();
  store.failConfirmationOnce = true;

  await assert.rejects(settleValidatedPayment(store, paymentInput), /Simulated process interruption/);
  assert.equal(store.availableKg, 10);
  assert.equal(store.payment, null);
  assert.equal(store.order.paymentStatus, "unpaid");

  const result = await settleValidatedPayment(store, paymentInput);
  assert.equal(result.kind, "confirmed");
  assert.equal(store.availableKg, 6);
  assert.equal(store.savedPayment?.valId, paymentInput.valId);
  assert.equal(store.order.paymentStatus, "paid");
});

test("concurrent duplicate callbacks create one payment and reserve stock once", async () => {
  const store = new FakeSettlementStore();

  const results = await Promise.all([
    settleValidatedPayment(store, paymentInput),
    settleValidatedPayment(store, paymentInput),
  ]);

  assert.deepEqual(results.map(({ kind }) => kind).sort(), ["already_paid", "confirmed"]);
  assert.equal(store.availableKg, 6);
  assert.equal(store.savedPayment?.valId, paymentInput.valId);
  assert.equal(store.order.paymentStatus, "paid");
});

test("resumes a previously recorded valid payment after a crash", async () => {
  const store = new FakeSettlementStore();
  store.payment = {
    provider: paymentInput.provider,
    valId: paymentInput.valId,
    amount: paymentInput.amount,
    currency: paymentInput.currency,
  };

  const result = await settleValidatedPayment(store, paymentInput);
  assert.equal(result.kind, "confirmed");
  assert.equal(store.availableKg, 6);
  assert.equal(store.order.paymentStatus, "paid");
});

test("records a validated amount mismatch for refund without reserving stock", async () => {
  const store = new FakeSettlementStore();

  const result = await settleValidatedPayment(store, {
    ...paymentInput,
    amount: 419,
    record: { ...paymentInput.record, amount: 419 },
  });
  assert.equal(result.kind, "refund_pending");
  assert.equal(store.savedPayment?.amount, 419);
  assert.equal(store.availableKg, 10);
  assert.equal(store.order.paymentStatus, "refund_pending");
});

test("validated payment with unavailable stock is recorded for refund without stock changes", async () => {
  const store = new FakeSettlementStore();
  store.availableKg = 3;

  const result = await settleValidatedPayment(store, paymentInput);
  assert.equal(result.kind, "stock_unavailable");
  assert.equal(store.availableKg, 3);
  assert.equal(store.savedPayment?.valId, paymentInput.valId);
  assert.equal(store.order.status, "cancelled");
  assert.equal(store.order.paymentStatus, "refund_pending");
});

test("duplicate verified failure callbacks record one attempt and keep the order failed", async () => {
  const store = new FakeSettlementStore();
  const failure = {
    tranId: paymentInput.tranId,
    status: "FAILED" as const,
    record: { ...paymentInput.record, status: "FAILED" },
  };

  assert.equal(await recordVerifiedPaymentFailure(store, failure), "recorded");
  assert.equal(await recordVerifiedPaymentFailure(store, failure), "recorded");
  assert.equal(store.failurePayments.size, 1);
  assert.equal(store.order.status, "failed");
  assert.equal(store.order.paymentStatus, "unpaid");
});

test("verified failure callback cannot overwrite an already settled payment", async () => {
  const store = new FakeSettlementStore();
  store.payment = {
    provider: paymentInput.provider,
    valId: paymentInput.valId,
    amount: paymentInput.amount,
    currency: paymentInput.currency,
  };
  store.order.status = "confirmed";
  store.order.paymentStatus = "paid";

  const result = await recordVerifiedPaymentFailure(store, {
    tranId: paymentInput.tranId,
    status: "FAILED",
    record: { ...paymentInput.record, status: "FAILED" },
  });

  assert.equal(result, "already_settled");
  assert.equal(store.failurePayments.size, 0);
  assert.equal(store.order.status, "confirmed");
  assert.equal(store.order.paymentStatus, "paid");
});
