"use client";

import { useEffect, useId, useState } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";

let openModalCount = 0;
let previousBodyOverflow = "";

export function lockBodyScroll() {
  if (typeof document === "undefined") return;
  if (openModalCount === 0) {
    previousBodyOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
  }
  openModalCount += 1;
}

export function unlockBodyScroll() {
  if (typeof document === "undefined") return;
  openModalCount = Math.max(0, openModalCount - 1);
  if (openModalCount === 0) {
    document.body.style.overflow = previousBodyOverflow;
  }
}

const SIZE_CLASSES = {
  sm: "v2-modal-size-sm",
  md: "v2-modal-size-md",
  lg: "v2-modal-size-lg",
  xl: "v2-modal-size-xl",
};

/**
 * Mobile-first, safe-area-aware modal shell for v2 workspaces.
 * - Portals to `document.body` so modals never get trapped inside lower z-index containers
 *   (e.g. mobile WhatsApp full-screen thread overlay).
 * - Renders as a full-width bottom sheet on mobile (< 640px) and a centered card on desktop,
 *   unless `centered` is set (for compact confirm dialogs).
 * - Keeps header and footer fixed while only the body scrolls (`min-h-0 flex-1 overflow-y-auto`).
 */
export default function ModalFrame({
  open,
  onClose,
  title,
  titleId,
  subtitle = null,
  icon = null,
  headerActions = null,
  headerContent = null,
  footer = null,
  children,
  as = "div",
  onSubmit,
  size = "md",
  centered = false,
  busy = false,
  zIndexClass = "z-[70]",
  panelClassName = "",
  bodyClassName = "",
  footerClassName = "",
}) {
  const [mounted, setMounted] = useState(false);
  const autoId = useId();
  const headingId = titleId || autoId;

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
      if (event.key === "Escape" && !busy) {
        event.stopPropagation();
        onClose?.();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, busy, onClose]);

  if (!open || !mounted) return null;

  const PanelTag = as === "form" ? "form" : "div";
  const sizeClass = SIZE_CLASSES[size] || SIZE_CLASSES.md;

  const content = (
    <div
      className={`v2-modal ${centered ? "is-centered" : ""} ${zIndexClass}`}
      dir="rtl"
      onClick={(event) => {
        event.stopPropagation();
        if (!busy) onClose?.();
      }}
    >
      <PanelTag
        className={`v2-modal-panel ${centered ? "is-centered" : ""} ${sizeClass} ${panelClassName}`}
        dir="rtl"
        role="dialog"
        aria-modal="true"
        aria-labelledby={title || headerContent ? headingId : undefined}
        onClick={(event) => event.stopPropagation()}
        onSubmit={as === "form" ? onSubmit : undefined}
      >
        {(title || headerContent) && (
          <div className="v2-modal-header">
            {headerContent ? (
              headerContent
            ) : (
              <>
                <div className="flex min-w-0 flex-1 items-center gap-2">
                  {icon && <span className="shrink-0">{icon}</span>}
                  <div className="min-w-0">
                    <h3 id={headingId} className="v2-modal-title truncate">
                      {title}
                    </h3>
                    {subtitle && (
                      <p className="mt-0.5 truncate text-xs text-[var(--v2-muted,#5f7384)]">
                        {subtitle}
                      </p>
                    )}
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  {headerActions}
                  {onClose && (
                    <button
                      type="button"
                      className="v2-modal-close"
                      aria-label="סגירה"
                      disabled={busy}
                      onClick={onClose}
                    >
                      <X className="h-4 w-4" aria-hidden="true" />
                    </button>
                  )}
                </div>
              </>
            )}
          </div>
        )}

        <div className={`v2-modal-body ${bodyClassName}`}>{children}</div>

        {footer && (
          <div className={`v2-modal-footer ${footerClassName}`}>{footer}</div>
        )}
      </PanelTag>
    </div>
  );

  return createPortal(content, document.body);
}
