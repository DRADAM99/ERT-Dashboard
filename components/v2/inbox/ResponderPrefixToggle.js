"use client";

import { formatResponderPrefix } from "@/lib/whatsapp/responder";

const REASON_HINT = {
  first_reply: "הודעה ראשונה בשיחה",
  handoff: "החלפת נציג בשיחה",
  stale_reply: "עברו יותר מ-24 שעות מהמענה האחרון",
};

/**
 * Compact RTL indicator above the WhatsApp composer showing when the next outbound
 * reply will prepend the staff member's full name, with a quick toggle for this message.
 */
export default function ResponderPrefixToggle({
  staffName = "",
  reason = "",
  enabled = false,
  alreadyInText = false,
  disabled = false,
  onToggle,
}) {
  if (!staffName) return null;
  const prefix = formatResponderPrefix(staffName);
  const reasonLabel = REASON_HINT[reason] || "";
  const title = enabled
    ? `יצורף בראש ההודעה: ${prefix}${reasonLabel ? ` (${reasonLabel})` : ""} · לחיצה לביטול להודעה זו`
    : `שם השולח לא יצורף להודעה זו · לחיצה לצרף את ${staffName}`;

  return (
    <div className="mb-1.5 flex items-center justify-between gap-2 px-1" dir="rtl">
      <button
        type="button"
        className={`v2-wa-responder-chip${enabled ? " is-on" : ""}`}
        aria-pressed={enabled}
        disabled={disabled}
        title={title}
        onClick={onToggle}
      >
        <span className="v2-wa-responder-dot" aria-hidden="true" />
        <span className="min-w-0 truncate">
          {enabled ? (
            alreadyInText ? (
              <>
                שם השולח כבר מופיע בהודעה: <strong>{staffName}</strong>
              </>
            ) : (
              <>
                מצרף שם שולח: <strong>{staffName}</strong>
              </>
            )
          ) : (
            <>ללא שם שולח ({staffName})</>
          )}
        </span>
        <span className="v2-wa-responder-action shrink-0">{enabled ? "בטל" : "צרף"}</span>
      </button>
    </div>
  );
}
