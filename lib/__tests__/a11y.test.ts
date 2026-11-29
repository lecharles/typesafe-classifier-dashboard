import { describe, it, expect, beforeEach } from "vitest";
import {
  FOCUSABLE_SELECTOR,
  SKIP_LINK_TARGET,
  focusableWithin,
  nextTabStop,
  trapTabKeyDown,
} from "@/lib/a11y";

/* ------------------------------------------------------------------ *
 * 11-29 row: accessibility + keyboard-nav pass.
 * The FOCUS LAWS, PINNED: the wrap arithmetic a dialog rides is a pure
 * function over the DOM, so the tests walk the SAME code the components
 * call — no mocks, no browser, identical law under jsdom.
 * ------------------------------------------------------------------ */

function mount(html: string): HTMLElement {
  document.body.innerHTML = "";
  const root = document.createElement("div");
  root.innerHTML = html;
  document.body.appendChild(root);
  return root;
}

beforeEach(() => {
  document.body.innerHTML = "";
});

describe("focusableWithin — the tab-stop list", () => {
  it("returns stops IN DOCUMENT ORDER", () => {
    const root = mount(
      `<a id="a" href="/x">a</a><button id="b">b</button><input id="c">` +
        `<select id="d"></select><textarea id="e"></textarea><span id="f" tabindex="0">f</span>`,
    );
    expect(focusableWithin(root).map((el) => el.id)).toEqual(["a", "b", "c", "d", "e", "f"]);
  });

  it("excludes every element a keyboard user CANNOT reach", () => {
    const root = mount(
      `<button id="ok">real</button>` +
        `<button id="off" disabled>dead</button>` +
        `<a id="bare">no href, not a link</a>` +
        `<input id="neg" tabindex="-1" />` +
        `<div id="hide" hidden><button id="inside-hidden">x</button></div>` +
        `<div id="dnone" style="display:none"><button id="under-none">x</button></div>` +
        `<div id="vhidden" style="visibility:hidden"><button id="under-vis">x</button></div>` +
        `<div id="inert" inert><button id="under-inert">x</button></div>`,
    );
    expect(focusableWithin(root).map((el) => el.id)).toEqual(["ok"]);
  });

  it("honors an ANCESTOR hidden attribute two levels up (never a ghost stop)", () => {
    const root = mount(
      `<div hidden><section><button id="buried">x</button></section></div><button id="visible">y</button>`,
    );
    expect(focusableWithin(root).map((el) => el.id)).toEqual(["visible"]);
  });

  it("is empty on an empty subtree — the caller decides (dialog keeps its own focus)", () => {
    const root = mount(`<p>no controls here</p>`);
    expect(focusableWithin(root)).toEqual([]);
  });

  it("the selector itself ignores negative tabindex but trusts tabindex=0", () => {
    const root = mount(`<div id="z" tabindex="0">zero</div><div id="n" tabindex="-2">neg</div>`);
    const hits = Array.from(root.querySelectorAll(FOCUSABLE_SELECTOR)).map((el) => el.id);
    expect(hits).toEqual(["z"]);
  });
});

describe("nextTabStop — the wrap law", () => {
  it("wraps BOTH ends: Tab at the last returns the first, Shift+Tab at the first returns the last", () => {
    const root = mount(`<button id="s1">1</button><button id="s2">2</button><button id="s3">3</button>`);
    const stops = focusableWithin(root);
    expect(nextTabStop(stops, stops[2], false)?.id).toBe("s1");
    expect(nextTabStop(stops, stops[0], true)?.id).toBe("s3");
  });

  it("moves plainly through the middle", () => {
    const root = mount(`<button id="s1">1</button><button id="s2">2</button><button id="s3">3</button>`);
    const stops = focusableWithin(root);
    expect(nextTabStop(stops, stops[1], false)?.id).toBe("s3");
    expect(nextTabStop(stops, stops[1], true)?.id).toBe("s1");
  });

  it("RE-ENTERS at the near end when focus fell outside the subtree — the page behind never gets it", () => {
    const root = mount(`<button id="s1">1</button><button id="s2">2</button>`);
    const stops = focusableWithin(root);
    expect(nextTabStop(stops, document.body, false)?.id).toBe("s1");
    expect(nextTabStop(stops, document.body, true)?.id).toBe("s2");
    expect(nextTabStop(stops, null, false)?.id).toBe("s1");
    expect(nextTabStop(stops, null, true)?.id).toBe("s2");
  });

  it("a single stop is its own wrap (both directions, always itself)", () => {
    const root = mount(`<button id="only">1</button>`);
    const stops = focusableWithin(root);
    expect(nextTabStop(stops, stops[0], false)?.id).toBe("only");
    expect(nextTabStop(stops, stops[0], true)?.id).toBe("only");
  });

  it("empty list → null — nothing to move, the caller holds focus itself", () => {
    expect(nextTabStop([], document.body, false)).toBeNull();
    expect(nextTabStop([], null, true)).toBeNull();
  });
});

describe("trapTabKeyDown — the dialog glue", () => {
  it("leaves EVERY non-Tab key untouched (Escape stays the dialog's own law)", () => {
    const root = mount(`<button id="s1">1</button><button id="s2">2</button>`);
    const s1 = root.querySelector("#s1") as HTMLElement;
    s1.focus();
    const ev = new KeyboardEvent("keydown", { key: "a", bubbles: true, cancelable: true });
    root.dispatchEvent(ev);
    expect(trapTabKeyDown(ev, root)).toBe(false);
    expect(ev.defaultPrevented).toBe(false);
    expect(document.activeElement).toBe(s1);
    const esc = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
    expect(trapTabKeyDown(esc, root)).toBe(false);
  });

  it("Tab moves to the wrapped stop AND consumes the event", () => {
    const root = mount(`<button id="s1">1</button><button id="s2">2</button>`);
    const [s1, s2] = ["#s1", "#s2"].map((s) => root.querySelector(s) as HTMLElement);
    s2.focus();
    const ev = new KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true });
    expect(trapTabKeyDown(ev, root)).toBe(true);
    expect(ev.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(s1);
  });

  it("re-enters from OUTSIDE the subtree instead of leaking Tab to the page behind", () => {
    const root = mount(`<button id="s1">1</button><button id="s2">2</button>`);
    const s1 = root.querySelector("#s1") as HTMLElement;
    const ev = new KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true });
    expect(trapTabKeyDown(ev, root)).toBe(true);
    expect(document.activeElement).toBe(s1);
  });

  it("a dialog with ZERO stops holds Tab on itself — never a silent escape", () => {
    const root = document.createElement("div");
    root.setAttribute("tabindex", "-1");
    root.innerHTML = "<p>nothing focusable</p>";
    document.body.appendChild(root);
    const ev = new KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true });
    expect(trapTabKeyDown(ev, root)).toBe(true);
    expect(ev.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(root);
  });

  it("Shift+Tab from the first stop lands on the last (symmetric wrap)", () => {
    const root = mount(`<button id="s1">1</button><button id="s2">2</button><button id="s3">3</button>`);
    const stops = ["#s1", "#s2", "#s3"].map((s) => root.querySelector(s) as HTMLElement);
    stops[0].focus();
    const ev = new KeyboardEvent("keydown", { key: "Tab", shiftKey: true, bubbles: true, cancelable: true });
    trapTabKeyDown(ev, root);
    expect(document.activeElement).toBe(stops[2]);
  });
});

describe("SKIP_LINK_TARGET — the one name both sides agree on", () => {
  it("is the contract value the layout skip link and main landmark share", () => {
    expect(SKIP_LINK_TARGET).toBe("main-content");
  });
});
