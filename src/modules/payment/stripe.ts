import crypto from "node:crypto";
import { env } from "../../config/env.js";
import { badRequest } from "../../shared/utils/AppError.js";

const STRIPE_API = "https://api.stripe.com/v1";

const getStripeConfig = () => {
  const secretKey = env.STRIPE_SECRET_KEY;
  if (!secretKey) throw badRequest("Stripe is not configured on the server");
  return { secretKey };
};

const stripeRequest = async (path: string, form: Record<string, string>) => {
  const { secretKey } = getStripeConfig();
  const body = new URLSearchParams();
  for (const [k, v] of Object.entries(form)) body.set(k, v);

  const res = await fetch(`${STRIPE_API}${path}`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${secretKey}`,
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body,
  });

  const data = (await res.json()) as any;
  if (!res.ok) {
    throw badRequest(data?.error?.message || "Stripe request failed");
  }
  return data;
};

export type StripeCheckoutInput = {
  orderId: string;
  tranId: string;
  amount: number; // BDT
  currency: string; // bdt
  productName: string;
  buyerEmail: string;
  successUrl: string;
  cancelUrl: string;
};

export const createStripeCheckoutSession = async (input: StripeCheckoutInput) => {
  getStripeConfig();
  const amountMinor = Math.round(input.amount * 100); // BDT has 2 decimal minor units
  if (!Number.isFinite(amountMinor) || amountMinor <= 0) throw badRequest("Invalid Stripe amount");

  const data = await stripeRequest("/checkout/sessions", {
    mode: "payment",
    "line_items[0][quantity]": "1",
    "line_items[0][price_data][currency]": input.currency.toLowerCase(),
    "line_items[0][price_data][unit_amount]": String(amountMinor),
    "line_items[0][price_data][product_data][name]": input.productName,
    customer_email: input.buyerEmail,
    client_reference_id: input.orderId,
    success_url: input.successUrl,
    cancel_url: input.cancelUrl,
    "metadata[orderId]": input.orderId,
    "metadata[tranId]": input.tranId,
    "payment_intent_data[metadata][orderId]": input.orderId,
    "payment_intent_data[metadata][tranId]": input.tranId,
  });

  return {
    sessionId: String(data.id || ""),
    url: String(data.url || ""),
    paymentIntentId: typeof data.payment_intent === "string" ? data.payment_intent : "",
  };
};

export const retrieveStripeCheckoutSession = async (sessionId: string) => {
  const { secretKey } = getStripeConfig();
  const res = await fetch(`${STRIPE_API}/checkout/sessions/${encodeURIComponent(sessionId)}?expand[]=payment_intent`, {
    headers: { Authorization: `Bearer ${secretKey}` },
  });
  const data = (await res.json()) as any;
  if (!res.ok) throw badRequest(data?.error?.message || "Failed to retrieve Stripe session");
  return data;
};

const timingSafeEqual = (a: string, b: string) => {
  const aBuf = Buffer.from(a);
  const bBuf = Buffer.from(b);
  if (aBuf.length !== bBuf.length) return false;
  return crypto.timingSafeEqual(aBuf, bBuf);
};

export const verifyStripeWebhook = (rawBody: Buffer, signatureHeader: string | undefined) => {
  const secret = env.STRIPE_WEBHOOK_SECRET;
  if (!secret) throw badRequest("STRIPE_WEBHOOK_SECRET is not configured");
  if (!signatureHeader) throw badRequest("Missing Stripe signature");

  const parts = signatureHeader.split(",").map((p) => p.trim());
  const timestamp = parts.find((p) => p.startsWith("t="))?.slice(2);
  const signatures = parts.filter((p) => p.startsWith("v1=")).map((p) => p.slice(3));
  if (!timestamp || signatures.length === 0) throw badRequest("Invalid Stripe signature header");

  // replay protection (5 min tolerance)
  const ageSec = Math.abs(Math.floor(Date.now() / 1000) - Number(timestamp));
  if (!Number.isFinite(ageSec) || ageSec > 300) throw badRequest("Stripe webhook timestamp is outside tolerance");

  const signedPayload = `${timestamp}.${rawBody.toString("utf8")}`;
  const expected = crypto.createHmac("sha256", secret).update(signedPayload, "utf8").digest("hex");
  const ok = signatures.some((sig) => timingSafeEqual(sig, expected));
  if (!ok) throw badRequest("Invalid Stripe webhook signature");

  return JSON.parse(rawBody.toString("utf8")) as any;
};
