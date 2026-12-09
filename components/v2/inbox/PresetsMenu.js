"use client";

import { useEffect, useRef, useState } from "react";
import { collection, onSnapshot, orderBy, query } from "firebase/firestore";
import { db } from "@/firebase";
import { authFetchJson } from "@/lib/whatsapp/client";
import ModalFrame from "@/components/v2/ModalFrame";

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
        <div className="z-[85] flex max-h-[55dvh] flex-col overflow-hidden rounded-xl border border-[var(--v2-line)] bg-white p-1 shadow-xl max-md:fixed max-md:inset-x-3 max-md:bottom-[calc(72px+env(safe-area-inset-bottom,0px))] md:absolute md:bottom-full md:right-0 md:mb-2 md:w-72 md:max-w-[calc(100vw-24px)]">
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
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
                <div className="truncate text-sm font-semibold">{preset.title}</div>
                <div className="truncate text-xs text-[var(--v2-muted)]">{preset.text}</div>
              </button>
            ))}
          </div>
          <div className="shrink-0 border-t border-[var(--v2-line)] p-1">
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

      <ModalFrame
        open={manageOpen}
        onClose={() => setManageOpen(false)}
        size="sm"
        busy={saving}
        title="הודעות מוכנות"
        footer={
          <button type="button" className="v2-btn" disabled={saving} onClick={() => setManageOpen(false)}>
            סגור
          </button>
        }
      >
        <div className="space-y-2">
          {presets.length === 0 && (
            <div className="rounded-lg bg-[var(--v2-bg)] px-3 py-4 text-center text-xs text-[var(--v2-muted)]">
              אין הודעות מוכנות עדיין
            </div>
          )}
          {presets.map((preset) => (
            <div key={preset.id} className="flex flex-wrap items-start justify-between gap-2 rounded-lg border border-[var(--v2-line)] p-2.5">
              <div className="min-w-0 flex-1 basis-40">
                <div className="break-words text-sm font-semibold">{preset.title}</div>
                <div className="whitespace-pre-wrap break-words text-xs text-[var(--v2-muted)] [overflow-wrap:anywhere]">{preset.text}</div>
              </div>
              <div className="flex shrink-0 items-center gap-1.5">
                <button
                  type="button"
                  className="v2-btn v2-btn-sm"
                  disabled={saving}
                  onClick={() => {
                    setEditingId(preset.id);
                    setDraftTitle(preset.title || "");
                    setDraftText(preset.text || "");
                  }}
                >
                  ערוך
                </button>
                <button type="button" className="v2-btn v2-btn-sm text-red-600" disabled={saving} onClick={() => removePreset(preset.id)}>
                  מחק
                </button>
              </div>
            </div>
          ))}
        </div>

        <div className="mt-4 rounded-xl bg-[var(--v2-bg)] p-3">
          <div className="mb-2 text-sm font-semibold">{editingId ? "עריכת הודעה" : "הודעה חדשה"}</div>
          <input
            className="v2-search mb-2 w-full min-w-0 bg-white"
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
          <div className="flex flex-wrap gap-2">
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
      </ModalFrame>
    </div>
  );
}
