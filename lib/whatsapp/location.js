import { MESSAGE_TYPES } from "./constants.js";

const COORD_PAIR_RE = /([+-]?\d{1,2}(?:\.\d+)?)\s*,\s*([+-]?\d{1,3}(?:\.\d+)?)/;
const URL_RE = /https?:\/\/[^\s<>()]+/gi;
const GEO_URI_RE = /geo:([+-]?\d{1,2}(?:\.\d+)?),([+-]?\d{1,3}(?:\.\d+)?)(?:[^\s]*)?/i;

function cleanString(value) {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed || null;
}

function cleanHttpUrl(value) {
  const text = cleanString(value);
  if (!text) return null;
  return /^https?:\/\//i.test(text) ? text : null;
}

function parseNumberStrict(value) {
  if (value === null || value === undefined || typeof value === "boolean") return null;
  if (typeof value === "string" && !value.trim()) return null;
  const num = Number(value);
  return Number.isFinite(num) ? num : null;
}

/** Validates latitude (-90..90) and longitude (-180..180) without turning empty/null into 0. */
export function parseCoordinates(latValue, lngValue) {
  const latitude = parseNumberStrict(latValue);
  const longitude = parseNumberStrict(lngValue);
  if (latitude === null || longitude === null) return null;
  if (latitude < -90 || latitude > 90 || longitude < -180 || longitude > 180) return null;
  return { latitude, longitude };
}

/** Normalizes a WhatsApp/Meta location object into `{ latitude, longitude, name, address, url }`. */
export function normalizeLocation(value) {
  if (!value || typeof value !== "object") return null;
  const coords = parseCoordinates(value.latitude ?? value.lat, value.longitude ?? value.lng);
  if (!coords) return null;
  return {
    latitude: coords.latitude,
    longitude: coords.longitude,
    name: cleanString(value.name ?? value.label),
    address: cleanString(value.address),
    url: cleanHttpUrl(value.url),
  };
}

export function extractLocationFromMetaMessage(message) {
  if (!message || typeof message !== "object") return null;
  return normalizeLocation(message.location);
}

export function formatCoordinates(latitude, longitude, digits = 5) {
  const coords = parseCoordinates(latitude, longitude);
  if (!coords) return "";
  return `${coords.latitude.toFixed(digits)}, ${coords.longitude.toFixed(digits)}`;
}

export function formatLocationPreview(location, fallbackRaw = null) {
  const name = cleanString(location?.name ?? fallbackRaw?.name);
  const address = cleanString(location?.address ?? fallbackRaw?.address);
  if (name && address) {
    return address.includes(name) ? `📍 ${address}` : `📍 ${name} · ${address}`;
  }
  if (name) return `📍 ${name}`;
  if (address) return `📍 ${address}`;
  const coords = formatCoordinates(location?.latitude, location?.longitude);
  if (coords) return `📍 ${coords}`;
  return "📍 מיקום";
}

function decodeLabel(raw) {
  const text = cleanString(raw);
  if (!text) return null;
  try {
    return cleanString(decodeURIComponent(text.replace(/\+/g, " ")));
  } catch {
    return text.replace(/\+/g, " ").trim() || null;
  }
}

function parseCoordParamValue(raw) {
  const text = cleanString(raw);
  if (!text) return null;
  // Support "loc:32.08,34.78", "ll.32.08,34.78", "32.08,34.78(Label)"
  const stripped = text.replace(/^(?:loc:|ll\.)/i, "").trim();
  const match = stripped.match(/^([+-]?\d{1,2}(?:\.\d+)?)\s*,\s*([+-]?\d{1,3}(?:\.\d+)?)(?:\s*\(([^)]+)\))?$/);
  if (!match) return null;
  const coords = parseCoordinates(match[1], match[2]);
  if (!coords) return null;
  return { ...coords, name: cleanString(match[3]) };
}

function isSupportedMapHost(hostname) {
  const host = String(hostname || "").toLowerCase();
  if (!host) return false;
  if (host === "maps.apple.com") return true;
  if (host === "waze.com" || host.endsWith(".waze.com")) return true;
  if (host === "openstreetmap.org" || host.endsWith(".openstreetmap.org")) return true;
  if (host === "maps.google.com" || host.startsWith("maps.google.")) return true;
  if (host === "google.com" || host === "www.google.com" || /(?:^|\.)google\.[a-z.]+$/.test(host)) return true;
  return false;
}

function parseLocationFromMapUrl(rawUrl) {
  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return null;
  }
  const host = parsed.hostname.toLowerCase();
  if (!isSupportedMapHost(host)) return null;

  const isGenericGoogleHost = host !== "maps.google.com" && !host.startsWith("maps.google.") && /(?:^|\.)google\.[a-z.]+$/.test(host);
  if (isGenericGoogleHost && !parsed.pathname.startsWith("/maps")) return null;

  let coords = null;
  let name = null;

  // 1. Google Maps exact pin data parameters (!3dLAT!4dLNG) take priority over viewport @LAT,LNG.
  const dataPinMatch = rawUrl.match(/!3d([+-]?\d{1,2}(?:\.\d+)?)!4d([+-]?\d{1,3}(?:\.\d+)?)/);
  if (dataPinMatch) {
    coords = parseCoordinates(dataPinMatch[1], dataPinMatch[2]);
  }

  // 2. OpenStreetMap explicit mlat/mlon query params.
  if (!coords) {
    coords = parseCoordinates(parsed.searchParams.get("mlat"), parsed.searchParams.get("mlon"));
  }

  // 3. Common coordinate query params (Google Maps, Apple Maps, Waze).
  if (!coords) {
    for (const key of ["q", "query", "ll", "sll", "center", "destination", "daddr", "to"]) {
      const value = parsed.searchParams.get(key);
      if (!value) continue;
      const fromParam = parseCoordParamValue(value);
      if (fromParam) {
        coords = { latitude: fromParam.latitude, longitude: fromParam.longitude };
        if (fromParam.name) name = fromParam.name;
        break;
      }
    }
  }

  // 4. Google Maps viewport /@lat,lng or /dir//lat,lng or /place/lat,lng path segments.
  if (!coords) {
    const atMatch = parsed.pathname.match(/@([+-]?\d{1,2}(?:\.\d+)?),([+-]?\d{1,3}(?:\.\d+)?)/);
    if (atMatch) coords = parseCoordinates(atMatch[1], atMatch[2]);
  }
  if (!coords) {
    const dirMatch = parsed.pathname.match(/\/(?:dir\/[^/]*|place)\/([+-]?\d{1,2}(?:\.\d+)?),([+-]?\d{1,3}(?:\.\d+)?)/);
    if (dirMatch) coords = parseCoordinates(dirMatch[1], dirMatch[2]);
  }

  // 5. OpenStreetMap hash #map=zoom/lat/lng.
  if (!coords && parsed.hash) {
    const osmHash = parsed.hash.match(/#map=\d+\/([+-]?\d{1,2}(?:\.\d+)?)\/([+-]?\d{1,3}(?:\.\d+)?)/);
    if (osmHash) coords = parseCoordinates(osmHash[1], osmHash[2]);
  }

  if (!coords) return null;

  // Optional human-readable place name from /place/<Name>/ or Apple Maps q= param.
  if (!name) {
    const placeMatch = parsed.pathname.match(/\/maps\/place\/([^/@]+)/);
    if (placeMatch) {
      const decoded = decodeLabel(placeMatch[1]);
      if (decoded && !parseCoordParamValue(decoded)) name = decoded;
    }
  }
  if (!name && host === "maps.apple.com") {
    const q = decodeLabel(parsed.searchParams.get("q"));
    if (q && !parseCoordParamValue(q)) name = q;
  }

  return {
    latitude: coords.latitude,
    longitude: coords.longitude,
    name,
    address: null,
    url: parsed.toString(),
  };
}

/** Extracts a shared location from map links (Google Maps, Waze, Apple Maps, OSM, geo:) or legacy 📍 body. */
export function extractLocationFromText(text, { allowPinTextFallback = false } = {}) {
  const input = cleanString(text);
  if (!input) return null;

  const urls = input.match(URL_RE) || [];
  for (const candidate of urls) {
    const trimmed = candidate.replace(/[).,;!?\]>"']+$/, "");
    const parsed = parseLocationFromMapUrl(trimmed);
    if (parsed) return parsed;
  }

  const geoMatch = input.match(GEO_URI_RE);
  if (geoMatch) {
    const coords = parseCoordinates(geoMatch[1], geoMatch[2]);
    if (coords) {
      const labelMatch = geoMatch[0].match(/\(([^)]+)\)/);
      return {
        latitude: coords.latitude,
        longitude: coords.longitude,
        name: decodeLabel(labelMatch?.[1]),
        address: null,
        url: null,
      };
    }
  }

  if (allowPinTextFallback) {
    const pinIndex = input.indexOf("📍");
    const target = pinIndex >= 0 ? input.slice(pinIndex + "📍".length) : input;
    const match = target.match(COORD_PAIR_RE);
    if (match) {
      const coords = parseCoordinates(match[1], match[2]);
      if (coords) {
        const prefix = pinIndex > 0 ? cleanString(input.slice(0, pinIndex)) : null;
        return {
          latitude: coords.latitude,
          longitude: coords.longitude,
          name: prefix,
          address: null,
          url: null,
        };
      }
    }
  }

  return null;
}

/**
 * Resolves a message's location from:
 * 1. Persisted `message.location`
 * 2. Legacy `message.raw.location` (for already-ingested Meta webhooks)
 * 3. Legacy `type === "location"` body text (`📍 lat,lng`)
 * 4. Map coordinate URLs embedded in text messages
 */
export function extractMessageLocation(message) {
  if (!message || typeof message !== "object") return null;

  const direct = normalizeLocation(message.location);
  if (direct) return { ...direct, source: "native" };

  const fromRaw = normalizeLocation(message.raw?.location);
  if (fromRaw) return { ...fromRaw, source: "native" };

  if (message.type === MESSAGE_TYPES.LOCATION) {
    const fromPinBody = extractLocationFromText(message.body, { allowPinTextFallback: true });
    if (fromPinBody) return { ...fromPinBody, source: "native" };
    return null;
  }

  const fromText = extractLocationFromText(message.body);
  if (fromText) return { ...fromText, source: "link" };

  return null;
}

export function buildGoogleMapsUrl(latitude, longitude) {
  const coords = parseCoordinates(latitude, longitude);
  if (!coords) return "";
  return `https://www.google.com/maps?q=${coords.latitude},${coords.longitude}`;
}

export function buildWazeUrl(latitude, longitude) {
  const coords = parseCoordinates(latitude, longitude);
  if (!coords) return "";
  return `https://waze.com/ul?ll=${coords.latitude},${coords.longitude}&navigate=yes`;
}

export function buildDashboardMapHref({
  latitude,
  longitude,
  label = null,
  address = null,
  sender = null,
  conversationId = null,
  residentId = null,
} = {}) {
  const coords = parseCoordinates(latitude, longitude);
  if (!coords) return "/map";
  const params = new URLSearchParams({
    lat: String(coords.latitude),
    lng: String(coords.longitude),
  });
  if (cleanString(label)) params.set("label", cleanString(label));
  if (cleanString(address)) params.set("address", cleanString(address));
  if (cleanString(sender)) params.set("sender", cleanString(sender));
  if (cleanString(conversationId)) params.set("conversationId", cleanString(conversationId));
  if (cleanString(residentId)) params.set("residentId", cleanString(residentId));
  return `/map?${params.toString()}`;
}

export function parseDashboardMapLocation(searchParams) {
  if (!searchParams || typeof searchParams.get !== "function") return null;
  const coords = parseCoordinates(searchParams.get("lat"), searchParams.get("lng"));
  if (!coords) return null;
  return {
    lat: coords.latitude,
    lng: coords.longitude,
    label: cleanString(searchParams.get("label")),
    address: cleanString(searchParams.get("address")),
    sender: cleanString(searchParams.get("sender")),
    conversationId: cleanString(searchParams.get("conversationId")),
    residentId: cleanString(searchParams.get("residentId")),
  };
}
