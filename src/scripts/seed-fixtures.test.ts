import assert from "node:assert/strict";
import { test } from "node:test";
import {
  SEED_BATCH_FIXTURES,
  SEED_CROP_FIXTURES,
  SEED_ORDER_FIXTURES,
} from "./seed-fixtures.js";

test("seed fixtures have the requested crop, batch, and order counts", () => {
  assert.equal(SEED_CROP_FIXTURES.length, 15);
  assert.equal(SEED_BATCH_FIXTURES.length, 20);
  assert.equal(SEED_ORDER_FIXTURES.length, 16);
});

test("seed batches cover the supported marketplace statuses", () => {
  const counts = SEED_BATCH_FIXTURES.reduce<Record<string, number>>((result, batch) => {
    result[batch.status] = (result[batch.status] ?? 0) + 1;
    return result;
  }, {});

  assert.deepEqual(counts, {
    open: 14,
    dispatched: 2,
    delivered: 3,
    cancelled: 1,
  });
  assert.equal(
    SEED_BATCH_FIXTURES.find((batch) => batch.key === "Masoor Lentil Sold Out")?.status,
    "open",
  );
});

test("seed fixtures have unique keys and valid crop, operator, buyer, and batch references", () => {
  const cropNames = new Set(SEED_CROP_FIXTURES.map((crop) => crop.name));
  const batchKeys = new Set<string>(SEED_BATCH_FIXTURES.map((batch) => batch.key));
  const orderIds = new Set(SEED_ORDER_FIXTURES.map((order) => order.tranId));

  assert.equal(cropNames.size, SEED_CROP_FIXTURES.length);
  assert.equal(batchKeys.size, SEED_BATCH_FIXTURES.length);
  assert.equal(orderIds.size, SEED_ORDER_FIXTURES.length);
  assert.ok(SEED_CROP_FIXTURES.every((crop) => crop.name && crop.description && crop.image));
  assert.ok(
    SEED_BATCH_FIXTURES.every(
      (batch) =>
        cropNames.has(batch.cropName) &&
        ["operator-1", "operator-2"].includes(batch.operatorKey) &&
        batch.totalKg > 0 &&
        batch.minOrderKg > 0 &&
        batch.minOrderKg <= batch.totalKg,
    ),
  );
  assert.ok(
    SEED_ORDER_FIXTURES.every(
      (order) =>
        batchKeys.has(order.batchKey) &&
        ["buyer", "buyer-2"].includes(order.buyerKey) &&
        order.tranId.startsWith("KH-SEED-") &&
        Number.isInteger(order.quantityKg) &&
        order.quantityKg > 0,
    ),
  );
});

test("existing demo batch keys and transaction IDs remain stable across seed reruns", () => {
  const legacyBatchKeys = [
    "Rajshahi Himsagar Pre-Order",
    "Winter Tomato Batch",
    "Boro Rice Reserve",
    "Pond Rui Fish Harvest",
    "Mustard Flower Honey",
    "Dry Chili Lot",
    "Diamond Potato Stock",
    "Sweet Pineapple Batch",
    "Early Tomato Batch",
    "Premium Himsagar Lot B",
  ];
  const legacyOrderIds = [
    "KH-SEED-PAID-001",
    "KH-SEED-PAID-002",
    "KH-SEED-PAID-003",
    "KH-SEED-PAID-004",
    "KH-SEED-PAID-005",
    "KH-SEED-PENDING-001",
    "KH-SEED-FAILED-001",
    "KH-SEED-CANCELLED-001",
  ];

  assert.ok(legacyBatchKeys.every((key) => SEED_BATCH_FIXTURES.some((batch) => batch.key === key)));
  assert.ok(legacyOrderIds.every((tranId) => SEED_ORDER_FIXTURES.some((order) => order.tranId === tranId)));
});

test("paid order reservations do not exceed batch totals and produce the intended availability", () => {
  const paidQuantityByBatch = new Map<string, number>();
  for (const order of SEED_ORDER_FIXTURES) {
    if (order.paymentStatus === "paid") {
      paidQuantityByBatch.set(
        order.batchKey,
        (paidQuantityByBatch.get(order.batchKey) ?? 0) + order.quantityKg,
      );
    }
  }

  for (const batch of SEED_BATCH_FIXTURES) {
    const paidQuantity = paidQuantityByBatch.get(batch.key) ?? 0;
    assert.ok(paidQuantity <= batch.totalKg, `${batch.key} has more paid orders than stock`);
    const availableKg = batch.totalKg - paidQuantity;
    assert.ok(availableKg >= 0);
    if (batch.key === "Masoor Lentil Sold Out") {
      assert.equal(availableKg, 0);
    }
  }
  const positiveOpenBatches = SEED_BATCH_FIXTURES.filter(
    (batch) =>
      batch.status === "open" &&
      batch.totalKg - (paidQuantityByBatch.get(batch.key) ?? 0) > 0,
  );
  assert.equal(positiveOpenBatches.length, 12);
});

test("order and synthetic payment fixtures use consistent supported states", () => {
  const orderStatusCounts = SEED_ORDER_FIXTURES.reduce<Record<string, number>>((result, order) => {
    result[order.status] = (result[order.status] ?? 0) + 1;
    return result;
  }, {});
  const paymentStatusCounts = SEED_ORDER_FIXTURES.reduce<Record<string, number>>((result, order) => {
    if (order.paymentRecordStatus) {
      result[order.paymentRecordStatus] = (result[order.paymentRecordStatus] ?? 0) + 1;
    }
    return result;
  }, {});

  assert.deepEqual(orderStatusCounts, {
    delivered: 3,
    dispatched: 2,
    confirmed: 6,
    pending: 2,
    failed: 1,
    cancelled: 2,
  });
  assert.deepEqual(paymentStatusCounts, {
    VALID: 11,
    FAILED: 1,
    CANCELLED: 2,
  });
  assert.ok(
    SEED_ORDER_FIXTURES.every((order) =>
      order.paymentStatus === "paid"
        ? order.paymentRecordStatus === "VALID"
        : order.paymentRecordStatus !== "VALID",
    ),
  );
  assert.ok(
    SEED_ORDER_FIXTURES
      .filter((order) => order.status === "pending")
      .every((order) => order.paymentStatus === "unpaid" && !order.paymentRecordStatus),
  );
});
