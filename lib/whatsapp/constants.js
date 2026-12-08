import { toIsraelDialDigits } from "../residents.js";

export const CONVERSATION_STATUS = Object.freeze({
  OPEN: "open",
  CLOSED: "closed",
});

export const MESSAGE_DIRECTION = Object.freeze({
  INBOUND: "inbound",
  OUTBOUND: "outbound",
});

export const MESSAGE_STATUS = Object.freeze({
  PENDING: "pending",
  SENT: "sent",
  DELIVERED: "delivered",
  READ: "read",
  FAILED: "failed",
});

export const MESSAGE_TYPES = Object.freeze({
  TEXT: "text",
  IMAGE: "image",
  AUDIO: "audio",
  VIDEO: "video",
  DOCUMENT: "document",
  STICKER: "sticker",
  LOCATION: "location",
  CONTACTS: "contacts",
  INTERACTIVE: "interactive",
  BUTTON: "button",
  REACTION: "reaction",
  TEMPLATE: "template",
  UNSUPPORTED: "unsupported",
});

export const CONVERSATION_ACTIONS = Object.freeze({
  ASSIGN: "assign",
  UNASSIGN: "unassign",
  CLOSE: "close",
  REOPEN: "reopen",
  PIN: "pin",
  UNPIN: "unpin",
});

export const GREEN_EYES_PROVIDERS = Object.freeze({
  TWILIO: "twilio",
  META: "meta",
});

export const WHATSAPP_PROVIDER_SETTINGS_DOC = Object.freeze({
  collection: "systemSettings",
  id: "whatsappProvider",
});

/** WhatsApp E.164 digits without "+" (972…), the same key residents use. */
export function normalizeWhatsAppPhone(phone) {
  return toIsraelDialDigits(String(phone || "").replace(/^whatsapp:/i, ""));
}

export function conversationIdForPhone(phone) {
  const normalized = normalizeWhatsAppPhone(phone);
  return normalized ? `wa_${normalized}` : "";
}

export function residentIdForPhone(phone) {
  const normalized = normalizeWhatsAppPhone(phone);
  return normalized ? `resident_${normalized}` : "";
}

/** 972501234567 → 050-123-4567 for display; other numbers pass through. */
export function formatWhatsAppPhone(phone) {
  const digits = normalizeWhatsAppPhone(phone);
  if (digits.startsWith("972") && digits.length === 12) {
    const local = `0${digits.slice(3)}`;
    return `${local.slice(0, 3)}-${local.slice(3, 6)}-${local.slice(6)}`;
  }
  return digits || String(phone || "");
}
