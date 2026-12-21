"use client";

import { Suspense, useEffect, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { signOut } from "firebase/auth";
import { collection, doc, onSnapshot, query, serverTimestamp, setDoc, where } from "firebase/firestore";
import { DndContext, KeyboardSensor, PointerSensor, closestCenter, useSensor, useSensors } from "@dnd-kit/core";
import { SortableContext, arrayMove, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { restrictToParentElement, restrictToVerticalAxis } from "@dnd-kit/modifiers";
import { CSS } from "@dnd-kit/utilities";
import { GripVertical, Menu, Settings, X } from "lucide-react";
import { auth, db } from "@/firebase";
import { useAuth } from "@/app/context/AuthContext";
import { useData } from "@/app/context/DataContext";
import { useToast } from "@/components/ui/use-toast";
import NotesAndLinks from "@/components/NotesAndLinks";
import NotificationBell from "@/components/NotificationBell";
import AdminPanel from "@/components/AdminPanel";
import AdminLogsPanel from "@/components/AdminLogsPanel";
import useWorkspaceMode from "@/components/shell/useWorkspaceMode";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { TooltipProvider } from "@/components/ui/tooltip";
import { NEED_HELP_STATUSES, residentStatus } from "@/lib/residents";
import { formatElapsed, toDate } from "@/components/v2/format";
import { useDrillClock } from "@/components/drill/useDrillClock";
import {
  EMERGENCY_MODES,
  activateGreenEyes,
  endEmergencyEvent,
  makeEmergencyEventId,
  updateEmergencyMode,
} from "@/lib/emergencyActions";
import "@fontsource/rubik/400.css";
import "@fontsource/rubik/500.css";
import "@fontsource/rubik/700.css";
import "@/app/v2.css";

const FullWorkMode = dynamic(() => import("@/components/v2/FullWorkMode"), {
  ssr: false,
  loading: () => <div className="v2-sub p-6">טוען מצב עבודה…</div>,
});

const APP_VERSION = "Version 9.0";

function HeaderResidentSearch() {
  const router = useRouter();
  const pathname = usePathname() || "";
  const searchParams = useSearchParams();
  const onResidents = pathname === "/residents" || pathname.startsWith("/residents/");
  const urlQuery = onResidents ? searchParams.get("q") || "" : "";
  const [draft, setDraft] = useState(urlQuery);
  const debounceRef = useRef(null);

  useEffect(() => {
    setDraft(urlQuery);
  }, [urlQuery]);

  useEffect(() => () => {
    if (debounceRef.current) clearTimeout(debounceRef.current);
  }, []);

  const commitToUrl = (value) => {
    const params = new URLSearchParams(onResidents ? searchParams.toString() : "");
    const trimmed = value.trim();
    if (trimmed) params.set("q", value);
    else params.delete("q");
    const qs = params.toString();
    router.replace(qs ? `/residents?${qs}` : "/residents", { scroll: false });
  };

  const onChange = (event) => {
    const next = event.target.value;
    setDraft(next);
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => commitToUrl(next), 150);
  };

  return (
    <input
      className="hidden max-w-sm flex-1 rounded-lg border border-[var(--v2-line)] bg-[var(--v2-bg)] px-3 py-1.5 text-base text-[var(--v2-ink)] placeholder:text-[var(--v2-muted)] md:block md:text-sm"
      placeholder="חיפוש תושב…"
      aria-label="חיפוש תושב"
      type="search"
      value={draft}
      onChange={onChange}
      onKeyDown={(event) => {
        if (event.key === "Enter") {
          event.preventDefault();
          if (debounceRef.current) clearTimeout(debounceRef.current);
          commitToUrl(draft);
        }
      }}
    />
  );
}

function NavIcon({ children }) {
  return (
    <svg
      viewBox="0 0 24 24"
      className="block h-[18px] w-[18px] shrink-0"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {children}
    </svg>
  );
}

const NAV = [
  {
    href: "/status",
    label: "תמונת מצב",
    icon: (
      <NavIcon>
        <rect x="3.4" y="3.4" width="17.2" height="17.2" rx="3.4" />
        <circle cx="8" cy="12" r="1.7" fill="#ef4444" stroke="none" />
        <circle cx="12" cy="12" r="1.7" fill="#eab308" stroke="none" />
        <circle cx="16" cy="12" r="1.7" fill="#22c55e" stroke="none" />
      </NavIcon>
    ),
  },
  {
    href: "/residents",
    label: "תושבים",
    icon: (
      <NavIcon>
        <path d="M3.8 11.2 12 4.2 20.2 11.2" />
        <path d="M6.4 10.5V20.2" />
        <path d="M17.6 10.5V20.2" />
        <circle cx="9.35" cy="14.7" r="1.25" />
        <path d="M7.55 20.2c.3-1.75 1.1-2.55 1.8-2.55s1.5.8 1.8 2.55" />
        <circle cx="14.65" cy="14.7" r="1.25" />
        <path d="M12.85 20.2c.3-1.75 1.1-2.55 1.8-2.55s1.5.8 1.8 2.55" />
      </NavIcon>
    ),
  },
  {
    href: "/map",
    label: "מפה",
    icon: (
      <NavIcon>
        <path d="M3.6 7 8.7 5.1 15.3 7.5 20.4 5.6v12.1l-5.1 1.9-6.6-2.4L3.6 19.1Z" />
        <path d="M8.7 5.1v12.1" />
        <path d="M15.3 7.5v12.1" />
        <path
          d="M12 8.2c-1.35 0-2.4 1.05-2.4 2.35 0 1.75 2.4 4.25 2.4 4.25s2.4-2.5 2.4-4.25c0-1.3-1.05-2.35-2.4-2.35z"
          fill="currentColor"
          stroke="none"
        />
      </NavIcon>
    ),
  },
  {
    href: "/tasks",
    label: "משימות",
    icon: (
      <NavIcon>
        <rect x="6" y="5" width="12" height="15.2" rx="2" />
        <path d="M9.2 5V3.8A1.2 1.2 0 0 1 10.4 2.6h3.2A1.2 1.2 0 0 1 14.8 3.8V5" />
        <path d="M8.7 12.3 10.5 14.1 14.3 10.2" />
        <path d="M8.7 16.8h6.6" />
      </NavIcon>
    ),
  },
  {
    href: "/events",
    label: "יומן",
    icon: (
      <NavIcon>
        <rect x="4" y="5.6" width="16" height="14.6" rx="2" />
        <path d="M4 9.5h16" />
        <path d="M8 3.4v2.8" />
        <path d="M16 3.4v2.8" />
        <path d="M8 13h8" />
        <path d="M8 16.2h5.2" />
      </NavIcon>
    ),
  },
  {
    href: "/whatsapp",
    label: "וואטסאפ",
    icon: (
      <NavIcon>
        <path d="M12 3.6a8.4 8.4 0 0 0-7.25 12.65L3.6 20.4l4.3-1.12A8.4 8.4 0 1 0 12 3.6Z" />
        <path
          d="M9.3 8.6c.3-.3.75-.3 1 .05l.75 1.1c.2.3.15.7-.1.95l-.4.4c.45.95 1.2 1.7 2.15 2.15l.4-.4c.25-.25.65-.3.95-.1l1.1.75c.35.25.35.7.05 1l-.55.55c-.5.5-1.25.6-1.9.3a7.6 7.6 0 0 1-3.75-3.75c-.3-.65-.2-1.4.3-1.9Z"
          fill="currentColor"
          stroke="none"
        />
      </NavIcon>
    ),
  },
];

function orderNav(items, savedHrefs) {
  if (!Array.isArray(savedHrefs) || savedHrefs.length === 0) return items;
  const remaining = new Map(items.map((item) => [item.href, item]));
  const ordered = [];
  savedHrefs.forEach((href) => {
    const item = remaining.get(href);
    if (item) {
      ordered.push(item);
      remaining.delete(href);
    }
  });
  remaining.forEach((item) => ordered.push(item));
  return ordered;
}

function SortableNavRow({ item, active, counts }) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: item.href });
  return (
    <div
      ref={setNodeRef}
      style={{
        transform: CSS.Transform.toString(transform),
        transition,
        opacity: isDragging ? 0.55 : 1,
        zIndex: isDragging ? 20 : 1,
      }}
      className="flex items-center"
    >
      <button type="button" className="v2-nav-handle" aria-label={`גרור את ${item.label}`} title="גרור לשינוי סדר" {...attributes} {...listeners}>
        <GripVertical className="h-3.5 w-3.5" />
      </button>
      <Link
        href={item.href}
        className={`mb-0.5 flex min-w-0 flex-1 items-center gap-2 rounded-lg px-2 py-2 text-[13.5px] ${
          active ? "v2-nav-on" : "hover:bg-[var(--v2-bg)]"
        }`}
      >
        <span className="inline-flex shrink-0 opacity-70">{item.icon}</span>
        {item.label}
        {item.href === "/residents" && counts.needHelp > 0 && (
          <span className="v2-chip ms-auto rounded-full px-1.5 text-[10px]">{counts.needHelp}</span>
        )}
        {item.href === "/status" && counts.openEvents > 0 && (
          <span className="v2-chip ms-auto rounded-full px-1.5 text-[10px]">{counts.openEvents}</span>
        )}
        {item.href === "/tasks" && counts.overdue > 0 && (
          <span className="ms-auto rounded-full bg-[var(--v2-ink)] px-1.5 text-[10px] text-white">{counts.overdue}</span>
        )}
        {item.href === "/whatsapp" && counts.unreadChats > 0 && (
          <span className="ms-auto rounded-full bg-[var(--v2-cyan)] px-1.5 text-[10px] font-bold text-white">{counts.unreadChats}</span>
        )}
      </Link>
    </div>
  );
}

export default function AppShell({ children }) {
  const pathname = usePathname() || "";
  const router = useRouter();
  const { currentUser } = useAuth();
  const {
    currentUserData,
    residents,
    tasks,
    eventLogs,
    taskCategories,
    setTaskCategories,
    emergencyMode,
    emergencySources,
    isEmergencyConfigLoaded,
  } = useData();
  const { toast } = useToast();
  const { mode: workspaceMode, setEnabled: setWorkspaceEnabled, persistLayout } = useWorkspaceMode(
    currentUser?.uid,
    currentUserData ? currentUserData.workspaceMode : undefined
  );
  const fullWork = Boolean(workspaceMode.enabled);
  const [moreOpen, setMoreOpen] = useState(false);
  const [navItems, setNavItems] = useState(NAV);
  const [showAdminPanel, setShowAdminPanel] = useState(false);
  const [showAdminLogs, setShowAdminLogs] = useState(false);
  const [showGreenEyes, setShowGreenEyes] = useState(false);
  const [showEndEmergency, setShowEndEmergency] = useState(false);
  const [emergencyEventId] = useState(() => makeEmergencyEventId());
  const [savingEmergency, setSavingEmergency] = useState(false);
  const [elapsedClock, setElapsedClock] = useState("00:00:00");
  const [wallClock, setWallClock] = useState("");
  const [unreadChats, setUnreadChats] = useState(0);
  const role = currentUserData?.role || "";
  const isAdmin = role === "admin";
  const drillClock = useDrillClock({ isAdmin });
  const alias = currentUserData?.alias || currentUser?.email || "";
  const department = currentUserData?.department || "";
  const isDrill = emergencyMode !== EMERGENCY_MODES.LIVE;
  const emergencyModeLabel = isDrill ? "תרגיל" : "חי";
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates })
  );

  useEffect(() => {
    setNavItems(orderNav(NAV, currentUserData?.navOrder));
  }, [currentUserData?.navOrder]);

  useEffect(() => {
    if (!currentUser) router.replace("/login");
  }, [currentUser, router]);

  useEffect(() => {
    if (!currentUser) return undefined;
    const q = query(collection(db, "conversationUserStates"), where("userId", "==", currentUser.uid));
    return onSnapshot(
      q,
      (snap) => setUnreadChats(snap.docs.filter((d) => (Number(d.data()?.unreadCount) || 0) > 0).length),
      () => setUnreadChats(0)
    );
  }, [currentUser]);

  const counts = useMemo(() => {
    const needHelp = (residents || []).filter((row) => NEED_HELP_STATUSES.includes(residentStatus(row))).length;
    const overdue = (tasks || []).filter((task) => !task.done && task.dueDate && toDate(task.dueDate) < new Date()).length;
    const openEvents = (eventLogs || []).filter((event) => event.status && event.status !== "טופל").length;
    return { needHelp, overdue, openEvents, unreadChats };
  }, [residents, tasks, eventLogs, unreadChats]);

  const eventStart = useMemo(() => (eventLogs?.[0] ? toDate(eventLogs[0].createdAt) : null), [eventLogs]);
  useEffect(() => {
    const tick = () => setElapsedClock(formatElapsed(eventStart));
    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, [eventStart]);

  useEffect(() => {
    const tick = () => {
      const now = new Date();
      setWallClock(
        now.toLocaleString("he-IL", {
          weekday: "short",
          day: "2-digit",
          month: "2-digit",
          hour: "2-digit",
          minute: "2-digit",
        })
      );
    };
    tick();
    const id = setInterval(tick, 30_000);
    return () => clearInterval(id);
  }, []);

  const persistNavOrder = (items) => {
    setNavItems(items);
    if (!currentUser) return;
    setDoc(
      doc(db, "users", currentUser.uid),
      { navOrder: items.map((item) => item.href), updatedAt: serverTimestamp() },
      { merge: true }
    ).catch(() => {});
  };

  const onNavDragEnd = (event) => {
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    const oldIndex = navItems.findIndex((item) => item.href === active.id);
    const newIndex = navItems.findIndex((item) => item.href === over.id);
    if (oldIndex < 0 || newIndex < 0) return;
    persistNavOrder(arrayMove(navItems, oldIndex, newIndex));
  };

  const navActive = (href) => pathname === href || pathname.startsWith(`${href}/`);
  const opsDisabled = !isEmergencyConfigLoaded || savingEmergency;
  const activeSource = emergencySources?.[emergencyMode] || null;

  const onToggleMode = async (toLive) => {
    if (!isAdmin) return;
    setSavingEmergency(true);
    try {
      await updateEmergencyMode({
        nextMode: toLive ? EMERGENCY_MODES.LIVE : EMERGENCY_MODES.DRILL,
        isAdmin,
        alias,
        email: currentUser?.email,
      });
      toast({
        title: "מצב חירום עודכן",
        description: `המערכת עברה למצב ${toLive ? "חי" : "תרגיל"}`,
        variant: "success",
      });
    } catch (error) {
      toast({ title: "שגיאה בעדכון מצב", description: error.message, variant: "destructive" });
    } finally {
      setSavingEmergency(false);
    }
  };

  const onGreenEyes = async () => {
    setSavingEmergency(true);
    try {
      const result = await activateGreenEyes({
        alias,
        email: currentUser?.email,
        emergencyMode,
        emergencySources,
        emergencyEventId,
      });
      setShowGreenEyes(false);
      toast({
        title: result.isDrill ? "תרגיל ירוק בעיניים הופעל" : "נוהל ירוק בעיניים הופעל",
        description: result.isDrill ? "תרגיל נרשם במערכת" : "אירוע חירום נרשם במערכת",
        variant: "success",
      });
    } catch (error) {
      toast({ title: "שגיאה בהפעלת נוהל ירוק בעיניים", description: error.message, variant: "destructive" });
    } finally {
      setSavingEmergency(false);
    }
  };

  const onEndEmergency = async () => {
    setSavingEmergency(true);
    try {
      const summary = await endEmergencyEvent({ emergencyEventId });
      setShowEndEmergency(false);
      const endLabel = isDrill ? "התרגיל הסתיים" : "אירוע החירום הסתיים";
      if (summary.sheetCleanupError || summary.finishError) {
        const warnings = [
          summary.sheetCleanupError ? `ניקוי הגיליון נכשל: ${summary.sheetCleanupError}` : "",
          summary.finishError ? `סיום ריצת ארגז החול נכשל: ${summary.finishError}` : "",
        ].filter(Boolean);
        toast({
          title: `${endLabel} עם אזהרה`,
          description: `Firebase נוקה, אך ${warnings.join(" · ")}`,
          variant: "warning",
        });
      } else {
        toast({
          title: endLabel,
          description: `הנתונים יוצאו ונוקו (${summary.deletedResidents || 0} תושבים, ${summary.deletedTasks || 0} משימות${
            summary.resetResidents ? `, ${summary.resetResidents} סטטוסים אופסו` : ""
          })`,
          variant: "success",
        });
      }
    } catch (error) {
      setShowEndEmergency(false);
      toast({
        title: isDrill ? "שגיאה בסיום התרגיל" : "שגיאה בסיום אירוע החירום",
        description: error.message,
        variant: "destructive",
      });
    } finally {
      setSavingEmergency(false);
    }
  };

  if (!currentUser) {
    return (
      <div className="flex min-h-[100dvh] items-center justify-center bg-[var(--v2-bg,#eaf3f6)] text-[var(--v2-ink,#1a2e52)]" dir="rtl">
        טוען...
      </div>
    );
  }

  return (
    <TooltipProvider delayDuration={200}>
      <div
        className={`v2-shell flex flex-col${fullWork ? " ert-full-work h-dvh max-h-dvh overflow-hidden" : " min-h-[100dvh]"}`}
        dir="rtl"
      >
        <header className="v2-header sticky top-0 z-30 flex min-w-0 items-center gap-2 overflow-x-clip border-b border-[var(--v2-line)] bg-white px-3 sm:gap-5 sm:px-5">
          <div className="flex shrink-0 items-center gap-2.5 text-sm font-bold">
            <img src="/logo.png" alt="לוגו ניהול אירוע חירום" className="v2-logo" />
            <span className="hidden sm:inline">ניהול אירוע חירום</span>
          </div>
          <div className="hidden min-w-0 flex-col text-[10px] leading-tight text-[var(--v2-muted)] md:flex">
            <span
              className="v2-clock v2-clock-sm"
              title={drillClock.active ? (drillClock.frozen ? "התרגיל מושהה" : "זמן מתחילת התרגיל") : "זמן מתחילת האירוע"}
              aria-label={drillClock.active ? (drillClock.frozen ? "זמן התרגיל מושהה" : "זמן מתחילת התרגיל") : "זמן מתחילת האירוע"}
            >
              {drillClock.active ? drillClock.label : elapsedClock}
            </span>
            <span title="שעון קיר">{wallClock}</span>
          </div>
          {!fullWork && (
            <Suspense
              fallback={
                <input
                  className="hidden max-w-sm flex-1 rounded-lg border border-[var(--v2-line)] bg-[var(--v2-bg)] px-3 py-1.5 text-base text-[var(--v2-muted)] md:block md:text-sm"
                  placeholder="חיפוש תושב…"
                  aria-label="חיפוש תושב"
                  disabled
                />
              }
            >
              <HeaderResidentSearch />
            </Suspense>
          )}
          <div className="ms-auto flex min-w-0 shrink items-center gap-1.5 sm:gap-3">
            <button
              type="button"
              className={`ert-full-work-toggle${fullWork ? " is-on" : ""}`}
              aria-pressed={fullWork}
              onClick={() => setWorkspaceEnabled(!fullWork)}
            >
              {fullWork ? "חזרה למסכים" : "מצב עבודה מלא"}
            </button>
            {!fullWork && (
              <div className="hidden items-center gap-2 md:flex">
                <NotesAndLinks section="links" />
                <NotesAndLinks section="notes" />
              </div>
            )}
            <NotificationBell />
            {isAdmin && (
              <div className="hidden items-center gap-1 text-[11px] text-[var(--v2-muted)] md:flex">
                <span>חי</span>
                <button
                  type="button"
                  className={`relative h-5 w-9 rounded-full ${emergencyMode === EMERGENCY_MODES.LIVE ? "bg-[var(--v2-accent)]" : "bg-[var(--v2-line)]"}`}
                  disabled={opsDisabled}
                  onClick={() => onToggleMode(emergencyMode !== EMERGENCY_MODES.LIVE)}
                  aria-label="החלפת מצב חי/תרגיל"
                >
                  <span className={`absolute top-0.5 h-4 w-4 rounded-full bg-white transition ${emergencyMode === EMERGENCY_MODES.LIVE ? "start-0.5" : "end-0.5"}`} />
                </button>
                <span>תרגיל</span>
              </div>
            )}
            {isAdmin && (
              <button
                type="button"
                className={`v2-btn v2-btn-sm hidden text-white md:inline-flex ${isDrill ? "bg-amber-500 border-amber-500" : "bg-red-600 border-red-600"}`}
                disabled={opsDisabled}
                onClick={() => setShowGreenEyes(true)}
              >
                {isDrill ? "תרגיל" : "ירוק בעיניים"}
              </button>
            )}
            {isAdmin && (
              <button type="button" className="v2-btn v2-btn-sm hidden bg-emerald-600 text-white border-emerald-600 md:inline-flex" disabled={opsDisabled} onClick={() => setShowEndEmergency(true)}>
                {isDrill ? "סיים תרגיל" : "סיים אירוע"}
              </button>
            )}
            {isAdmin && (
              <button type="button" className="hidden rounded-full p-1.5 hover:bg-[var(--v2-bg)] md:inline-flex" onClick={() => setShowAdminPanel(true)} title="פאנל ניהול">
                <Settings className="h-4 w-4 text-[var(--v2-muted)]" />
              </button>
            )}
            <Button size="sm" className="hidden bg-[var(--v2-accent)] px-3 text-white hover:bg-[#244a8f] sm:inline-flex" onClick={() => router.push("/tasks?new=1")}>
              + משימה
            </Button>
            <div className="flex min-w-0 items-center gap-2 text-sm">
              <span className="grid h-8 w-8 place-items-center rounded-full bg-[var(--v2-accent-soft)] text-xs font-semibold text-[var(--v2-accent)]">
                {(alias || "א").slice(0, 1)}
              </span>
              <div className="hidden min-w-0 max-w-[9rem] flex-col leading-tight lg:flex">
                <span className="truncate font-medium">{alias ? `שלום ${alias}` : ""}</span>
                {(department || APP_VERSION) && (
                  <span className="truncate text-[10px] text-[var(--v2-muted)]">
                    {[department, APP_VERSION].filter(Boolean).join(" · ")}
                  </span>
                )}
              </div>
            </div>
            <button type="button" className="rounded-full p-1.5 hover:bg-[var(--v2-bg)] md:hidden" onClick={() => setMoreOpen(true)} aria-label="תפריט">
              <Menu className="h-5 w-5" />
            </button>
          </div>
        </header>

        <div className="ert-shell-body flex min-h-0 min-w-0 flex-1 overflow-x-clip">
          {!fullWork && (
            <aside className="ert-shell-sidebar sticky top-14 hidden h-[calc(100dvh-56px)] w-[220px] shrink-0 border-l border-[var(--v2-line)] bg-white p-2 md:block">
              <div className="px-2 pb-1 pt-2 text-[11px] font-medium text-[var(--v2-muted)]">תפריט - גרור לסידור</div>
              <DndContext sensors={sensors} collisionDetection={closestCenter} modifiers={[restrictToVerticalAxis, restrictToParentElement]} onDragEnd={onNavDragEnd}>
                <SortableContext items={navItems.map((item) => item.href)} strategy={verticalListSortingStrategy}>
                  {navItems.map((item) => (
                    <SortableNavRow key={item.href} item={item} active={navActive(item.href)} counts={counts} />
                  ))}
                </SortableContext>
              </DndContext>
              <div className="px-2 pb-1 pt-4 text-[11px] font-medium text-[var(--v2-muted)]">ניהול</div>
              {isAdmin && (
                <button type="button" className="mb-0.5 flex w-full items-center gap-2 rounded-lg px-3 py-2 text-right text-[13.5px] hover:bg-[var(--v2-bg)]" onClick={() => setShowAdminPanel(true)}>
                  ⚙ ניהול
                </button>
              )}
              {isAdmin && (
                <Link href="/drill-sandbox" className={`mb-0.5 flex items-center gap-2 rounded-lg px-3 py-2 text-[13.5px] hover:bg-[var(--v2-bg)] ${pathname === "/drill-sandbox" ? "bg-[var(--v2-accent-soft)] font-semibold text-[var(--v2-accent)]" : ""}`}>
                  ארגז חול לתרגיל
                </Link>
              )}
              <Link href="/classic" className="mb-0.5 flex items-center gap-2 rounded-lg px-3 py-2 text-[13.5px] font-medium text-[var(--v2-accent)] hover:bg-[var(--v2-bg)]">
                עיצוב ישן
              </Link>
              <button
                className="mt-6 w-full rounded-lg px-3 py-2 text-right text-sm text-red-600 hover:bg-red-50"
                onClick={() => signOut(auth).then(() => router.push("/login"))}
              >
                התנתק
              </button>
            </aside>
          )}

          <main
            className={
              fullWork
                ? "ert-shell-main flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden px-2 pt-2"
                : "v2-main ert-shell-main min-w-0 flex-1 overflow-auto px-3 pt-4 sm:px-5"
            }
          >
            {fullWork ? (
              <Suspense fallback={<div className="v2-sub p-6">טוען מצב עבודה…</div>}>
                <FullWorkMode
                  initialLayout={workspaceMode.layout}
                  onPersistLayout={persistLayout}
                  onExit={() => setWorkspaceEnabled(false)}
                />
              </Suspense>
            ) : (
              children
            )}
          </main>
        </div>

        <nav
          aria-label="ניווט ראשי"
          className="v2-bottom-nav ert-shell-tabs fixed bottom-0 right-0 left-0 z-30 grid border-t border-[var(--v2-line)] bg-white/95 shadow-[0_-6px_20px_rgba(27,58,120,0.08)] backdrop-blur-md md:hidden"
          style={{ gridTemplateColumns: `repeat(${navItems.length}, minmax(0, 1fr))` }}
        >
          {navItems.map((tab) => {
            const active = navActive(tab.href);
            const badge =
              tab.href === "/status" ? { value: counts.openEvents, color: "v2-chip" }
              : tab.href === "/residents" ? { value: counts.needHelp, color: "v2-chip" }
              : tab.href === "/tasks" ? { value: counts.overdue, color: "bg-[var(--v2-ink)] text-white" }
              : tab.href === "/whatsapp" ? { value: counts.unreadChats, color: "bg-[var(--v2-cyan)] text-white" }
              : null;
            return (
              <Link
                key={tab.href}
                href={tab.href}
                aria-current={active ? "page" : undefined}
                className="v2-bottom-nav-item"
              >
                <span className={`v2-bottom-nav-pill ${active ? "v2-nav-on" : "text-[var(--v2-muted)]"}`}>
                  {tab.icon}
                  {badge && badge.value > 0 && (
                    <span className={`absolute -top-0.5 -left-0.5 min-w-[17px] rounded-full px-1 text-center text-[10px] font-bold leading-[17px] ${badge.color}`}>
                      {badge.value}
                    </span>
                  )}
                </span>
                <span className={`v2-bottom-nav-label ${active ? "font-semibold text-[var(--v2-accent)]" : "text-[var(--v2-muted)]"}`}>{tab.label}</span>
              </Link>
            );
          })}
        </nav>

        {moreOpen && (
          <div className="fixed inset-0 z-[60] bg-black/40 md:hidden" onClick={() => setMoreOpen(false)}>
            <div
              className="absolute bottom-0 right-0 left-0 flex max-h-[calc(100dvh-env(safe-area-inset-top,0px)-24px)] flex-col overflow-hidden rounded-t-2xl bg-white shadow-2xl"
              role="dialog"
              aria-modal="true"
              aria-label="תפריט נוסף"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex shrink-0 items-center justify-between border-b border-[var(--v2-line)] px-4 py-3">
                <div className="text-sm font-bold text-[var(--v2-ink)]">עוד</div>
                <button
                  type="button"
                  className="grid h-9 w-9 place-items-center rounded-lg text-[var(--v2-muted)] hover:bg-[var(--v2-bg)] hover:text-[var(--v2-ink)]"
                  aria-label="סגירה"
                  onClick={() => setMoreOpen(false)}
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-3 pb-[max(16px,env(safe-area-inset-bottom,0px))]">
                <button
                  className="block w-full rounded-lg px-3 py-2.5 text-right hover:bg-[var(--v2-bg)] md:hidden"
                  onClick={() => {
                    setMoreOpen(false);
                    setWorkspaceEnabled(!fullWork);
                  }}
                >
                  {fullWork ? "חזרה למסכים" : "מצב עבודה מלא"}
                </button>
                <button className="block w-full rounded-lg px-3 py-2.5 text-right hover:bg-[var(--v2-bg)]" onClick={() => { setMoreOpen(false); router.push("/tasks?new=1"); }}>+ משימה</button>
                {isAdmin && (
                  <button className="block w-full rounded-lg px-3 py-2.5 text-right hover:bg-[var(--v2-bg)]" disabled={opsDisabled} onClick={() => { setMoreOpen(false); onToggleMode(emergencyMode !== EMERGENCY_MODES.LIVE); }}>
                    מצב: {emergencyModeLabel}
                  </button>
                )}
                {isAdmin && (
                  <button className="block w-full rounded-lg px-3 py-2.5 text-right text-red-600 hover:bg-[var(--v2-bg)]" disabled={opsDisabled} onClick={() => { setMoreOpen(false); setShowGreenEyes(true); }}>
                    {isDrill ? "הפעל תרגיל" : "ירוק בעיניים"}
                  </button>
                )}
                {isAdmin && (
                  <button className="block w-full rounded-lg px-3 py-2.5 text-right hover:bg-[var(--v2-bg)]" disabled={opsDisabled} onClick={() => { setMoreOpen(false); setShowEndEmergency(true); }}>
                    {isDrill ? "סיים תרגיל" : "סיים אירוע"}
                  </button>
                )}
                {isAdmin && (
                  <button className="block w-full rounded-lg px-3 py-2.5 text-right hover:bg-[var(--v2-bg)]" onClick={() => { setMoreOpen(false); setShowAdminPanel(true); }}>
                    ניהול
                  </button>
                )}
                {isAdmin && (
                  <Link className="block rounded-lg px-3 py-2.5 hover:bg-[var(--v2-bg)]" href="/drill-sandbox" onClick={() => setMoreOpen(false)}>
                    ארגז חול לתרגיל
                  </Link>
                )}
                <div className="flex flex-wrap items-center gap-3 px-3 py-2.5">
                  <NotesAndLinks section="notes" />
                  <NotesAndLinks section="links" />
                </div>
                <Link className="block rounded-lg px-3 py-2.5 font-medium text-[var(--v2-accent)] hover:bg-[var(--v2-bg)]" href="/classic" onClick={() => setMoreOpen(false)}>
                  עיצוב ישן
                </Link>
                <button className="w-full rounded-lg px-3 py-2.5 text-right text-red-600 hover:bg-red-50" onClick={() => signOut(auth).then(() => router.push("/login"))}>
                  התנתק
                </button>
              </div>
            </div>
          </div>
        )}

        <AdminPanel
          open={showAdminPanel}
          onClose={() => setShowAdminPanel(false)}
          taskCategories={taskCategories}
          onCategoriesChange={setTaskCategories}
          onOpenLogs={() => setShowAdminLogs(true)}
          currentUser={currentUser}
        />
        <AdminLogsPanel open={showAdminLogs} onClose={() => setShowAdminLogs(false)} />

        <Dialog open={showGreenEyes} onOpenChange={setShowGreenEyes}>
          <DialogContent className="bg-white text-right" dir="rtl">
            <DialogHeader>
              <DialogTitle>{isDrill ? "הפעלת תרגיל ירוק בעיניים" : "הפעלת נוהל ירוק בעיניים"}</DialogTitle>
            </DialogHeader>
            {isDrill && <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-800">מצב תרגיל — תישלח הודעת תרגיל בלבד</div>}
            <p className="text-sm">{isDrill ? "האם אתה בטוח שאתה רוצה להפעיל תרגיל?" : "האם אתה בטוח שאתה רוצה להפעיל נוהל ירוק בעיניים?"}</p>
            {activeSource?.sheetId && (
              <div className="break-words rounded border bg-[var(--v2-bg)] p-2 text-xs text-[var(--v2-muted)]">
                {`מקור תושבים: ${emergencyModeLabel} / ${activeSource.sheetName || "גיליון1"}${
                  activeSource.lastVerified?.residentCount !== undefined
                    ? ` / ${activeSource.lastVerified.residentCount} תושבים אומתו`
                    : ""
                }`}
              </div>
            )}
            <DialogFooter className="flex-row flex-wrap justify-start gap-2 pt-2">
              <button className={`v2-btn flex-1 text-white sm:flex-initial ${isDrill ? "bg-amber-500 border-amber-500" : "bg-red-600 border-red-600"}`} type="button" onClick={onGreenEyes}>
                {isDrill ? "הפעל תרגיל" : "כן"}
              </button>
              <button className="v2-btn" type="button" onClick={() => setShowGreenEyes(false)}>לא</button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        <Dialog open={showEndEmergency} onOpenChange={setShowEndEmergency}>
          <DialogContent className="bg-white" dir="rtl">
            <DialogHeader>
              <DialogTitle className="text-red-600">{isDrill ? "סיום תרגיל" : "סיום אירוע חירום"}</DialogTitle>
            </DialogHeader>
            <div className="space-y-3 text-sm">
              <p className="break-words">
                <strong>מזהה אירוע:</strong> {emergencyEventId}
              </p>
              <p className="break-words">
                <strong>שם אירוע:</strong> יומן אירועים - חמ&quot;ל ({emergencyEventId})
              </p>
              <div className="rounded border border-red-200 bg-red-50 p-3 text-red-900">
                <p className="mb-2 font-semibold">
                  {isDrill
                    ? "שים לב: פעולה זו תייצא את כל הנתונים לקובץ CSV ותאפס את המערכת לתרגיל הבא:"
                    : "שים לב: פעולה זו תייצא את כל הנתונים לקובץ CSV ותנקה את המערכת לאירוע הבא:"}
                </p>
                <ul className="list-disc space-y-1 pe-5 text-xs">
                  <li>יומן אירועים</li>
                  <li>משימות</li>
                  <li>סטטוסי תושבים → ללא סטטוס</li>
                  <li>הודעה אחרונה לציבור + סיכום יומן אירועים + כח אדם (ווידג׳טים)</li>
                  <li>תרגיל ארגז חול פעיל יסומן כהסתיים</li>
                  <li>מחיקת תושבים / משימות / לידים</li>
                </ul>
              </div>
            </div>
            <DialogFooter className="flex-row flex-wrap justify-start gap-2 pt-2">
              <button className="v2-btn flex-1 bg-red-600 text-white border-red-600 sm:flex-initial" type="button" onClick={onEndEmergency}>
                {isDrill ? "סיים תרגיל וייצא נתונים" : "סיים אירוע וייצא נתונים"}
              </button>
              <button className="v2-btn" type="button" onClick={() => setShowEndEmergency(false)}>ביטול</button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </div>
    </TooltipProvider>
  );
}
