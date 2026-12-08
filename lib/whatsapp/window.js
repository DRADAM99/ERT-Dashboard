/**
 * Meta's customer service window: free-form messages are allowed only within
 * 24 hours of the contact's last inbound message. Outside it, only approved
 * templates go through (Meta error 131047 otherwise).
 */
export const SERVICE_WINDOW_MS = 24 * 60 * 60 * 1000;

export const WINDOW_CLOSED_ERROR_CODE = 131047;

export const WINDOW_CLOSED_MESSAGE =
  "חלון 24 השעות סגור — אפשר לשלוח רק תבנית מאושרת עד שהתושב יכתוב שוב";

export const WINDOW_OPEN_TEMPLATE_MESSAGE =
  "חלון 24 השעות פתוח — שלחו הודעה רגילה. תבניות זמינות רק כשהחלון סגור";

function toMillis(value) {
  if (!value) return null;
  if (value instanceof Date) return value.getTime();
  if (typeof value?.toDate === "function") return value.toDate().getTime();
  if (typeof value?.toMillis === "function") return value.toMillis();
  if (typeof value?.seconds === "number") return value.seconds * 1000;
  if (typeof value?._seconds === "number") return value._seconds * 1000;
  const parsed = new Date(value).getTime();
  return Number.isNaN(parsed) ? null : parsed;
}

export function serviceWindowState(lastInboundAt, now = Date.now()) {
  const last = toMillis(lastInboundAt);
  if (!last) return { open: false, lastInboundAt: null, closesAt: null, remainingMs: 0 };
  const closesAt = last + SERVICE_WINDOW_MS;
  const remainingMs = Math.max(0, closesAt - now);
  return {
    open: remainingMs > 0,
    lastInboundAt: new Date(last),
    closesAt: new Date(closesAt),
    remainingMs,
  };
}

/** The newer of the conversation stamp and the newest inbound message in the thread. */
export function lastInboundAtFrom(conversation, messages = []) {
  let latest = toMillis(conversation?.lastInboundAt);
  for (const message of messages || []) {
    if (message?.direction !== "inbound") continue;
    const at = toMillis(message.timestamp);
    if (at && (!latest || at > latest)) latest = at;
  }
  return latest ? new Date(latest) : null;
}

export function formatWindowRemaining(ms) {
  const totalMinutes = Math.max(0, Math.floor(ms / 60000));
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (hours > 0) return `${hours}:${String(minutes).padStart(2, "0")} ש׳`;
  return `${minutes} דק׳`;
}

export function isWindowClosedError(message) {
  return /131047|window_closed|24 hour|re-?engagement/i.test(String(message || ""));
}

export function friendlySendError(message) {
  if (isWindowClosedError(message)) return WINDOW_CLOSED_MESSAGE;
  return message;
}
