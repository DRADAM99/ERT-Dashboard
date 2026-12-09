"use client";

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { lockBodyScroll, unlockBodyScroll } from "@/components/v2/ModalFrame";

export default function RecordOverlay({ open, onClose, children, variant = "sheet" }) {
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setMounted(true);
  }, []);

  useEffect(() => {
    if (!open) return undefined;
    lockBodyScroll();
    return () => unlockBodyScroll();
  }, [open]);

  useEffect(() => {
    if (!open) return undefined;
    const onKeyDown = (event) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        onClose?.();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  if (!open || !mounted) return null;
  const isSplit = variant === "split";
  return createPortal(
    <div
      className={`v2-record-portal ${isSplit ? "v2-split-overlay " : ""}fixed inset-0 z-[55] bg-black/40`}
      dir="rtl"
      onClick={onClose}
    >
      <div
        className="v2-record-sheet absolute inset-x-0 bottom-0 flex flex-col overflow-hidden rounded-t-2xl bg-white shadow-2xl md:inset-y-0 md:start-0 md:top-[56px] md:bottom-0 md:max-w-[540px] md:rounded-none md:border-e"
        role="dialog"
        aria-modal="true"
        onClick={(e) => e.stopPropagation()}
      >
        {children}
      </div>
    </div>,
    document.body
  );
}
