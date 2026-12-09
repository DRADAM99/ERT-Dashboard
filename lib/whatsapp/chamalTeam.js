/**
 * Chat-assignment helpers for the חמ״ל / חמ"ל operations desk team.
 *
 * User team membership lives on Firestore `users.department` (string).
 * Hebrew gershayim (U+05F4) and ASCII/curly quotes are treated as equivalent.
 */

export const CHAMAL_DEPARTMENT = 'חמ"ל';

/** Normalize quote-like characters and trim so חמ"ל / חמ״ל match. */
export function normalizeHebrewQuotes(value) {
  return String(value ?? "")
    .trim()
    .replace(/[\u05F4"'\u201C\u201D\u2018\u2019`]/g, '"');
}

function membershipValues(user) {
  if (!user || typeof user !== "object") return [];

  const values = [];
  const push = (raw) => {
    if (raw == null) return;
    if (Array.isArray(raw)) {
      raw.forEach(push);
      return;
    }
    const text = String(raw).trim();
    if (text) values.push(text);
  };

  push(user.department);
  push(user.departments);
  push(user.team);
  push(user.teams);

  return values;
}

/** True when the user belongs to the חמ"ל department/team. */
export function isChamalTeamUser(user) {
  const target = normalizeHebrewQuotes(CHAMAL_DEPARTMENT);
  return membershipValues(user).some((value) => normalizeHebrewQuotes(value) === target);
}

function userLabel(user) {
  return user?.alias || user?.email || "";
}

/**
 * Build the selectable assignee list for WhatsApp "שיוך שיחה".
 * Only חמ"ל members are included; the current user appears once at the top when eligible.
 */
export function buildChamalAssignmentUsers({ users = [], currentUser = null, currentUserData = null, alias = "" } = {}) {
  const map = new Map();

  for (const user of users || []) {
    if (!user?.id || !isChamalTeamUser(user)) continue;
    map.set(user.id, user);
  }

  const selfId = currentUser?.uid || currentUserData?.uid || null;
  if (selfId) {
    const selfFromUsers = (users || []).find((user) => user?.id === selfId) || null;
    const selfCandidate = {
      ...(selfFromUsers || {}),
      id: selfId,
      email: currentUser?.email || currentUserData?.email || selfFromUsers?.email || "",
      alias: alias || currentUserData?.alias || selfFromUsers?.alias || currentUser?.email || "",
      department: currentUserData?.department || selfFromUsers?.department || "",
      departments: currentUserData?.departments || selfFromUsers?.departments,
      team: currentUserData?.team || selfFromUsers?.team,
      teams: currentUserData?.teams || selfFromUsers?.teams,
    };

    if (isChamalTeamUser(selfCandidate)) {
      map.set(selfId, { ...(map.get(selfId) || {}), ...selfCandidate });
    } else {
      map.delete(selfId);
    }
  }

  return [...map.values()].sort((a, b) => {
    if (selfId) {
      if (a.id === selfId) return -1;
      if (b.id === selfId) return 1;
    }
    return userLabel(a).localeCompare(userLabel(b), "he");
  });
}

/**
 * Resolve the currently assigned user for the trigger label.
 * Looks across all users so a legacy non-חמ"ל assignee still displays.
 */
export function resolveAssignedUser({ users = [], assignedTo = null, fallbackUsers = [] } = {}) {
  if (!assignedTo) return null;
  const pools = [...(users || []), ...(fallbackUsers || [])];
  return (
    pools.find(
      (user) =>
        user &&
        (user.id === assignedTo || user.email === assignedTo || user.alias === assignedTo)
    ) || null
  );
}
