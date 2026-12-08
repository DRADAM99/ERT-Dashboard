import { providerNotImplemented } from "@/lib/whatsapp/providers/contract";

export const TWILIO_PROVIDER_ID = "twilio";

// Not built: would need Twilio Messages API sends (mediaUrl, Content SIDs) and inbound via handleTwilioWebhook.
/** @type {import("./contract").InboxProvider} */
export const twilioProvider = {
  id: TWILIO_PROVIDER_ID,
  label: "Twilio",
  ensureConfigured() {
    throw providerNotImplemented(TWILIO_PROVIDER_ID, "The inbox");
  },
  async sendText() {
    throw providerNotImplemented(TWILIO_PROVIDER_ID, "sendText");
  },
  async sendMedia() {
    throw providerNotImplemented(TWILIO_PROVIDER_ID, "sendMedia");
  },
  async listTemplates() {
    throw providerNotImplemented(TWILIO_PROVIDER_ID, "listTemplates");
  },
  async sendTemplate() {
    throw providerNotImplemented(TWILIO_PROVIDER_ID, "sendTemplate");
  },
  async fetchMedia() {
    throw providerNotImplemented(TWILIO_PROVIDER_ID, "fetchMedia");
  },
};
