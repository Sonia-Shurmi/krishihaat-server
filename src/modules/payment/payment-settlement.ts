export type SettlementOrder = {
  tranId: string;
  batchId: unknown;
  quantityKg: number;
  totalAmount: number;
  status: string;
  paymentStatus: string;
};

export type SettlementPaymentIdentity = {
  provider: string;
  valId?: string;
  gatewayRef?: string;
  amount: number;
  currency: string;
};

export type ValidatedPaymentInput = SettlementPaymentIdentity & {
  tranId: string;
  record: Record<string, unknown>;
};

export type SettlementResult =
  | { kind: "not_found" }
  | { kind: "invalid" }
  | { kind: "confirmed" }
  | { kind: "already_paid" }
  | { kind: "stock_unavailable" }
  | { kind: "refund_pending" };

export interface PaymentSettlementStore<Session> {
  transaction<T>(work: (session: Session) => Promise<T>): Promise<T>;
  findOrder(session: Session, tranId: string): Promise<SettlementOrder | null>;
  findValidPayment(session: Session, tranId: string): Promise<SettlementPaymentIdentity | null>;
  insertValidPayment(session: Session, record: Record<string, unknown>): Promise<void>;
  findPayment(
    session: Session,
    tranId: string,
    status: "FAILED" | "CANCELLED",
  ): Promise<boolean>;
  insertPayment(session: Session, record: Record<string, unknown>): Promise<void>;
  markOrderFailedOrCancelled(
    session: Session,
    tranId: string,
    status: "failed" | "cancelled",
  ): Promise<void>;
  reserveInventory(session: Session, order: SettlementOrder): Promise<boolean>;
  markRefundPending(session: Session, tranId: string): Promise<boolean>;
  confirmOrder(session: Session, tranId: string): Promise<boolean>;
}

export type VerifiedFailureInput = {
  tranId: string;
  status: "FAILED" | "CANCELLED";
  record: Record<string, unknown>;
};

const isDuplicateKeyError = (error: unknown): boolean =>
  typeof error === "object" && error !== null && "code" in error && error.code === 11000;

const amountsMatch = (left: number, right: number): boolean =>
  Number.isFinite(left) &&
  Number.isFinite(right) &&
  Math.round(left * 100) === Math.round(right * 100);

const sameGatewayPayment = (
  existing: SettlementPaymentIdentity,
  incoming: ValidatedPaymentInput,
): boolean =>
  existing.provider === incoming.provider &&
  amountsMatch(existing.amount, incoming.amount) &&
  existing.currency.toUpperCase() === incoming.currency.toUpperCase() &&
  (!existing.valId || existing.valId === incoming.valId) &&
  (!existing.gatewayRef || existing.gatewayRef === incoming.gatewayRef);

export async function settleValidatedPayment<Session>(
  store: PaymentSettlementStore<Session>,
  payment: ValidatedPaymentInput,
): Promise<SettlementResult> {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      return await store.transaction(async (session) => {
        const order = await store.findOrder(session, payment.tranId);
        if (!order) return { kind: "not_found" };

        const existingPayment = await store.findValidPayment(session, payment.tranId);
        if (existingPayment && !sameGatewayPayment(existingPayment, payment)) {
          return { kind: "invalid" };
        }

        if (!existingPayment) await store.insertValidPayment(session, payment.record);

        if (order.paymentStatus === "paid" && order.status === "confirmed") {
          return { kind: "already_paid" };
        }

        if (order.paymentStatus === "refund_pending") {
          return { kind: "stock_unavailable" };
        }

        if (order.paymentStatus !== "unpaid") {
          throw new Error("Order is in an unsupported payment state.");
        }

        if (
          payment.currency.toUpperCase() !== "BDT" ||
          !amountsMatch(payment.amount, order.totalAmount)
        ) {
          if (!(await store.markRefundPending(session, payment.tranId))) {
            throw new Error("Could not flag the mismatched validated payment for refund.");
          }
          return { kind: "refund_pending" };
        }

        if (order.status === "failed" || order.status === "cancelled") {
          if (!(await store.markRefundPending(session, payment.tranId))) {
            throw new Error("Could not reconcile the order after payment validation.");
          }
          return { kind: "stock_unavailable" };
        }

        if (order.status !== "pending") {
          throw new Error("Order is in an unsupported state for payment.");
        }

        if (!(await store.reserveInventory(session, order))) {
          if (!(await store.markRefundPending(session, payment.tranId))) {
            throw new Error("Could not mark the unavailable-stock payment for refund.");
          }
          return { kind: "stock_unavailable" };
        }

        if (!(await store.confirmOrder(session, payment.tranId))) {
          throw new Error("Could not confirm the order after reserving inventory.");
        }

        return { kind: "confirmed" };
      });
    } catch (error) {
      if (!isDuplicateKeyError(error) || attempt === 2) throw error;
    }
  }

  throw new Error("Payment settlement could not be completed.");
}

export async function recordVerifiedPaymentFailure<Session>(
  store: PaymentSettlementStore<Session>,
  failure: VerifiedFailureInput,
): Promise<"recorded" | "already_settled" | "not_found"> {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      return await store.transaction(async (session) => {
        const order = await store.findOrder(session, failure.tranId);
        if (!order) return "not_found";
        if (await store.findValidPayment(session, failure.tranId)) return "already_settled";

        if (!(await store.findPayment(session, failure.tranId, failure.status))) {
          await store.insertPayment(session, failure.record);
        }

        if (order.status === "pending" && order.paymentStatus === "unpaid") {
          await store.markOrderFailedOrCancelled(
            session,
            failure.tranId,
            failure.status === "CANCELLED" ? "cancelled" : "failed",
          );
        }
        return "recorded";
      });
    } catch (error) {
      if (!isDuplicateKeyError(error) || attempt === 2) throw error;
    }
  }

  throw new Error("Payment failure could not be recorded.");
}
