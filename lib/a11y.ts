/**
 * 11-29 row: Accessibility + keyboard-nav pass — the FOCUS LAWS, IN CODE.
 *
 * Every lane on this hub is keyboard-reachable, but "reachable" is not
 * "trappable-and-restorable": a modal dialog that lets Tab walk off the
 * page strands keyboard users in the document behind it. This file is
 * the shared spine the shell and dialogs ride:
 *
 *  - focusableWithin  — the tab-stop list of a subtree, IN ORDER, with
 *    hidden/disabled/inert/negative-tabindex elements EXCLUDED (a
 *    control keyboard users cannot reach must never be a trap stop).
 *  - nextTabStop      — the wrap law: Tab at the last stop returns the
 *    first, Shift+Tab at the first returns the last; a focus that fell
 *    outside the subtree (browser chrome, programmatic blur) re-enters
 *    at the near end instead of escaping.
 *  - trapTabKeyDown   — the glue a dialog calls: handles ONLY Tab,
 *    leaves every other key untouched (Escape stays the dialog's own
 *    law), and reports whether it consumed the event.
 *  - SKIP_LINK_TARGET — the one id the skip link and the main landmark
 *    agree on; the audit tests pin every side of the contract.
 *
 * House discipline, unchanged: the laws are pure functions over the
 * DOM — no React, no globals, deterministic — so the tests walk the
 * same code the components call.
 */

/** Every element that can receive sequential keyboard focus. */
export const FOCUSABLE_SELECTOR = [
  "a[href]",
  "button",
  "input",
  "select",
  "textarea",
  '[tabindex]:not([tabindex^="-"])',
].join(",");

/**
 * The tab stops inside a subtree, in document order. Elements that are
 * disabled, hidden (display:none / visibility:hidden, incl. through an
 * ancestor), or inert are DROPPED — they cannot be focused, so treating
 * them as stops would break the wrap arithmetic.
 */
export function focusableWithin(root: HTMLElement): HTMLElement[] {
  const all = Array.from(
    root.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR),
  );
  return all.filter((el) => !isFocusBlocked(el) && !isHidden(el));
}

function isFocusBlocked(el: HTMLElement): boolean {
  if (el.hasAttribute("disabled")) return true;
  if (el.closest("[inert]")) return true;
  const ti = el.getAttribute("tabindex");
  return ti !== null && Number.parseInt(ti, 10) < 0;
}

function isHidden(el: HTMLElement): boolean {
  // jsdom has no layout: honor display/visibility directly AND the
  // hidden attribute, so the law is identical under test and browser.
  if (el.hasAttribute("hidden")) return true;
  for (let n: HTMLElement | null = el; n && n !== n.ownerDocument.body; n = n.parentElement) {
    const style = n.ownerDocument.defaultView?.getComputedStyle(n);
    if (style && (style.display === "none" || style.visibility === "hidden")) return true;
    if (n.hasAttribute("hidden")) return true;
  }
  return false;
}

/**
 * The wrap law. Given the tab-stop list and the element that currently
 * holds focus, return the stop Tab (or Shift+Tab) must land on.
 *  - focus inside the list: wrap both ends (last→first, first→last).
 *  - focus outside the list (browser chrome, detached): re-enter at the
 *    FIRST stop on Tab, the LAST on Shift+Tab — the dialog keeps its
 *    focus, the page behind it never gets it back by accident.
 *  - empty list: null — nothing to move; the caller decides (a dialog
 *    with zero stops keeps focus on itself).
 */
export function nextTabStop(
  stops: HTMLElement[],
  active: Element | null,
  shift: boolean,
): HTMLElement | null {
  if (stops.length === 0) return null;
  const idx = active ? stops.indexOf(active as HTMLElement) : -1;
  if (idx === -1) return shift ? stops[stops.length - 1] : stops[0];
  if (shift) return idx === 0 ? stops[stops.length - 1] : stops[idx - 1];
  return idx === stops.length - 1 ? stops[0] : stops[idx + 1];
}

/**
 * Dialog glue: on Tab, re-focus the wrapped stop and consume the event.
 * Returns true iff it handled the keystroke (non-Tab keys are left to
 * their owners — Escape never passes through here).
 */
export function trapTabKeyDown(e: KeyboardEvent, root: HTMLElement): boolean {
  if (e.key !== "Tab") return false;
  const stops = focusableWithin(root);
  const target = nextTabStop(stops, e.target instanceof Element ? e.target : null, e.shiftKey);
  if (!target) {
    // a dialog with no focusable content must still not leak Tab;
    // hold it on the dialog itself.
    e.preventDefault();
    root.focus();
    return true;
  }
  e.preventDefault();
  target.focus();
  return true;
}

/** The id both the skip link and the main landmark must carry/agree on. */
export const SKIP_LINK_TARGET = "main-content";
