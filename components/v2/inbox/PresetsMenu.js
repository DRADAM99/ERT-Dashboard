"use client";

import { useEffect, useRef, useState } from "react";
import { collection, onSnapshot, orderBy, query } from "firebase/firestore";
import { db } from "@/firebase";
import { authFetchJson } from "@/lib/whatsapp/client";

/**
 * Canned replies from `messagePresets`. Firestore rules keep that collection
 * server-written, so add / edit / delete go through /api/whatsapp/presets.
 */
export default function PresetsMenu({ onPick, onError, disabled = false }) {
  const [open, setOpen] = useState(false);
  const [manageOpen, setManageOpen] = useState(false);
  const [presets, setPresets] = useState([]);
  const [draftTitle, setDraftTitle] = useState("");
  const [draftText, setDraftText] = useState("");
  const [editingId, setEditingId] = useState(null);
  const [saving, setSaving] = useState(false);
  const wrapRef = useRef(null);

  useEffect(() => {
    const q = query(collection(db, "messagePresets"), orderBy("title"));
    const unsub = onSnapshot(
      q,
      (snap) => setPresets(snap.docs.map((d) => ({ id: d.id, ...d.data() }))),
      () => setPresets([])
    );
    return () => unsub();
  }, []);

  useEffect(() => {
    if (!open) return undefined;
    const onClickOutside = (event) => {
      if (wrapRef.current && !wrapRef.current.contains(event.target)) setOpen(false);
    };
    document.addEventListener("mousedown", onClickOutside);
    return () => document.removeEventListener("mousedown", onClickOutside);
  }, [open]);

  const resetDraft = () => {
    setEditingId(null);
    setDraftTitle("");
    setDraftText("");
  };

  const run = async (body) => {
    setSaving(true);
    try {
      await authFetchJson("/api/whatsapp/presets", { body });
      return true;
    } catch (error) {
      onError?.(error);
      return false;
    } finally {
      setSaving(false);
    }
  };

  const saveDraft = async () => {
    const title = draftTitle.trim();
    const text = draftText.trim();
    if (!title || !text) return;
    const ok = await run(editingId ? { action: "update", id: editingId, title, text } : { action: "create", title, text });
    if (ok) resetDraft();
  };

  const removePreset = async (id) => {
    const ok = await run({ action: "delete", id });
    if (ok && editingId === id) resetDraft();
  };

  return (
    <div className="relative" ref={wrapRef}>
      <button
        type="button"
        className="grid h-9 w-9 place-items-center rounded-full text-lg text-[var(--v2-muted)] hover:bg-[var(--v2-bg)] disabled:opacity-40"
        title="הודעות מוכנות"
        aria-label="הודעות מוכנות"
        disabled={disabled}
        onClick={() => setOpen((v) => !v)}
      >
        ⚡
      </button>

      {open && (
        <div className="absolute bottom-full right-0 z-30 mb-2 w-72 rounded-xl border border-[var(--v2-line)] bg-white p-1 shadow-xl">
          <div className="max-h-64 overflow-auto">
            {presets.length === 0 && (
              <div className="px-3 py-4 text-center text-xs text-[var(--v2-muted)]">אין הודעות מוכנות עדיין</div>
            )}
            {presets.map((preset) => (
              <button
                key={preset.id}
                type="button"
                className="block w-full rounded-lg px-3 py-2 text-right hover:bg-[var(--v2-bg)]"
                onClick={() => {
                  onPick(preset.text || "");
                  setOpen(false);
                }}
              >
                <div className="text-sm font-semibold">{preset.title}</div>
                <div className="truncate text-xs text-[var(--v2-muted)]">{preset.text}</div>
              </button>
            ))}
          </div>
          <div className="border-t border-[var(--v2-line)] p-1">
            <button
              type="button"
              className="block w-full rounded-lg px-3 py-2 text-right text-sm text-[var(--v2-accent)] hover:bg-[var(--v2-accent-soft)]"
              onClick={() => {
                setOpen(false);
                setManageOpen(true);
              }}
            >
              ⚙ ניהול הודעות מוכנות
            </button>
          </div>
        </div>
      )}

      {manageOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onClick={() => setManageOpen(false)}>
          <div
            className="max-h-[85dvh] w-full max-w-md overflow-auto rounded-2xl bg-white p-4"
            dir="rtl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-3 flex items-center justify-between">
              <h3 className="text-base font-bold">הודעות מוכנות</h3>
              <button
                type="button"
                className="text-[var(--v2-muted)] hover:text-[var(--v2-ink)]"
                aria-label="סגירה"
                onClick={() => setManageOpen(false)}
              >
                ✕
              </button>
            </div>

            <div className="space-y-2">
              {presets.map((preset) => (
                <div key={preset.id} className="flex items-start gap-2 rounded-lg border border-[var(--v2-line)] p-2">
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-semibold">{preset.title}</div>
                    <div className="whitespace-pre-wrap break-words text-xs text-[var(--v2-muted)]">{preset.text}</div>
                  </div>
                  <button type="button" className="v2-btn v2-btn-sm" disabled={saving} onClick={() => {
                    setEditingId(preset.id);
                    setDraftTitle(preset.title || "");
                    setDraftText(preset.text || "");
                  }}>
                    ערוך
                  </button>
                  <button type="button" className="v2-btn v2-btn-sm text-red-600" disabled={saving} onClick={() => removePreset(preset.id)}>
                    מחק
                  </button>
                </div>
              ))}
            </div>

            <div className="mt-4 rounded-lg bg-[var(--v2-bg)] p-3">
              <div className="mb-2 text-sm font-semibold">{editingId ? "עריכת הודעה" : "הודעה חדשה"}</div>
              <input
                className="v2-search mb-2 w-full bg-white"
                placeholder="כותרת (למשל: מרכז סיוע)"
                value={draftTitle}
                onChange={(e) => setDraftTitle(e.target.value)}
              />
              <textarea
                className="v2-textarea mb-2 w-full bg-white"
                rows={3}
                placeholder="תוכן ההודעה…"
                value={draftText}
                onChange={(e) => setDraftText(e.target.value)}
              />
              <div className="flex gap-2">
                <button
                  type="button"
                  className="v2-btn v2-btn-primary v2-btn-sm"
                  onClick={saveDraft}
                  disabled={saving || !draftTitle.trim() || !draftText.trim()}
                >
                  {editingId ? "שמור שינויים" : "הוסף"}
                </button>
                {editingId && (
                  <button type="button" className="v2-btn v2-btn-sm" onClick={resetDraft}>
                    ביטול עריכה
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
