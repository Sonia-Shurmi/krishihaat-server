import { Schema, type HydratedDocument, type InferSchemaType } from "mongoose";
import { mongooseConnection } from "../../config/database.js";
import { PAYMENT_PROVIDERS, PAYMENT_RECORD_STATUSES } from "../../shared/types/index.js";

const paymentSchema = new Schema(
  {
    orderId: { type: Schema.Types.ObjectId, ref: "Order", required: true },
    batchId: { type: Schema.Types.ObjectId, ref: "Batch", required: true },
    provider: { type: String, required: true, enum: PAYMENT_PROVIDERS, default: "sslcommerz" },
    tranId: { type: String, required: true, trim: true },
    valId: { type: String, trim: true, default: "" }, // SSLCommerz val_id / gateway validation ref
    gatewayRef: { type: String, trim: true, default: "" }, // Stripe session/payment intent id
    amount: { type: Number, required: true, min: 0 },
    currency: { type: String, required: true, default: "BDT" },
    status: { type: String, required: true, enum: PAYMENT_RECORD_STATUSES },
    cardType: { type: String, trim: true, default: "" },
    buyerEmail: { type: String, required: true, trim: true, lowercase: true },
    operatorEmail: { type: String, required: true, trim: true, lowercase: true },
    cropName: { type: String, required: true, trim: true },
    demoOnly: { type: Boolean, default: false },
    seedKey: { type: String, trim: true, select: false },
  },
  {
    timestamps: { createdAt: true, updatedAt: false },
    versionKey: false,
  },
);

paymentSchema.index({ tranId: 1, status: 1 }, { unique: true });
paymentSchema.index({ buyerEmail: 1, createdAt: -1 });
paymentSchema.index({ operatorEmail: 1, createdAt: -1 });
paymentSchema.index({ createdAt: -1 });
paymentSchema.index({ seedKey: 1 }, { unique: true, sparse: true, name: "payment_seed_key_unique" });

export type Payment = InferSchemaType<typeof paymentSchema>;
export type PaymentDocument = HydratedDocument<Payment>;

export const PaymentModel = mongooseConnection.model("Payment", paymentSchema, "payments");
