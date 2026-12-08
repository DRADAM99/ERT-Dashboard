"use client";

import { useEffect, useMemo, useState } from "react";
import { authFetchJson } from "@/lib/whatsapp/client";
import { renderTemplateText } from "@/lib/whatsapp/templates";

/**
 * Approved templates (from the active inbox provider) for a closed 24-hour window. Variables are body-only
 * ({{1}}, {{2}}…); the preview shows exactly what the resident will receive.
 */
export default function TemplatePicker({ open, onClose, onSend, sending = false }) {
  const [templates, setTemplates] = useState([]);
  const [source, setSource] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [selectedKey, setSelectedKey] = useState("");
  const [params, setParams] = useState([]);

  useEffect(() => {
    if (!open) return undefined;
    let cancelled = false;
    setLoading(true);
    setError("");
    authFetchJson("/api/whatsapp/templates", { method: "GET" })
      .then((data) => {
        if (cancelled) return;
        setTemplates(Array.isArray(data?.templates) ? data.templates : []);
        setSource(data?.source || "");
      })
      .catch((err) => !cancelled && setError(err.message))
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
  }, [open]);

  const selected = useMemo(
    () => templates.find((t) => t.id === selectedKey) || null,
    [templates, selectedKey]
  );

  useEffect(() => {
    setParams(Array.from({ length: selected?.paramCount || 0 }, () => ""));
  }, [selected]);

  if (!open) return null;

  const ready = selected && params.every((value) => value.trim());

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onClick={onClose}>
      <div
        className="max-h-[85dvh] w-full max-w-lg overflow-auto rounded-2xl bg-white p-4 text-[var(--v2-ink,#1a2e52)]"
        dir="rtl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-1 flex items-center justify-between">
          <h3 className="text-base font-bold">שליחת תבנית מאושרת</h3>
          <button type="button" className="text-[var(--v2-muted)]" aria-label="סגירה" onClick={onClose}>
            ✕
          </button>
        </div>
        <p className="mb-3 text-xs text-[var(--v2-muted)]">
          חלון 24 השעות סגור, ולכן אפשר לשלוח רק תבנית מאושרת. כשהתושב יענה, החלון ייפתח שוב להודעות רגילות.
        </p>

        {loading && <div className="py-6 text-center text-sm text-[var(--v2-muted)]">טוען תבניות…</div>}
        {error && <div className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</div>}
        {!loading && !error && templates.length === 0 && (
          <div className="rounded-lg bg-[var(--v2-bg)] p-3 text-sm text-[var(--v2-muted)]">
            אין תבניות מאושרות. יש ליצור ולאשר תבניות ב-WhatsApp Manager בחשבון ההודעות של הדשבורד, ולהגדיר בשרת WHATSAPP_MESSAGING_ACCOUNT_ID (או WHATSAPP_BUSINESS_ACCOUNT_ID). בלי אלה מוצגות תבניות ירוק בעיניים מהגדרות הספק.
          </div>
        )}

        {templates.length > 0 && (
          <div className="space-y-3">
            <select className="v2-select w-full" value={selectedKey} onChange={(e) => setSelectedKey(e.target.value)}>
              <option value="">בחרו תבנית…</option>
              {templates.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name} · {t.language}
                  {t.category ? ` · ${t.category}` : ""}
                </option>
              ))}
            </select>

            {selected && (
              <>
                {params.map((value, index) => (
                  <label key={index} className="block">
                    <span className="v2-label">{`משתנה {{${index + 1}}}`}</span>
                    <input
                      className="v2-search w-full"
                      value={value}
                      onChange={(e) => setParams((prev) => prev.map((p, i) => (i === index ? e.target.value : p)))}
                    />
                  </label>
                ))}
                <div>
                  <span className="v2-label">תצוגה מקדימה</span>
                  <div className="whitespace-pre-wrap rounded-lg bg-[var(--v2-bg)] p-3 text-sm">
                    {renderTemplateText(selected, params) ||
                      (source === "settings" ? `תבנית ${selected.name} (התוכן מוגדר אצל הספק)` : "—")}
                  </div>
                </div>
              </>
            )}
          </div>
        )}

        <div className="mt-4 flex justify-start gap-2">
          <button
            type="button"
            className="v2-btn v2-btn-primary"
            disabled={!ready || sending}
            onClick={() => onSend({ templateId: selected.id, params })}
          >
            {sending ? "שולח…" : "שלח תבנית"}
          </button>
          <button type="button" className="v2-btn" onClick={onClose}>
            ביטול
          </button>
        </div>
      </div>
    </div>
  );
}
