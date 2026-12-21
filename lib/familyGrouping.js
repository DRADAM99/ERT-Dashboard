import { getFieldValue, residentName, residentStatus, toIsraelDialDigits } from "./residents.js";

export const HOUSEHOLD_COLLECTION = "residentHouseholdMembers";

export function fieldText(row, field) {
  const value = getFieldValue(row, field);
  if (value == null) return "";
  return String(value).trim();
}

export function familyNumber(row) {
  return fieldText(row, "מספר משפחה");
}

export function familyKey(row) {
  const number = familyNumber(row);
  if (number) return `fam:${number}`;
  return `solo:${row?.id || row?.rowIndex || residentName(row)}`;
}

export function hasUsablePhone(row) {
  return Boolean(toIsraelDialDigits(fieldText(row, "טלפון") || row?.normalizedPhone || ""));
}

export function isHouseholdOnly(row) {
  return Boolean(row?.householdOnly) || !hasUsablePhone(row);
}

export function canResidentAct(row) {
  return Boolean(row?.id) && hasUsablePhone(row) && !row?.householdOnly;
}

export function sheetOrder(row, fallback = 0) {
  const value = Number(row?.rowIndex);
  return Number.isFinite(value) && value > 0 ? value : fallback;
}

function ageGroupText(row) {
  return String(row?.["קבוצת גיל"] || "").trim();
}

export function isAdultMember(row) {
  const role = fieldText(row, "הורה/ילד");
  if (role) {
    if (/הורה/.test(role)) return true;
    if (/ילד|תינוק|נער/.test(role)) return false;
  }

  const ageGroup = ageGroupText(row);
  if (ageGroup) {
    if (/ילד|תינוק|נער/.test(ageGroup)) return false;
    if (/בוגר|הורה|מבוגר/.test(ageGroup)) return true;
  }

  const age = Number(String(row?.["גיל"] ?? "").replace(/[^\d.]/g, ""));
  if (Number.isFinite(age) && age > 0 && age < 130) return age >= 18;

  const year = Number(String(row?.["שנת לידה"] ?? "").replace(/[^\d]/g, ""));
  const nowYear = new Date().getFullYear();
  if (year >= 1900 && year <= nowYear) return nowYear - year >= 18;

  return false;
}

export function pickMainLastName(members = []) {
  const ordered = members
    .map((row, index) => ({ row, index }))
    .sort((a, b) => sheetOrder(a.row, a.index + 1) - sheetOrder(b.row, b.index + 1))
    .map((item) => item.row);

  const counts = new Map();
  ordered.forEach((member) => {
    const last = fieldText(member, "שם משפחה");
    if (!last) return;
    counts.set(last, (counts.get(last) || 0) + 1);
  });

  let best = 0;
  counts.forEach((count) => {
    if (count > best) best = count;
  });
  const tied = [...counts.entries()].filter(([, count]) => count === best).map(([name]) => name);
  if (tied.length === 1) return tied[0];
  if (!tied.length) return fieldText(ordered[0], "שם משפחה") || "ללא שם";

  const adult = ordered.find(
    (member) => isAdultMember(member) && tied.includes(fieldText(member, "שם משפחה"))
  );
  if (adult) return fieldText(adult, "שם משפחה");

  const firstTied = ordered.find((member) => tied.includes(fieldText(member, "שם משפחה")));
  return firstTied ? fieldText(firstTied, "שם משפחה") : tied[0];
}

export function compareMembersByName(a, b) {
  const last = fieldText(a, "שם משפחה").localeCompare(fieldText(b, "שם משפחה"), "he");
  if (last) return last;
  const first = fieldText(a, "שם פרטי").localeCompare(fieldText(b, "שם פרטי"), "he");
  if (first) return first;
  return sheetOrder(a) - sheetOrder(b);
}

export function groupIntoFamilies(people = [], { sortDirection = "asc" } = {}) {
  const buckets = new Map();
  people.forEach((row, index) => {
    const key = familyKey(row);
    if (!buckets.has(key)) buckets.set(key, []);
    buckets.get(key).push({ row, index });
  });

  const families = [];
  buckets.forEach((items, key) => {
    const members = items
      .sort((a, b) => sheetOrder(a.row, a.index + 1) - sheetOrder(b.row, b.index + 1))
      .map((item) => item.row);
    families.push({
      key,
      familyNumber: familyNumber(members[0]),
      mainLastName: pickMainLastName(members),
      members: [...members].sort(compareMembersByName),
      singleton: members.length === 1,
    });
  });

  const direction = sortDirection === "desc" ? -1 : 1;
  families.sort((a, b) => {
    const byName = a.mainLastName.localeCompare(b.mainLastName, "he");
    if (byName) return direction * byName;
    return direction * String(a.familyNumber || a.key).localeCompare(String(b.familyNumber || b.key), "he");
  });
  return families;
}

export function familyPeopleCount(families = []) {
  return families.reduce((sum, family) => sum + family.members.length, 0);
}

export function firstActionableMember(families = []) {
  for (const family of families) {
    const found = family.members.find((member) => canResidentAct(member));
    if (found) return found;
  }
  return null;
}

export function searchQueryActive({ queryText = "", searchQuery = "" } = {}) {
  return Boolean(String(queryText || searchQuery || "").trim());
}

export function v2StrictFiltersMatch(row, { selectedStatuses = [], advancedFilters = [] } = {}) {
  const status = residentStatus(row);
  if (selectedStatuses.length && !selectedStatuses.includes(status)) return false;
  if (advancedFilters.some((filter) => fieldText(row, filter.field) !== filter.value)) return false;
  return true;
}

export function v2SearchMatches(row, { queryText = "" } = {}) {
  const q = String(queryText || "").trim().toLowerCase();
  if (!q) return true;
  const hay = [
    residentName(row),
    fieldText(row, "שם פרטי"),
    fieldText(row, "שם משפחה"),
    fieldText(row, "טלפון"),
    fieldText(row, "שכונה"),
    fieldText(row, "הורה/ילד"),
    fieldText(row, "סטטוס מגורים"),
    residentStatus(row),
  ]
    .join(" ")
    .toLowerCase();
  return hay.includes(q);
}

export function v2PersonMatches(row, options = {}) {
  return v2StrictFiltersMatch(row, options) && v2SearchMatches(row, options);
}

export function classicStrictFiltersMatch(
  row,
  { selectedStatusFilters = [], advancedFilters = [], getValue, statusKey = "סטטוס" } = {}
) {
  const read = getValue || ((item, field) => fieldText(item, field));
  if (selectedStatusFilters.length > 0) {
    const status = String(read(row, statusKey) || "");
    const matchesStatus = selectedStatusFilters.some((item) =>
      item === "ללא סטטוס" ? !status : status === item
    );
    if (!matchesStatus) return false;
  }
  if (advancedFilters.some((filter) => read(row, filter.field) !== filter.value)) return false;
  return true;
}

export function classicSearchMatches(row, { searchQuery = "", getValue } = {}) {
  const q = String(searchQuery || "").trim().toLowerCase();
  if (!q) return true;
  const read = getValue || ((item, field) => fieldText(item, field));
  const first = String(read(row, "שם פרטי") || "").toLowerCase();
  const last = String(read(row, "שם משפחה") || "").toLowerCase();
  return first.includes(q) || last.includes(q);
}

export function classicPersonMatches(row, options = {}) {
  return classicStrictFiltersMatch(row, options) && classicSearchMatches(row, options);
}

export function filtersAreActive({
  queryText = "",
  searchQuery = "",
  selectedStatuses = [],
  selectedStatusFilters = [],
  advancedFilters = [],
} = {}) {
  return Boolean(
    searchQueryActive({ queryText, searchQuery }) ||
      selectedStatuses.length ||
      selectedStatusFilters.length ||
      advancedFilters.length
  );
}

/**
 * Build visible family groups.
 *
 * Strict filters (status / advanced / neighborhood): keep only matching people —
 * never pull in non-matching relatives.
 * Search text: if any remaining member matches the query, keep the whole
 * (already strict-filtered) family; callers highlight search hits separately.
 */
export function visibleFamilies(people, matchers, options = {}) {
  // Back-compat: visibleFamilies(people, matchesFn, options)
  if (typeof matchers === "function") {
    const matchedIds = new Set(people.filter((row) => matchers(row)).map((row) => row.id));
    return groupIntoFamilies(people, options).filter((family) =>
      family.members.some((member) => matchedIds.has(member.id))
    );
  }

  const {
    strictMatch = () => true,
    searchMatch = () => true,
    searchActive = false,
  } = matchers || {};

  const strictPeople = people.filter((row) => strictMatch(row));
  const families = groupIntoFamilies(strictPeople, options);
  if (!searchActive) return families;

  return families.filter((family) => family.members.some((member) => searchMatch(member)));
}

export function searchMatchedIds(people, searchMatch, { searchActive = false } = {}) {
  const ids = new Set();
  if (!searchActive) return ids;
  people.forEach((row) => {
    if (searchMatch(row)) ids.add(row.id);
  });
  return ids;
}

export function groupedCountLabel({ families, people, totalFamilies, totalPeople, filtered }) {
  if (!filtered) return `${families} משפחות · ${people} אנשים`;
  return `${families} משפחות · ${people} אנשים מתוך ${totalFamilies} משפחות · ${totalPeople} אנשים`;
}
