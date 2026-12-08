import process from "node:process";

const GRAPH_TIMEOUT_MS = 15000;

/** Server-only Cloud API settings, read per call so env changes apply on redeploy. */
export function getWhatsAppConfig(env = process.env) {
  return {
    phoneNumberId: String(env.WHATSAPP_PHONE_NUMBER_ID || "").trim(),
    token: String(env.WHATSAPP_TOKEN || "").trim(),
    verifyToken: String(env.WHATSAPP_WEBHOOK_VERIFY_TOKEN || "").trim(),
    appSecret: String(env.WHATSAPP_APP_SECRET || "").trim(),
    businessAccountId: String(env.WHATSAPP_BUSINESS_ACCOUNT_ID || "").trim(),
    graphVersion: String(env.META_GRAPH_VERSION || "v21.0").trim(),
  };
}

export function requireSendConfig() {
  const config = getWhatsAppConfig();
  const missing = [];
  if (!config.phoneNumberId) missing.push("WHATSAPP_PHONE_NUMBER_ID");
  if (!config.token) missing.push("WHATSAPP_TOKEN");
  if (missing.length) {
    const error = new Error(`WhatsApp Cloud API is not configured: ${missing.join(", ")}`);
    error.status = 503;
    throw error;
  }
  return config;
}

export function graphUrl(config, path) {
  return `https://graph.facebook.com/${config.graphVersion}/${String(path).replace(/^\//, "")}`;
}

/** Meta's error as one line that keeps the numeric code (131047 etc.) visible. */
export function describeGraphError(data, fallback = "Meta request failed") {
  const metaError = data?.error;
  return [
    metaError?.message || data?.raw || fallback,
    metaError?.code ? `(code ${metaError.code})` : null,
    metaError?.error_subcode ? `(subcode ${metaError.error_subcode})` : null,
  ]
    .filter(Boolean)
    .join(" ");
}

async function readJson(response) {
  const text = await response.text();
  try {
    return text ? JSON.parse(text) : null;
  } catch {
    return { raw: text };
  }
}

export async function graphRequest(config, path, { method = "GET", body, headers = {} } = {}) {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), GRAPH_TIMEOUT_MS);
  let response;
  try {
    response = await fetch(graphUrl(config, path), {
      method,
      headers: {
        Authorization: `Bearer ${config.token}`,
        ...(body && !(body instanceof FormData) ? { "Content-Type": "application/json" } : {}),
        ...headers,
      },
      body: body && !(body instanceof FormData) ? JSON.stringify(body) : body,
      cache: "no-store",
      signal: controller.signal,
    });
  } catch (error) {
    if (error?.name === "AbortError") throw new Error("Meta request timed out");
    throw error;
  } finally {
    clearTimeout(timeoutId);
  }
  const data = await readJson(response);
  if (!response.ok) {
    const error = new Error(describeGraphError(data));
    error.status = response.status;
    error.metaCode = data?.error?.code || null;
    throw error;
  }
  return data;
}
