export const MAP_CONFIG_DOC = { collection: "systemSettings", id: "mapConfig" };

/** Fallback when mapConfig is unset — matches live locator Tel Aviv defaults. */
export const DEFAULT_MAP_CENTER = {
  lat: 32.0853,
  lng: 34.7818,
  zoom: 12,
};

export const DEFAULT_YISHUV_ZOOM = 14;
export const SHARED_LOCATION_ZOOM = 17;

function parseFinite(value) {
  if (value === null || value === undefined || typeof value === "boolean") return null;
  if (typeof value === "string" && !value.trim()) return null;
  const num = Number(value);
  return Number.isFinite(num) ? num : null;
}

export function normalizeMapConfig(data = {}) {
  const lat = parseFinite(data?.lat);
  const lng = parseFinite(data?.lng);
  const zoom = parseFinite(data?.zoom);
  return {
    yishuvName: typeof data?.yishuvName === "string" ? data.yishuvName : "",
    lat: lat !== null ? lat : DEFAULT_MAP_CENTER.lat,
    lng: lng !== null ? lng : DEFAULT_MAP_CENTER.lng,
    zoom: zoom !== null && zoom > 0 ? zoom : DEFAULT_MAP_CENTER.zoom,
    geocodedAddress: typeof data?.geocodedAddress === "string" ? data.geocodedAddress : "",
  };
}

/** Same-origin ops map served from public/emergency-map/. */
export function buildEmergencyMapSrc(mapConfig, sharedLocation = null) {
  const cfg = normalizeMapConfig(mapConfig);
  const pinLat = parseFinite(sharedLocation?.lat ?? sharedLocation?.latitude);
  const pinLng = parseFinite(sharedLocation?.lng ?? sharedLocation?.longitude);
  const hasSharedPin =
    pinLat !== null && pinLng !== null && pinLat >= -90 && pinLat <= 90 && pinLng >= -180 && pinLng <= 180;

  const params = new URLSearchParams({
    lat: String(hasSharedPin ? pinLat : cfg.lat),
    lng: String(hasSharedPin ? pinLng : cfg.lng),
    zoom: String(hasSharedPin ? SHARED_LOCATION_ZOOM : cfg.zoom),
  });

  if (hasSharedPin) {
    params.set("pinLat", String(pinLat));
    params.set("pinLng", String(pinLng));
    if (sharedLocation?.label) params.set("pinLabel", String(sharedLocation.label));
    if (sharedLocation?.address) params.set("pinAddress", String(sharedLocation.address));
    if (sharedLocation?.sender) params.set("pinSender", String(sharedLocation.sender));
    if (sharedLocation?.conversationId) params.set("conversationId", String(sharedLocation.conversationId));
  }

  return `/emergency-map/map.html?${params.toString()}`;
}
