import { adminIncrement, adminServerTimestamp, getAdminDb } from "@/lib/firebaseAdmin";
import {
  CONVERSATION_ACTIONS,
  CONVERSATION_STATUS,
  MESSAGE_DIRECTION,
  MESSAGE_STATUS,
  MESSAGE_TYPES,
  conversationIdForPhone,
  normalizeWhatsAppPhone,
  residentIdForPhone,
} from "@/lib/whatsapp/constants";
import { bumpUnreadForStaff, clearUnreadForStaff, markUnreadForStaff } from "@/lib/whatsapp/unread";
import { WINDOW_CLOSED_MESSAGE, WINDOW_OPEN_TEMPLATE_MESSAGE, serviceWindowState } from "@/lib/whatsapp/window";
import { renderTemplateText } from "@/lib/whatsapp/templates";
import {
  applyResponderPrefix,
  evaluateResponderIntro,
  supportsMediaCaption,
} from "@/lib/whatsapp/responder";
import { MEDIA_PLACEHOLDERS } from "@/lib/whatsapp/providers/contract";
import { getInboxProvider, getProviderById } from "@/lib/whatsapp/providers";

/**
 * Provider-neutral inbox model. Everything here works on InboundEvents and an
 * InboxProvider (lib/whatsapp/providers/contract.js); no Meta or Twilio calls.
 */

const now = () => adminServerTimestamp();

const FIRESTORE_ALREADY_EXISTS = 6;

/** True when this call created the doc, false when it already existed. */
async function createIfAbsent(ref, data) {
  try {
    await ref.create(data);
    return true;
  } catch (error) {
    if (error?.code === FIRESTORE_ALREADY_EXISTS) return false;
    throw error;
  }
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
  if (!(await createIfAbsent(ref, payload))) {
    const raced = await ref.get();
    return { id, ...raced.data() };
  }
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

// ── Inbound ─────────────────────────────────────────────────────────────────

async function persistInboundMessage(event, providerId) {
  const conversation = await findOrCreateConversation({ phone: event.from, displayName: event.contactName });
  if (!conversation?.id) return null;

  const db = getAdminDb();
  const messageRef = db.collection("messages").doc(event.providerMessageId);
  if ((await messageRef.get()).exists) return { conversation, duplicate: true };

  const timestamp = event.timestamp instanceof Date ? event.timestamp : new Date();
  // create() is atomic: when Meta delivers the same message twice at once (a retry,
  // or one copy per subscribed Messaging account), only one copy bumps unread.
  const created = await createIfAbsent(messageRef, {
    conversationId: conversation.id,
    provider: providerId,
    providerMessageId: event.providerMessageId,
    direction: MESSAGE_DIRECTION.INBOUND,
    type: event.type || MESSAGE_TYPES.UNSUPPORTED,
    body: event.body || "",
    mediaRef: event.media?.ref || null,
    mediaMimeType: event.media?.mimeType || null,
    mediaFilename: event.media?.filename || null,
    location: event.location || null,
    status: MESSAGE_STATUS.DELIVERED,
    senderPhone: normalizeWhatsAppPhone(event.from),
    senderStaffId: null,
    timestamp,
    source: "webhook",
    raw: event.raw || null,
    createdAt: now(),
  });
  if (!created) return { conversation, duplicate: true };

  const conversationUpdates = {
    lastMessageAt: timestamp,
    lastInboundAt: timestamp,
    lastMessagePreview: event.body || `[${event.type}]`,
    lastMessageDirection: MESSAGE_DIRECTION.INBOUND,
    status: CONVERSATION_STATUS.OPEN,
    updatedAt: now(),
  };
  if (event.contactName) conversationUpdates.profileName = event.contactName;
  await db.collection("conversations").doc(conversation.id).set(conversationUpdates, { merge: true });
  await bumpUnreadForStaff(db, { conversationId: conversation.id, increment: adminIncrement, now });
  return { conversation: { ...conversation, ...conversationUpdates }, messageId: messageRef.id };
}

const STATUS_RANK = { pending: 0, sent: 1, failed: 2, delivered: 3, read: 4 };

/** A late "sent" must not overwrite delivered/read/failed. */
export function shouldApplyDeliveryStatus(current, next) {
  const from = String(current || "").toLowerCase();
  const to = String(next || "").toLowerCase();
  if (!to) return false;
  if (!from) return true;
  return (STATUS_RANK[to] ?? 0) >= (STATUS_RANK[from] ?? 0);
}

async function processStatusEvent(event) {
  const doc = await getAdminDb().collection("messages").doc(event.providerMessageId).get();
  // Statuses for messages the inbox did not send (e.g. Twilio green-eyes blasts) are ignored.
  if (!doc.exists) return null;
  const current = doc.data()?.status;
  const next = Object.values(MESSAGE_STATUS).includes(event.status) ? event.status : MESSAGE_STATUS.PENDING;
  const patch = { statusUpdatedAt: event.timestamp || now() };
  if (shouldApplyDeliveryStatus(current, next) && next !== current) patch.status = next;
  if (event.errors?.length && next === MESSAGE_STATUS.FAILED) patch.statusErrors = event.errors;
  await doc.ref.set(patch, { merge: true });
  return { id: doc.id, status: patch.status || current };
}

/** Single entry point for every provider's webhook. Writes are idempotent by providerMessageId. */
export async function ingestInboundEvents(events, providerId) {
  const results = { messages: 0, statuses: 0, failed: 0 };
  for (const event of events || []) {
    try {
      if (event.kind === "message") {
        await persistInboundMessage(event, providerId);
        results.messages += 1;
      } else if (event.kind === "status") {
        await processStatusEvent(event);
        results.statuses += 1;
      }
    } catch (error) {
      results.failed += 1;
      console.error(`Inbox ${event.kind} ingest failed:`, event.providerMessageId, error?.message || error);
    }
  }
  return results;
}

// ── Read / unread ───────────────────────────────────────────────────────────

async function sendReadReceipt(db, conversationId) {
  try {
    const snap = await db
      .collection("messages")
      .where("conversationId", "==", conversationId)
      .orderBy("timestamp", "desc")
      .limit(20)
      .get();
    const latest = snap.docs
      .map((doc) => doc.data())
      .find((message) => message.direction === MESSAGE_DIRECTION.INBOUND && message.providerMessageId);
    const provider = getProviderById(latest?.provider);
    if (!latest || typeof provider?.markRead !== "function") return;
    const conversationRef = db.collection("conversations").doc(conversationId);
    if ((await conversationRef.get()).data()?.lastReadReceiptId === latest.providerMessageId) return;
    await provider.markRead({ providerMessageId: latest.providerMessageId });
    await conversationRef.set({ lastReadReceiptId: latest.providerMessageId }, { merge: true });
  } catch (error) {
    // A failed read receipt must never undo the staff read.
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

// ── Outbound ────────────────────────────────────────────────────────────────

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

/** Free-form text and media need an open 24-hour window (a WhatsApp rule, whichever provider). */
export function assertWindowOpen(conversation) {
  if (!serviceWindowState(conversation?.lastInboundAt).open) {
    const error = new Error(`${WINDOW_CLOSED_MESSAGE} (code 131047)`);
    error.status = 409;
    error.code = "window_closed";
    throw error;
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

async function loadRecentConversationMessages(conversationId, limit = 50) {
  const snap = await getAdminDb()
    .collection("messages")
    .where("conversationId", "==", conversationId)
    .orderBy("timestamp", "desc")
    .limit(limit)
    .get();
  return snap.docs.map((doc) => ({ id: doc.id, ...doc.data() }));
}

async function resolveShouldPrefix({ conversation, staffId, staffName, includeResponderName }) {
  if (!staffName) return false;
  if (typeof includeResponderName === "boolean") return includeResponderName;
  const needsHistory =
    !conversation?.lastResponderStaffId ||
    !conversation?.lastResponderAt ||
    Boolean(conversation?.lastResponderMessageId);
  const messages = needsHistory ? await loadRecentConversationMessages(conversation.id, 50) : [];
  return evaluateResponderIntro({
    conversation,
    messages,
    currentStaffId: staffId,
    staffName,
  }).shouldInclude;
}

async function persistOutboundMessage({
  conversationId,
  providerId,
  providerMessageId,
  body,
  staffId = null,
  staffName = null,
  responderPrefixApplied = false,
  hasCaption = null,
  countsAsResponderReply = false,
  type = MESSAGE_TYPES.TEXT,
  mediaRef = null,
  mediaMimeType = null,
  mediaFilename = null,
  templateId = null,
  templateName = null,
}) {
  const db = getAdminDb();
  const messageRef = db.collection("messages").doc(providerMessageId || `out_${conversationId}_${Date.now()}`);
  const timestamp = new Date();
  const payload = {
    conversationId,
    provider: providerId,
    providerMessageId: providerMessageId || null,
    direction: MESSAGE_DIRECTION.OUTBOUND,
    type,
    body: body || "",
    mediaRef,
    mediaMimeType,
    mediaFilename,
    templateId,
    templateName,
    status: MESSAGE_STATUS.SENT,
    senderPhone: null,
    senderStaffId: staffId,
    ...(staffName ? { senderStaffName: staffName } : {}),
    ...(responderPrefixApplied ? { responderPrefixApplied: true } : {}),
    ...(typeof hasCaption === "boolean" ? { hasCaption } : {}),
    timestamp,
    source: "dashboard_send",
    createdAt: now(),
  };
  await messageRef.set(payload, { merge: true });
  const conversationUpdates = {
    lastMessageAt: timestamp,
    lastMessagePreview: body || `[${type}]`,
    lastMessageDirection: MESSAGE_DIRECTION.OUTBOUND,
    updatedAt: now(),
  };
  if (countsAsResponderReply && staffId) {
    conversationUpdates.lastResponderStaffId = staffId;
    conversationUpdates.lastResponderName = staffName || null;
    conversationUpdates.lastResponderAt = timestamp;
    conversationUpdates.lastResponderMessageId = messageRef.id;
  }
  await db.collection("conversations").doc(conversationId).set(conversationUpdates, { merge: true });
  return { id: messageRef.id, ...payload };
}

export async function sendTextMessage({
  conversation,
  text,
  staffId,
  staffName = "",
  includeResponderName,
}) {
  const provider = getInboxProvider();
  provider.ensureConfigured();
  assertWindowOpen(conversation);

  const rawText = String(text || "").trim();
  const shouldPrefix = await resolveShouldPrefix({
    conversation,
    staffId,
    staffName,
    includeResponderName,
  });
  const finalText = shouldPrefix ? applyResponderPrefix(rawText, staffName) : rawText;
  if (finalText.length > 4096) {
    const error = new Error("ההודעה ארוכה מדי (עד 4096 תווים)");
    error.status = 400;
    throw error;
  }
  const responderPrefixApplied = finalText !== rawText;

  const { providerMessageId } = await provider.sendText({ to: conversation.customerPhone, text: finalText });
  const message = await persistOutboundMessage({
    conversationId: conversation.id,
    providerId: provider.id,
    providerMessageId,
    body: finalText,
    staffId,
    staffName,
    responderPrefixApplied,
    countsAsResponderReply: true,
  });
  return { providerMessageId, message };
}

export async function sendMediaMessage({
  conversation,
  file,
  mimeType,
  mediaType,
  caption,
  voice,
  staffId,
  staffName = "",
  includeResponderName,
}) {
  const provider = getInboxProvider();
  provider.ensureConfigured();
  assertWindowOpen(conversation);

  const rawCaption = voice ? "" : String(caption || "").trim();
  const canCaption = supportsMediaCaption(mediaType, voice);
  const hasCaption = canCaption && Boolean(rawCaption);
  let finalCaption = canCaption ? rawCaption : "";
  let responderPrefixApplied = false;

  if (hasCaption) {
    const shouldPrefix = await resolveShouldPrefix({
      conversation,
      staffId,
      staffName,
      includeResponderName,
    });
    if (shouldPrefix) {
      finalCaption = applyResponderPrefix(rawCaption, staffName);
      responderPrefixApplied = finalCaption !== rawCaption;
    }
  }

  const sent = await provider.sendMedia({
    to: conversation.customerPhone,
    file,
    mimeType,
    mediaType,
    caption: finalCaption,
    voice,
  });
  const message = await persistOutboundMessage({
    conversationId: conversation.id,
    providerId: provider.id,
    providerMessageId: sent.providerMessageId,
    body: finalCaption || sent.filename || MEDIA_PLACEHOLDERS[mediaType] || "",
    type: mediaType,
    mediaRef: sent.mediaRef,
    mediaMimeType: mimeType,
    mediaFilename: sent.filename,
    staffId,
    staffName,
    responderPrefixApplied,
    hasCaption,
    countsAsResponderReply: hasCaption,
  });
  return { providerMessageId: sent.providerMessageId, message, mediaType };
}

export async function listApprovedTemplates() {
  const provider = getInboxProvider();
  provider.ensureConfigured();
  return { provider: provider.id, ...(await provider.listTemplates()) };
}

export async function sendTemplateMessage({ conversation, templateId, params = [], staffId }) {
  const provider = getInboxProvider();
  provider.ensureConfigured();
  assertWindowClosed(conversation);

  const { templates } = await provider.listTemplates();
  const template = templates.find((item) => item.id === templateId);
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

  const { providerMessageId } = await provider.sendTemplate({ to: conversation.customerPhone, template, params: values });
  const message = await persistOutboundMessage({
    conversationId: conversation.id,
    providerId: provider.id,
    providerMessageId,
    body: renderTemplateText(template, values) || `[תבנית: ${template.name}]`,
    type: MESSAGE_TYPES.TEMPLATE,
    templateId: template.id,
    templateName: template.name,
    staffId,
  });
  return { providerMessageId, message };
}

/** Media bytes for a stored message, from the provider that holds them. */
export async function fetchMessageMedia(messageId) {
  const snap = await getAdminDb().collection("messages").doc(String(messageId || "")).get();
  const message = snap.exists ? snap.data() : null;
  if (!message?.mediaRef) throw Object.assign(new Error("Media not found"), { status: 404 });
  const provider = getProviderById(message.provider);
  if (!provider) throw Object.assign(new Error("Unknown provider for this message"), { status: 404 });
  return provider.fetchMedia({ mediaRef: message.mediaRef });
}
