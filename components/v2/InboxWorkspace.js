"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { collection, onSnapshot, orderBy, query, where } from "firebase/firestore";
import { ClipboardPlus } from "lucide-react";
import { db } from "@/firebase";
import { useAuth } from "@/app/context/AuthContext";
import { useData } from "@/app/context/DataContext";
import { useToast } from "@/components/ui/use-toast";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { relativeTime, residentStatusDotClass, toDate } from "@/components/v2/format";
import { displayResidentStatus, getFieldValue, residentName, residentStatus, toIsraelDialDigits } from "@/lib/residents";
import {
  CONVERSATION_ACTIONS,
  CONVERSATION_STATUS,
  MESSAGE_DIRECTION,
  MESSAGE_STATUS,
  formatWhatsAppPhone,
  residentIdForPhone,
} from "@/lib/whatsapp/constants";
import {
  formatWindowRemaining,
  friendlySendError,
  isWindowClosedError,
  lastInboundAtFrom,
  serviceWindowState,
} from "@/lib/whatsapp/window";
import {
  composerTextForSend,
  outgoingVoiceArrived,
  resizeWhatsAppComposer,
  shouldSendComposerMessage,
  voiceComposerControls,
} from "@/lib/whatsapp/composer";
import { evaluateResponderIntro, hasResponderPrefix, resolveStaffFullName } from "@/lib/whatsapp/responder";
import { authFetchForm, authFetchJson } from "@/lib/whatsapp/client";
import { extractMessageLocation } from "@/lib/whatsapp/location";
import MediaAttachment, { isMediaPlaceholder, VoiceNote } from "@/components/v2/inbox/MediaAttachment";
import LocationAttachment from "@/components/v2/inbox/LocationAttachment";
import PresetsMenu from "@/components/v2/inbox/PresetsMenu";
import EmojiButton from "@/components/v2/inbox/EmojiButton";
import ContactPanel from "@/components/v2/inbox/ContactPanel";
import VoiceNoteRecorder from "@/components/v2/inbox/VoiceNoteRecorder";
import TemplatePicker from "@/components/v2/inbox/TemplatePicker";
import ProviderSettings from "@/components/v2/inbox/ProviderSettings";
import ResponderPrefixToggle from "@/components/v2/inbox/ResponderPrefixToggle";
import CreateEventLogModal from "@/components/v2/inbox/CreateEventLogModal";
import CreateTaskFromChatModal from "@/components/v2/inbox/CreateTaskFromChatModal";

const FILTERS = [
  { id: "all", label: "הכל" },
  { id: "unread", label: "לא נקרא" },
  { id: "mine", label: "שלי" },
  { id: "pinned", label: "נעוץ" },
  { id: "closed", label: "סגור" },
];

const UNREAD_HOLD_MS = 500;

const STATUS_TICKS = {
  [MESSAGE_STATUS.PENDING]: "🕓",
  [MESSAGE_STATUS.SENT]: "✓",
  [MESSAGE_STATUS.DELIVERED]: "✓✓",
  [MESSAGE_STATUS.READ]: "✓✓",
  [MESSAGE_STATUS.FAILED]: "⚠",
};

function isPinned(conversation) {
  return Boolean(conversation?.pinnedAt);
}

function isMobile() {
  return typeof window !== "undefined" && window.matchMedia("(max-width: 767px)").matches;
}

function initials(name) {
  const text = String(name || "").trim();
  if (!text || /^\d/.test(text)) return "WA";
  return text
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0])
    .join("");
}

/** Avatar in the list; a long press marks the conversation unread. */
function ListAvatar({ label, onMarkUnread }) {
  const timerRef = useRef(null);
  const firedRef = useRef(false);
  const moveRef = useRef(null);

  const clearHold = (node) => {
    window.clearTimeout(timerRef.current);
    if (node && moveRef.current) node.removeEventListener("pointermove", moveRef.current);
    moveRef.current = null;
  };

  useEffect(() => () => window.clearTimeout(timerRef.current), []);

  return (
    <span
      className="v2-wa-avatar"
      style={{ touchAction: "none", WebkitTouchCallout: "none" }}
      title="לחיצה ארוכה לסימון כלא נקרא"
      onContextMenu={(event) => {
        event.preventDefault();
        event.stopPropagation();
      }}
      onPointerDown={(event) => {
        event.stopPropagation();
        if (event.pointerType === "touch") event.preventDefault();
        const node = event.currentTarget;
        firedRef.current = false;
        clearHold(node);
        const startX = event.clientX;
        const startY = event.clientY;
        try {
          node.setPointerCapture(event.pointerId);
        } catch {
          /* The pointer can already be gone if the press was cancelled. */
        }
        const onMove = (ev) => {
          if (Math.hypot(ev.clientX - startX, ev.clientY - startY) > 12) clearHold(node);
        };
        moveRef.current = onMove;
        node.addEventListener("pointermove", onMove);
        timerRef.current = window.setTimeout(() => {
          if (moveRef.current) node.removeEventListener("pointermove", moveRef.current);
          moveRef.current = null;
          firedRef.current = true;
          onMarkUnread();
        }, UNREAD_HOLD_MS);
      }}
      onPointerUp={(event) => clearHold(event.currentTarget)}
      onPointerCancel={(event) => clearHold(event.currentTarget)}
      onClick={(event) => {
        if (!firedRef.current) return;
        event.preventDefault();
        event.stopPropagation();
        firedRef.current = false;
      }}
    >
      {initials(label)}
    </span>
  );
}

function WindowBadge({ window: state }) {
  if (state.open) {
    const remaining = formatWindowRemaining(state.remainingMs);
    return (
      <span className="v2-wa-window v2-wa-window-open" title={`נסגר ב-${state.closesAt?.toLocaleString("he-IL")}`}>
        <i className="v2-dot v2-st-ok shrink-0" />
        <span className="truncate">
          <span className="hidden md:inline">חלון 24 ש׳ פתוח · נותרו {remaining}</span>
          <span className="md:hidden">חלון פתוח · {remaining}</span>
        </span>
      </span>
    );
  }
  return (
    <span
      className="v2-wa-window v2-wa-window-closed"
      title={state.lastInboundAt ? `הודעה אחרונה מהתושב: ${state.lastInboundAt.toLocaleString("he-IL")}` : "התושב עוד לא כתב"}
    >
      <i className="v2-dot v2-st-empty shrink-0" />
      <span className="truncate">
        <span className="hidden md:inline">חלון 24 ש׳ סגור · תבניות בלבד</span>
        <span className="md:hidden">חלון סגור · תבניות</span>
      </span>
    </span>
  );
}

export default function InboxWorkspace({ openConversationId = null, openResidentId = null }) {
  const { currentUser } = useAuth();
  const { currentUserData, residents, users } = useData();
  const { toast } = useToast();
  const alias = currentUserData?.alias || currentUser?.email || "";
  const staffFullName = useMemo(
    () => currentUserData?.fullName || resolveStaffFullName(currentUserData, currentUser),
    [currentUserData, currentUser]
  );
  const isAdmin = currentUserData?.role === "admin";

  const [filter, setFilter] = useState("all");
  const [search, setSearch] = useState("");
  const [conversations, setConversations] = useState([]);
  const [userStates, setUserStates] = useState({});
  const [selectedId, setSelectedId] = useState(openConversationId);
  const [messages, setMessages] = useState([]);
  const [composer, setComposer] = useState("");
  const [sending, setSending] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [panelOpen, setPanelOpen] = useState(true);
  const [recordingVoice, setRecordingVoice] = useState(false);
  const [pendingVoice, setPendingVoice] = useState(null);
  const [templateOpen, setTemplateOpen] = useState(false);
  const [providerOpen, setProviderOpen] = useState(false);
  const [eventLogOpen, setEventLogOpen] = useState(false);
  const [createTaskOpen, setCreateTaskOpen] = useState(false);
  const [newChatOpen, setNewChatOpen] = useState(false);
  const [newChatQuery, setNewChatQuery] = useState("");
  const [responderOverride, setResponderOverride] = useState({ key: "", value: null });
  const [clock, setClock] = useState(() => Date.now());
  const messagesEndRef = useRef(null);
  const fileInputRef = useRef(null);
  const composerRef = useRef(null);
  const readAbortRef = useRef(null);
  const manualUnreadRef = useRef(new Set());
  const openedResidentRef = useRef(null);

  useEffect(() => {
    const id = window.setInterval(() => setClock(Date.now()), 30_000);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    if (!currentUser) return undefined;
    const q = query(collection(db, "conversations"), orderBy("lastMessageAt", "desc"));
    return onSnapshot(
      q,
      (snap) => setConversations(snap.docs.map((d) => ({ id: d.id, ...d.data() }))),
      () => setConversations([])
    );
  }, [currentUser]);

  useEffect(() => {
    if (!currentUser) return undefined;
    const q = query(collection(db, "conversationUserStates"), where("userId", "==", currentUser.uid));
    return onSnapshot(
      q,
      (snap) => {
        const map = {};
        snap.docs.forEach((d) => {
          const data = d.data();
          map[data.conversationId] = data;
        });
        setUserStates(map);
      },
      () => setUserStates({})
    );
  }, [currentUser]);

  useEffect(() => {
    if (!selectedId) {
      setMessages([]);
      return undefined;
    }
    const q = query(collection(db, "messages"), where("conversationId", "==", selectedId), orderBy("timestamp", "asc"));
    return onSnapshot(
      q,
      (snap) => setMessages(snap.docs.map((d) => ({ id: d.id, ...d.data() }))),
      () => setMessages([])
    );
  }, [selectedId]);

  useEffect(() => {
    if (!selectedId || !currentUser) return undefined;
    if (manualUnreadRef.current.has(selectedId)) return undefined;
    const controller = new AbortController();
    readAbortRef.current = controller;
    authFetchJson("/api/conversations/read", { body: { conversationId: selectedId }, signal: controller.signal }).catch(() => {});
    return () => controller.abort();
  }, [selectedId, currentUser]);

  useEffect(() => {
    setEventLogOpen(false);
  }, [selectedId]);

  useEffect(() => {
    if (openConversationId) setSelectedId(openConversationId);
  }, [openConversationId]);

  const openForResident = useCallback(
    async ({ residentId = null, phone = null }) => {
      try {
        const data = await authFetchJson("/api/conversations/open", { body: { residentId, phone } });
        if (data?.conversationId) {
          setSelectedId(data.conversationId);
          setNewChatOpen(false);
          setNewChatQuery("");
          if (isMobile()) setPanelOpen(false);
        }
      } catch (error) {
        toast({ title: "פתיחת השיחה נכשלה", description: error.message, variant: "destructive" });
      }
    },
    [toast]
  );

  useEffect(() => {
    if (!openResidentId || !currentUser || openedResidentRef.current === openResidentId) return;
    openedResidentRef.current = openResidentId;
    openForResident({ residentId: openResidentId });
  }, [openResidentId, currentUser, openForResident]);

  useEffect(() => {
    const scroller = messagesEndRef.current?.closest(".overflow-auto");
    if (scroller) scroller.scrollTo({ top: scroller.scrollHeight, behavior: "smooth" });
  }, [messages, selectedId, pendingVoice]);

  useEffect(() => {
    if (outgoingVoiceArrived(messages, pendingVoice)) setPendingVoice(null);
  }, [messages, pendingVoice]);

  useEffect(
    () => () => {
      if (pendingVoice?.url) URL.revokeObjectURL(pendingVoice.url);
    },
    [pendingVoice?.url]
  );

  const residentById = useMemo(() => {
    const map = new Map();
    (residents || []).forEach((row) => map.set(row.id, row));
    return map;
  }, [residents]);

  const residentFor = useCallback(
    (conversation) =>
      (conversation?.residentId && residentById.get(conversation.residentId)) ||
      residentById.get(residentIdForPhone(conversation?.customerPhone)) ||
      null,
    [residentById]
  );

  const titleFor = useCallback(
    (conversation) => {
      const resident = residentFor(conversation);
      if (resident) return residentName(resident);
      return conversation?.displayName && conversation.displayName !== conversation.customerPhone
        ? conversation.displayName
        : formatWhatsAppPhone(conversation?.customerPhone);
    },
    [residentFor]
  );

  const selectedConversation = useMemo(
    () => conversations.find((c) => c.id === selectedId) || null,
    [conversations, selectedId]
  );
  const selectedResident = residentFor(selectedConversation);

  const windowState = useMemo(
    () => serviceWindowState(lastInboundAtFrom(selectedConversation, messages), clock),
    [selectedConversation, messages, clock]
  );

  const responderIntro = useMemo(
    () =>
      evaluateResponderIntro({
        conversation: selectedConversation,
        messages,
        currentStaffId: currentUser?.uid || null,
        staffName: staffFullName,
        now: clock,
      }),
    [selectedConversation, messages, currentUser?.uid, staffFullName, clock]
  );

  const responderContextKey = `${selectedId || ""}:${responderIntro.reason}:${responderIntro.lastResponderAt?.getTime() || 0}`;
  const responderOverrideValue = responderOverride.key === responderContextKey ? responderOverride.value : null;
  const includeResponderName = responderIntro.available
    ? (responderOverrideValue ?? responderIntro.shouldInclude)
    : false;
  const showResponderToggle = responderIntro.available && responderIntro.shouldInclude;

  const isMine = useCallback(
    (conversation) =>
      Boolean(conversation?.assignedTo) &&
      [currentUser?.uid, currentUser?.email, alias].filter(Boolean).includes(conversation.assignedTo),
    [currentUser?.uid, currentUser?.email, alias]
  );

  const filteredConversations = useMemo(() => {
    const q = search.trim().toLowerCase();
    const digits = q.replace(/\D/g, "");
    return conversations
      .filter((conversation) => {
        const unread = Number(userStates[conversation.id]?.unreadCount) || 0;
        if (filter === "unread" && unread <= 0) return false;
        if (filter === "mine" && !isMine(conversation)) return false;
        if (filter === "pinned" && !isPinned(conversation)) return false;
        if (filter === "closed" && conversation.status !== CONVERSATION_STATUS.CLOSED) return false;
        if (filter !== "closed" && conversation.status === CONVERSATION_STATUS.CLOSED) return false;
        if (!q) return true;
        const haystack = [titleFor(conversation), conversation.profileName, conversation.lastMessagePreview]
          .filter(Boolean)
          .join(" ")
          .toLowerCase();
        if (haystack.includes(q)) return true;
        return digits.length >= 3 && String(conversation.customerPhone || "").includes(digits.replace(/^0/, ""));
      })
      .sort((a, b) => Number(isPinned(b)) - Number(isPinned(a)));
  }, [conversations, filter, search, userStates, isMine, titleFor]);

  const newChatMatches = useMemo(() => {
    const q = newChatQuery.trim().toLowerCase();
    if (q.length < 2) return [];
    const digits = q.replace(/\D/g, "");
    return (residents || [])
      .filter((row) => {
        if (residentName(row).toLowerCase().includes(q)) return true;
        const phone = toIsraelDialDigits(getFieldValue(row, "טלפון"));
        return digits.length >= 3 && phone.includes(digits.replace(/^0/, ""));
      })
      .slice(0, 8);
  }, [newChatQuery, residents]);

  const newChatPhone = useMemo(() => {
    const digits = toIsraelDialDigits(newChatQuery);
    return /^972\d{8,9}$/.test(digits) ? digits : "";
  }, [newChatQuery]);

  const openConversation = (conversationId) => {
    if (conversationId !== selectedId) manualUnreadRef.current.delete(conversationId);
    setSelectedId(conversationId);
    if (isMobile()) setPanelOpen(false);
  };

  const markUnread = useCallback(
    async (conversationId) => {
      if (!conversationId) return;
      manualUnreadRef.current.add(conversationId);
      if (conversationId === selectedId) readAbortRef.current?.abort();
      try {
        await authFetchJson("/api/conversations/unread", { body: { conversationId } });
        toast({ title: "סומן כלא נקרא", variant: "info" });
      } catch (error) {
        manualUnreadRef.current.delete(conversationId);
        toast({ title: error.message, variant: "destructive" });
      }
    },
    [selectedId, toast]
  );

  const performAction = useCallback(
    async (action, payload = {}, successTitle = "עודכן") => {
      if (!selectedId) return;
      try {
        await authFetchJson("/api/conversations/action", { body: { conversationId: selectedId, action, ...payload } });
        toast({ title: successTitle, variant: "success" });
      } catch (error) {
        toast({ title: error.message, variant: "destructive" });
      }
    },
    [selectedId, toast]
  );

  const assignmentUsers = useMemo(() => {
    const map = new Map((users || []).filter((user) => user.id).map((user) => [user.id, user]));
    if (currentUser?.uid && !map.has(currentUser.uid)) {
      map.set(currentUser.uid, { id: currentUser.uid, email: currentUser.email || "", alias });
    }
    return [...map.values()].sort((a, b) => {
      if (a.id === currentUser?.uid) return -1;
      if (b.id === currentUser?.uid) return 1;
      return (a.alias || a.email || "").localeCompare(b.alias || b.email || "", "he");
    });
  }, [users, currentUser?.uid, currentUser?.email, alias]);

  const assignedUser = useMemo(() => {
    const assignedTo = selectedConversation?.assignedTo;
    if (!assignedTo) return null;
    return assignmentUsers.find((u) => u.id === assignedTo || u.email === assignedTo || u.alias === assignedTo) || null;
  }, [assignmentUsers, selectedConversation?.assignedTo]);

  const assignLabel = isMine(selectedConversation)
    ? "שיוך: אליי"
    : assignedUser
      ? `שיוך: ${assignedUser.alias || assignedUser.email}`
      : "שיוך שיחה";

  const reportSendError = (error) => {
    toast({ title: friendlySendError(error.message), variant: "destructive" });
    if (isWindowClosedError(error.message) || error.code === "window_closed") setTemplateOpen(true);
  };

  const sendMessage = async () => {
    const text = composerTextForSend(composer);
    if (!text || !selectedId || sending) return;
    setSending(true);
    try {
      await authFetchJson("/api/whatsapp/send", {
        body: { conversationId: selectedId, text, includeResponderName },
      });
      setComposer("");
      setResponderOverride({ key: "", value: null });
    } catch (error) {
      reportSendError(error);
    } finally {
      setSending(false);
    }
  };

  const sendTemplate = async ({ templateId, params }) => {
    if (!selectedId || sending) return;
    setSending(true);
    try {
      await authFetchJson("/api/whatsapp/template", { body: { conversationId: selectedId, templateId, params } });
      setTemplateOpen(false);
      toast({ title: "התבנית נשלחה", variant: "success" });
    } catch (error) {
      toast({ title: friendlySendError(error.message), variant: "destructive" });
    } finally {
      setSending(false);
    }
  };

  const sendFile = async (file) => {
    if (!file || !selectedId || uploading) return;
    setUploading(true);
    try {
      const formData = new FormData();
      formData.append("file", file);
      formData.append("conversationId", selectedId);
      const caption = composerTextForSend(composer);
      if (caption) {
        formData.append("caption", caption);
        formData.append("includeResponderName", includeResponderName ? "1" : "0");
      }
      await authFetchForm("/api/whatsapp/media/upload", formData);
      setComposer("");
      if (caption) setResponderOverride({ key: "", value: null });
    } catch (error) {
      reportSendError(error);
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  };

  const showOutgoingVoice = (blob) => {
    if (!blob || !selectedId) return;
    setPendingVoice({
      conversationId: selectedId,
      url: URL.createObjectURL(blob),
      blob,
      mimeType: blob.type || "audio/ogg",
      knownIds: messages.map((message) => message.id),
    });
  };

  const sendVoiceNote = async (file) => {
    if (!file || !selectedId) throw new Error("לא נבחרה שיחה");
    if (uploading) throw new Error("שליחה קודמת עדיין בתהליך");
    setUploading(true);
    try {
      const formData = new FormData();
      formData.append("file", file);
      formData.append("conversationId", selectedId);
      formData.append("voice", "1");
      const data = await authFetchForm("/api/whatsapp/media/upload", formData);
      const serverId = data?.message?.id || data?.providerMessageId || null;
      if (serverId) setPendingVoice((current) => (current ? { ...current, serverId } : current));
    } finally {
      setUploading(false);
    }
  };

  const insertEmoji = (emoji) => {
    setComposer((prev) => prev + emoji);
    composerRef.current?.focus();
  };

  const closed = selectedConversation?.status === CONVERSATION_STATUS.CLOSED;
  const composerDisabled = sending || uploading || closed || !windowState.open;
  const { showTextSend } = voiceComposerControls({ recording: recordingVoice });

  useEffect(() => {
    if (showTextSend) resizeWhatsAppComposer(composerRef.current);
  }, [composer, showTextSend]);

  return (
    <div className="v2-wa flex flex-col gap-3">
      <div className="v2-toolbar mb-0 shrink-0">
        <div>
          <h1 className="v2-h1">וואטסאפ</h1>
          <p className="v2-sub mb-0">שיחות עם תושבים במספר הצוות · מענה בתוך חלון 24 השעות</p>
        </div>
        <div className="v2-row">
          <button type="button" className="v2-btn v2-btn-primary v2-btn-sm" onClick={() => setNewChatOpen((v) => !v)}>
            + שיחה חדשה
          </button>
          {isAdmin && (
            <button type="button" className="v2-btn v2-btn-sm" onClick={() => setProviderOpen(true)}>
              ספק ירוק בעיניים
            </button>
          )}
        </div>
      </div>

      <div className={`v2-card v2-wa-stage flex min-h-0 flex-1 flex-col md:grid md:grid-cols-[minmax(260px,0.9fr)_minmax(0,1.6fr)] md:overflow-hidden${selectedId ? " has-selected" : ""}`}>
        <div className="v2-wa-list flex min-h-0 min-w-0 flex-1 flex-col border-b border-[var(--v2-line)] md:border-b-0 md:border-l">
          <div className="shrink-0 border-b border-[var(--v2-line)] p-3">
            {newChatOpen && (
              <div className="mb-3 rounded-lg border border-[var(--v2-line)] bg-[var(--v2-bg)] p-2">
                <input
                  className="v2-search w-full bg-white"
                  placeholder="שם תושב או מספר טלפון…"
                  value={newChatQuery}
                  autoFocus
                  onChange={(e) => setNewChatQuery(e.target.value)}
                />
                <div className="mt-1 max-h-48 overflow-auto">
                  {newChatMatches.map((row) => (
                    <button
                      key={row.id}
                      type="button"
                      className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-right text-sm hover:bg-white"
                      onClick={() => openForResident({ residentId: row.id })}
                    >
                      <i className={`v2-dot ${residentStatusDotClass(residentStatus(row))}`} />
                      <span className="truncate font-medium">{residentName(row)}</span>
                      <span className="ms-auto shrink-0 text-xs text-[var(--v2-muted)]" dir="ltr">
                        {formatWhatsAppPhone(getFieldValue(row, "טלפון"))}
                      </span>
                    </button>
                  ))}
                  {newChatPhone && (
                    <button
                      type="button"
                      className="w-full rounded px-2 py-1.5 text-right text-sm text-[var(--v2-accent)] hover:bg-white"
                      onClick={() => openForResident({ phone: newChatPhone })}
                    >
                      פתיחת שיחה עם {formatWhatsAppPhone(newChatPhone)}
                    </button>
                  )}
                </div>
              </div>
            )}
            <input
              className="v2-search w-full"
              placeholder="חיפוש בשיחות…"
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
            <div className="mt-2 flex flex-wrap gap-1">
              {FILTERS.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  className={`v2-btn v2-btn-sm ${filter === item.id ? "v2-btn-primary" : ""}`}
                  onClick={() => setFilter(item.id)}
                >
                  {item.label}
                </button>
              ))}
            </div>
          </div>

          <div className="min-h-0 flex-1 overflow-auto">
            {filteredConversations.length === 0 && (
              <div className="px-4 py-10 text-center text-sm text-[var(--v2-muted)]">אין שיחות להצגה</div>
            )}
            {filteredConversations.map((conversation) => {
              const unread = Number(userStates[conversation.id]?.unreadCount) || 0;
              const resident = residentFor(conversation);
              const status = resident ? residentStatus(resident) : null;
              const title = titleFor(conversation);
              return (
                <button
                  key={conversation.id}
                  type="button"
                  className={`v2-wa-row${conversation.id === selectedId ? " on" : ""}`}
                  onClick={(event) => {
                    if (!event.defaultPrevented) openConversation(conversation.id);
                  }}
                >
                  <ListAvatar label={title} onMarkUnread={() => markUnread(conversation.id)} />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      {isPinned(conversation) && <span title="נעוץ">📌</span>}
                      <span className={`truncate text-[13.5px] ${unread > 0 ? "font-bold" : "font-semibold"}`}>{title}</span>
                      <span className="ms-auto shrink-0 text-[11px] text-[var(--v2-muted)]">{relativeTime(conversation.lastMessageAt)}</span>
                    </div>
                    <div className="mt-0.5 flex items-center gap-1.5">
                      <span className="min-w-0 flex-1 truncate text-xs text-[var(--v2-muted)]">
                        {conversation.lastMessageDirection === MESSAGE_DIRECTION.OUTBOUND ? "אתם: " : ""}
                        {conversation.lastMessagePreview || "אין הודעות עדיין"}
                      </span>
                      {unread > 0 && <span className="v2-wa-unread">{unread}</span>}
                    </div>
                    {status && (
                      <div className="mt-1 flex items-center gap-1 text-[11px] text-[var(--v2-muted)]">
                        <i className={`v2-dot ${residentStatusDotClass(status)}`} />
                        {displayResidentStatus(status)}
                      </div>
                    )}
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        <div
          className={`v2-wa-thread min-h-0 min-w-0 flex-col md:flex md:flex-1 ${
            selectedId ? "v2-wa-thread-open flex max-md:fixed max-md:inset-x-0 max-md:bottom-0 max-md:z-40 max-md:bg-white" : "hidden"
          }`}
        >
          {!selectedConversation ? (
            <div className="flex flex-1 items-center justify-center p-6 text-sm text-[var(--v2-muted)]">
              {selectedId ? "טוען שיחה..." : "בחרו שיחה מהרשימה"}
            </div>
          ) : (
            <>
              <div className="v2-wa-header shrink-0 border-b border-[var(--v2-line)] bg-white px-3 py-2 md:py-2.5">
                <div className="v2-wa-header-main flex min-w-0 flex-1 items-center gap-2">
                  <button
                    type="button"
                    className="v2-btn v2-btn-sm v2-wa-back shrink-0 md:hidden"
                    onClick={() => setSelectedId(null)}
                    aria-label="חזרה לרשימת השיחות"
                  >
                    → חזרה
                  </button>
                  <div className="min-w-0 flex-1">
                    <div className="flex min-w-0 items-center gap-1.5">
                      <h2 className="truncate text-[15px] font-bold leading-snug md:text-base">{titleFor(selectedConversation)}</h2>
                      {closed && <span className="v2-badge v2-badge-red shrink-0">סגורה</span>}
                    </div>
                    <p className="mt-0.5 flex min-w-0 items-center gap-1.5 text-xs leading-snug text-[var(--v2-muted)]">
                      <span className="shrink-0 whitespace-nowrap" dir="ltr">
                        {formatWhatsAppPhone(selectedConversation.customerPhone)}
                      </span>
                      {selectedConversation.profileName && (
                        <span className="min-w-0 truncate">· {selectedConversation.profileName}</span>
                      )}
                    </p>
                  </div>
                </div>
                <div className="v2-wa-header-controls flex min-w-0 flex-wrap items-center justify-between gap-1.5 md:gap-2">
                  <WindowBadge window={windowState} />
                  <div className="v2-wa-header-actions flex shrink-0 items-center gap-1.5">
                    <button
                      type="button"
                      className="v2-btn v2-btn-sm shrink-0"
                      onClick={() => setEventLogOpen(true)}
                      title="הוסף ליומן אירועים"
                      aria-label="הוסף ליומן אירועים"
                    >
                      <ClipboardPlus className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      <span className="hidden sm:inline">הוסף ליומן אירועים</span>
                      <span className="sm:hidden">ליומן</span>
                    </button>
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <button type="button" className={`v2-btn v2-btn-sm ${isMine(selectedConversation) ? "v2-btn-primary" : ""}`}>
                          <span className="max-w-[6.5rem] truncate md:max-w-36">{assignLabel}</span> ⌄
                        </button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent dir="rtl" align="end" collisionPadding={12} className="w-[min(15rem,calc(100vw-1.5rem))] bg-white text-right">
                        <DropdownMenuLabel>שיוך השיחה למשתמש</DropdownMenuLabel>
                        <DropdownMenuSeparator />
                        {assignmentUsers.map((user) => {
                          const label = user.alias || user.email;
                          const isMe = user.id === currentUser?.uid;
                          return (
                            <DropdownMenuItem
                              key={user.id}
                              className="justify-between text-right"
                              onSelect={() =>
                                performAction(CONVERSATION_ACTIONS.ASSIGN, { assigneeId: user.id }, isMe ? "השיחה שויכה אליי" : `השיחה שויכה ל${label}`)
                              }
                            >
                              <span className="min-w-0 truncate">{isMe ? `אני · ${label}` : label}</span>
                              {assignedUser?.id === user.id && <span aria-label="משויך כעת">✓</span>}
                            </DropdownMenuItem>
                          );
                        })}
                        {selectedConversation.assignedTo && (
                          <>
                            <DropdownMenuSeparator />
                            <DropdownMenuItem className="text-right" onSelect={() => performAction(CONVERSATION_ACTIONS.UNASSIGN, {}, "השיוך בוטל")}>
                              ביטול שיוך
                            </DropdownMenuItem>
                          </>
                        )}
                      </DropdownMenuContent>
                    </DropdownMenu>
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <button type="button" className="v2-btn v2-btn-sm shrink-0" aria-label="פעולות נוספות בשיחה">
                          פעולות ⌄
                        </button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent dir="rtl" align="end" collisionPadding={12} className="w-[min(13rem,calc(100vw-1.5rem))] bg-white text-right">
                        <DropdownMenuItem className="text-right font-medium" onSelect={() => setCreateTaskOpen(true)}>
                          צור משימה חדשה
                        </DropdownMenuItem>
                        <DropdownMenuItem className="text-right" onSelect={() => setEventLogOpen(true)}>
                          הוסף ליומן אירועים
                        </DropdownMenuItem>
                        <DropdownMenuSeparator />
                        <DropdownMenuItem
                          className="text-right"
                          onSelect={() =>
                            performAction(
                              isPinned(selectedConversation) ? CONVERSATION_ACTIONS.UNPIN : CONVERSATION_ACTIONS.PIN,
                              {},
                              isPinned(selectedConversation) ? "הנעיצה בוטלה" : "השיחה ננעצה"
                            )
                          }
                        >
                          {isPinned(selectedConversation) ? "בטל נעיצה" : "נעץ שיחה"}
                        </DropdownMenuItem>
                        <DropdownMenuItem className="text-right" onSelect={() => markUnread(selectedConversation.id)}>
                          סימון כלא נקרא
                        </DropdownMenuItem>
                        <DropdownMenuItem className="text-right" onSelect={() => setPanelOpen((v) => !v)}>
                          {panelOpen ? "הסתר פרטי תושב" : "הצג פרטי תושב"}
                        </DropdownMenuItem>
                        <DropdownMenuSeparator />
                        {closed ? (
                          <DropdownMenuItem className="text-right" onSelect={() => performAction(CONVERSATION_ACTIONS.REOPEN, {}, "השיחה נפתחה מחדש")}>
                            פתח מחדש
                          </DropdownMenuItem>
                        ) : (
                          <DropdownMenuItem className="text-right" onSelect={() => performAction(CONVERSATION_ACTIONS.CLOSE, {}, "השיחה נסגרה")}>
                            סגור שיחה
                          </DropdownMenuItem>
                        )}
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </div>
                </div>
              </div>

              {panelOpen && <ContactPanel conversation={selectedConversation} resident={selectedResident} />}

              <div className="v2-wa-canvas flex min-h-0 flex-1 flex-col">
                <div className="min-h-0 flex-1 space-y-2 overflow-auto p-4">
                  {messages.map((message) => {
                    const outbound = message.direction === MESSAGE_DIRECTION.OUTBOUND;
                    const time = toDate(message.timestamp);
                    const failed = message.status === MESSAGE_STATUS.FAILED;
                    const location = extractMessageLocation(message);
                    const hideBody =
                      (message.mediaRef && isMediaPlaceholder(message.body)) || location?.source === "native";
                    return (
                      <div key={message.id} className={`flex ${outbound ? "justify-start" : "justify-end"}`}>
                        <div className={`v2-wa-bubble ${outbound ? "out" : "in"}`}>
                          {message.templateName && <div className="mb-1 text-[10px] font-semibold text-[var(--v2-accent)]">תבנית · {message.templateName}</div>}
                          {message.mediaRef && (
                            <MediaAttachment
                              messageId={message.id}
                              mimeType={message.mediaMimeType || ""}
                              filename={message.mediaFilename || ""}
                              messageType={message.type}
                              greenBubble={!outbound}
                            />
                          )}
                          {message.body && !hideBody ? (
                            <div className="whitespace-pre-wrap break-words">{message.body}</div>
                          ) : null}
                          {location && (
                            <LocationAttachment
                              location={location}
                              conversationId={selectedConversation.id}
                              senderName={outbound ? "צוות חירום" : titleFor(selectedConversation)}
                              residentId={selectedResident?.id || selectedConversation.residentId || null}
                              className={message.body && !hideBody ? "mt-2" : "mb-1"}
                            />
                          )}
                          <div className={`mt-1 flex items-center gap-1 text-[10px] ${failed ? "text-red-600" : "text-[var(--v2-muted)]"}`}>
                            <span>{time ? time.toLocaleTimeString("he-IL", { hour: "2-digit", minute: "2-digit" }) : ""}</span>
                            {outbound && (
                              <span className={message.status === MESSAGE_STATUS.READ ? "text-[var(--v2-cyan)]" : ""} title={message.status}>
                                {STATUS_TICKS[message.status] || ""}
                              </span>
                            )}
                            {failed && (
                              <span title={(message.statusErrors || []).map((e) => `${e.code || ""} ${e.title || ""}`).join(" · ")}>
                                {friendlySendError((message.statusErrors || []).map((e) => `${e.code} ${e.title}`).join(" ")) || "לא נמסרה"}
                              </span>
                            )}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                  {pendingVoice?.conversationId === selectedId && (
                    <div className="flex justify-start">
                      <div className="v2-wa-bubble out">
                        <VoiceNote url={pendingVoice.url} blob={pendingVoice.blob} mimeType={pendingVoice.mimeType} />
                        <div className="mt-1 text-[10px] text-[var(--v2-muted)]">יוצאת</div>
                      </div>
                    </div>
                  )}
                  <div ref={messagesEndRef} />
                </div>

                <div className="shrink-0 p-3 pt-0 max-md:pb-[calc(12px+env(safe-area-inset-bottom))]">
                  {!closed && !windowState.open && (
                    <div className="v2-wa-closed-bar">
                      <span>
                        {windowState.lastInboundAt
                          ? "עברו יותר מ-24 שעות מההודעה האחרונה של התושב — אפשר לשלוח רק תבנית מאושרת."
                          : "התושב עוד לא כתב למספר — אפשר לפתוח את השיחה רק בתבנית מאושרת."}
                      </span>
                      <button type="button" className="v2-btn v2-btn-primary v2-btn-sm shrink-0" disabled={sending} onClick={() => setTemplateOpen(true)}>
                        שלח תבנית
                      </button>
                    </div>
                  )}
                  {closed && <div className="v2-wa-closed-bar">השיחה סגורה — פתחו אותה מחדש מתפריט הפעולות כדי לשלוח.</div>}
                  {showResponderToggle && !closed && windowState.open && showTextSend && (
                    <ResponderPrefixToggle
                      staffName={responderIntro.staffName}
                      reason={responderIntro.reason}
                      enabled={includeResponderName}
                      alreadyInText={hasResponderPrefix(composer, responderIntro.staffName)}
                      disabled={sending || uploading}
                      onToggle={() =>
                        setResponderOverride({ key: responderContextKey, value: !includeResponderName })
                      }
                    />
                  )}
                  <div className={`v2-wa-composer${composerDisabled ? " is-disabled" : ""}`}>
                    {showTextSend && (
                      <>
                        <PresetsMenu
                          onPick={(text) => setComposer((prev) => (prev ? `${prev} ${text}` : text))}
                          onError={(error) => toast({ title: error.message, variant: "destructive" })}
                          disabled={composerDisabled}
                        />
                        <EmojiButton onPick={insertEmoji} disabled={composerDisabled} />
                        <button
                          type="button"
                          className="grid h-9 w-9 place-items-center rounded-full text-lg text-[var(--v2-muted)] hover:bg-[var(--v2-bg)] disabled:opacity-40"
                          title="צירוף קובץ"
                          aria-label="צירוף קובץ"
                          disabled={composerDisabled}
                          onClick={() => fileInputRef.current?.click()}
                        >
                          {uploading ? "⏳" : "📎"}
                        </button>
                        <input ref={fileInputRef} type="file" className="hidden" onChange={(e) => sendFile(e.target.files?.[0])} />
                        <textarea
                          ref={composerRef}
                          className="min-h-9 min-w-0 flex-1 resize-none overflow-y-hidden border-0 bg-transparent px-2 py-2 text-sm leading-5 outline-none"
                          placeholder={windowState.open ? "כתבו הודעה…" : "החלון סגור — שלחו תבנית"}
                          value={composer}
                          rows={1}
                          onChange={(e) => setComposer(e.target.value)}
                          onKeyDown={(e) => {
                            if (shouldSendComposerMessage(e)) {
                              e.preventDefault();
                              sendMessage();
                            }
                          }}
                          disabled={composerDisabled}
                        />
                      </>
                    )}
                    <VoiceNoteRecorder
                      key={selectedId || "none"}
                      disabled={composerDisabled}
                      onRecordingChange={setRecordingVoice}
                      onPreview={showOutgoingVoice}
                      onSend={sendVoiceNote}
                      onError={(error) => {
                        setPendingVoice(null);
                        reportSendError(error);
                      }}
                    />
                    {showTextSend && (
                      <button
                        type="button"
                        className="v2-btn v2-btn-primary rounded-full px-4"
                        onClick={sendMessage}
                        disabled={composerDisabled || !composer.trim()}
                      >
                        שלח
                      </button>
                    )}
                  </div>
                </div>
              </div>
            </>
          )}
        </div>
      </div>

      <TemplatePicker open={templateOpen} onClose={() => setTemplateOpen(false)} onSend={sendTemplate} sending={sending} />
      <CreateEventLogModal
        open={eventLogOpen}
        onClose={() => setEventLogOpen(false)}
        conversation={selectedConversation}
        resident={selectedResident}
        messages={messages}
      />
      <CreateTaskFromChatModal
        open={createTaskOpen && Boolean(selectedConversation)}
        onClose={() => setCreateTaskOpen(false)}
        conversation={selectedConversation}
        resident={selectedResident}
        conversationTitle={selectedConversation ? titleFor(selectedConversation) : ""}
        messages={messages}
      />
      {isAdmin && (
        <ProviderSettings
          open={providerOpen}
          onClose={() => setProviderOpen(false)}
          alias={alias}
          onSaved={() => {
            setProviderOpen(false);
            toast({ title: "ספק ירוק בעיניים עודכן", variant: "success" });
          }}
          onError={(error) => toast({ title: "שמירת ההגדרה נכשלה", description: error.message, variant: "destructive" })}
        />
      )}
    </div>
  );
}
