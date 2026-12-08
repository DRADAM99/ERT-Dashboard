"use client";

import Link from "next/link";
import { MapPin } from "lucide-react";
import { buildDashboardMapHref, formatCoordinates } from "@/lib/whatsapp/location";

/**
 * Interactive shared-location card for WhatsApp bubbles.
 * Clicking anywhere on the card navigates into the Dashboard's built-in `/map` view.
 */
export default function LocationAttachment({
  location,
  conversationId = null,
  senderName = null,
  residentId = null,
  className = "",
}) {
  if (!location) return null;

  const title = location.name || location.address || "מיקום משותף";
  const subtitle = location.name && location.address && location.address !== location.name ? location.address : null;
  const coordsText = formatCoordinates(location.latitude, location.longitude);
  const mapHref = buildDashboardMapHref({
    latitude: location.latitude,
    longitude: location.longitude,
    label: location.name || null,
    address: location.address || null,
    sender: senderName || null,
    conversationId,
    residentId,
  });

  return (
    <Link
      href={mapHref}
      className={`group block w-[260px] max-w-full overflow-hidden rounded-xl border border-[var(--v2-line)] bg-white text-right text-[var(--v2-ink)] no-underline shadow-sm transition hover:border-[var(--v2-accent)] hover:shadow-md focus:outline-none focus:ring-2 focus:ring-[var(--v2-accent)] ${className}`}
      aria-label={`פתח במפה: ${title}`}
    >
      <div
        className="relative flex h-20 w-full items-center justify-center overflow-hidden border-b border-[var(--v2-line)]"
        style={{
          backgroundColor: "#e6f2f5",
          backgroundImage:
            "linear-gradient(to right, rgba(27,58,120,0.08) 1px, transparent 1px), linear-gradient(to bottom, rgba(27,58,120,0.08) 1px, transparent 1px)",
          backgroundSize: "20px 20px",
        }}
      >
        <span className="absolute right-2 top-2 rounded-full bg-white/90 px-2 py-0.5 text-[10px] font-semibold text-[var(--v2-accent)] shadow-sm">
          מיקום משותף
        </span>
        <span className="grid h-10 w-10 place-items-center rounded-full bg-[#dc2626] text-white shadow-md ring-4 ring-white/80 transition group-hover:scale-105">
          <MapPin className="h-5 w-5" aria-hidden="true" />
        </span>
      </div>

      <div className="space-y-1 p-2.5">
        <div className="line-clamp-2 text-[13px] font-bold leading-snug text-[var(--v2-ink)]">{title}</div>
        {subtitle && <div className="line-clamp-2 text-[11.5px] leading-snug text-[var(--v2-muted)]">{subtitle}</div>}
        {coordsText && (
          <div className="text-[11px] tabular-nums text-[var(--v2-muted)]" dir="ltr">
            {coordsText}
          </div>
        )}
        <div className="pt-1">
          <span className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-[var(--v2-accent)] px-3 py-1.5 text-xs font-semibold text-white transition group-hover:opacity-95">
            <MapPin className="h-3.5 w-3.5" aria-hidden="true" />
            פתח במפה
          </span>
        </div>
      </div>
    </Link>
  );
}
