"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Crosshair, ExternalLink, MapPin, MessageCircle, X } from "lucide-react";
import { useData } from "@/app/context/DataContext";
import { useToast } from "@/components/ui/use-toast";
import { NEED_HELP_STATUSES, getFieldValue, residentName, residentStatus } from "@/lib/residents";
import { residentStatusDotClass } from "@/components/v2/format";
import ResidentRecord from "@/components/v2/ResidentRecord";
import RecordOverlay from "@/components/v2/RecordOverlay";
import { buildEmergencyMapSrc } from "@/lib/mapConfig";
import { buildGoogleMapsUrl, buildWazeUrl, formatCoordinates } from "@/lib/whatsapp/location";

export default function MapWorkspace({ openResidentId, sharedLocation = null, embedded = false }) {
  const router = useRouter();
  const { toast } = useToast();
  const { residents, mapConfig } = useData();
  const [selected, setSelected] = useState(null);
  const iframeRef = useRef(null);

  const mapSrc = useMemo(() => buildEmergencyMapSrc(mapConfig, sharedLocation), [mapConfig, sharedLocation]);

  useEffect(() => {
    const handleMessage = (event) => {
      if (event.origin !== window.location.origin) return;
      if (event.data?.type === "COPY_LOCATION" && event.data?.url) {
        navigator.clipboard
          ?.writeText(event.data.url)
          .then(() => toast({ title: "קישור המיקום הועתק", variant: "success" }))
          .catch(() => {});
      }
      if (event.data?.type === "OPEN_WHATSAPP_CONVERSATION" && event.data?.conversationId) {
        router.push(`/whatsapp?open=${encodeURIComponent(String(event.data.conversationId))}`);
      }
    };
    window.addEventListener("message", handleMessage);
    return () => window.removeEventListener("message", handleMessage);
  }, [router, toast]);

  useEffect(() => {
    if (!openResidentId) return;
    const found = (residents || []).find((row) => row.id === openResidentId);
    if (found) setSelected(found);
  }, [openResidentId, residents]);

  const needHelp = useMemo(
    () => (residents || []).filter((row) => NEED_HELP_STATUSES.includes(residentStatus(row))),
    [residents]
  );

  const sharedResident = useMemo(() => {
    if (!sharedLocation?.residentId) return null;
    return (residents || []).find((row) => row.id === sharedLocation.residentId) || null;
  }, [residents, sharedLocation?.residentId]);

  const liveSelected = selected ? (residents || []).find((row) => row.id === selected.id) || selected : null;

  const recenterSharedLocation = () => {
    if (!sharedLocation) return;
    try {
      iframeRef.current?.contentWindow?.postMessage(
        {
          type: "FOCUS_SHARED_LOCATION",
          location: {
            lat: sharedLocation.lat,
            lng: sharedLocation.lng,
            label: sharedLocation.label,
            address: sharedLocation.address,
            sender: sharedLocation.sender,
            conversationId: sharedLocation.conversationId,
          },
        },
        window.location.origin
      );
    } catch {
      /* ignore */
    }
  };

  const clearSharedLocation = () => {
    try {
      iframeRef.current?.contentWindow?.postMessage({ type: "CLEAR_SHARED_LOCATION" }, window.location.origin);
    } catch {
      /* ignore */
    }
    router.replace("/map");
  };

  const googleMapsUrl = sharedLocation ? buildGoogleMapsUrl(sharedLocation.lat, sharedLocation.lng) : "";
  const wazeUrl = sharedLocation ? buildWazeUrl(sharedLocation.lat, sharedLocation.lng) : "";
  const sharedCoords = sharedLocation ? formatCoordinates(sharedLocation.lat, sharedLocation.lng) : "";
  const sharedHeading =
    sharedLocation?.sender ||
    (sharedResident ? residentName(sharedResident) : null) ||
    sharedLocation?.label ||
    "מיקום משותף מוואטסאפ";
  const sharedDetails = [
    sharedLocation?.label && sharedLocation.label !== sharedHeading ? sharedLocation.label : null,
    sharedLocation?.address && sharedLocation.address !== sharedLocation.label ? sharedLocation.address : null,
  ]
    .filter(Boolean)
    .join(" · ");

  return (
    <div className={embedded ? "ert-embedded-fill" : "v2-page-fill"}>
      {!embedded && (
      <div className="v2-toolbar">
        <div>
          <h1 className="v2-h1">מפת מיקומי חירום</h1>
          <p className="v2-sub">תושבים שצריכים מענה לצד המפה החיה</p>
        </div>
        <div className="v2-row">
          <span className="v2-pill"><i className="v2-dot v2-st-help" /> זקוקים לסיוע</span>
          <span className="v2-pill"><i className="v2-dot v2-st-unsure" /> לא בטוח</span>
          <span className="v2-pill"><i className="v2-dot v2-st-hurt" /> פצוע</span>
        </div>
      </div>
      )}

      {sharedLocation && (
        <div className="v2-card mb-3 flex flex-wrap items-center justify-between gap-2.5 border-[#fca5a5] bg-[#fff5f5] px-3.5 py-2.5">
          <div className="flex min-w-0 items-start gap-2.5">
            <span className="mt-0.5 grid h-8 w-8 shrink-0 place-items-center rounded-full bg-[#dc2626] text-white shadow-sm">
              <MapPin className="h-4 w-4" aria-hidden="true" />
            </span>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                <span className="rounded-full bg-[#fee2e2] px-2 py-0.5 text-[11px] font-bold text-[#991b1b]">
                  מיקום משותף מוואטסאפ
                </span>
                {sharedResident ? (
                  <button
                    type="button"
                    className="truncate text-sm font-bold text-[var(--v2-accent)] hover:underline"
                    onClick={() => setSelected(sharedResident)}
                  >
                    {sharedHeading}
                  </button>
                ) : (
                  <span className="truncate text-sm font-bold text-[var(--v2-ink)]">{sharedHeading}</span>
                )}
              </div>
              <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[var(--v2-muted)]">
                {sharedDetails && <span className="break-words text-[var(--v2-ink)]">{sharedDetails}</span>}
                {sharedCoords && (
                  <span className="tabular-nums" dir="ltr">
                    {sharedCoords}
                  </span>
                )}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {sharedLocation.conversationId && (
              <Link
                href={`/whatsapp?open=${encodeURIComponent(sharedLocation.conversationId)}`}
                className="v2-btn v2-btn-primary v2-btn-sm no-underline"
              >
                <MessageCircle className="h-3.5 w-3.5" aria-hidden="true" />
                חזרה לשיחה
              </Link>
            )}
            <button type="button" className="v2-btn v2-btn-sm" onClick={recenterSharedLocation}>
              <Crosshair className="h-3.5 w-3.5" aria-hidden="true" />
              מרכז למיקום
            </button>
            {googleMapsUrl && (
              <a
                href={googleMapsUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="v2-btn v2-btn-sm no-underline"
              >
                <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                Google Maps
              </a>
            )}
            {wazeUrl && (
              <a
                href={wazeUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="v2-btn v2-btn-sm no-underline"
              >
                <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                Waze
              </a>
            )}
            <button
              type="button"
              className="v2-btn v2-btn-sm"
              onClick={clearSharedLocation}
              aria-label="סגור סימון מיקום"
              title="סגור סימון מיקום"
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>
        </div>
      )}

      <div className="grid min-h-0 flex-1 gap-3 lg:grid-cols-[280px_1fr]">
        <div className="v2-card min-h-0 overflow-auto">
          {needHelp.length === 0 && <div className="p-4 text-sm text-[var(--v2-muted)]">אין תושבים שסומנו כצריכים מענה.</div>}
          {needHelp.map((row) => (
            <Link
              key={row.id}
              href={`/residents?open=${row.id}`}
              className={`v2-split-row no-underline text-[var(--v2-ink)] ${liveSelected?.id === row.id ? "on" : ""}`}
            >
              <i className={`v2-tab ${residentStatusDotClass(residentStatus(row))}`} />
              <div>
                <div className="n">{residentName(row)}</div>
                <div className="m">{residentStatus(row)} · {getFieldValue(row, "שכונה") || "ללא שכונה"}</div>
              </div>
            </Link>
          ))}
        </div>
        <div className="v2-card min-h-[48vh] overflow-hidden lg:min-h-0">
          <iframe
            ref={iframeRef}
            src={mapSrc}
            className="h-full w-full min-h-[48vh] border-0 lg:min-h-full"
            title="Emergency Locator Map"
            allow="geolocation clipboard-write"
          />
        </div>
      </div>

      <RecordOverlay open={!!liveSelected} onClose={() => setSelected(null)}>
        {liveSelected && (
          <ResidentRecord key={liveSelected.id} resident={liveSelected} variant="sheet" onClose={() => setSelected(null)} />
        )}
      </RecordOverlay>
    </div>
  );
}
