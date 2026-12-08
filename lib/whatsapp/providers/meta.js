import { getAdminDb } from "@/lib/firebaseAdmin";
import { MESSAGE_TYPES, WHATSAPP_PROVIDER_SETTINGS_DOC } from "@/lib/whatsapp/constants";
import {
  getWhatsAppConfig,
  graphRequest,
  requireSendConfig,
  templatesAccountId,
  withMessagingAccount,
} from "@/lib/whatsapp/graph";
import { verifyWebhookSignature } from "@/lib/whatsapp/signature";
import {
  buildTemplatePayload,
  isComposerSupportedTemplate,
  templateBodyComponents,
  toComposerTemplate,
} from "@/lib/whatsapp/templates";
import { MEDIA_PLACEHOLDERS } from "@/lib/whatsapp/providers/contract";
import { extractLocationFromMetaMessage, formatLocationPreview } from "@/lib/whatsapp/location";

export const META_PROVIDER_ID = "meta";

// ── Inbound parsing (Meta webhook → provider-neutral events) ────────────────

function messageText(message) {
  const type = message?.type;
  if (type === MESSAGE_TYPES.TEXT) return String(message.text?.body || "").trim();
  if (type === MESSAGE_TYPES.BUTTON) return String(message.button?.text || message.button?.payload || "").trim();
  if (type === MESSAGE_TYPES.INTERACTIVE) {
    const reply = message.interactive?.button_reply || message.interactive?.list_reply;
    return String(reply?.title || reply?.id || "").trim();
  }
  if (type === MESSAGE_TYPES.IMAGE) return String(message.image?.caption || MEDIA_PLACEHOLDERS.image).trim();
  if (type === MESSAGE_TYPES.AUDIO || type === "ptt" || type === "voice") return MEDIA_PLACEHOLDERS.audio;
  if (type === MESSAGE_TYPES.VIDEO) return String(message.video?.caption || MEDIA_PLACEHOLDERS.video).trim();
  if (type === MESSAGE_TYPES.DOCUMENT) return String(message.document?.filename || MEDIA_PLACEHOLDERS.document).trim();
  if (type === MESSAGE_TYPES.STICKER) return MEDIA_PLACEHOLDERS.sticker;
  if (type === MESSAGE_TYPES.LOCATION) {
    return formatLocationPreview(extractLocationFromMetaMessage(message), message.location);
  }
  if (type === MESSAGE_TYPES.REACTION) return String(message.reaction?.emoji || "[תגובה]").trim();
  return `[${type || "הודעה"}]`;
}

function defaultMimeForType(type) {
  if (type === MESSAGE_TYPES.IMAGE) return "image/jpeg";
  if (type === MESSAGE_TYPES.STICKER) return "image/webp";
  if (type === MESSAGE_TYPES.AUDIO) return "audio/ogg; codecs=opus";
  if (type === MESSAGE_TYPES.VIDEO) return "video/mp4";
  if (type === MESSAGE_TYPES.DOCUMENT) return "application/octet-stream";
  return null;
}

function messageMedia(message) {
  const type = message?.type === "ptt" || message?.type === "voice" ? MESSAGE_TYPES.AUDIO : message?.type;
  const source = message?.[type];
  if (!source?.id) return null;
  return { ref: source.id, mimeType: source.mime_type || defaultMimeForType(type), filename: source.filename || null };
}

function metaTime(value) {
  return value ? new Date(Number(value) * 1000) : new Date();
}

function statusErrors(entry) {
  return (Array.isArray(entry?.errors) ? entry.errors : [])
    .map((error) => ({
      code: error?.code ?? null,
      title: error?.title || error?.message || null,
      details: error?.error_data?.details || error?.details || null,
    }))
    .filter((error) => error.code || error.title || error.details);
}

/** Meta webhook payload → `InboundEvent[]` for this number only. */
export function parseMetaWebhook(payload, { phoneNumberId } = {}) {
  const events = [];
  let skipped = 0;
  for (const change of (payload?.entry || []).flatMap((entry) => entry?.changes || [])) {
    const value = change?.value || {};
    if ((change?.field && change.field !== "messages") ||
        (phoneNumberId && String(value?.metadata?.phone_number_id || "") !== phoneNumberId)) {
      skipped += 1;
      continue;
    }
    const names = new Map((value.contacts || []).map((c) => [String(c?.wa_id || ""), c?.profile?.name || null]));
    for (const message of value.messages || []) {
      if (!message?.id || !message?.from) continue;
      events.push({
        kind: "message",
        providerMessageId: message.id,
        from: message.from,
        timestamp: metaTime(message.timestamp),
        type: message.type === "ptt" || message.type === "voice" ? MESSAGE_TYPES.AUDIO : message.type || MESSAGE_TYPES.UNSUPPORTED,
        body: messageText(message),
        media: messageMedia(message),
        location: extractLocationFromMetaMessage(message),
        contactName: names.get(String(message.from)) || null,
        raw: message,
      });
    }
    for (const entry of value.statuses || []) {
      if (!entry?.id) continue;
      events.push({
        kind: "status",
        providerMessageId: entry.id,
        status: String(entry.status || "").toLowerCase(),
        timestamp: entry.timestamp ? metaTime(entry.timestamp) : null,
        errors: statusErrors(entry),
      });
    }
  }
  return { events, skipped };
}

// ── Provider ────────────────────────────────────────────────────────────────

function logSendFailure(action, config, error, to = null) {
  console.error(`WhatsApp ${action} failed:`, {
    message: error?.message || String(error),
    status: error?.status || null,
    code: error?.metaCode || null,
    subcode: error?.metaSubcode || null,
    details: error?.metaDetails || null,
    fbtraceId: error?.fbtraceId || null,
    phoneNumberId: config.phoneNumberId,
    messagingAccountId: config.messagingAccountId || null,
    to: to ? `…${String(to).slice(-4)}` : null,
  });
}

async function postMessage(config, body) {
  try {
    const data = await graphRequest(config, `${config.phoneNumberId}/messages`, {
      method: "POST",
      body: withMessagingAccount(config, body),
    });
    return data?.messages?.[0]?.id || null;
  } catch (error) {
    logSendFailure(body?.status === "read" ? "mark-as-read" : `${body?.type || "message"} send`, config, error, body?.to);
    throw error;
  }
}

function buildMediaContent({ mediaRef, mediaType, caption = "", filename = null, voice = false }) {
  const media = { id: mediaRef };
  if (caption && ["image", "video", "document"].includes(mediaType)) media.caption = caption;
  if (filename && mediaType === "document") media.filename = filename;
  if (voice && mediaType === "audio") media.voice = true;
  return { messaging_product: "whatsapp", type: mediaType, [mediaType]: media };
}

async function settingsTemplates() {
  const snap = await getAdminDb()
    .collection(WHATSAPP_PROVIDER_SETTINGS_DOC.collection)
    .doc(WHATSAPP_PROVIDER_SETTINGS_DOC.id)
    .get();
  const seen = new Set();
  const templates = [];
  for (const entry of Object.values((snap.exists && snap.data()?.metaTemplates) || {})) {
    const name = String(entry?.name || "").trim();
    const language = String(entry?.language || "he").trim() || "he";
    const id = `${name}:${language}`;
    if (!name || seen.has(id)) continue;
    seen.add(id);
    templates.push({ id, name, language, category: "", bodyText: "", headerText: "", paramCount: 0 });
  }
  return templates;
}

/** @type {import("./contract").InboxProvider} */
export const metaProvider = {
  id: META_PROVIDER_ID,
  label: "Meta Cloud API",

  ensureConfigured() {
    requireSendConfig();
  },

  async sendText({ to, text }) {
    const config = requireSendConfig();
    const providerMessageId = await postMessage(config, { messaging_product: "whatsapp", to, type: "text", text: { body: text } });
    return { providerMessageId };
  },

  async sendMedia({ to, file, mimeType, mediaType, caption, voice }) {
    const config = requireSendConfig();
    const form = new FormData();
    form.append("messaging_product", "whatsapp");
    form.append("type", mimeType);
    form.append("file", file, file.name || "attachment");
    let upload;
    try {
      upload = await graphRequest(config, `${config.phoneNumberId}/media`, { method: "POST", body: form });
    } catch (error) {
      logSendFailure("media upload", config, error, to);
      throw error;
    }
    if (!upload?.id) throw new Error("העלאת הקובץ ל-Meta נכשלה");
    const filename = mediaType === "document" ? file.name || null : null;
    const providerMessageId = await postMessage(config, {
      ...buildMediaContent({ mediaRef: upload.id, mediaType, caption, filename, voice }),
      to,
    });
    return { providerMessageId, mediaRef: upload.id, filename };
  },

  /**
   * Approved templates from WHATSAPP_MESSAGING_ACCOUNT_ID (else WHATSAPP_BUSINESS_ACCOUNT_ID);
   * with neither set, the green-eyes templates saved in systemSettings/whatsappProvider.
   */
  async listTemplates() {
    const config = requireSendConfig();
    const accountId = templatesAccountId(config);
    if (!accountId) return { source: "settings", templates: await settingsTemplates() };
    const templates = [];
    let path = `${accountId}/message_templates?status=APPROVED&fields=name,language,status,category,components&limit=100`;
    for (let page = 0; path && page < 5; page += 1) {
      const data = await graphRequest(config, path);
      for (const template of data?.data || []) {
        if (String(template.status || "").toUpperCase() !== "APPROVED" || !isComposerSupportedTemplate(template)) continue;
        const normalized = toComposerTemplate(template);
        templates.push({ id: `${normalized.name}:${normalized.language}`, ...normalized });
      }
      const next = data?.paging?.next;
      path = next ? next.replace(/^https:\/\/graph\.facebook\.com\/[^/]+\//, "") : null;
    }
    return { source: "meta", templates };
  },

  async sendTemplate({ to, template, params }) {
    const config = requireSendConfig();
    const providerMessageId = await postMessage(
      config,
      buildTemplatePayload({
        to,
        templateName: template.name,
        languageCode: template.language,
        components: templateBodyComponents(params),
      })
    );
    return { providerMessageId };
  },

  async fetchMedia({ mediaRef }) {
    if (!/^[A-Za-z0-9_-]{1,128}$/.test(String(mediaRef || ""))) throw Object.assign(new Error("Invalid media ref"), { status: 400 });
    const config = requireSendConfig();
    const meta = await graphRequest(config, mediaRef);
    if (!meta?.url) throw Object.assign(new Error("Media URL not found"), { status: 404 });
    const response = await fetch(meta.url, { headers: { Authorization: `Bearer ${config.token}` }, cache: "no-store" });
    if (!response.ok) throw Object.assign(new Error("Failed to download media"), { status: 502 });
    return {
      body: await response.arrayBuffer(),
      contentType: response.headers.get("content-type") || meta.mime_type || "application/octet-stream",
    };
  },

  async markRead({ providerMessageId }) {
    const config = requireSendConfig();
    await postMessage(config, { messaging_product: "whatsapp", status: "read", message_id: providerMessageId });
  },
};

/** Meta-only webhook entry: signature check + parse. The route then hands events to the shared ingest. */
export function readMetaWebhook(rawBody, signatureHeader) {
  const config = getWhatsAppConfig();
  const signature = verifyWebhookSignature(rawBody, signatureHeader, config.appSecret);
  if (!signature.valid) return { error: signature.error, status: signature.status };
  let payload;
  try {
    payload = rawBody ? JSON.parse(rawBody) : {};
  } catch {
    return { error: "Invalid JSON", status: 400 };
  }
  return parseMetaWebhook(payload, { phoneNumberId: config.phoneNumberId });
}
