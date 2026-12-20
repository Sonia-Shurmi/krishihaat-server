import "dotenv/config";
import {
  SEED_BATCH_FIXTURES,
  SEED_CROP_FIXTURES,
  SEED_ORDER_FIXTURES,
} from "./seed-fixtures.js";
import { requireSeedCredentials } from "./seed-preflight.js";

if (process.env.NODE_ENV !== "development") {
  throw new Error(
    'Seed blocked: NODE_ENV must be explicitly set to "development". The seed will not set this value automatically.',
  );
}

if (process.env.SEED_TARGET !== "development") {
  throw new Error(
    'Seed blocked: SEED_TARGET must be explicitly set to "development" after independently confirming the database target.',
  );
}

const { adminEmail, adminPassword, operatorPassword, buyerPassword } = requireSeedCredentials({
  adminEmail: process.env.ADMIN_SEED_EMAIL,
  adminPassword: process.env.ADMIN_SEED_PASSWORD,
  operatorPassword: process.env.OPERATOR_SEED_PASSWORD,
  buyerPassword: process.env.BUYER_SEED_PASSWORD,
});

const { connectDatabase, closeDatabase } = await import("../config/database.js");
const { auth } = await import("../lib/auth.js");
const { UserModel } = await import("../models/user.model.js");
const { CropModel } = await import("../modules/crop/crop.model.js");
const { BatchModel } = await import("../modules/batch/batch.model.js");
const { OrderModel } = await import("../modules/order/order.model.js");
const { PaymentModel } = await import("../modules/payment/payment.model.js");

type SeedUser = {
  seedKey: string;
  name: string;
  email: string;
  password: string;
  role: "admin" | "operator" | "user";
  isVerified?: boolean;
  phone?: string;
  district?: string;
  address?: string;
  farmName?: string;
};

const log = (msg: string) => console.log(`[seed] ${msg}`);
const makeSeedKey = (kind: string, key: string) => `krishihaat-demo-seed-v1:${kind}:${key}`;
const seedHarvestDate = (daysFromToday: number) => {
  const date = new Date();
  date.setUTCHours(0, 0, 0, 0);
  date.setUTCDate(date.getUTCDate() + daysFromToday);
  return date;
};

const upsertAuthUser = async (seed: SeedUser) => {
  const email = seed.email.toLowerCase().trim();
  const existing = await UserModel.findOne({ email }).select("+seedKey").lean() as any;
  const ownedAccount = await UserModel.findOne({ seedKey: seed.seedKey }).select("+seedKey").lean() as any;
  if (ownedAccount && String(ownedAccount.email).toLowerCase() !== email) {
    throw new Error(`Seed-owned user email does not match configured email for ${seed.seedKey}`);
  }
  if (existing && existing.seedKey !== seed.seedKey) {
    throw new Error(
      `Refusing to modify unowned user account. Matching email alone cannot prove seed ownership. Verify ownership independently and follow the seed interruption recovery steps in README.md, or configure a different seed email.`,
    );
  }
  let createdUserId: string | undefined;

  if (!existing) {
    log(`creating auth user: ${email} (${seed.role})`);
    // Use Better Auth sign-up for password hashing/session-compatible account creation.
    const res = await auth.api.signUpEmail({
      body: {
        name: seed.name,
        email,
        password: seed.password,
        ...(seed.role === "operator" ? { accountType: "operator", farmName: seed.farmName } : {}),
        phone: seed.phone,
        district: seed.district,
        address: seed.address,
        farmName: seed.farmName,
      } as any,
    });

    const userId = res?.user?.id;
    if (typeof userId !== "string" || userId.trim().length === 0) {
      throw new Error(`Failed to create user ${email}`);
    }
    createdUserId = userId;
  } else {
    log(`exists, skipping create: ${email}`);
  }

  // Ensure role/verification/profile fields for seeded accounts only (idempotent).
  const update: Record<string, unknown> = { role: seed.role, name: seed.name };
  if (seed.phone) update.phone = seed.phone;
  if (seed.district) update.district = seed.district;
  if (seed.address) update.address = seed.address;
  if (seed.farmName) update.farmName = seed.farmName;
  if (seed.role === "operator") update.isVerified = seed.isVerified === true;
  if (seed.role === "admin") update.isVerified = true;
  if (seed.role === "user") update.isVerified = false;
  update.seedKey = seed.seedKey;

  if (!createdUserId && !existing) {
    throw new Error(`Could not identify the seeded user account: ${email}`);
  }
  const selector = createdUserId
    ? { _id: createdUserId, email, seedKey: { $exists: false } }
    : { _id: existing._id, email, seedKey: seed.seedKey };
  const result = await UserModel.updateOne(selector, { $set: update });
  if (result.matchedCount !== 1) {
    throw new Error(`Could not mark seeded user account as owned: ${email}`);
  }
  const userSelector = createdUserId
    ? { _id: createdUserId, email }
    : { _id: existing._id, email, seedKey: seed.seedKey };
  const user = await UserModel.findOne(userSelector).select("+seedKey").lean() as any;
  if (!user || user.seedKey !== seed.seedKey) {
    throw new Error(`Seed ownership could not be verified for user account: ${email}`);
  }
  return user;
};

const ensureCrop = async (crop: { seedKey: string; name: string; category: any; image: string; season: string; description: string; isActive?: boolean }) => {
  const existing = await CropModel.findOne({ seedKey: crop.seedKey }).select("+seedKey").lean();
  if (existing) {
    if (existing.name !== crop.name) throw new Error(`Seed crop ownership mismatch: ${crop.seedKey}`);
    log(`seed crop exists: ${crop.name}`);
    return existing;
  }
  const collision = await CropModel.findOne({ name: crop.name }).select("+seedKey").lean();
  if (collision) throw new Error(`Refusing to use unowned crop with the seed name: ${crop.name}`);
  log(`creating crop: ${crop.name}`);
  return (await CropModel.create({ ...crop, isActive: crop.isActive ?? true })).toObject();
};

const ensureBatch = async (key: { seedKey: string; title: string; operatorEmail: string }, data: any) => {
  const existing = await BatchModel.findOne({ seedKey: key.seedKey }).select("+seedKey").lean() as any;
  if (existing) {
    if (
      existing.title !== key.title ||
      String(existing.operatorEmail).toLowerCase() !== key.operatorEmail.toLowerCase()
    ) {
      throw new Error(`Seed batch ownership mismatch: ${key.seedKey}`);
    }
    if (existing.status === "open" && data.status === "open" && new Date(existing.harvestDate).getTime() < Date.now()) {
      await BatchModel.updateOne(
        { _id: existing._id, seedKey: key.seedKey, status: "open" },
        { $set: { harvestDate: data.harvestDate } },
      );
      const refreshed = await BatchModel.findById(existing._id).select("+seedKey").lean();
      if (!refreshed) throw new Error(`Seed batch disappeared during date refresh: ${key.title}`);
      return refreshed;
    }
    log(`seed batch exists: ${key.title}`);
    return existing;
  }
  const collision = await BatchModel.findOne({
    title: key.title,
    operatorEmail: key.operatorEmail.toLowerCase(),
  }).select("+seedKey").lean();
  if (collision) throw new Error(`Refusing to use unowned batch with the seed title: ${key.title}`);
  log(`creating batch: ${key.title}`);
  const created = await BatchModel.create(data);
  const seeded = await BatchModel.findById(created._id).select("+seedKey").lean();
  if (!seeded) throw new Error(`Seed batch could not be loaded after creation: ${key.title}`);
  return seeded;
};

const ensureOrder = async (tranId: string, data: any) => {
  const existing = await OrderModel.findOne({ seedKey: data.seedKey }).select("+seedKey").lean();
  if (existing) {
    if (existing.tranId !== tranId) throw new Error(`Seed order ownership mismatch: ${data.seedKey}`);
    log(`seed order exists: ${tranId}`);
    return existing;
  }
  const collision = await OrderModel.findOne({ tranId }).select("+seedKey").lean();
  if (collision) throw new Error(`Refusing to use unowned order transaction: ${tranId}`);
  log(`creating order: ${tranId}`);
  return (await OrderModel.create(data)).toObject();
};

const ensurePayment = async (seedKey: string, tranId: string, status: "VALID" | "FAILED" | "CANCELLED", data: any) => {
  const existing = await PaymentModel.findOne({ seedKey }).select("+seedKey").lean();
  if (existing) {
    if (existing.tranId !== tranId || existing.status !== status) {
      throw new Error(`Seed payment ownership mismatch: ${seedKey}`);
    }
    log(`seed payment exists: ${tranId} ${status}`);
    return existing;
  }
  const collision = await PaymentModel.findOne({ tranId }).select("+seedKey").lean();
  if (collision) throw new Error(`Refusing to use unowned payment transaction: ${tranId}`);
  log(`creating payment: ${tranId} ${status}`);
  return (await PaymentModel.create({ ...data, seedKey })).toObject();
};

const ensurePaymentForOrder = async (
  order: any,
  status: "VALID" | "FAILED" | "CANCELLED",
  seedKey: string,
) => {
  const expectedOrderPaymentStatus = status === "VALID" ? "paid" : "unpaid";
  if (order.paymentStatus !== expectedOrderPaymentStatus) {
    throw new Error(`Seed payment status does not match order ${order.tranId}`);
  }
  return ensurePayment(seedKey, order.tranId, status, {
    orderId: order._id,
    batchId: order.batchId,
    provider: "sslcommerz",
    tranId: order.tranId,
    valId: "",
    gatewayRef: "",
    amount: order.totalAmount,
    currency: "BDT",
    status,
    cardType: "DEMO ONLY - NOT GATEWAY VERIFIED",
    demoOnly: true,
    buyerEmail: order.buyerEmail,
    operatorEmail: order.operatorEmail,
    cropName: order.cropName,
  });
};

const reconcileSeededBatchStock = async (batch: any) => {
  const [totals] = await OrderModel.aggregate([
    { $match: { batchId: batch._id, paymentStatus: "paid" } },
    { $group: { _id: null, reservedKg: { $sum: "$quantityKg" } } },
  ]);
  const reservedKg = Number(totals?.reservedKg ?? 0);
  if (reservedKg > batch.totalKg) {
    throw new Error(`Seeded paid orders exceed batch quantity for ${batch.title}`);
  }
  const result = await BatchModel.updateOne(
    { _id: batch._id, seedKey: batch.seedKey, operatorEmail: batch.operatorEmail },
    { $set: { availableKg: batch.totalKg - reservedKg } },
  );
  if (result.matchedCount !== 1) {
    throw new Error(`Seed ownership could not be verified for batch: ${batch.title}`);
  }
};

const ensureSeedOwnershipIndex = async (
  collectionName: string,
  indexName: string,
  createIndex: () => Promise<string>,
) => {
  try {
    const createdIndexName = await createIndex();
    if (createdIndexName !== indexName) {
      throw new Error(`Unexpected index name: ${createdIndexName}`);
    }
  } catch {
    throw new Error(
      `Seed readiness failed: unable to ensure index "${indexName}" on "${collectionName}". Resolve duplicate seedKey values or conflicting index definitions manually, then rerun. No seed records were written; existing indexes were not dropped or replaced.`,
    );
  }
};

const ensureSeedOwnershipIndexes = async () => {
  await ensureSeedOwnershipIndex("users", "user_seed_key_unique", () =>
    UserModel.collection.createIndex(
      { seedKey: 1 },
      { unique: true, sparse: true, name: "user_seed_key_unique" },
    ),
  );
  await ensureSeedOwnershipIndex("crops", "crop_seed_key_unique", () =>
    CropModel.collection.createIndex(
      { seedKey: 1 },
      { unique: true, sparse: true, name: "crop_seed_key_unique" },
    ),
  );
  await ensureSeedOwnershipIndex("batches", "batch_seed_key_unique", () =>
    BatchModel.collection.createIndex(
      { seedKey: 1 },
      { unique: true, sparse: true, name: "batch_seed_key_unique" },
    ),
  );
  await ensureSeedOwnershipIndex("orders", "order_seed_key_unique", () =>
    OrderModel.collection.createIndex(
      { seedKey: 1 },
      { unique: true, sparse: true, name: "order_seed_key_unique" },
    ),
  );
  await ensureSeedOwnershipIndex("payments", "payment_seed_key_unique", () =>
    PaymentModel.collection.createIndex(
      { seedKey: 1 },
      { unique: true, sparse: true, name: "payment_seed_key_unique" },
    ),
  );
};

const main = async () => {
  await connectDatabase();
  await ensureSeedOwnershipIndexes();

  const adminName = process.env.ADMIN_SEED_NAME?.trim() || "KrishiHaat Admin";

  const admin = await upsertAuthUser({ seedKey: makeSeedKey("user", "admin"), name: adminName, email: adminEmail, password: adminPassword, role: "admin", isVerified: true, district: "Dhaka" });

  const op1 = await upsertAuthUser({ seedKey: makeSeedKey("user", "operator-1"), name: "Rahim Agro Cooperative", email: process.env.OPERATOR_SEED_EMAIL?.trim() || "operator@krishihaat.test", password: operatorPassword, role: "operator", isVerified: true, phone: "01711000001", district: "Rajshahi", address: "Paba, Rajshahi", farmName: "Rahim Agro Cooperative" });
  const op2 = await upsertAuthUser({ seedKey: makeSeedKey("user", "operator-2"), name: "Barisal Fresh Farm", email: process.env.OPERATOR2_SEED_EMAIL?.trim() || "operator2@krishihaat.test", password: operatorPassword, role: "operator", isVerified: true, phone: "01711000002", district: "Barishal", address: "Babuganj, Barishal", farmName: "Barisal Fresh Farm" });
  const pendingOp = await upsertAuthUser({ seedKey: makeSeedKey("user", "pending-operator"), name: "Pending Verification Farm", email: process.env.PENDING_OPERATOR_SEED_EMAIL?.trim() || "pending-operator@krishihaat.test", password: operatorPassword, role: "operator", isVerified: false, phone: "01711000003", district: "Dhaka", address: "Savar, Dhaka", farmName: "Pending Verification Farm" });
  const buyer = await upsertAuthUser({ seedKey: makeSeedKey("user", "buyer"), name: "Karim Buyer", email: process.env.BUYER_SEED_EMAIL?.trim() || "buyer@krishihaat.test", password: buyerPassword, role: "user", isVerified: false, phone: "01811000001", district: "Dhaka", address: "Mirpur, Dhaka" });
  const buyer2 = await upsertAuthUser({ seedKey: makeSeedKey("user", "buyer-2"), name: "Sadia Buyer", email: process.env.BUYER2_SEED_EMAIL?.trim() || "buyer2@krishihaat.test", password: buyerPassword, role: "user", isVerified: false, phone: "01811000002", district: "Chattogram", address: "Agrabad, Chattogram" });

  const crops = [] as any[];
  for (const cropFixture of SEED_CROP_FIXTURES) {
    crops.push(await ensureCrop({
      ...cropFixture,
      seedKey: makeSeedKey("crop", cropFixture.name),
    }));
  }
  const cropByName = new Map(crops.map((crop: any) => [crop.name, crop]));
  const operatorByKey = new Map([
    ["operator-1", op1],
    ["operator-2", op2],
  ]);
  const buyerByKey = new Map([
    ["buyer", buyer],
    ["buyer-2", buyer2],
  ]);

  const batches = [] as any[];
  const batchByKey = new Map<string, any>();
  for (const fixture of SEED_BATCH_FIXTURES) {
    const crop = cropByName.get(fixture.cropName);
    const operator = operatorByKey.get(fixture.operatorKey);
    if (!crop || !crop.isActive) {
      throw new Error(`Refusing to create a seed batch without an active crop: ${fixture.cropName}`);
    }
    if (!operator) {
      throw new Error(`Seed batch references an unknown operator: ${fixture.operatorKey}`);
    }

    const batchKey = makeSeedKey("batch", fixture.key);
    const batch = await ensureBatch(
      { seedKey: batchKey, title: fixture.title, operatorEmail: operator.email },
      {
        seedKey: batchKey,
        cropId: crop._id,
        cropName: crop.name,
        category: crop.category,
        title: fixture.title,
        description: fixture.description,
        image: crop.image,
        district: fixture.district,
        harvestDate: seedHarvestDate(fixture.harvestOffset),
        totalKg: fixture.totalKg,
        availableKg: fixture.totalKg,
        pricePerKg: fixture.pricePerKg,
        minOrderKg: fixture.minOrderKg,
        deliveryCharge: fixture.deliveryCharge,
        status: fixture.status,
        operatorName: operator.name,
        operatorEmail: String(operator.email).toLowerCase(),
        farmName: operator.farmName,
      },
    );
    batches.push(batch);
    batchByKey.set(fixture.key, batch);
  }

  const makeOrder = (fixture: (typeof SEED_ORDER_FIXTURES)[number], batch: any, orderBuyer: any) => ({
    seedKey: makeSeedKey("order", fixture.tranId),
    batchId: batch._id,
    batchTitle: batch.title,
    cropName: batch.cropName,
    image: batch.image,
    harvestDate: batch.harvestDate,
    operatorEmail: batch.operatorEmail,
    farmName: batch.farmName,
    buyerName: orderBuyer.name,
    buyerEmail: String(orderBuyer.email).toLowerCase(),
    buyerPhone: orderBuyer.phone,
    deliveryAddress: orderBuyer.address,
    deliveryDistrict: orderBuyer.district,
    quantityKg: fixture.quantityKg,
    pricePerKg: batch.pricePerKg,
    deliveryCharge: batch.deliveryCharge,
    totalAmount: fixture.quantityKg * batch.pricePerKg + batch.deliveryCharge,
    status: fixture.status,
    paymentStatus: fixture.paymentStatus,
    tranId: fixture.tranId,
  });

  for (const fixture of SEED_ORDER_FIXTURES) {
    const batch = batchByKey.get(fixture.batchKey);
    const orderBuyer = buyerByKey.get(fixture.buyerKey);
    if (!batch || !orderBuyer) {
      throw new Error(`Seed order references an unknown batch or buyer: ${fixture.tranId}`);
    }
    const order = await ensureOrder(
      fixture.tranId,
      makeOrder(fixture, batch, orderBuyer),
    );
    if (fixture.paymentRecordStatus) {
      await ensurePaymentForOrder(
        order,
        fixture.paymentRecordStatus,
        makeSeedKey("payment", order.tranId),
      );
    }
  }

  for (const batch of batches) {
    if (batch) await reconcileSeededBatchStock(batch);
  }

  log("Seed complete.");
  log(`Admin: ${(admin as any).email}`);
  log(`Operator 1: ${(op1 as any).email}`);
  log(`Operator 2: ${(op2 as any).email}`);
  log(`Pending operator: ${(pendingOp as any).email}`);
  log(`Buyer: ${(buyer as any).email}`);
  log(`Buyer 2: ${(buyer2 as any).email}`);
};

main()
  .catch((err) => {
    console.error("[seed] failed", err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await closeDatabase();
  });
