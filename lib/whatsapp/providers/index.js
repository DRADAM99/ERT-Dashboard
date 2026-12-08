import process from "node:process";
import { META_PROVIDER_ID, metaProvider } from "@/lib/whatsapp/providers/meta";
import { TWILIO_PROVIDER_ID, twilioProvider } from "@/lib/whatsapp/providers/twilio";

const PROVIDERS = {
  [META_PROVIDER_ID]: metaProvider,
  [TWILIO_PROVIDER_ID]: twilioProvider,
};

/**
 * Which provider sends from the inbox: WHATSAPP_INBOX_PROVIDER = "meta" (default) | "twilio".
 * Independent of the green-eyes provider switch in systemSettings/whatsappProvider.
 */
export function getInboxProvider(env = process.env) {
  const id = String(env.WHATSAPP_INBOX_PROVIDER || META_PROVIDER_ID).trim().toLowerCase();
  return PROVIDERS[id] || metaProvider;
}

/** The provider that created a stored message (its mediaRef only resolves there). */
export function getProviderById(id) {
  return PROVIDERS[String(id || "").toLowerCase()] || null;
}
