"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { addDoc, collection, serverTimestamp, Timestamp } from "firebase/firestore";
import { ClipboardPlus, MapPin, MessageSquare, Phone, User, X } from "lucide-react";
import { db } from "@/firebase";
import { useAuth } from "@/app/context/AuthContext";
import { useData } from "@/app/context/DataContext";
import { useToast } from "@/components/ui/use-toast";
import { ToastAction } from "@/components/ui/toast";
import { createTask } from "@/lib/createTask";
import { notifyUsersInDepartment } from "@/lib/notifications";
import {
  DEFAULT_TASK_CATEGORIES,
  displayResidentStatus,
  getFieldValue,
  residentName,
  residentStatus,
} from "@/lib/residents";
import { MESSAGE_DIRECTION, formatWhatsAppPhone } from "@/lib/whatsapp/constants";
import { formatTime, residentStatusDotClass } from "@/components/v2/format";
import { isMediaPlaceholder } from "@/components/v2/inbox/MediaAttachment";

const EVENT_STATUSES = ["מחכה", "בטיפול", "טופל"];
const EVENT_PRIORITIES = ["דחוף", "רגיל", "נמוך"];
const RECENT_MESSAGES_LIMIT = 5;

function toDateTimeLocalValue(date) {
  const d = date instanceof Date && !Number.isNaN(date.getTime()) ? date : new Date();
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function messageSummaryText(message) {
  if (!message) return "";
  const body = String(message.body || "").trim();
  if (body && !(message.mediaRef && isMediaPlaceholder(body))) return body;
  if (message.templateName) return `תבנית: ${message.templateName}`;
  if (message.mediaFilename) return `קובץ: ${message.mediaFilename}`;
  if (body) return body;
  return "";
}

function buildInitialDescription(conversation, messages) {
  const list = Array.isArray(messages) ? messages : [];
  const inbound = list
    .filter((m) => m.direction === MESSAGE_DIRECTION.INBOUND)
    .map(messageSummaryText)
    .filter(Boolean);

  if (inbound.length) {
    const recent = inbound.slice(-2);
    const joined = recent.join("\n");
    return joined.length <= 320 ? joined : inbound[inbound.length - 1];
  }

  const latest = list.map(messageSummaryText).filter(Boolean).slice(-1)[0];
  if (latest) return latest;

  return String(conversation?.lastMessagePreview || "").trim();
}

function contactDisplayName(conversation, resident) {
  if (resident) return residentName(resident);
  if (conversation?.displayName && conversation.displayName !== conversation.customerPhone) {
    return conversation.displayName;
  }
  if (conversation?.profileName) return conversation.profileName;
  return formatWhatsAppPhone(conversation?.customerPhone);
}

/**
 * Modal for creating an event log entry (`eventLogs`) directly from a WhatsApp conversation.
 * Pre-populates resident/contact metadata and recent message context while matching the
 * exact Firestore schema used by `EventLogWorkspace`, `StatusWorkspace`, and `WidgetSitrepDashboard`.
 */
export default function CreateEventLogModal({
  open,
  onClose,
  conversation,
  resident,
  messages = [],
  onCreated,
}) {
  const { currentUser } = useAuth();
  const { currentUserData, taskCategories } = useData();
  const { toast } = useToast();

  const alias = currentUserData?.alias || currentUser?.email || "";
  const userDepartment = currentUserData?.department || "";
  const categories = taskCategories?.length ? taskCategories : DEFAULT_TASK_CATEGORIES;

  const [description, setDescription] = useState("");
  const [department, setDepartment] = useState("");
  const [priority, setPriority] = useState("רגיל");
  const [status, setStatus] = useState("מחכה");
  const [reporter, setReporter] = useState("");
  const [recipient, setRecipient] = useState("");
  const [eventTime, setEventTime] = useState("");
  const [timestampEdited, setTimestampEdited] = useState(false);
  const [link, setLink] = useState("");
  const [includeConversationRef, setIncludeConversationRef] = useState(true);
  const [createDeptTask, setCreateDeptTask] = useState(true);
  const [saving, setSaving] = useState(false);

  // Keep latest props in a ref so opening initializes once per conversation without
  // overwriting the user's draft if new messages arrive in realtime.
  const latestContextRef = useRef({ conversation, resident, messages, alias });
  latestContextRef.current = { conversation, resident, messages, alias };

  const conversationId = conversation?.id || "";

  useEffect(() => {
    if (!open || !conversationId) return;
    const ctx = latestContextRef.current;
    setDescription(buildInitialDescription(ctx.conversation, ctx.messages));
    setDepartment("");
    setPriority("רגיל");
    setStatus("מחכה");
    setReporter(contactDisplayName(ctx.conversation, ctx.resident) || ctx.alias);
    setRecipient(ctx.alias);
    setEventTime(toDateTimeLocalValue(new Date()));
    setTimestampEdited(false);
    setLink("");
    setIncludeConversationRef(true);
    setCreateDeptTask(true);
  }, [open, conversationId]);

  useEffect(() => {
    if (!open) return undefined;
    const onKeyDown = (event) => {
      if (event.key === "Escape" && !saving) onClose?.();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, saving, onClose]);

  const recentMessages = useMemo(() => {
    return (Array.isArray(messages) ? messages : [])
      .map((msg) => ({
        id: msg.id,
        direction: msg.direction,
        timestamp: msg.timestamp,
        text: messageSummaryText(msg),
      }))
      .filter((msg) => msg.text)
      .slice(-RECENT_MESSAGES_LIMIT);
  }, [messages]);

  if (!open || !conversation) return null;

  const displayName = contactDisplayName(conversation, resident);
  const rawPhone = (resident && getFieldValue(resident, "טלפון")) || conversation.customerPhone || "";
  const formattedPhone = formatWhatsAppPhone(rawPhone);
  const neighborhood = resident ? getFieldValue(resident, "שכונה") : "";
  const houseNumber = resident ? getFieldValue(resident, "מספר בית") : "";
  const address = [neighborhood, houseNumber ? `בית ${houseNumber}` : ""].filter(Boolean).join(", ");
  const resStatus = resident ? residentStatus(resident) : "";

  const appendMessageText = (text) => {
    setDescription((prev) => {
      const trimmed = prev.trim();
      if (!trimmed) return text;
      if (trimmed.includes(text)) return prev;
      return `${trimmed}\n${text}`;
    });
  };

  const handleSubmit = async (event) => {
    event.preventDefault();
    if (!currentUser) {
      toast({ title: "יש להתחבר כדי לרשום אירוע", variant: "destructive" });
      return;
    }
    const cleanDescription = description.trim();
    if (!cleanDescription || saving) return;

    setSaving(true);
    try {
      const normalizedStatus = EVENT_STATUSES.includes(status) ? status : "מחכה";
      const normalizedPriority = EVENT_PRIORITIES.includes(priority) ? priority : "רגיל";
      const cleanLink = link.trim();

      const residentFields = resident
        ? {
            residentId: resident.id,
            residentName: residentName(resident),
            residentPhone: getFieldValue(resident, "טלפון") || conversation.customerPhone || "",
            residentNeighborhood: neighborhood || "",
            ...(address ? { residentAddress: address } : {}),
            residentStatus: resStatus === "ללא סטטוס" ? "" : resStatus,
          }
        : {
            ...(displayName ? { contactName: displayName } : {}),
            ...(formattedPhone ? { contactPhone: formattedPhone } : {}),
          };

      const parsedEventDate = timestampEdited && eventTime ? new Date(eventTime) : null;
      const createdAtValue =
        parsedEventDate && !Number.isNaN(parsedEventDate.getTime())
          ? Timestamp.fromDate(parsedEventDate)
          : serverTimestamp();

      const payload = {
        reporter: reporter.trim() || alias,
        recipient: recipient.trim() || alias,
        description: cleanDescription,
        department: department || "",
        priority: normalizedPriority,
        status: normalizedStatus,
        link: cleanLink,
        ...residentFields,
        ...(includeConversationRef && conversation.id
          ? {
              conversationId: conversation.id,
              source: "whatsapp",
            }
          : {}),
        createdBy: currentUser.uid,
        createdByAlias: alias,
        createdAt: createdAtValue,
        updatedAt: serverTimestamp(),
        lastUpdater: alias,
        history: [],
      };

      const docRef = await addDoc(collection(db, "eventLogs"), payload);

      if (department) {
        const followUps = [
          notifyUsersInDepartment(department, {
            message: `אירוע חדש ביומן: ${cleanDescription}`,
            type: "event",
            subType: "newevent",
            link: `/events?open=${docRef.id}`,
          }),
        ];

        if (createDeptTask) {
          followUps.push(
            createTask({
              currentUser,
              alias,
              department: userDepartment,
              fallbackCategories: categories,
              taskData: {
                title: cleanDescription,
                subtitle: cleanLink ? `קישור: ${cleanLink}` : "",
                priority: normalizedPriority,
                category: department,
                department,
                status: normalizedStatus,
                dueDate: new Date(),
                eventId: docRef.id,
                eventStatus: normalizedStatus,
                link: cleanLink,
                ...(resident && {
                  residentId: resident.id,
                  residentName: residentFields.residentName || "",
                  residentPhone: residentFields.residentPhone || "",
                  residentNeighborhood: residentFields.residentNeighborhood || "",
                  residentStatus: residentFields.residentStatus || "",
                }),
              },
            })
          );
        }

        await Promise.allSettled(followUps);
      }

      toast({
        title: "האירוע נוסף ליומן האירועים",
        description: department ? `שויך למחלקת ${department}` : "נשמר ומוצג כעת ביומן האירועים",
        action: (
          <ToastAction altText="צפה ביומן אירועים" asChild>
            <Link href={`/events?open=${encodeURIComponent(docRef.id)}`}>צפה ביומן</Link>
          </ToastAction>
        ),
      });

      onCreated?.(docRef.id);
      onClose?.();
    } catch (error) {
      toast({
        title: "שגיאה ברישום אירוע ביומן",
        description: error?.message || "נסו שוב",
        variant: "destructive",
      });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-3 sm:p-4"
      onClick={() => !saving && onClose?.()}
      role="dialog"
      aria-modal="true"
      aria-labelledby="create-event-log-title"
    >
      <form
        className="max-h-[90dvh] w-full max-w-xl overflow-auto rounded-2xl bg-white p-4 text-[var(--v2-ink,#1a2e52)] shadow-xl sm:p-5"
        dir="rtl"
        onClick={(e) => e.stopPropagation()}
        onSubmit={handleSubmit}
      >
        <div className="mb-3 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <ClipboardPlus className="h-5 w-5 text-[var(--v2-accent,#1b3a78)]" aria-hidden="true" />
            <h3 id="create-event-log-title" className="text-base font-bold">
              הוספה ליומן אירועים
            </h3>
          </div>
          <button
            type="button"
            className="grid h-8 w-8 place-items-center rounded-lg text-[var(--v2-muted,#5f7384)] hover:bg-[var(--v2-bg,#eaf3f6)]"
            aria-label="סגירה"
            disabled={saving}
            onClick={onClose}
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="mb-3 rounded-xl border border-[var(--v2-line,#d2e4ea)] bg-[var(--v2-bg,#eaf3f6)] p-3 text-xs">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
            <span className="inline-flex items-center gap-1.5 font-semibold text-sm text-[var(--v2-ink,#1a2e52)]">
              <User className="h-3.5 w-3.5 text-[var(--v2-accent,#1b3a78)]" aria-hidden="true" />
              {displayName}
            </span>
            {formattedPhone && (
              <span className="inline-flex items-center gap-1 text-[var(--v2-muted,#5f7384)]" dir="ltr">
                <Phone className="h-3 w-3" aria-hidden="true" />
                {formattedPhone}
              </span>
            )}
            {address && (
              <span className="inline-flex items-center gap-1 text-[var(--v2-muted,#5f7384)]">
                <MapPin className="h-3 w-3" aria-hidden="true" />
                {address}
              </span>
            )}
            {resident && (
              <span className="v2-pill inline-flex items-center gap-1 bg-white">
                <i className={`v2-dot ${residentStatusDotClass(resStatus)}`} />
                {displayResidentStatus(resStatus)}
              </span>
            )}
          </div>
        </div>

        {recentMessages.length > 0 && (
          <div className="mb-3 rounded-xl border border-[var(--v2-line,#d2e4ea)] bg-[#f8fbfd] p-2.5">
            <div className="mb-1.5 flex items-center gap-1.5 text-[11px] font-semibold text-[var(--v2-muted,#5f7384)]">
              <MessageSquare className="h-3.5 w-3.5" aria-hidden="true" />
              הודעות אחרונות מהשיחה (לחיצה להוספה לתיאור)
            </div>
            <div className="max-h-28 space-y-1 overflow-auto">
              {recentMessages.map((msg) => {
                const isOutbound = msg.direction === MESSAGE_DIRECTION.OUTBOUND;
                return (
                  <div
                    key={msg.id}
                    className="flex items-start justify-between gap-2 rounded-lg bg-white px-2 py-1.5 text-xs border border-[var(--v2-line,#d2e4ea)]/60"
                  >
                    <div className="min-w-0 flex-1">
                      <span className="font-semibold text-[var(--v2-accent,#1b3a78)]">
                        {isOutbound ? "צוות" : displayName}
                      </span>
                      {msg.timestamp && (
                        <span className="mx-1.5 text-[10px] text-[var(--v2-muted,#5f7384)]">
                          {formatTime(msg.timestamp)}
                        </span>
                      )}
                      <span className="break-words text-[var(--v2-ink,#1a2e52)]">{msg.text}</span>
                    </div>
                    <button
                      type="button"
                      className="shrink-0 rounded px-1.5 py-0.5 text-[11px] font-medium text-[var(--v2-accent,#1b3a78)] hover:bg-[var(--v2-accent-soft,#d8f0f4)]"
                      onClick={() => appendMessageText(msg.text)}
                    >
                      + הוסף
                    </button>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <label className="block sm:col-span-2">
            <span className="v2-label">תיאור האירוע *</span>
            <textarea
              className="v2-textarea"
              rows={3}
              required
              autoFocus
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="תארו את האירוע שדווח בשיחה…"
            />
          </label>

          <label className="block">
            <span className="v2-label">מחלקה / קטגוריה</span>
            <select
              className="v2-select"
              value={department}
              onChange={(e) => setDepartment(e.target.value)}
            >
              <option value="">ללא מחלקה</option>
              {categories.map((cat) => (
                <option key={cat} value={cat}>
                  {cat}
                </option>
              ))}
            </select>
          </label>

          <label className="block">
            <span className="v2-label">עדיפות / חומרה</span>
            <select
              className="v2-select"
              value={priority}
              onChange={(e) => setPriority(e.target.value)}
            >
              {EVENT_PRIORITIES.map((item) => (
                <option key={item} value={item}>
                  {item}
                </option>
              ))}
            </select>
          </label>

          <label className="block">
            <span className="v2-label">סטטוס</span>
            <select
              className="v2-select"
              value={status}
              onChange={(e) => setStatus(e.target.value)}
            >
              {EVENT_STATUSES.map((item) => (
                <option key={item} value={item}>
                  {item}
                </option>
              ))}
            </select>
          </label>

          <label className="block">
            <span className="v2-label">מועד האירוע</span>
            <input
              type="datetime-local"
              className="v2-search w-full min-w-0"
              dir="ltr"
              value={eventTime}
              onChange={(e) => {
                setEventTime(e.target.value);
                setTimestampEdited(true);
              }}
            />
          </label>

          <label className="block">
            <span className="v2-label">מדווח</span>
            <input
              className="v2-search w-full min-w-0"
              value={reporter}
              onChange={(e) => setReporter(e.target.value)}
              placeholder="שם המדווח"
            />
          </label>

          <label className="block">
            <span className="v2-label">מקבל הדיווח (נמען)</span>
            <input
              className="v2-search w-full min-w-0"
              value={recipient}
              onChange={(e) => setRecipient(e.target.value)}
              placeholder="שם מקבל הדיווח"
            />
          </label>

          <label className="block sm:col-span-2">
            <span className="v2-label">קישור חיצוני (אופציונלי)</span>
            <input
              className="v2-search w-full min-w-0"
              dir="ltr"
              value={link}
              onChange={(e) => setLink(e.target.value)}
              placeholder="https://..."
            />
          </label>
        </div>

        <div className="mt-3 flex flex-col items-start gap-2 border-t border-[var(--v2-line,#d2e4ea)] pt-3">
          <label className="v2-toggle">
            <input
              type="checkbox"
              checked={includeConversationRef}
              onChange={(e) => setIncludeConversationRef(e.target.checked)}
            />
            <span>קשר את האירוע לשיחת הוואטסאפ</span>
          </label>

          {department && (
            <label className="v2-toggle">
              <input
                type="checkbox"
                checked={createDeptTask}
                onChange={(e) => setCreateDeptTask(e.target.checked)}
              />
              <span>צור גם משימה אוטומטית למחלקת {department}</span>
            </label>
          )}
        </div>

        <div className="mt-4 flex items-center justify-start gap-2">
          <button
            type="submit"
            className="v2-btn v2-btn-primary"
            disabled={saving || !description.trim()}
          >
            {saving ? "שומר…" : "שמור ביומן אירועים"}
          </button>
          <button type="button" className="v2-btn" disabled={saving} onClick={onClose}>
            ביטול
          </button>
        </div>
      </form>
    </div>
  );
}
