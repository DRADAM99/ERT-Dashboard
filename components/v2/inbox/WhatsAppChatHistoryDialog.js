"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { collection, doc, onSnapshot, orderBy, query, where } from "firebase/firestore";
import { ExternalLink, MapPin } from "lucide-react";
import { FaWhatsapp } from "react-icons/fa";
import { db } from "@/firebase";
import { useAuth } from "@/app/context/AuthContext";
import { useData } from "@/app/context/DataContext";
import { formatDateTime, toDate } from "@/components/v2/format";
import MediaAttachment, { isMediaPlaceholder } from "@/components/v2/inbox/MediaAttachment";
import {
  MESSAGE_DIRECTION,
  MESSAGE_STATUS,
  MESSAGE_TYPES,
  formatWhatsAppPhone,
} from "@/lib/whatsapp/constants";
import { friendlySendError } from "@/lib/whatsapp/window";

const STATUS_TICKS = {
  [MESSAGE_STATUS.PENDING]: "🕓",
  [MESSAGE_STATUS.SENT]: "✓",
  [MESSAGE_STATUS.DELIVERED]: "✓✓",
  [MESSAGE_STATUS.READ]: "✓✓",
  [MESSAGE_STATUS.FAILED]: "⚠",
};

function dayKey(date) {
  if (!date) return "";
  return `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`;
}

function dayLabel(date) {
  if (!date) return "";
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const target = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  const diffDays = Math.round((today.getTime() - target.getTime()) / 86_400_000);
  if (diffDays === 0) return "היום";
  if (diffDays === 1) return "אתמול";
  return date.toLocaleDateString("he-IL", { day: "numeric", month: "long", year: "numeric" });
}

function extractLocation(message) {
  const rawLoc = message?.raw?.location;
  if (rawLoc && rawLoc.latitude != null && rawLoc.longitude != null) {
    const latitude = Number(rawLoc.latitude);
    const longitude = Number(rawLoc.longitude);
    if (Number.isFinite(latitude) && Number.isFinite(longitude)) {
      return {
        latitude,
        longitude,
        name: rawLoc.name || "",
        address: rawLoc.address || "",
      };
    }
  }
  if (message?.type === MESSAGE_TYPES.LOCATION && typeof message.body === "string") {
    const match = message.body.match(/(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)/);
    if (match) {
      const latitude = Number(match[1]);
      const longitude = Number(match[2]);
      if (Number.isFinite(latitude) && Number.isFinite(longitude)) {
        return {
          latitude,
          longitude,
          name: message.body.replace(/📍.*$/, "").trim(),
          address: "",
        };
      }
    }
  }
  return null;
}

export default function WhatsAppChatHistoryDialog({
  open,
  onClose,
  conversationId,
  conversationTitle = "",
  conversationPhone = "",
}) {
  const { currentUser } = useAuth();
  const { users } = useData();
  const [conversation, setConversation] = useState(null);
  const [messages, setMessages] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const endRef = useRef(null);
  const didInitialScrollRef = useRef(false);

  const staffNameById = useMemo(() => {
    const map = new Map();
    (users || []).forEach((user) => {
      if (user?.id) map.set(user.id, user.alias || user.email || "");
    });
    return map;
  }, [users]);

  useEffect(() => {
    if (!open || !conversationId || !currentUser) {
      setConversation(null);
      setMessages([]);
      setLoading(false);
      setError("");
      didInitialScrollRef.current = false;
      return undefined;
    }

    setLoading(true);
    setError("");
    didInitialScrollRef.current = false;

    const unsubConv = onSnapshot(
      doc(db, "conversations", conversationId),
      (snap) => {
        setConversation(snap.exists() ? { id: snap.id, ...snap.data() } : null);
      },
      () => {
        setConversation(null);
      }
    );

    const messagesQuery = query(
      collection(db, "messages"),
      where("conversationId", "==", conversationId),
      orderBy("timestamp", "asc")
    );

    const unsubMessages = onSnapshot(
      messagesQuery,
      (snap) => {
        setMessages(snap.docs.map((entry) => ({ id: entry.id, ...entry.data() })));
        setLoading(false);
        setError("");
      },
      (err) => {
        setMessages([]);
        setLoading(false);
        setError(err?.message || "טעינת היסטוריית הצ׳אט נכשלה");
      }
    );

    return () => {
      unsubConv();
      unsubMessages();
    };
  }, [open, conversationId, currentUser]);

  useEffect(() => {
    if (!open || loading || messages.length === 0) return;
    const scroller = endRef.current?.closest(".v2-wa-history-scroll");
    if (!scroller) return;
    scroller.scrollTo({
      top: scroller.scrollHeight,
      behavior: didInitialScrollRef.current ? "smooth" : "auto",
    });
    didInitialScrollRef.current = true;
  }, [open, loading, messages.length]);

  useEffect(() => {
    if (!open) return undefined;
    const onKeyDown = (event) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        onClose?.();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  if (!open || !conversationId) return null;

  const phone = formatWhatsAppPhone(conversation?.customerPhone || conversationPhone);
  const title =
    conversationTitle ||
    (conversation?.displayName && conversation.displayName !== conversation.customerPhone
      ? conversation.displayName
      : "") ||
    conversation?.profileName ||
    phone ||
    "שיחת וואטסאפ";

  return (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center bg-black/50 p-4"
      onClick={(event) => {
        event.stopPropagation();
        onClose?.();
      }}
    >
      <div
        className="flex h-[min(82dvh,680px)] w-full max-w-2xl flex-col overflow-hidden rounded-2xl bg-white text-[var(--v2-ink,#1a2e52)] shadow-2xl"
        dir="rtl"
        role="dialog"
        aria-modal="true"
        aria-labelledby="wa-chat-history-title"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-[var(--v2-line,#d2e4ea)] bg-white px-4 py-3">
          <div className="flex min-w-0 items-center gap-2.5">
            <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-emerald-600 text-white">
              <FaWhatsapp className="h-5 w-5" />
            </span>
            <div className="min-w-0">
              <h3 id="wa-chat-history-title" className="truncate text-base font-bold">
                {title}
              </h3>
              <p className="flex flex-wrap items-center gap-x-2 text-xs text-[var(--v2-muted,#5f7384)]">
                {phone && <span dir="ltr">{phone}</span>}
                {!loading && !error && <span>· {messages.length} הודעות</span>}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <Link
              href={`/whatsapp?open=${encodeURIComponent(conversationId)}`}
              className="v2-btn v2-btn-sm v2-btn-wa"
              onClick={onClose}
            >
              <ExternalLink className="h-3.5 w-3.5" />
              <span>פתח בשיחת וואטסאפ</span>
            </Link>
            <button
              type="button"
              className="v2-btn v2-btn-sm"
              aria-label="סגירה"
              onClick={onClose}
            >
              ✕
            </button>
          </div>
        </div>

        <div className="v2-wa-canvas v2-wa-history-scroll min-h-0 flex-1 overflow-auto p-4">
          {loading && (
            <div className="py-12 text-center text-sm text-[var(--v2-muted,#5f7384)]">
              טוען היסטוריית שיחה…
            </div>
          )}

          {!loading && error && (
            <div className="rounded-xl border border-red-200 bg-red-50 p-4 text-center text-sm text-red-700">
              {error}
            </div>
          )}

          {!loading && !error && messages.length === 0 && (
            <div className="py-12 text-center text-sm text-[var(--v2-muted,#5f7384)]">
              אין הודעות בשיחה זו עדיין.
            </div>
          )}

          {!loading && !error && messages.length > 0 && (
            <div className="space-y-2.5">
              {messages.map((message, index) => {
                const outbound = message.direction === MESSAGE_DIRECTION.OUTBOUND;
                const time = toDate(message.timestamp);
                const prevTime = index > 0 ? toDate(messages[index - 1]?.timestamp) : null;
                const showDayDivider = Boolean(time && dayKey(time) !== dayKey(prevTime));
                const failed = message.status === MESSAGE_STATUS.FAILED;
                const location = extractLocation(message);
                const staffSender = outbound && message.senderStaffId ? staffNameById.get(message.senderStaffId) : "";
                const senderLabel = outbound ? (staffSender ? `צוות · ${staffSender}` : "צוות") : title;
                const showBody =
                  Boolean(message.body) &&
                  !(message.mediaRef && isMediaPlaceholder(message.body)) &&
                  !location;

                return (
                  <div key={message.id}>
                    {showDayDivider && (
                      <div className="my-3 flex justify-center">
                        <span className="rounded-full bg-white/90 px-3 py-0.5 text-[11px] font-medium text-[var(--v2-muted,#5f7384)] shadow-sm">
                          {dayLabel(time)}
                        </span>
                      </div>
                    )}
                    <div className={`flex ${outbound ? "justify-start" : "justify-end"}`}>
                      <div className={`v2-wa-bubble ${outbound ? "out" : "in"}`}>
                        <div className="mb-1 text-[10.5px] font-semibold text-[var(--v2-muted,#5f7384)]">
                          {senderLabel}
                        </div>

                        {message.templateName && (
                          <div className="mb-1 text-[10px] font-semibold text-[var(--v2-accent,#1b3a78)]">
                            תבנית · {message.templateName}
                          </div>
                        )}

                        {message.mediaRef && (
                          <MediaAttachment
                            messageId={message.id}
                            mimeType={message.mediaMimeType || ""}
                            filename={message.mediaFilename || ""}
                            messageType={message.type}
                            greenBubble={!outbound}
                          />
                        )}

                        {location && (
                          <a
                            href={`https://www.google.com/maps?q=${encodeURIComponent(`${location.latitude},${location.longitude}`)}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="mb-1 flex items-center gap-2 rounded-lg border border-[var(--v2-line,#d2e4ea)] bg-white/80 px-3 py-2 text-xs text-[var(--v2-accent,#1b3a78)] hover:bg-white"
                          >
                            <MapPin className="h-4 w-4 shrink-0 text-red-600" />
                            <div className="min-w-0">
                              <div className="truncate font-semibold">
                                {location.name || "מיקום משותף"}
                              </div>
                              {location.address && (
                                <div className="truncate text-[11px] text-[var(--v2-muted,#5f7384)]">
                                  {location.address}
                                </div>
                              )}
                              <div className="text-[10.5px] text-[var(--v2-muted,#5f7384)]" dir="ltr">
                                {Number.isFinite(location.latitude) && Number.isFinite(location.longitude)
                                  ? `${location.latitude.toFixed(5)}, ${location.longitude.toFixed(5)}`
                                  : "פתח במפה"}
                              </div>
                            </div>
                          </a>
                        )}

                        {showBody && (
                          <div className="whitespace-pre-wrap break-words">{message.body}</div>
                        )}

                        <div
                          className={`mt-1 flex items-center gap-1 text-[10px] ${
                            failed ? "text-red-600" : "text-[var(--v2-muted,#5f7384)]"
                          }`}
                          title={time ? formatDateTime(time) : undefined}
                        >
                          <span>
                            {time
                              ? time.toLocaleTimeString("he-IL", { hour: "2-digit", minute: "2-digit" })
                              : ""}
                          </span>
                          {outbound && (
                            <span
                              className={
                                message.status === MESSAGE_STATUS.READ
                                  ? "text-[var(--v2-cyan,#4eb8c6)]"
                                  : ""
                              }
                              title={message.status}
                            >
                              {STATUS_TICKS[message.status] || ""}
                            </span>
                          )}
                          {failed && (
                            <span
                              title={(message.statusErrors || [])
                                .map((e) => `${e.code || ""} ${e.title || ""}`)
                                .join(" · ")}
                            >
                              {friendlySendError(
                                (message.statusErrors || [])
                                  .map((e) => `${e.code} ${e.title}`)
                                  .join(" ")
                              ) || "לא נמסרה"}
                            </span>
                          )}
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })}
              <div ref={endRef} />
            </div>
          )}
        </div>

        <div className="flex shrink-0 items-center justify-between gap-2 border-t border-[var(--v2-line,#d2e4ea)] bg-white px-4 py-2.5">
          <span className="text-xs text-[var(--v2-muted,#5f7384)]">
            תצוגת קריאה בלבד · להשבת הודעה פתחו את השיחה בוואטסאפ
          </span>
          <button type="button" className="v2-btn v2-btn-sm" onClick={onClose}>
            סגור
          </button>
        </div>
      </div>
    </div>
  );
}
