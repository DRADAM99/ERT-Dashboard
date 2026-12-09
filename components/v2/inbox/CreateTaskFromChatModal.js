"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { arrayUnion, doc, updateDoc } from "firebase/firestore";
import { FaWhatsapp } from "react-icons/fa";
import { db } from "@/firebase";
import { useAuth } from "@/app/context/AuthContext";
import { useData } from "@/app/context/DataContext";
import { useToast } from "@/components/ui/use-toast";
import { createTask } from "@/lib/createTask";
import { createUserNotification } from "@/lib/notifications";
import {
  DEFAULT_TASK_CATEGORIES,
  displayResidentStatus,
  getFieldValue,
  residentName,
  residentStatus,
} from "@/lib/residents";
import { MESSAGE_DIRECTION, formatWhatsAppPhone } from "@/lib/whatsapp/constants";
import ModalFrame from "@/components/v2/ModalFrame";

const TASK_PRIORITIES = ["דחוף", "רגיל", "נמוך"];
const TASK_STATUSES = ["מחכה", "בטיפול", "טופל"];

function defaultDue() {
  const now = new Date();
  return {
    date: now.toLocaleDateString("en-CA"),
    time: now.toTimeString().slice(0, 5),
  };
}

function truncateText(text, maxLength = 160) {
  const normalized = String(text || "").replace(/\s+/g, " ").trim();
  if (!normalized) return "";
  return normalized.length > maxLength ? `${normalized.slice(0, maxLength - 1)}…` : normalized;
}

function buildInitialSubtitle({ conversation, resident, conversationTitle, messages }) {
  const lines = [];
  const phone = formatWhatsAppPhone(conversation?.customerPhone || (resident ? getFieldValue(resident, "טלפון") : ""));
  const contactParts = [conversationTitle || (resident ? residentName(resident) : ""), phone].filter(Boolean);
  if (contactParts.length) {
    lines.push(`${resident ? "תושב" : "איש קשר"}: ${contactParts.join(" · ")}`);
  }

  if (resident) {
    const neighborhood = getFieldValue(resident, "שכונה");
    const house = getFieldValue(resident, "מספר בית");
    const address = [neighborhood, house].filter(Boolean).join(" ");
    const status = residentStatus(resident);
    const residentMeta = [
      address ? `כתובת: ${address}` : "",
      status && status !== "ללא סטטוס" ? `סטטוס: ${displayResidentStatus(status)}` : "",
    ].filter(Boolean);
    if (residentMeta.length) lines.push(residentMeta.join(" · "));
  }

  const recentMessages = (Array.isArray(messages) ? messages : [])
    .filter((msg) => truncateText(msg?.body || msg?.mediaFilename || msg?.templateName))
    .slice(-3);

  if (recentMessages.length > 0) {
    lines.push("הודעות אחרונות מהשיחה:");
    recentMessages.forEach((msg) => {
      const sender = msg.direction === MESSAGE_DIRECTION.OUTBOUND ? "צוות" : "תושב";
      const snippet = truncateText(msg.body || msg.mediaFilename || (msg.templateName ? `תבנית: ${msg.templateName}` : ""));
      if (snippet) lines.push(`• ${sender}: ${snippet}`);
    });
  } else if (conversation?.lastMessagePreview) {
    const snippet = truncateText(conversation.lastMessagePreview);
    if (snippet) lines.push(`הודעה אחרונה: ${snippet}`);
  }

  return lines.join("\n");
}

export default function CreateTaskFromChatModal({
  open,
  onClose,
  conversation,
  resident = null,
  conversationTitle = "",
  messages = [],
  onCreated,
}) {
  const { currentUser } = useAuth();
  const { currentUserData, taskCategories, users } = useData();
  const { toast } = useToast();

  const alias = currentUserData?.alias || currentUser?.email || "";
  const userDepartment = currentUserData?.department || "";
  const departments = useMemo(
    () => (taskCategories?.length ? taskCategories : DEFAULT_TASK_CATEGORIES),
    [taskCategories]
  );

  const staffUsers = useMemo(() => {
    const map = new Map((users || []).filter((user) => user.id).map((user) => [user.id, user]));
    if (currentUser?.uid && !map.has(currentUser.uid)) {
      map.set(currentUser.uid, {
        id: currentUser.uid,
        email: currentUser.email || "",
        alias,
        department: userDepartment,
      });
    }
    return [...map.values()].sort((a, b) => {
      if (a.id === currentUser?.uid) return -1;
      if (b.id === currentUser?.uid) return 1;
      return (a.alias || a.email || "").localeCompare(b.alias || b.email || "", "he");
    });
  }, [users, currentUser?.uid, currentUser?.email, alias, userDepartment]);

  const [form, setForm] = useState({
    title: "",
    subtitle: "",
    department: "",
    priority: "רגיל",
    status: "מחכה",
    assigneeId: "",
    date: "",
    time: "",
    link: "",
  });
  const [saving, setSaving] = useState(false);

  const displayTitle =
    conversationTitle ||
    (resident ? residentName(resident) : "") ||
    conversation?.displayName ||
    formatWhatsAppPhone(conversation?.customerPhone);

  const formattedPhone = formatWhatsAppPhone(conversation?.customerPhone);
  const conversationId = conversation?.id || "";
  const initContextRef = useRef({
    conversation,
    resident,
    displayTitle,
    messages,
    departments,
    userDepartment,
  });
  initContextRef.current = {
    conversation,
    resident,
    displayTitle,
    messages,
    departments,
    userDepartment,
  };

  useEffect(() => {
    if (!open || !conversationId) return;
    const ctx = initContextRef.current;
    const due = defaultDue();
    const initialDepartment =
      ctx.userDepartment && ctx.departments.includes(ctx.userDepartment)
        ? ctx.userDepartment
        : ctx.departments[0] || "";
    setForm({
      title: ctx.displayTitle ? `פנייה מוואטסאפ - ${ctx.displayTitle}` : "פנייה מוואטסאפ",
      subtitle: buildInitialSubtitle({
        conversation: ctx.conversation,
        resident: ctx.resident,
        conversationTitle: ctx.displayTitle,
        messages: ctx.messages,
      }),
      department: initialDepartment,
      priority: "רגיל",
      status: "מחכה",
      assigneeId: "",
      date: due.date,
      time: due.time,
      link: "",
    });
  }, [open, conversationId]);

  if (!open || !conversation) return null;

  const handleSubmit = async (event) => {
    event.preventDefault();
    if (!currentUser || !form.title.trim() || !form.department || saving) return;

    setSaving(true);
    try {
      const selectedAssignee = form.assigneeId
        ? staffUsers.find((user) => user.id === form.assigneeId) || null
        : null;
      const assigneeLabel = selectedAssignee ? selectedAssignee.alias || selectedAssignee.email : "";
      const dueDate = form.date ? new Date(`${form.date}T${form.time || "09:00"}`) : null;

      const residentFields = resident
        ? {
            residentId: resident.id,
            residentName: residentName(resident),
            residentPhone: getFieldValue(resident, "טלפון") || formattedPhone,
            residentNeighborhood: getFieldValue(resident, "שכונה") || "",
            residentStatus:
              residentStatus(resident) === "ללא סטטוס" ? "" : residentStatus(resident),
          }
        : {};

      const taskId = await createTask({
        currentUser,
        alias,
        department: userDepartment,
        fallbackCategories: departments,
        taskData: {
          title: form.title.trim(),
          subtitle: form.subtitle.trim(),
          priority: form.priority,
          category: form.department,
          department: form.department,
          assignTo: assigneeLabel || form.department,
          assigneeId: selectedAssignee?.id || "",
          status: form.status,
          dueDate,
          link: form.link.trim(),
          conversationId: conversation.id,
          conversationPhone: conversation.customerPhone || "",
          conversationTitle: displayTitle || "",
          ...residentFields,
        },
      });

      if (taskId && resident?.id) {
        await updateDoc(doc(db, "residents", resident.id), {
          assignedTasks: arrayUnion({
            taskId,
            title: form.title.trim(),
            category: form.department,
            assignedAt: new Date(),
            assignedBy: alias,
          }),
          updatedAt: new Date(),
        }).catch(() => {});
      }

      if (
        taskId &&
        selectedAssignee &&
        selectedAssignee.id !== currentUser.uid &&
        selectedAssignee.department !== form.department
      ) {
        await createUserNotification(selectedAssignee.id, {
          message: `משימה חדשה מוואטסאפ הוקצתה לך: ${form.title.trim()}`,
          type: "task",
          subType: "created",
          link: `/tasks?open=${taskId}`,
        }).catch(() => {});
      }

      toast({
        title: "משימה נוצרה בהצלחה",
        description: `נוספה למחלקת ${form.department}`,
        variant: "success",
      });
      onCreated?.(taskId);
      onClose?.();
    } catch (error) {
      toast({
        title: "שגיאה ביצירת משימה",
        description: error.message,
        variant: "destructive",
      });
    } finally {
      setSaving(false);
    }
  };

  return (
    <ModalFrame
      open={open && Boolean(conversation)}
      onClose={onClose}
      as="form"
      onSubmit={handleSubmit}
      size="md"
      busy={saving}
      title="יצירת משימה חדשה מהשיחה"
      titleId="create-task-from-chat-title"
      footer={
        <>
          <button
            type="submit"
            className="v2-btn v2-btn-primary flex-1 sm:flex-initial"
            disabled={saving || !form.title.trim() || !form.department}
          >
            {saving ? "יוצר משימה…" : "צור משימה"}
          </button>
          <button type="button" className="v2-btn" disabled={saving} onClick={onClose}>
            ביטול
          </button>
        </>
      }
    >
      <div className="mb-3 flex flex-wrap items-center gap-x-2 gap-y-1 rounded-xl border border-emerald-200 bg-emerald-50/70 px-3 py-2 text-xs text-emerald-950">
        <FaWhatsapp className="h-4 w-4 shrink-0 text-emerald-600" aria-hidden="true" />
        <span className="shrink-0 font-semibold">שיחה מקושרת:</span>
        <span className="min-w-0 break-words font-medium">{displayTitle}</span>
        {formattedPhone && (
          <span className="shrink-0 text-emerald-800/80" dir="ltr">
            {formattedPhone}
          </span>
        )}
      </div>

      <div className="v2-fields">
        <label className="span-2">
          <span className="v2-label">כותרת *</span>
          <input
            className="v2-search w-full min-w-0"
            value={form.title}
            onChange={(event) => setForm((prev) => ({ ...prev, title: event.target.value }))}
            placeholder="תיאור קצר של המשימה"
            required
          />
        </label>

        <label className="span-2">
          <span className="v2-label">פירוט</span>
          <textarea
            className="v2-textarea"
            rows={4}
            value={form.subtitle}
            onChange={(event) => setForm((prev) => ({ ...prev, subtitle: event.target.value }))}
            placeholder="פרטים נוספים והקשר מהשיחה…"
          />
        </label>

        <label>
          <span className="v2-label">מחלקה *</span>
          <select
            className="v2-select"
            value={form.department}
            onChange={(event) => setForm((prev) => ({ ...prev, department: event.target.value }))}
            required
          >
            {departments.map((dept) => (
              <option key={dept} value={dept}>
                {dept}
              </option>
            ))}
          </select>
        </label>

        <label>
          <span className="v2-label">עדיפות</span>
          <select
            className="v2-select"
            value={form.priority}
            onChange={(event) => setForm((prev) => ({ ...prev, priority: event.target.value }))}
          >
            {TASK_PRIORITIES.map((priority) => (
              <option key={priority} value={priority}>
                {priority}
              </option>
            ))}
          </select>
        </label>

        <label>
          <span className="v2-label">סטטוס</span>
          <select
            className="v2-select"
            value={form.status}
            onChange={(event) => setForm((prev) => ({ ...prev, status: event.target.value }))}
          >
            {TASK_STATUSES.map((status) => (
              <option key={status} value={status}>
                {status}
              </option>
            ))}
          </select>
        </label>

        <label>
          <span className="v2-label">שיוך לאחראי</span>
          <select
            className="v2-select"
            value={form.assigneeId}
            onChange={(event) => setForm((prev) => ({ ...prev, assigneeId: event.target.value }))}
          >
            <option value="">כל המחלקה</option>
            {staffUsers.map((user) => {
              const label = user.alias || user.email;
              const suffix = user.department ? ` (${user.department})` : "";
              const prefix = user.id === currentUser?.uid ? "אני · " : "";
              return (
                <option key={user.id} value={user.id}>
                  {`${prefix}${label}${suffix}`}
                </option>
              );
            })}
          </select>
        </label>

        <label>
          <span className="v2-label">תאריך יעד</span>
          <input
            className="v2-search w-full min-w-0"
            type="date"
            value={form.date}
            onChange={(event) => setForm((prev) => ({ ...prev, date: event.target.value }))}
          />
        </label>

        <label>
          <span className="v2-label">שעת יעד</span>
          <input
            className="v2-search w-full min-w-0"
            type="time"
            value={form.time}
            onChange={(event) => setForm((prev) => ({ ...prev, time: event.target.value }))}
          />
        </label>

        <label className="span-2">
          <span className="v2-label">קישור (אופציונלי)</span>
          <input
            className="v2-search w-full min-w-0"
            value={form.link}
            onChange={(event) => setForm((prev) => ({ ...prev, link: event.target.value }))}
            placeholder="https://..."
            dir="ltr"
          />
        </label>
      </div>
    </ModalFrame>
  );
}
