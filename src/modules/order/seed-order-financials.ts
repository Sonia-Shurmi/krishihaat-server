export const DEMO_SEED_TRANSACTION_ID_PREFIX = "KH-SEED-";
export const DEMO_SEED_TRANSACTION_ID_REGEX = new RegExp(
  `^${DEMO_SEED_TRANSACTION_ID_PREFIX}`,
);

export const isDemoSeedTransactionId = (tranId: string): boolean =>
  tranId.startsWith(DEMO_SEED_TRANSACTION_ID_PREFIX);

export const sumRealPaidOrderRevenue = (
  orders: readonly { tranId: string; paymentStatus: string; totalAmount: number }[],
): number =>
  orders.reduce(
    (total, order) =>
      order.paymentStatus === "paid" && !isDemoSeedTransactionId(order.tranId)
        ? total + order.totalAmount
        : total,
    0,
  );

export const realPaidOrdersFilterForBuyer = (buyerEmail: string) => ({
  buyerEmail,
  paymentStatus: "paid",
  tranId: { $not: DEMO_SEED_TRANSACTION_ID_REGEX },
});
