"use client";

import { Fragment, memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  DndContext,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import {
  SortableContext,
  arrayMove,
  horizontalListSortingStrategy,
  useSortable,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import {
  GripVertical,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  RotateCcw,
  X,
} from "lucide-react";
import EventLogWorkspace from "@/components/v2/EventLogWorkspace";
import InboxWorkspace from "@/components/v2/InboxWorkspace";
import MapWorkspace from "@/components/v2/MapWorkspace";
import ResidentsWorkspace from "@/components/v2/ResidentsWorkspace";
import TasksWorkspace from "@/components/v2/TasksWorkspace";
import WidgetSitrepDashboard from "@/components/v2/WidgetSitrepDashboard";
import {
  DEFAULT_WIDTHS,
  MIN_WIDTH,
  MAX_WIDTH,
  PANE_META,
  availablePanes,
  defaultLayout,
  normalizeLayout,
} from "@/lib/workspaceMode";

const COLLAPSED_SIZE = 44;

const MapPane = memo(function MapPane() {
  return <MapWorkspace embedded />;
});

const WhatsappPane = memo(function WhatsappPane() {
  return <InboxWorkspace embedded />;
});

const TasksPane = memo(function TasksPane() {
  return <TasksWorkspace embedded />;
});

const ResidentsPane = memo(function ResidentsPane() {
  const [view, setView] = useState("split");
  return <ResidentsWorkspace embedded view={view} onViewChange={setView} />;
});

const StatusPane = memo(function StatusPane() {
  return (
    <WidgetSitrepDashboard
      embedded
      initialDataSource="live"
      showDemoToggle={false}
    />
  );
});

const EventsPane = memo(function EventsPane() {
  return <EventLogWorkspace embedded />;
});

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function ResizeHandle({ onDragStart }) {
  return (
    <button
      type="button"
      className="ws-mock-resize"
      aria-label="שנה רוחב פאנלים"
      title="גרור לשינוי רוחב"
      onMouseDown={onDragStart}
    />
  );
}

function SortablePaneShell({ id, widthPx, collapsed, children, onCollapseToggle }) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id });
  const meta = PANE_META[id];
  const style = {
    flex: collapsed ? `0 0 ${COLLAPSED_SIZE}px` : `1 1 ${widthPx}px`,
    width: collapsed ? COLLAPSED_SIZE : "auto",
    maxWidth: collapsed ? COLLAPSED_SIZE : "none",
    minWidth: collapsed ? COLLAPSED_SIZE : MIN_WIDTH[id] || 280,
    height: "100%",
    minHeight: 0,
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.72 : 1,
    zIndex: isDragging ? 8 : 1,
  };

  return (
    <section
      ref={setNodeRef}
      style={style}
      className={`ws-mock-pane ws-mock-${id}${collapsed ? " is-collapsed" : ""}${isDragging ? " is-dragging" : ""}`}
      aria-label={meta.label}
      data-pane={id}
    >
      {collapsed ? (
        <button type="button" className="ws-mock-rail" onClick={() => onCollapseToggle(id, false)} title={`פתח ${meta.label}`}>
          <PanelLeftOpen className="h-4 w-4" />
          <span>{meta.label}</span>
          <span
            className="ws-mock-rail-grip"
            title="גרור לשינוי סדר"
            {...attributes}
            {...listeners}
            onClick={(event) => event.stopPropagation()}
          >
            <GripVertical className="h-3.5 w-3.5" />
          </span>
        </button>
      ) : (
        children({ dragHandleProps: { ...attributes, ...listeners }, onCollapse: () => onCollapseToggle(id, true) })
      )}
    </section>
  );
}

function PaneBody({ id }) {
  if (id === "map") return <MapPane />;
  if (id === "whatsapp") return <WhatsappPane />;
  if (id === "tasks") return <TasksPane />;
  if (id === "residents") return <ResidentsPane />;
  if (id === "status") return <StatusPane />;
  if (id === "events") return <EventsPane />;
  return null;
}

export default function FullWorkMode({ initialLayout, onPersistLayout, onExit }) {
  const router = useRouter();
  const [layout, setLayout] = useState(() => normalizeLayout(initialLayout));
  const [catalogOpen, setCatalogOpen] = useState(false);
  const dirtyRef = useRef(false);
  const dragRef = useRef(null);

  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 8 } }));
  const addable = useMemo(() => availablePanes(layout), [layout]);

  const updateLayout = useCallback((updater) => {
    dirtyRef.current = true;
    setLayout((prev) => normalizeLayout(typeof updater === "function" ? updater(prev) : updater));
  }, []);

  useEffect(() => {
    if (dirtyRef.current) return;
    setLayout((prev) => {
      const next = normalizeLayout(initialLayout);
      return JSON.stringify(prev) === JSON.stringify(next) ? prev : next;
    });
  }, [initialLayout]);

  useEffect(() => {
    const timer = window.setTimeout(() => onPersistLayout?.(layout), 500);
    return () => window.clearTimeout(timer);
  }, [layout, onPersistLayout]);

  const paneSize = useCallback(
    (id) => (layout.collapsed[id] ? COLLAPSED_SIZE : layout.widths[id] || DEFAULT_WIDTHS[id]),
    [layout]
  );

  const onCollapseToggle = useCallback(
    (id, collapsed) => {
      updateLayout((prev) => ({
        ...prev,
        collapsed: { ...prev.collapsed, [id]: collapsed },
      }));
    },
    [updateLayout]
  );

  const onDragEnd = (event) => {
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    updateLayout((prev) => {
      const oldIndex = prev.order.indexOf(active.id);
      const newIndex = prev.order.indexOf(over.id);
      if (oldIndex < 0 || newIndex < 0) return prev;
      return { ...prev, order: arrayMove(prev.order, oldIndex, newIndex) };
    });
  };

  useEffect(() => {
    function onMove(event) {
      const drag = dragRef.current;
      if (!drag) return;
      const delta = event.clientX - drag.startX;
      setLayout((prev) => {
        if (prev.collapsed[drag.leftId] || prev.collapsed[drag.rightId]) return prev;
        dirtyRef.current = true;
        return {
          ...prev,
          widths: {
            ...prev.widths,
            [drag.leftId]: clamp(drag.leftStart + delta, MIN_WIDTH[drag.leftId], MAX_WIDTH[drag.leftId]),
            [drag.rightId]: clamp(drag.rightStart - delta, MIN_WIDTH[drag.rightId], MAX_WIDTH[drag.rightId]),
          },
        };
      });
    }
    function onUp() {
      dragRef.current = null;
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
    }
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
    return () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
  }, []);

  const startBorderDrag = (leftId, rightId, event) => {
    event.preventDefault();
    dragRef.current = {
      leftId,
      rightId,
      startX: event.clientX,
      leftStart: layout.widths[leftId],
      rightStart: layout.widths[rightId],
    };
    document.body.style.cursor = "col-resize";
    document.body.style.userSelect = "none";
  };

  const addPane = (id) => {
    updateLayout((prev) => {
      if (prev.order.includes(id)) return prev;
      return {
        ...prev,
        order: [...prev.order, id],
        widths: {
          ...prev.widths,
          [id]: prev.widths[id] || DEFAULT_WIDTHS[id],
        },
        collapsed: { ...prev.collapsed, [id]: false },
      };
    });
    setCatalogOpen(false);
  };

  const removePane = (id) => {
    updateLayout((prev) => {
      if (prev.order.length <= 1) return prev;
      return { ...prev, order: prev.order.filter((paneId) => paneId !== id) };
    });
  };

  const leave = (href) => {
    onExit?.();
    if (href) router.push(href);
  };

  const renderPaneContent = (id, { dragHandleProps, onCollapse }) => {
    const meta = PANE_META[id];
    return (
      <>
        <header className="ws-mock-pane-h">
          <div className="ws-mock-pane-title">
            <button
              type="button"
              className="ws-mock-drag"
              title="גרור לשינוי סדר הפאנלים"
              aria-label={`גרור לשינוי סדר · ${meta.label}`}
              {...dragHandleProps}
            >
              <GripVertical className="h-4 w-4" />
            </button>
            {meta.label}
          </div>
          <div className="ws-mock-pane-actions">
            <button
              type="button"
              className="v2-btn v2-btn-sm ws-mock-collapse"
              aria-label={`כווץ ${meta.label}`}
              onClick={onCollapse}
            >
              <PanelLeftClose className="h-3.5 w-3.5" />
              כווץ
            </button>
            {layout.order.length > 1 && (
              <button
                type="button"
                className="v2-btn v2-btn-sm"
                aria-label={`הסר ${meta.label}`}
                title="הסר פאנל"
                onClick={() => removePane(id)}
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        </header>
        <div className="ws-mock-pane-measure">
          <PaneBody id={id} />
        </div>
      </>
    );
  };

  return (
    <div className="ws-live" dir="rtl">
      <div className="ws-live-bar">
        <span>בחרו פאנלים, גררו לסידור, והגבול משנה רוחב</span>
        <div className="ws-live-bar-actions">
          <div className="ws-add-wrap">
            <button
              type="button"
              className="v2-btn v2-btn-sm"
              disabled={addable.length === 0}
              onClick={() => setCatalogOpen((open) => !open)}
            >
              <Plus className="h-3.5 w-3.5" />
              הוסף פאנל
            </button>
            {catalogOpen && addable.length > 0 && (
              <div className="ws-add-menu" role="menu">
                {addable.map((id) => (
                  <button key={id} type="button" role="menuitem" onClick={() => addPane(id)}>
                    {PANE_META[id].label}
                  </button>
                ))}
              </div>
            )}
          </div>
          <button type="button" className="v2-btn v2-btn-sm" onClick={() => updateLayout(defaultLayout())}>
            <RotateCcw className="h-3.5 w-3.5" />
            איפוס פריסה
          </button>
        </div>
      </div>

      <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
        <SortableContext items={layout.order} strategy={horizontalListSortingStrategy}>
          <div className="ws-mock-panes">
            {layout.order.map((id, index) => (
              <Fragment key={id}>
                {index > 0 && (
                  <ResizeHandle
                    onDragStart={(event) => startBorderDrag(layout.order[index - 1], id, event)}
                  />
                )}
                <SortablePaneShell
                  id={id}
                  widthPx={paneSize(id)}
                  collapsed={Boolean(layout.collapsed[id])}
                  onCollapseToggle={onCollapseToggle}
                >
                  {(shell) => renderPaneContent(id, shell)}
                </SortablePaneShell>
              </Fragment>
            ))}
          </div>
        </SortableContext>
      </DndContext>

      <div className="ws-mock-mobile">
        <p className="v2-h1">מצב עבודה מלא</p>
        <p className="v2-sub">הפאנלים זמינים במסך מחשב. בטלפון נשארים המסכים הרגילים.</p>
        <div className="v2-row">
          <button type="button" className="v2-btn" onClick={() => leave("/map")}>מפה</button>
          <button type="button" className="v2-btn" onClick={() => leave("/whatsapp")}>וואטסאפ</button>
          <button type="button" className="v2-btn" onClick={() => leave("/tasks")}>משימות</button>
          <button type="button" className="v2-btn" onClick={() => leave("/status")}>תמונת מצב</button>
          <button type="button" className="v2-btn v2-btn-primary" onClick={() => leave()}>חזרה למסכים</button>
        </div>
      </div>
    </div>
  );
}
