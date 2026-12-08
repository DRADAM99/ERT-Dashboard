import { MESSAGE_DIRECTION, MESSAGE_STATUS, MESSAGE_TYPES } from "./constants.js";
import { MEDIA_PLACEHOLDERS } from "./providers/contract.js";

export const RESPONDER_TEAM_LABEL = "צוות חירום";
export const RESPONDER_INTRO_WINDOW_MS = 24 * 60 * 60 * 1000;

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const ANY_TEAM_PREFIX_RE = /^[\s*_~]*[^\n*]{1,80}\(\s*צוות חירום\s*\)\s*:?\s*[*_~]*(?=$|[\s\n])/u;
const CAPTION_MEDIA_TYPES = new Set([
  MESSAGE_TYPES.IMAGE,
  MESSAGE_TYPES.VIDEO,
  MESSAGE_TYPES.DOCUMENT,
]);
const PLACEHOLDER_BODIES = new Set(Object.values(MEDIA_PLACEHOLDERS));

function cleanName(value) {
  const text = String(value || "").replace(/\s+/g, " ").trim();
  if (!text || EMAIL_RE.test(text)) return "";
  return text;
}

function hasMultipleWords(value) {
  return value.split(" ").filter(Boolean).length >= 2;
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function toMillis(value) {
  if (!value) return null;
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value.getTime();
  if (typeof value?.toDate === "function") return toMillis(value.toDate());
  if (typeof value?.toMillis === "function") return value.toMillis();
  if (typeof value?.seconds === "number") return value.seconds * 1000;
  if (typeof value?._seconds === "number") return value._seconds * 1000;
  const parsed = new Date(value).getTime();
  return Number.isNaN(parsed) ? null : parsed;
}

function combinedFirstLast(userData) {
  if (!userData || typeof userData !== "object") return "";
  const first = cleanName(
    userData.firstName || userData.first_name || userData["שם פרטי"] || userData["*שם פרטי"]
  );
  const last = cleanName(
    userData.lastName || userData.last_name || userData["שם משפחה"] || userData["*שם משפחה"]
  );
  return first && last ? `${first} ${last}` : "";
}

/**
 * Resolves the staff member's full name (first + last) for resident-facing WhatsApp messages.
 * Prefers Firestore `users/{uid}` full/Hebrew profile names over Firebase Auth `displayName`,
 * and never falls back to a raw email address.
 */
export function resolveStaffFullName(userData = null, authUser = null) {
  const profileCandidates = [
    cleanName(userData?.fullName),
    combinedFirstLast(userData),
    cleanName(userData?.name),
    cleanName(userData?.displayName),
    cleanName(userData?.alias),
  ].filter(Boolean);

  const authCandidate = cleanName(authUser?.displayName || authUser?.name);

  const profileFull = profileCandidates.find(hasMultipleWords);
  if (profileFull) return profileFull;

  if (authCandidate && hasMultipleWords(authCandidate)) return authCandidate;

  const profileSingle =
    profileCandidates[0] ||
    cleanName(userData?.firstName || userData?.first_name || userData?.["שם פרטי"] || userData?.["*שם פרטי"]);
  if (profileSingle) return profileSingle;

  return authCandidate || "";
}

export function formatResponderPrefix(staffName) {
  const name = cleanName(staffName);
  if (!name) return "";
  return `*${name} (${RESPONDER_TEAM_LABEL}):*`;
}

/**
 * True when `text` already starts with an ERT responder header or the staff member's name,
 * preventing accidental double-prefixing.
 */
export function hasResponderPrefix(text, staffName) {
  const raw = String(text || "").trim();
  if (!raw) return false;
  if (ANY_TEAM_PREFIX_RE.test(raw)) return true;

  const name = cleanName(staffName);
  if (!name) return false;

  const stripped = raw.replace(/^[\s*_~]+/, "");
  const namePattern = escapeRegExp(name).replace(/\\ /g, "\\s+");
  const startsWithName = new RegExp(`^${namePattern}(?=$|[^\\p{L}\\p{N}])`, "iu");
  return startsWithName.test(stripped);
}

export function applyResponderPrefix(text, staffName) {
  const body = String(text || "").trim();
  if (!body) return "";
  const prefix = formatResponderPrefix(staffName);
  if (!prefix || hasResponderPrefix(body, staffName)) return body;
  return `${prefix}\n${body}`;
}

export function supportsMediaCaption(mediaType, voice = false) {
  if (voice) return false;
  return CAPTION_MEDIA_TYPES.has(String(mediaType || "").toLowerCase());
}

/**
 * Voice notes, uncaptioned media, templates, and failed deliveries do not introduce the
 * staff member to the resident, so they are skipped when checking the last responder reply.
 */
export function isQualifyingResponderMessage(message) {
  if (!message) return false;
  if (message.direction !== MESSAGE_DIRECTION.OUTBOUND) return false;
  if (!message.senderStaffId) return false;
  if (message.status === MESSAGE_STATUS.FAILED) return false;

  const type = String(message.type || MESSAGE_TYPES.TEXT).toLowerCase();
  if (type === MESSAGE_TYPES.TEXT) return true;
  if (type === MESSAGE_TYPES.AUDIO || type === "ptt" || type === "voice" || type === MESSAGE_TYPES.TEMPLATE) {
    return false;
  }
  if (CAPTION_MEDIA_TYPES.has(type)) {
    if (typeof message.hasCaption === "boolean") return message.hasCaption;
    const body = String(message.body || "").trim();
    if (!body || PLACEHOLDER_BODIES.has(body)) return false;
    if (type === MESSAGE_TYPES.DOCUMENT && message.mediaFilename && body === String(message.mediaFilename).trim()) {
      return false;
    }
    return true;
  }
  return false;
}

export function lastQualifyingResponder(conversation, messages = []) {
  const list = Array.isArray(messages) ? messages : [];
  const failedIds = new Set(
    list
      .filter((message) => message && message.status === MESSAGE_STATUS.FAILED)
      .flatMap((message) => [message.id, message.providerMessageId].filter(Boolean))
  );

  let best = null;
  if (
    conversation?.lastResponderStaffId &&
    (!conversation.lastResponderMessageId || !failedIds.has(conversation.lastResponderMessageId))
  ) {
    const atMs = toMillis(conversation.lastResponderAt);
    if (atMs !== null) {
      best = {
        staffId: String(conversation.lastResponderStaffId),
        staffName: cleanName(conversation.lastResponderName) || null,
        atMs,
        at: new Date(atMs),
      };
    }
  }

  for (const message of list) {
    if (conversation?.id && message?.conversationId && message.conversationId !== conversation.id) {
      continue;
    }
    if (!isQualifyingResponderMessage(message)) continue;
    const atMs = toMillis(message.timestamp ?? message.createdAt);
    if (atMs === null) continue;
    if (!best || atMs > best.atMs) {
      best = {
        staffId: String(message.senderStaffId),
        staffName: cleanName(message.senderStaffName) || null,
        atMs,
        at: new Date(atMs),
      };
    }
  }

  return best;
}

/**
 * Decides whether the next outbound message should automatically include the staff responder prefix:
 * - first qualifying outbound reply in the conversation
 * - different ERT staff member taking over from the previous outbound responder
 * - last qualifying outbound reply was more than 24 hours ago
 */
export function evaluateResponderIntro({
  conversation = null,
  messages = [],
  currentStaffId = null,
  staffName = "",
  now = Date.now(),
} = {}) {
  const resolvedName = cleanName(staffName);
  const last = lastQualifyingResponder(conversation, messages);

  if (!resolvedName) {
    return {
      available: false,
      shouldInclude: false,
      reason: "no_name",
      staffName: "",
      prefix: "",
      lastResponderStaffId: last?.staffId || null,
      lastResponderAt: last?.at || null,
    };
  }

  const prefix = formatResponderPrefix(resolvedName);
  if (!last) {
    return {
      available: true,
      shouldInclude: true,
      reason: "first_reply",
      staffName: resolvedName,
      prefix,
      lastResponderStaffId: null,
      lastResponderAt: null,
    };
  }

  if (currentStaffId && last.staffId !== String(currentStaffId)) {
    return {
      available: true,
      shouldInclude: true,
      reason: "handoff",
      staffName: resolvedName,
      prefix,
      lastResponderStaffId: last.staffId,
      lastResponderAt: last.at,
    };
  }

  if (now - last.atMs > RESPONDER_INTRO_WINDOW_MS) {
    return {
      available: true,
      shouldInclude: true,
      reason: "stale_reply",
      staffName: resolvedName,
      prefix,
      lastResponderStaffId: last.staffId,
      lastResponderAt: last.at,
    };
  }

  return {
    available: true,
    shouldInclude: false,
    reason: "recent_same_staff",
    staffName: resolvedName,
    prefix,
    lastResponderStaffId: last.staffId,
    lastResponderAt: last.at,
  };
}
