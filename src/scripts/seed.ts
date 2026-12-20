import "dotenv/config";
import { connectDatabase, closeDatabase } from "../config/database.js";
import { env } from "../config/env.js";
import { auth } from "../lib/auth.js";
import { UserModel } from "../models/user.model.js";
import { CropModel } from "../modules/crop/crop.model.js";
import { BatchModel } from "../modules/batch/batch.model.js";
import { OrderModel } from "../modules/order/order.model.js";
import { PaymentModel } from "../modules/payment/payment.model.js";

type SeedUser = {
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
const seedHarvestDate = (daysFromToday: number) => {
  const date = new Date();
  date.setUTCHours(0, 0, 0, 0);
  date.setUTCDate(date.getUTCDate() + daysFromToday);
  return date;
};

const upsertAuthUser = async (seed: SeedUser) => {
  const email = seed.email.toLowerCase().trim();
  const existing = await UserModel.findOne({ email }).lean() as any;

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

    if (!res?.user?.id) {
      throw new Error(`Failed to create user ${email}`);
    }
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

  await UserModel.updateOne({ email }, { $set: update });
  return UserModel.findOne({ email }).lean() as any;
};

const ensureCrop = async (crop: { name: string; category: any; image: string; season: string; description: string; isActive?: boolean }) => {
  const existing = await CropModel.findOne({ name: crop.name }).lean();
  if (existing) { log(`crop exists: ${crop.name}`); return existing; }
  log(`creating crop: ${crop.name}`);
  return (await CropModel.create({ ...crop, isActive: crop.isActive ?? true })).toObject();
};

const ensureBatch = async (key: { title: string; operatorEmail: string }, data: any) => {
  const existing = await BatchModel.findOne({ title: key.title, operatorEmail: key.operatorEmail.toLowerCase() }).lean();
  if (existing) {
    if (existing.status === "open" && data.status === "open" && new Date(existing.harvestDate).getTime() < Date.now()) {
      await BatchModel.updateOne({ _id: existing._id, status: "open" }, { $set: { harvestDate: data.harvestDate } });
      return BatchModel.findById(existing._id).lean();
    }
    log(`batch exists: ${key.title}`);
    return existing;
  }
  log(`creating batch: ${key.title}`);
  return (await BatchModel.create(data)).toObject();
};

const ensureOrder = async (tranId: string, data: any) => {
  const existing = await OrderModel.findOne({ tranId }).lean();
  if (existing) { log(`order exists: ${tranId}`); return existing; }
  log(`creating order: ${tranId}`);
  return (await OrderModel.create(data)).toObject();
};

const ensurePayment = async (tranId: string, status: "VALID" | "FAILED" | "CANCELLED", data: any) => {
  const existing = await PaymentModel.findOne({ tranId, status }).lean();
  if (existing) { log(`payment exists: ${tranId} ${status}`); return existing; }
  log(`creating payment: ${tranId} ${status}`);
  return (await PaymentModel.create(data)).toObject();
};

const main = async () => {
  await connectDatabase();

  const adminEmail = process.env.ADMIN_SEED_EMAIL?.trim();
  const adminPassword = process.env.ADMIN_SEED_PASSWORD?.trim();
  const adminName = process.env.ADMIN_SEED_NAME?.trim() || "KrishiHaat Admin";
  if (!adminEmail || !adminPassword) {
    throw new Error("ADMIN_SEED_EMAIL and ADMIN_SEED_PASSWORD are required for seeding");
  }

  const admin = await upsertAuthUser({ name: adminName, email: adminEmail, password: adminPassword, role: "admin", isVerified: true, district: "Dhaka" });

  // Test accounts (passwords from env to avoid hardcoded secrets)
  const operatorPassword = process.env.OPERATOR_SEED_PASSWORD?.trim() || adminPassword;
  const buyerPassword = process.env.BUYER_SEED_PASSWORD?.trim() || adminPassword;

  const op1 = await upsertAuthUser({ name: "Rahim Agro Cooperative", email: process.env.OPERATOR_SEED_EMAIL?.trim() || "operator@krishihaat.test", password: operatorPassword, role: "operator", isVerified: true, phone: "01711000001", district: "Rajshahi", address: "Paba, Rajshahi", farmName: "Rahim Agro Cooperative" });
  const op2 = await upsertAuthUser({ name: "Barisal Fresh Farm", email: process.env.OPERATOR2_SEED_EMAIL?.trim() || "operator2@krishihaat.test", password: operatorPassword, role: "operator", isVerified: true, phone: "01711000002", district: "Barishal", address: "Babuganj, Barishal", farmName: "Barisal Fresh Farm" });
  const pendingOp = await upsertAuthUser({ name: "Pending Verification Farm", email: process.env.PENDING_OPERATOR_SEED_EMAIL?.trim() || "pending-operator@krishihaat.test", password: operatorPassword, role: "operator", isVerified: false, phone: "01711000003", district: "Dhaka", address: "Savar, Dhaka", farmName: "Pending Verification Farm" });
  const buyer = await upsertAuthUser({ name: "Karim Buyer", email: process.env.BUYER_SEED_EMAIL?.trim() || "buyer@krishihaat.test", password: buyerPassword, role: "user", isVerified: false, phone: "01811000001", district: "Dhaka", address: "Mirpur, Dhaka" });

  const cropsData = [
    { name: "Mango (Himsagar)", category: "Fruit", image: "https://images.unsplash.com/photo-1553279768-865429fa0078?w=800&q=80", season: "Summer", description: "Sweet Himsagar mangoes from Rajshahi region." },
    { name: "Tomato", category: "Vegetable", image: "https://images.unsplash.com/photo-1546094096-0df4bcaaa337?w=800&q=80", season: "Winter", description: "Fresh field tomatoes for everyday cooking." },
    { name: "BRRI Dhan 28", category: "Rice & Grain", image: "https://images.unsplash.com/photo-1536304993881-ff6e9eefa2a6?w=800&q=80", season: "Boro", description: "Popular Boro season rice grain." },
    { name: "Rui Fish", category: "Fish", image: "https://images.unsplash.com/photo-1534043464124-3be32fe000c9?w=800&q=80", season: "Year-round", description: "Freshwater rui fish from local ponds." },
    { name: "Natural Honey", category: "Honey & Dairy", image: "https://images.unsplash.com/photo-1587049352846-4a222e784d38?w=800&q=80", season: "Spring", description: "Raw natural honey from mustard flowers." },
    { name: "Dry Red Chili", category: "Spice", image: "https://images.unsplash.com/photo-1588252303782-cb80119abd6d?w=800&q=80", season: "Winter", description: "Sun-dried red chili with strong aroma." },
    { name: "Potato (Diamond)", category: "Vegetable", image: "https://images.unsplash.com/photo-1518977676601-b53f82aba655?w=800&q=80", season: "Winter", description: "Diamond variety potatoes for household use." },
    { name: "Pineapple", category: "Fruit", image: "https://images.unsplash.com/photo-1550258987-190a2d41a8ba?w=800&q=80", season: "Summer", description: "Juicy pineapples from hill and plain regions." },
  ] as const;

  const crops = [] as any[];
  for (const c of cropsData) crops.push(await ensureCrop(c as any));
  const cropByName = new Map(crops.map((c: any) => [c.name, c]));

  const batchDefs = [
    { key: "Rajshahi Himsagar Pre-Order", operator: op1, crop: "Mango (Himsagar)", title: "Rajshahi Himsagar Pre-Order", district: "Rajshahi", harvestOffset: 160, totalKg: 500, availableKg: 500, pricePerKg: 180, minOrderKg: 5, deliveryCharge: 120, status: "open" },
    { key: "Winter Tomato Batch", operator: op1, crop: "Tomato", title: "Winter Tomato Batch", district: "Rajshahi", harvestOffset: 350, totalKg: 300, availableKg: 220, pricePerKg: 60, minOrderKg: 5, deliveryCharge: 80, status: "open" },
    { key: "Boro Rice Reserve", operator: op1, crop: "BRRI Dhan 28", title: "Boro Rice Reserve", district: "Natore", harvestOffset: 120, totalKg: 1000, availableKg: 1000, pricePerKg: 55, minOrderKg: 20, deliveryCharge: 150, status: "open" },
    { key: "Pond Rui Fish Harvest", operator: op2, crop: "Rui Fish", title: "Pond Rui Fish Harvest", district: "Barishal", harvestOffset: 95, totalKg: 200, availableKg: 80, pricePerKg: 350, minOrderKg: 2, deliveryCharge: 100, status: "open" },
    { key: "Mustard Flower Honey", operator: op2, crop: "Natural Honey", title: "Mustard Flower Honey", district: "Jashore", harvestOffset: 40, totalKg: 100, availableKg: 40, pricePerKg: 900, minOrderKg: 1, deliveryCharge: 90, status: "open" },
    { key: "Dry Chili Lot", operator: op1, crop: "Dry Red Chili", title: "Dry Chili Lot", district: "Bogura", harvestOffset: 30, totalKg: 150, availableKg: 0, pricePerKg: 420, minOrderKg: 2, deliveryCharge: 70, status: "open" },
    { key: "Diamond Potato Stock", operator: op2, crop: "Potato (Diamond)", title: "Diamond Potato Stock", district: "Munshiganj", harvestOffset: -30, totalKg: 800, availableKg: 200, pricePerKg: 35, minOrderKg: 10, deliveryCharge: 120, status: "dispatched" },
    { key: "Sweet Pineapple Batch", operator: op2, crop: "Pineapple", title: "Sweet Pineapple Batch", district: "Tangail", harvestOffset: -50, totalKg: 400, availableKg: 100, pricePerKg: 70, minOrderKg: 5, deliveryCharge: 100, status: "delivered" },
    { key: "Early Tomato Batch", operator: op1, crop: "Tomato", title: "Early Tomato Batch", district: "Rajshahi", harvestOffset: -80, totalKg: 250, availableKg: 50, pricePerKg: 65, minOrderKg: 5, deliveryCharge: 80, status: "delivered" },
    { key: "Premium Himsagar Lot B", operator: op1, crop: "Mango (Himsagar)", title: "Premium Himsagar Lot B", district: "Chapainawabganj", harvestOffset: 170, totalKg: 350, availableKg: 350, pricePerKg: 200, minOrderKg: 10, deliveryCharge: 130, status: "open" },
  ];

  const batches = [] as any[];
  for (const def of batchDefs) {
    const crop = cropByName.get(def.crop);
    const op = def.operator as any;
    batches.push(await ensureBatch({ title: def.key, operatorEmail: op.email }, {
      cropId: crop._id, cropName: crop.name, category: crop.category, title: def.title,
      description: `${def.title} from ${op.farmName}. Fresh harvest pre-order.`,
      image: crop.image, district: def.district, harvestDate: seedHarvestDate(def.harvestOffset),
      totalKg: def.totalKg, availableKg: def.availableKg, pricePerKg: def.pricePerKg,
      minOrderKg: def.minOrderKg, deliveryCharge: def.deliveryCharge, status: def.status,
      operatorName: op.name, operatorEmail: String(op.email).toLowerCase(), farmName: op.farmName,
    }));
  }

  // Paid orders (idempotent by tranId)
  const deliveredBatch = batches.find((b: any) => b.title === "Sweet Pineapple Batch");
  const dispatchedBatch = batches.find((b: any) => b.title === "Diamond Potato Stock");
  const deliveredTomato = batches.find((b: any) => b.title === "Early Tomato Batch");

  const makeOrder = (batch: any, qty: number, tranId: string, status: string, paymentStatus: string) => ({
    batchId: batch._id, batchTitle: batch.title, cropName: batch.cropName, image: batch.image,
    harvestDate: batch.harvestDate, operatorEmail: batch.operatorEmail, farmName: batch.farmName,
    buyerName: (buyer as any).name, buyerEmail: String((buyer as any).email).toLowerCase(),
    buyerPhone: "01811000001", deliveryAddress: "Mirpur, Dhaka", deliveryDistrict: "Dhaka",
    quantityKg: qty, pricePerKg: batch.pricePerKg, deliveryCharge: batch.deliveryCharge,
    totalAmount: qty * batch.pricePerKg + batch.deliveryCharge,
    status, paymentStatus, tranId,
  });

  if (deliveredBatch) {
    const o = await ensureOrder("KH-SEED-PAID-001", makeOrder(deliveredBatch, 10, "KH-SEED-PAID-001", "delivered", "paid"));
    await ensurePayment("KH-SEED-PAID-001", "VALID", { orderId: o._id, batchId: deliveredBatch._id, provider: "stripe", tranId: "KH-SEED-PAID-001", valId: "", gatewayRef: "seed-stripe-001", amount: o.totalAmount, currency: "BDT", status: "VALID", cardType: "stripe", buyerEmail: o.buyerEmail, operatorEmail: o.operatorEmail, cropName: o.cropName });
  }
  if (dispatchedBatch) {
    const o = await ensureOrder("KH-SEED-PAID-002", makeOrder(dispatchedBatch, 20, "KH-SEED-PAID-002", "dispatched", "paid"));
    await ensurePayment("KH-SEED-PAID-002", "VALID", { orderId: o._id, batchId: dispatchedBatch._id, provider: "sslcommerz", tranId: "KH-SEED-PAID-002", valId: "seed-val-002", gatewayRef: "", amount: o.totalAmount, currency: "BDT", status: "VALID", cardType: "BKASH-BKash", buyerEmail: o.buyerEmail, operatorEmail: o.operatorEmail, cropName: o.cropName });
  }
  if (deliveredTomato) {
    const o = await ensureOrder("KH-SEED-PAID-003", makeOrder(deliveredTomato, 15, "KH-SEED-PAID-003", "delivered", "paid"));
    await ensurePayment("KH-SEED-PAID-003", "VALID", { orderId: o._id, batchId: deliveredTomato._id, provider: "sslcommerz", tranId: "KH-SEED-PAID-003", valId: "seed-val-003", gatewayRef: "", amount: o.totalAmount, currency: "BDT", status: "VALID", cardType: "VISA", buyerEmail: o.buyerEmail, operatorEmail: o.operatorEmail, cropName: o.cropName });
  }

  log("Seed complete.");
  log(`Admin: ${(admin as any).email}`);
  log(`Operator 1: ${(op1 as any).email}`);
  log(`Operator 2: ${(op2 as any).email}`);
  log(`Pending operator: ${(pendingOp as any).email}`);
  log(`Buyer: ${(buyer as any).email}`);
};

main()
  .catch((err) => {
    console.error("[seed] failed", err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await closeDatabase();
  });
