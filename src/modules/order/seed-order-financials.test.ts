import assert from "node:assert/strict";
import { test } from "node:test";
import {
  DEMO_SEED_TRANSACTION_ID_REGEX,
  isDemoSeedTransactionId,
  realPaidOrdersFilterForBuyer,
  sumRealPaidOrderRevenue,
} from "./seed-order-financials.js";

test("real paid-order revenue excludes seed orders but includes ordinary customer orders", () => {
  const revenue = sumRealPaidOrderRevenue([
    { tranId: "KH-SEED-PAID-001", paymentStatus: "paid", totalAmount: 1200 },
    { tranId: "KH-CUSTOMER-001", paymentStatus: "paid", totalAmount: 850 },
    { tranId: "KH-CUSTOMER-002", paymentStatus: "unpaid", totalAmount: 400 },
  ]);

  assert.equal(revenue, 850);
});

test("the buyer spending filter excludes only the seed transaction prefix", () => {
  const filter = realPaidOrdersFilterForBuyer("buyer@example.test");

  assert.equal(filter.buyerEmail, "buyer@example.test");
  assert.equal(filter.paymentStatus, "paid");
  assert.equal(filter.tranId.$not, DEMO_SEED_TRANSACTION_ID_REGEX);
  assert.equal(isDemoSeedTransactionId("KH-SEED-PAID-001"), true);
  assert.equal(isDemoSeedTransactionId("KH-CUSTOMER-001"), false);
  assert.equal(isDemoSeedTransactionId("KH-SEEDX-CUSTOMER-001"), false);

  const matchesRealRevenueFilter = (tranId: string) => !filter.tranId.$not.test(tranId);
  assert.equal(matchesRealRevenueFilter("KH-SEED-PAID-001"), false);
  assert.equal(matchesRealRevenueFilter("KH-CUSTOMER-001"), true);
});
