import { describe, it, expect, vi, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import { render, fireEvent, act } from "@testing-library/react";
import { useState } from "react";
import { SlideOver } from "@/components/SlideOver";
import { SKIP_LINK_TARGET } from "@/lib/a11y";

/* ------------------------------------------------------------------ *
 * 11-29 row: keyboard-nav pass, INTEGRATION side.
 * The pure laws live in lib/__tests__/a11y.test.ts; here the SAME code
 * is walked through the real SlideOver dialog and pinned against the
 * shell markup, the way the 11-28 hardening row pins source contracts.
 * ------------------------------------------------------------------ */

beforeEach(() => {
  document.body.innerHTML = "";
});

function Harness() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button onClick={() => setOpen(true)}>Open drill-over</button>
      <SlideOver open={open} title="Ticket 42" onClose={() => setOpen(false)}>
        <input aria-label="note" />
        <button id="panel-a">A</button>
        <button id="panel-b">B</button>
      </SlideOver>
    </>
  );
}

describe("SlideOver keyboard law (11-29 pass)", () => {
  it("OPEN moves focus INTO the panel — a keyboard user is dropped at the dialog, not behind it", () => {
    const { getByText, getByRole } = render(<Harness />);
    fireEvent.click(getByText("Open drill-over"));
    const dialog = getByRole("dialog");
    expect(dialog.contains(document.activeElement)).toBe(true);
  });

  it("Tab CYCLES inside the panel: last stop wraps to first, Shift+Tab from first wraps to last", () => {
    const { getByText, getByRole } = render(<Harness />);
    fireEvent.click(getByText("Open drill-over"));
    const dialog = getByRole("dialog");
    const close = getByRole("button", { name: "Close panel" }) as HTMLElement;
    const stops = [close, dialog.querySelector("input")!, getByRole("button", { name: "A" }), getByRole("button", { name: "B" })];

    stops[stops.length - 1]!.focus();
    expect(fireEvent.keyDown(stops[stops.length - 1]!, { key: "Tab" })).toBe(false); // consumed
    expect(document.activeElement).toBe(stops[0]);

    stops[0]!.focus();
    fireEvent.keyDown(stops[0]!, { key: "Tab", shiftKey: true });
    expect(document.activeElement).toBe(stops[stops.length - 1]);
  });

  it("Tab while focus has FALLEN OUTSIDE re-enters the panel — the page behind never gets it (the leak this row closes)", () => {
    const { getByText, getByRole } = render(<Harness />);
    fireEvent.click(getByText("Open drill-over"));
    const dialog = getByRole("dialog");
    (document.activeElement as HTMLElement)?.blur?.();
    act(() => document.body.focus());
    fireEvent.keyDown(document.body, { key: "Tab" });
    expect(dialog.contains(document.activeElement)).toBe(true);
  });

  it("CLOSE RESTORES focus to the opener — never a dump at <body>", () => {
    const { getByText, getByRole, queryByRole } = render(<Harness />);
    const opener = getByText("Open drill-over");
    opener.focus(); // browsers focus a button on pointer activation; jsdom does not
    fireEvent.click(opener);
    expect(queryByRole("dialog")).toBeTruthy();
    const dialog = getByRole("dialog");
    expect(dialog.contains(document.activeElement)).toBe(true); // focus was INSIDE
    fireEvent.keyDown(window, { key: "Escape" });
    expect(queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(opener);
  });

  it("non-Tab keys ride through untouched: Escape closes, plain typing does not", () => {
    const onClose = vi.fn();
    const { getByRole } = render(
      <SlideOver open title="t" onClose={onClose}>
        <input aria-label="note" />
      </SlideOver>,
    );
    const input = getByRole("textbox");
    expect(fireEvent.keyDown(input, { key: "a" })).toBe(true); // NOT consumed
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.keyDown(input, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

describe("shell markup contracts (source-pinned, 11-28 precedent)", () => {
  const layout = readFileSync("app/layout.tsx", "utf8");
  const page = readFileSync("app/page.tsx", "utf8");
  const css = readFileSync("app/globals.css", "utf8");

  it("layout carries the skip link + labeled nav + focusable main landmark, all on the SHARED id", () => {
    expect(layout).toContain('className="skip-link"');
    expect(layout).toContain("Skip to content");
    expect(layout).toContain("`#${SKIP_LINK_TARGET}`");
    expect(layout).toContain('id={SKIP_LINK_TARGET}');
    expect(layout).toContain('aria-label="Primary"');
    // the skip target must be programmatically focusable but out of the tab order
    expect(layout).toMatch(/<main[^>]*tabIndex=\{-1\}/);
  });

  it("the skip link and the main landmark agree on one id — both sides of the contract", () => {
    expect(SKIP_LINK_TARGET).toBe("main-content");
    expect(layout).toContain(`from "@/lib/a11y"`);
  });

  it("gallery is a REAL labeled list: ul + li wrappers, the count matches the cards, no role override on the anchors", () => {
    const hrefs = [...page.matchAll(/href:\s*"([^"]+)"/g)].map((m) => m[1]).filter((h) => h !== "/");
    const heading = page.match(/Dashboard gallery — (\d+) levels/);
    expect(heading, "sr-only gallery heading").toBeTruthy();
    expect(Number(heading![1])).toBe(hrefs.length);
    expect(page).toContain('<ul className="home-cards"');
    expect(page).toContain("<li key={c.href}>");
    expect(page).toContain('aria-labelledby="gallery-heading"');
    expect(page).not.toMatch(/className="card"[\s\S]{0,80}role="listitem"/); // links keep the LINK role
    expect(page).toContain("aria-label={`${c.num}: ${c.title} — open`}");
  });

  it("the CSS behind the markup EXISTS — a class referenced with no rule is an invisible skip link", () => {
    for (const needle of [".sr-only", ".skip-link", ".skip-link:focus", ":focus-visible", "main#main-content:focus", "prefers-reduced-motion"]) {
      expect(css, `globals.css defines ${needle}`).toContain(needle);
    }
  });
});
