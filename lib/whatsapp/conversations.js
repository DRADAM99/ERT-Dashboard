import { adminIncrement, adminServerTimestamp, getAdminDb } from "@/lib/firebaseAdmin";
import {
  CONVERSATION_ACTIONS,
  CONVERSATION_STATUS,
  MESSAGE_DIRECTION,
  MESSAGE_STATUS,
  MESSAGE_TYPES,
  WHATSAPP_PROVIDER_SETTINGS_DOC,
  conversationIdForPhone,
  normalizeWhatsAppPhone,
  residentIdForPhone,
} from "@/lib/whatsapp/constants";
import { graphRequest, requireSendConfig } from "@/lib/whatsapp/graph";
import { bumpUnreadForStaff, clearUnreadForStaff, markUnreadForStaff } from "@/lib/whatsapp/unread";
import {
  WINDOW_CLOSED_MESSAGE,
  WINDOW_OPEN_TEMPLATE_MESSAGE,
  serviceWindowState,
} from "@/lib/whatsapp/window";
import {
  buildTemplatePayload,
  isComposerSupportedTemplate,
  renderTemplateText,
  templateBodyComponents,
  toComposerTemplate,
} from "@/lib/whatsapp/templates";

const now = () => adminServerTimestamp();

// ── Message parsing ──────────────────────────────────────────────────────────

const MEDIA_PLACEHOLDERS = {
  image: "[תמונה]",
  video: "[וידאו]",
  audio: "[הודעה קולית]",
  document: "[מסמך]",
  sticker: "[סטיקר]",
};

function extractMessageText(message) {
  if (!message) return "";
  const type = message.type;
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
    const { latitude, longitude, name } = message.location || {};
    return [name, latitude && longitude ? `📍 ${latitude},${longitude}` : "[מיקום]"].filter(Boolean).join(" ");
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

function extractMediaInfo(message) {
  if (!message) return null;
  const type = message.type === "ptt" || message.type === "voice" ? MESSAGE_TYPES.AUDIO : message.type;
  const source = message[type];
  if (!source?.id) return null;
  return {
    mediaId: source.id,
    mimeType: source.mime_type || defaultMimeForType(type),
    filename: source.filename || null,
  };
}

function metaTimestamp(value) {
  return value ? new Date(Number(value) * 1000) : new Date();
}

async function writeConversationEvent(conversationId, type, payload = {}) {
  try {
    await getAdminDb().collection("conversationEvents").add({ conversationId, type, payload, createdAt: now() });
  } catch (error) {
    console.error("conversationEvents write failed:", error?.message || error);
  }
}

// ── Residents ────────────────────────────────────────────────────────────────

/** residents/resident_<972phone>, falling back to the normalizedPhone field. */
export async function findResidentByPhone(phone) {
  const normalized = normalizeWhatsAppPhone(phone);
  if (!normalized) return null;
  const db = getAdminDb();
  const direct = await db.collection("residents").doc(residentIdForPhone(normalized)).get();
  if (direct.exists) return { id: direct.id, ...direct.data() };
  const byField = await db.collection("residents").where("normalizedPhone", "==", normalized).limit(1).get();
  return byField.empty ? null : { id: byField.docs[0].id, ...byField.docs[0].data() };
}

function residentDisplayName(resident) {
  if (!resident) return null;
  const first = resident["*שם פרטי"] || resident["שם פרטי"] || "";
  const last = resident["*שם משפחה"] || resident["שם משפחה"] || "";
  return `${first} ${last}`.trim() || null;
}

// ── Conversations ────────────────────────────────────────────────────────────

export async function findOrCreateConversation({ phone, displayName = null }) {
  const normalized = normalizeWhatsAppPhone(phone);
  if (!normalized) return null;
  const db = getAdminDb();
  const id = conversationIdForPhone(normalized);
  const ref = db.collection("conversations").doc(id);
  const existing = await ref.get();
  const data = existing.exists ? existing.data() : null;

  let residentId = data?.residentId || null;
  let residentName = null;
  if (!residentId) {
    const resident = await findResidentByPhone(normalized);
    residentId = resident?.id || null;
    residentName = residentDisplayName(resident);
  }

  if (data) {
    const updates = {};
    if (residentId && !data.residentId) updates.residentId = residentId;
    if (!data.displayName || data.displayName === normalized) {
      const name = residentName || displayName;
      if (name) updates.displayName = name;
    }
    if (Object.keys(updates).length) {
      updates.updatedAt = now();
      await ref.set(updates, { merge: true });
    }
    return { id, ...data, ...updates };
  }

  const payload = {
    customerPhone: normalized,
    residentId,
    displayName: residentName || displayName || normalized,
    profileName: displayName || null,
    status: CONVERSATION_STATUS.OPEN,
    assignedTo: null,
    pinnedAt: null,
    lastMessageAt: null,
    lastInboundAt: null,
    lastMessagePreview: "",
    lastMessageDirection: null,
    createdAt: now(),
    updatedAt: now(),
  };
  await ref.set(payload);
  await writeConversationEvent(id, "conversation_created", { phone: normalized, residentId });
  return { id, ...payload };
}

/** Opens (or creates) the thread for a resident or a raw phone so staff can compose. */
export async function openConversation({ residentId = null, phone = null, userId = null }) {
  const db = getAdminDb();
  let targetPhone = phone;
  let resident = null;
  if (residentId) {
    const snap = await db.collection("residents").doc(String(residentId)).get();
    if (!snap.exists) return { error: "התושב לא נמצא", status: 404 };
    resident = { id: snap.id, ...snap.data() };
    targetPhone =
      resident.normalizedPhone || resident["*טלפון נייד"] || resident["טלפון נייד"] || resident["טלפון"] || "";
  }
  const normalized = normalizeWhatsAppPhone(targetPhone);
  if (!normalized || normalized.length < 11) return { error: "אין מספר טלפון תקין", status: 400 };

  const conversation = await findOrCreateConversation({ phone: normalized });
  if (!conversation?.id) return { error: "פתיחת השיחה נכשלה", status: 500 };

  const updates = { updatedAt: now() };
  if (resident && conversation.residentId !== resident.id) updates.residentId = resident.id;
  if (conversation.status === CONVERSATION_STATUS.CLOSED) updates.status = CONVERSATION_STATUS.OPEN;
  // The inbox orders by lastMessageAt; stamp a new empty thread so it shows up.
  if (!conversation.lastMessageAt) updates.lastMessageAt = now();
  await db.collection("conversations").doc(conversation.id).set(updates, { merge: true });
  await writeConversationEvent(conversation.id, "opened_from_dashboard", { userId, residentId: resident?.id || null });
  return { conversationId: conversation.id };
}

export async function persistInboundMessage({ message, contactName = null }) {
  const fromPhone = message?.from;
  if (!fromPhone || !message?.id) return null;

  const conversation = await findOrCreateConversation({ phone: fromPhone, displayName: contactName });
  if (!conversation?.id) return null;

  const db = getAdminDb();
  const messageRef = db.collection("messages").doc(message.id);
  if ((await messageRef.get()).exists) return { conversation, duplicate: true };

  const text = extractMessageText(message);
  const media = extractMediaInfo(message);
  const timestamp = metaTimestamp(message.timestamp);
  await messageRef.set({
    conversationId: conversation.id,
    waMessageId: message.id,
    direction: MESSAGE_DIRECTION.INBOUND,
    type: message.type || MESSAGE_TYPES.UNSUPPORTED,
    body: text,
    mediaId: media?.mediaId || null,
    mediaMimeType: media?.mimeType || null,
    mediaFilename: media?.filename || null,
    status: MESSAGE_STATUS.DELIVERED,
    senderPhone: normalizeWhatsAppPhone(fromPhone),
    senderStaffId: null,
    timestamp,
    source: "meta_webhook",
    raw: message,
    createdAt: now(),
  });

  const conversationUpdates = {
    lastMessageAt: timestamp,
    lastInboundAt: timestamp,
    lastMessagePreview: text || `[${message.type}]`,
    lastMessageDirection: MESSAGE_DIRECTION.INBOUND,
    status: CONVERSATION_STATUS.OPEN,
    updatedAt: now(),
  };
  if (contactName) conversationUpdates.profileName = contactName;
  await db.collection("conversations").doc(conversation.id).set(conversationUpdates, { merge: true });
  await bumpUnreadForStaff(db, { conversationId: conversation.id, increment: adminIncrement, now });
  return { conversation: { ...conversation, ...conversationUpdates }, messageId: messageRef.id };
}

async function persistOutboundMessage({
  conversationId,
  waMessageId,
  body,
  staffId = null,
  type = MESSAGE_TYPES.TEXT,
  mediaId = null,
  mediaMimeType = null,
  mediaFilename = null,
  templateName = null,
  templateLanguage = null,
}) {
  const db = getAdminDb();
  const messageRef = db.collection("messages").doc(waMessageId || `out_${conversationId}_${Date.now()}`);
  const timestamp = new Date();
  const payload = {
    conversationId,
    waMessageId: waMessageId || null,
    direction: MESSAGE_DIRECTION.OUTBOUND,
    type,
    body: body || "",
    mediaId,
    mediaMimeType,
    mediaFilename,
    templateName,
    templateLanguage,
    status: MESSAGE_STATUS.SENT,
    senderPhone: null,
    senderStaffId: staffId,
    timestamp,
    source: "dashboard_send",
    createdAt: now(),
  };
  await messageRef.set(payload, { merge: true });
  await db.collection("conversations").doc(conversationId).set(
    {
      lastMessageAt: timestamp,
      lastMessagePreview: body || `[${type}]`,
      lastMessageDirection: MESSAGE_DIRECTION.OUTBOUND,
      updatedAt: now(),
    },
    { merge: true }
  );
  return { id: messageRef.id, ...payload };
}

// ── Delivery statuses ───────────────────────────────────────────────────────

const STATUS_RANK = { pending: 0, sent: 1, failed: 2, delivered: 3, read: 4 };

/** A late "sent" must not overwrite delivered/read/failed. */
export function shouldApplyDeliveryStatus(current, next) {
  const from = String(current || "").toLowerCase();
  const to = String(next || "").toLowerCase();
  if (!to) return false;
  if (!from) return true;
  return (STATUS_RANK[to] ?? 0) >= (STATUS_RANK[from] ?? 0);
}

function mapWhatsAppStatus(status) {
  const normalized = String(status || "").toLowerCase();
  return Object.values(MESSAGE_STATUS).includes(normalized) ? normalized : MESSAGE_STATUS.PENDING;
}

function extractStatusErrors(statusEntry) {
  const errors = Array.isArray(statusEntry?.errors) ? statusEntry.errors : [];
  return errors
    .map((error) => ({
      code: error?.code ?? null,
      title: error?.title || error?.message || null,
      details: error?.error_data?.details || error?.details || null,
    }))
    .filter((error) => error.code || error.title || error.details);
}

export async function processStatusUpdate(statusEntry) {
  const waMessageId = statusEntry?.id;
  if (!waMessageId) return null;
  const db = getAdminDb();
  const doc = await db.collection("messages").doc(waMessageId).get();
  if (!doc.exists) return null;
  const current = doc.data()?.status;
  const next = mapWhatsAppStatus(statusEntry.status);
  const patch = { statusUpdatedAt: statusEntry.timestamp ? metaTimestamp(statusEntry.timestamp) : now() };
  if (shouldApplyDeliveryStatus(current, next) && next !== current) patch.status = next;
  const errors = extractStatusErrors(statusEntry);
  if (errors.length && next === MESSAGE_STATUS.FAILED) patch.statusErrors = errors;
  await doc.ref.set(patch, { merge: true });
  return { id: doc.id, status: patch.status || current };
}

// ── Read / unread ───────────────────────────────────────────────────────────

async function sendReadReceipt(db, conversationId) {
  try {
    const config = requireSendConfig();
    const snap = await db
      .collection("messages")
      .where("conversationId", "==", conversationId)
      .orderBy("timestamp", "desc")
      .limit(20)
      .get();
    const latestInbound = snap.docs
      .map((doc) => doc.data())
      .find((message) => message.direction === MESSAGE_DIRECTION.INBOUND && message.waMessageId);
    if (!latestInbound) return;
    const conversationRef = db.collection("conversations").doc(conversationId);
    const conversationSnap = await conversationRef.get();
    if (conversationSnap.data()?.lastReadReceiptId === latestInbound.waMessageId) return;
    await graphRequest(config, `${config.phoneNumberId}/messages`, {
      method: "POST",
      body: { messaging_product: "whatsapp", status: "read", message_id: latestInbound.waMessageId },
    });
    await conversationRef.set({ lastReadReceiptId: latestInbound.waMessageId }, { merge: true });
  } catch (error) {
    // A failed blue tick must never undo the staff read.
    console.error("WhatsApp read receipt failed:", error?.message || error);
  }
}

export async function markConversationRead({ conversationId, userId }) {
  if (!conversationId || !userId) return null;
  const db = getAdminDb();
  await clearUnreadForStaff(db, { conversationId, userId, now });
  await sendReadReceipt(db, conversationId);
  return { conversationId, userId };
}

export async function markConversationUnread({ conversationId, userId }) {
  if (!conversationId || !userId) return null;
  const written = await markUnreadForStaff(getAdminDb(), { conversationId, userId, now });
  return written ? { conversationId, userId, unreadCount: written.unreadCount, unreadSeq: written.unreadSeq } : null;
}

export async function performConversationAction({ conversationId, action, userId, userAlias = null, payload = {} }) {
  const db = getAdminDb();
  const ref = db.collection("conversations").doc(conversationId);
  const snap = await ref.get();
  if (!snap.exists) return { error: "Conversation not found", status: 404 };
  const updates = { updatedAt: now() };

  switch (action) {
    case CONVERSATION_ACTIONS.ASSIGN:
      updates.assignedTo = payload.assigneeId ? String(payload.assigneeId) : userId;
      updates.status = CONVERSATION_STATUS.OPEN;
      break;
    case CONVERSATION_ACTIONS.UNASSIGN:
      updates.assignedTo = null;
      break;
    case CONVERSATION_ACTIONS.CLOSE:
      updates.status = CONVERSATION_STATUS.CLOSED;
      break;
    case CONVERSATION_ACTIONS.REOPEN:
      updates.status = CONVERSATION_STATUS.OPEN;
      break;
    case CONVERSATION_ACTIONS.PIN:
      updates.pinnedAt = new Date();
      break;
    case CONVERSATION_ACTIONS.UNPIN:
      updates.pinnedAt = null;
      break;
    default:
      return { error: "Unsupported action", status: 400 };
  }

  await ref.set(updates, { merge: true });
  await writeConversationEvent(conversationId, action, {
    userId,
    userAlias,
    assignedTo: updates.assignedTo ?? null,
  });
  return { success: true };
}

// ── Sending ─────────────────────────────────────────────────────────────────

export async function loadConversationForSend(conversationId) {
  const snap = await getAdminDb().collection("conversations").doc(String(conversationId || "")).get();
  if (!snap.exists) {
    const error = new Error("Conversation not found");
    error.status = 404;
    throw error;
  }
  const conversation = { id: snap.id, ...snap.data() };
  if (conversation.status === CONVERSATION_STATUS.CLOSED) {
    const error = new Error("השיחה סגורה — פתחו אותה מחדש כדי לשלוח");
    error.status = 409;
    throw error;
  }
  return conversation;
}

function windowError(message) {
  const error = new Error(message);
  error.status = 409;
  error.code = "window_closed";
  return error;
}

/** Free-form text and media need an open 24-hour window. */
export function assertWindowOpen(conversation) {
  if (!serviceWindowState(conversation?.lastInboundAt).open) {
    throw windowError(`${WINDOW_CLOSED_MESSAGE} (code 131047)`);
  }
}

/** Templates from the composer are only for a closed window. */
export function assertWindowClosed(conversation) {
  if (serviceWindowState(conversation?.lastInboundAt).open) {
    const error = new Error(WINDOW_OPEN_TEMPLATE_MESSAGE);
    error.status = 409;
    error.code = "window_open";
    throw error;
  }
}

async function postMessage(config, body) {
  const data = await graphRequest(config, `${config.phoneNumberId}/messages`, { method: "POST", body });
  return data?.messages?.[0]?.id || null;
}

export async function sendTextMessage({ conversation, text, staffId }) {
  const config = requireSendConfig();
  assertWindowOpen(conversation);
  const waMessageId = await postMessage(config, {
    messaging_product: "whatsapp",
    to: conversation.customerPhone,
    type: "text",
    text: { body: text },
  });
  const message = await persistOutboundMessage({ conversationId: conversation.id, waMessageId, body: text, staffId });
  return { waMessageId, message };
}

export function buildMediaContent({ mediaId, mediaType, caption = "", filename = null, voice = false }) {
  const media = { id: mediaId };
  if (caption && ["image", "video", "document"].includes(mediaType)) media.caption = caption;
  if (filename && mediaType === "document") media.filename = filename;
  if (voice && mediaType === "audio") media.voice = true;
  return { messaging_product: "whatsapp", type: mediaType, [mediaType]: media };
}

export async function uploadAndSendMedia({ conversation, file, mimeType, mediaType, caption, voice, staffId }) {
  const config = requireSendConfig();
  assertWindowOpen(conversation);

  const uploadForm = new FormData();
  uploadForm.append("messaging_product", "whatsapp");
  uploadForm.append("type", mimeType);
  uploadForm.append("file", file, file.name || "attachment");
  const upload = await graphRequest(config, `${config.phoneNumberId}/media`, { method: "POST", body: uploadForm });
  if (!upload?.id) throw new Error("העלאת הקובץ ל-Meta נכשלה");

  const filename = mediaType === "document" ? file.name || null : null;
  const waMessageId = await postMessage(config, {
    ...buildMediaContent({ mediaId: upload.id, mediaType, caption, filename, voice }),
    to: conversation.customerPhone,
  });
  const message = await persistOutboundMessage({
    conversationId: conversation.id,
    waMessageId,
    body: caption || (mediaType === "document" ? filename : null) || MEDIA_PLACEHOLDERS[mediaType] || "",
    type: mediaType,
    mediaId: upload.id,
    mediaMimeType: mimeType,
    mediaFilename: filename,
    staffId,
  });
  return { waMessageId, message, mediaType };
}

// ── Templates ───────────────────────────────────────────────────────────────

async function readProviderSettings() {
  const snap = await getAdminDb()
    .collection(WHATSAPP_PROVIDER_SETTINGS_DOC.collection)
    .doc(WHATSAPP_PROVIDER_SETTINGS_DOC.id)
    .get();
  return snap.exists ? snap.data() || {} : {};
}

/**
 * Approved templates from the WhatsApp Business Account when
 * WHATSAPP_BUSINESS_ACCOUNT_ID is set; otherwise the green-eyes templates an
 * admin saved in systemSettings/whatsappProvider (sent without variables).
 */
export async function listApprovedTemplates() {
  const config = requireSendConfig();
  if (config.businessAccountId) {
    const templates = [];
    let path = `${config.businessAccountId}/message_templates?status=APPROVED&fields=name,language,status,category,components&limit=100`;
    for (let page = 0; path && page < 5; page += 1) {
      const data = await graphRequest(config, path);
      for (const template of data?.data || []) {
        if (String(template.status || "").toUpperCase() !== "APPROVED") continue;
        if (!isComposerSupportedTemplate(template)) continue;
        templates.push(toComposerTemplate(template));
      }
      const next = data?.paging?.next;
      path = next ? next.replace(/^https:\/\/graph\.facebook\.com\/[^/]+\//, "") : null;
    }
    return { source: "meta", templates };
  }

  const settings = await readProviderSettings();
  const seen = new Set();
  const templates = [];
  for (const entry of Object.values(settings.metaTemplates || {})) {
    const name = String(entry?.name || "").trim();
    if (!name) continue;
    const language = String(entry?.language || "he").trim() || "he";
    const key = `${name}:${language}`;
    if (seen.has(key)) continue;
    seen.add(key);
    templates.push({ name, language, category: "", bodyText: "", headerText: "", paramCount: 0 });
  }
  return { source: "settings", templates };
}

export async function sendTemplateMessage({ conversation, templateName, language, params = [], staffId }) {
  const config = requireSendConfig();
  assertWindowClosed(conversation);

  const { templates } = await listApprovedTemplates();
  const template = templates.find((item) => item.name === templateName && item.language === language);
  if (!template) {
    const error = new Error("התבנית לא נמצאה ברשימת התבניות המאושרות");
    error.status = 400;
    throw error;
  }
  const values = (params || []).map((value) => String(value ?? "").trim()).slice(0, template.paramCount);
  if (values.length < template.paramCount || values.some((value) => !value)) {
    const error = new Error("יש למלא את כל משתני התבנית");
    error.status = 400;
    throw error;
  }

  const waMessageId = await postMessage(
    config,
    buildTemplatePayload({
      to: conversation.customerPhone,
      templateName: template.name,
      languageCode: template.language,
      components: templateBodyComponents(values),
    })
  );
  const body = renderTemplateText(template, values) || `[תבנית: ${template.name}]`;
  const message = await persistOutboundMessage({
    conversationId: conversation.id,
    waMessageId,
    body,
    type: MESSAGE_TYPES.TEMPLATE,
    templateName: template.name,
    templateLanguage: template.language,
    staffId,
  });
  return { waMessageId, message };
}
