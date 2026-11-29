"use client";

import { useEffect, useRef, type ReactNode } from "react";
import { focusableWithin, trapTabKeyDown } from "@/lib/a11y";

/**
 * D4: right-hand drill-over panel. Open it with a row click, dismiss it with
 * the ×, the backdrop, or Escape.
 *
 * 11-29 a11y pass — the panel is a real dialog for keyboard users:
 *  - opening MOVES focus into the panel (a screen-reader user is dropped
 *    at the panel, not left tabbing behind a modal wall);
 *  - Tab / Shift+Tab are TRAPPED inside it via the lib/a11y wrap law, so
 *    the document behind the backdrop is unreachable while it is open;
 *  - closing RESTORES focus to whatever opened it (the drill-down row in
 *    the table) instead of dumping the user at <body>.
 */
export function SlideOver({
  open,
  title,
  onClose,
  children,
}: {
  open: boolean;
  title: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const panelRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const opener = document.activeElement as HTMLElement | null;
    const panel = panelRef.current;
    if (panel) {
      const first = focusableWithin(panel)[0];
      (first ?? panel).focus();
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        onClose();
        return;
      }
      // No "only while target is inside" guard: when focus has ALREADY
      // fallen outside the panel (browser chrome, programmatic blur) the
      // wrap law must RE-ENTER at the near end. Skipping the trap there
      // is exactly the leak this row exists to close.
      if (panel) trapTabKeyDown(e, panel);
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      if (opener && typeof opener.focus === "function" && document.contains(opener)) {
        opener.focus();
      }
    };
  }, [open, onClose]);

  if (!open) return null;
  return (
    <>
      <div className="slide-backdrop" onClick={onClose} aria-hidden="true" />
      <aside
        ref={panelRef}
        className="slide-over"
        role="dialog"
        aria-modal="true"
        aria-label={title}
        tabIndex={-1}
      >
        <div className="row between" style={{ marginBottom: 12 }}>
          <h2 style={{ margin: 0 }}>{title}</h2>
          <button className="ghost" onClick={onClose} aria-label="Close panel">
            ×
          </button>
        </div>
        <div style={{ overflowY: "auto" }}>{children}</div>
      </aside>
    </>
  );
}
