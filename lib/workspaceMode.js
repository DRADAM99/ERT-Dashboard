// Full-work layout. Source of truth: Firestore users/{uid}.workspaceMode.
// A localStorage copy under ert_workspace_mode_v1:<uid> paints before the user doc loads.

export const PANE_IDS = ["map", "whatsapp", "tasks", "residents", "status", "events"];

export const PANE_META = {
  map: { label: "מפה", href: "/map" },
  whatsapp: { label: "וואטסאפ", href: "/whatsapp" },
  tasks: { label: "משימות", href: "/tasks" },
  residents: { label: "תושבים", href: "/residents" },
  status: { label: "תמונת מצב", href: "/status" },
  events: { label: "יומן", href: "/events" },
};

export const MIN_WIDTH = {
  map: 320,
  whatsapp: 280,
  tasks: 280,
  residents: 280,
  status: 320,
  events: 280,
};

export const MAX_WIDTH = {
  map: 900,
  whatsapp: 720,
  tasks: 720,
  residents: 720,
  status: 900,
  events: 720,
};

export const DEFAULT_WIDTHS = {
  map: 480,
  whatsapp: 520,
  tasks: 480,
  residents: 420,
  status: 480,
  events: 420,
};

export const DEFAULT_ORDER = ["map", "whatsapp", "tasks"];

const PANE_SET = new Set(PANE_IDS);

export function workspaceModeKey(uid) {
  return `ert_workspace_mode_v1:${uid}`;
}

export function defaultLayout() {
  const collapsed = {};
  PANE_IDS.forEach((id) => {
    collapsed[id] = false;
  });
  return {
    order: [...DEFAULT_ORDER],
    widths: { ...DEFAULT_WIDTHS },
    collapsed,
  };
}

export function defaultWorkspaceMode() {
  return { enabled: false, layout: defaultLayout() };
}

function uniqueValidOrder(inputOrder) {
  const seen = new Set();
  const order = [];
  if (Array.isArray(inputOrder)) {
    inputOrder.forEach((id) => {
      if (!PANE_SET.has(id) || seen.has(id)) return;
      seen.add(id);
      order.push(id);
    });
  }
  return order;
}

export function normalizeLayout(input) {
  const base = defaultLayout();
  if (!input || typeof input !== "object") return base;

  let order = uniqueValidOrder(input.order);
  if (order.length === 0) order = [...DEFAULT_ORDER];

  const widths = { ...base.widths };
  PANE_IDS.forEach((id) => {
    const value = Number(input.widths?.[id]);
    if (Number.isFinite(value)) {
      widths[id] = Math.min(MAX_WIDTH[id], Math.max(MIN_WIDTH[id], Math.round(value)));
    }
  });

  const collapsed = { ...base.collapsed };
  PANE_IDS.forEach((id) => {
    if (typeof input.collapsed?.[id] === "boolean") collapsed[id] = input.collapsed[id];
  });

  return { order, widths, collapsed };
}

export function availablePanes(layout) {
  const active = new Set(normalizeLayout(layout).order);
  return PANE_IDS.filter((id) => !active.has(id));
}

export function toRemoteWorkspaceMode(mode) {
  const layout = normalizeLayout(mode?.layout);
  return {
    enabled: Boolean(mode?.enabled),
    layout: {
      order: layout.order,
      widths: layout.widths,
      collapsed: layout.collapsed,
    },
  };
}

export function readLocalWorkspaceMode(storage, uid) {
  if (!storage || !uid) return null;
  try {
    const raw = storage.getItem(workspaceModeKey(uid));
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return null;
    return {
      enabled: Boolean(parsed.enabled),
      layout: normalizeLayout(parsed.layout),
    };
  } catch {
    return null;
  }
}

export function writeLocalWorkspaceMode(storage, uid, mode) {
  if (!storage || !uid) return;
  storage.setItem(workspaceModeKey(uid), JSON.stringify(toRemoteWorkspaceMode(mode)));
}

/** Remote account value wins; local cache fills the gap. */
export function mergeWorkspaceMode(remote, local) {
  if (remote && typeof remote === "object") {
    return {
      enabled: Boolean(remote.enabled),
      layout: normalizeLayout(remote.layout),
    };
  }
  if (local) {
    return {
      enabled: Boolean(local.enabled),
      layout: normalizeLayout(local.layout),
    };
  }
  return defaultWorkspaceMode();
}
