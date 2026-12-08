"use client";

import Link from "next/link";
import { displayResidentStatus, getFieldValue, residentName, residentStatus } from "@/lib/residents";
import { formatDateTime, residentStatusDotClass } from "@/components/v2/format";
import { formatWhatsAppPhone } from "@/lib/whatsapp/constants";

function Field({ label, value }) {
  if (!value) return null;
  return (
    <div className="shrink-0">
      <div className="text-[10px] text-[var(--v2-muted)]">{label}</div>
      <div className="text-sm">{value}</div>
    </div>
  );
}

/** Strip under the chat header: the linked resident's name, status and address. */
export default function ContactPanel({ conversation, resident }) {
  if (!resident) {
    return (
      <div className="border-b border-[var(--v2-line)] bg-[var(--v2-bg)] px-3 py-2 text-xs text-[var(--v2-muted)]">
        אין תושב מקושר למספר {formatWhatsAppPhone(conversation?.customerPhone)} — המספר לא נמצא ברשימת התושבים
      </div>
    );
  }

  const status = residentStatus(resident);
  const neighborhood = getFieldValue(resident, "שכונה");
  const house = getFieldValue(resident, "מספר בית");
  const address = [neighborhood, house].filter(Boolean).join(" ");
  const notes = getFieldValue(resident, "הערות");

  return (
    <div className="border-b border-[var(--v2-line)] bg-[var(--v2-bg)] px-3 py-2">
      <div className="flex flex-wrap items-start gap-x-5 gap-y-1.5">
        <div className="shrink-0">
          <div className="text-[10px] text-[var(--v2-muted)]">תושב</div>
          <Link href={`/residents?open=${encodeURIComponent(resident.id)}`} className="text-sm font-semibold text-[var(--v2-accent)] hover:underline">
            {residentName(resident)}
          </Link>
        </div>
        <div className="shrink-0">
          <div className="text-[10px] text-[var(--v2-muted)]">סטטוס</div>
          <span className="v2-pill inline-flex items-center gap-1.5 text-sm">
            <i className={`v2-dot ${residentStatusDotClass(status)}`} />
            {displayResidentStatus(status)}
          </span>
        </div>
        <Field label="כתובת" value={address} />
        <Field label="תגובה אחרונה" value={resident.lastReply ? String(resident.lastReply) : ""} />
        <Field label="עודכן" value={resident.lastReplyAt ? formatDateTime(resident.lastReplyAt) : ""} />
        {notes && (
          <div className="min-w-[160px] flex-1">
            <div className="text-[10px] text-[var(--v2-muted)]">הערות</div>
            <div className="max-h-12 overflow-auto whitespace-pre-wrap break-words rounded-lg bg-white px-2 py-1 text-xs">{notes}</div>
          </div>
        )}
      </div>
    </div>
  );
}
