"use client";

import { useEffect, useState } from "react";
import { doc, onSnapshot, serverTimestamp, setDoc } from "firebase/firestore";
import { db } from "@/firebase";
import { GREEN_EYES_PROVIDERS, WHATSAPP_PROVIDER_SETTINGS_DOC } from "@/lib/whatsapp/constants";

const EMPTY_TEMPLATES = { live: { name: "", language: "he" }, drill: { name: "", language: "he" } };

/**
 * Admin-only green-eyes provider switch (systemSettings/whatsappProvider).
 * A missing doc or anything other than "meta" means Twilio.
 */
export default function ProviderSettings({ open, onClose, alias, onSaved, onError }) {
  const [provider, setProvider] = useState(GREEN_EYES_PROVIDERS.TWILIO);
  const [templates, setTemplates] = useState(EMPTY_TEMPLATES);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return undefined;
    const ref = doc(db, WHATSAPP_PROVIDER_SETTINGS_DOC.collection, WHATSAPP_PROVIDER_SETTINGS_DOC.id);
    return onSnapshot(ref, (snap) => {
      const data = snap.exists() ? snap.data() : {};
      setProvider(data.provider === GREEN_EYES_PROVIDERS.META ? GREEN_EYES_PROVIDERS.META : GREEN_EYES_PROVIDERS.TWILIO);
      setTemplates({
        live: { ...EMPTY_TEMPLATES.live, ...(data.metaTemplates?.live || {}) },
        drill: { ...EMPTY_TEMPLATES.drill, ...(data.metaTemplates?.drill || {}) },
      });
    });
  }, [open]);

  if (!open) return null;

  const metaMissing =
    provider === GREEN_EYES_PROVIDERS.META && (!templates.live.name.trim() || !templates.drill.name.trim());

  const save = async () => {
    setSaving(true);
    try {
      await setDoc(
        doc(db, WHATSAPP_PROVIDER_SETTINGS_DOC.collection, WHATSAPP_PROVIDER_SETTINGS_DOC.id),
        {
          provider,
          metaTemplates: {
            live: { name: templates.live.name.trim(), language: templates.live.language.trim() || "he" },
            drill: { name: templates.drill.name.trim(), language: templates.drill.language.trim() || "he" },
          },
          updatedBy: alias || "",
          updatedAt: serverTimestamp(),
        },
        { merge: true }
      );
      onSaved?.();
    } catch (error) {
      onError?.(error);
    } finally {
      setSaving(false);
    }
  };

  const setTemplate = (mode, key, value) =>
    setTemplates((prev) => ({ ...prev, [mode]: { ...prev[mode], [key]: value } }));

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onClick={onClose}>
      <div
        className="max-h-[85dvh] w-full max-w-lg overflow-auto rounded-2xl bg-white p-4 text-[var(--v2-ink,#1a2e52)]"
        dir="rtl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-3 flex items-center justify-between">
          <h3 className="text-base font-bold">ספק שליחה — ירוק בעיניים</h3>
          <button type="button" className="text-[var(--v2-muted)]" aria-label="סגירה" onClick={onClose}>
            ✕
          </button>
        </div>
        <p className="mb-3 text-xs text-[var(--v2-muted)]">
          ההגדרה משפיעה רק על שליחת ההודעה בהפעלת ירוק בעיניים. תיבת הוואטסאפ עובדת בכל מקרה מול אותו מספר.
        </p>

        <div className="v2-seg mb-3 w-fit">
          <button
            type="button"
            className={provider === GREEN_EYES_PROVIDERS.TWILIO ? "on" : ""}
            onClick={() => setProvider(GREEN_EYES_PROVIDERS.TWILIO)}
          >
            Twilio (ברירת מחדל)
          </button>
          <button
            type="button"
            className={provider === GREEN_EYES_PROVIDERS.META ? "on" : ""}
            onClick={() => setProvider(GREEN_EYES_PROVIDERS.META)}
          >
            Meta Cloud API
          </button>
        </div>

        {provider === GREEN_EYES_PROVIDERS.META && (
          <div className="mb-3 rounded-lg border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900">
            בהפעלה הבאה התבנית תישלח ישירות דרך Meta מהמספר של הצוות, במקום Twilio. שם התבנית הוא השם ב-WhatsApp Manager, לא ה-Content SID של Twilio.
          </div>
        )}

        {["live", "drill"].map((mode) => (
          <div key={mode} className="mb-3 grid grid-cols-[1fr_6rem] gap-2">
            <label className="block">
              <span className="v2-label">{mode === "live" ? "תבנית מצב חי" : "תבנית תרגיל"}</span>
              <input
                className="v2-search w-full"
                dir="ltr"
                placeholder="template_name"
                value={templates[mode].name}
                onChange={(e) => setTemplate(mode, "name", e.target.value)}
              />
            </label>
            <label className="block">
              <span className="v2-label">שפה</span>
              <input
                className="v2-search w-full"
                dir="ltr"
                value={templates[mode].language}
                onChange={(e) => setTemplate(mode, "language", e.target.value)}
              />
            </label>
          </div>
        ))}

        {metaMissing && <div className="mb-2 text-xs text-red-600">יש למלא שם תבנית לשני המצבים לפני מעבר ל-Meta</div>}

        <div className="flex gap-2">
          <button type="button" className="v2-btn v2-btn-primary" disabled={saving || metaMissing} onClick={save}>
            {saving ? "שומר…" : "שמירה"}
          </button>
          <button type="button" className="v2-btn" onClick={onClose}>
            ביטול
          </button>
        </div>
      </div>
    </div>
  );
}
