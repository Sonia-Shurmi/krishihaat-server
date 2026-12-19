import { env } from "../../config/env.js";
import { badRequest } from "../../shared/utils/AppError.js";

export type SslInitPayload = {
  total_amount: number;
  tran_id: string;
  success_url: string;
  fail_url: string;
  cancel_url: string;
  ipn_url: string;
  cus_name: string;
  cus_email: string;
  cus_add1: string;
  cus_city: string;
  cus_phone: string;
  product_name: string;
  product_category: string;
  product_profile: "general";
};

type SslInitResponse = {
  status?: string;
  failedreason?: string;
  GatewayPageURL?: string;
  sessionkey?: string;
};

export type SslValidationResponse = {
  status?: string;
  tran_id?: string;
  val_id?: string;
  amount?: string | number;
  currency?: string;
  card_type?: string;
  store_amount?: string | number;
  risk_level?: string;
};

const getSslConfig = () => {
  const storeId = env.SSLCOMMERZ_STORE_ID;
  const storePasswd = env.SSLCOMMERZ_STORE_PASSWORD;
  const serverUrl = env.SERVER_PUBLIC_URL;

  if (!storeId || !storePasswd) {
    throw badRequest("SSLCommerz is not configured on the server");
  }
  if (!serverUrl) {
    throw badRequest("SERVER_PUBLIC_URL is not configured");
  }

  const base = env.SSLCOMMERZ_IS_SANDBOX
    ? "https://sandbox.sslcommerz.com"
    : "https://securepay.sslcommerz.com";

  return { storeId, storePasswd, serverUrl: serverUrl.replace(/\/$/, ""), base };
};

export const getSslcommerzBase = () => getSslConfig().base;

export const buildCallbackUrls = (tranId: string) => {
  const { serverUrl } = getSslConfig();
  return {
    success_url: `${serverUrl}/api/payments/ssl/success/${encodeURIComponent(tranId)}`,
    fail_url: `${serverUrl}/api/payments/ssl/fail/${encodeURIComponent(tranId)}`,
    cancel_url: `${serverUrl}/api/payments/ssl/cancel/${encodeURIComponent(tranId)}`,
    ipn_url: `${serverUrl}/api/payments/ssl/ipn`,
  };
};

export const initSslPayment = async (payload: SslInitPayload) => {
  const { storeId, storePasswd, base } = getSslConfig();
  const body = new URLSearchParams();
  const full: Record<string, string> = {
    store_id: storeId,
    store_passwd: storePasswd,
    total_amount: payload.total_amount.toFixed(2),
    currency: "BDT",
    tran_id: payload.tran_id,
    success_url: payload.success_url,
    fail_url: payload.fail_url,
    cancel_url: payload.cancel_url,
    ipn_url: payload.ipn_url,
    emi_option: "0",
    cus_name: payload.cus_name,
    cus_email: payload.cus_email,
    cus_add1: payload.cus_add1,
    cus_add2: "N/A",
    cus_city: payload.cus_city,
    cus_state: "N/A",
    cus_postcode: "0000",
    cus_country: "Bangladesh",
    cus_phone: payload.cus_phone,
    cus_fax: "N/A",
    shipping_method: "NO",
    product_name: payload.product_name,
    product_category: payload.product_category,
    product_profile: payload.product_profile,
    num_of_item: "1",
    weight_of_items: "1",
  };

  for (const [k, v] of Object.entries(full)) body.set(k, v);

  const res = await fetch(`${base}/gwprocess/v4/api.php`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body,
  });

  const data = (await res.json()) as SslInitResponse;
  if (!res.ok || data.status !== "SUCCESS" || !data.GatewayPageURL) {
    throw badRequest(data.failedreason || "Failed to initialize SSLCommerz payment");
  }

  return { gatewayUrl: data.GatewayPageURL, sessionKey: data.sessionkey ?? "" };
};

export const validateSslPayment = async (valId: string) => {
  const { storeId, storePasswd, base } = getSslConfig();
  const url = new URL(`${base}/validator/api/validationserverAPI.php`);
  url.searchParams.set("val_id", valId);
  url.searchParams.set("store_id", storeId);
  url.searchParams.set("store_passwd", storePasswd);
  url.searchParams.set("format", "json");

  const res = await fetch(url);
  const data = (await res.json()) as SslValidationResponse;
  if (!res.ok) {
    throw badRequest("Failed to validate payment with SSLCommerz");
  }
  return data;
};
