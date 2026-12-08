import { Buffer } from "node:buffer";
import crypto from "node:crypto";

/**
 * Checks Meta's `X-Hub-Signature-256` (HMAC-SHA256 of the raw body with the app
 * secret). Fails closed: without WHATSAPP_APP_SECRET every POST is rejected.
 */
export function verifyWebhookSignature(rawBody, signatureHeader, appSecret) {
  if (!appSecret) {
    return { valid: false, status: 503, error: "WHATSAPP_APP_SECRET is not configured" };
  }
  if (!signatureHeader || !signatureHeader.startsWith("sha256=")) {
    return { valid: false, status: 401, error: "Missing or invalid X-Hub-Signature-256 header" };
  }
  const expected = crypto.createHmac("sha256", appSecret).update(rawBody, "utf8").digest("hex");
  const received = signatureHeader.slice(7).trim().toLowerCase();
  if (!/^[0-9a-f]+$/.test(received) || expected.length !== received.length) {
    return { valid: false, status: 401, error: "Signature mismatch" };
  }
  const valid = crypto.timingSafeEqual(Buffer.from(expected, "hex"), Buffer.from(received, "hex"));
  return { valid, status: valid ? 200 : 401, error: valid ? null : "Signature mismatch" };
}
