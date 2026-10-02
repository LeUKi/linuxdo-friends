import React, { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ActivityScopeSelect } from "./FriendManagement";
import { createPortal } from "react-dom";
import { OverlayProvider, OverlayScope, useAnchoredLayer } from "./FloatingLayer";

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  host = document.createElement("div"); document.body.append(host); root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); });
const menu = () => document.querySelector<HTMLElement>(".scope-select-menu");
const trigger = () => host.querySelector<HTMLButtonElement>(".scope-select-trigger")!;

describe("scope popup mounting", () => {
  it("escapes a clipped list, retains multi-selection, and releases its portal on unmount", async () => {
    const change = vi.fn();
    await act(async () => root.render(<div style={{ overflow: "hidden", height: 20 }}><ActivityScopeSelect disabled={false} value={["reply"]} onChange={change} /></div>));
    await act(async () => trigger().click());
    expect(menu()).not.toBeNull();
    expect(host.contains(menu())).toBe(false);
    expect(menu()?.style.position).toBe("fixed");
    await act(async () => menu()!.querySelector<HTMLButtonElement>("button")!.click());
    expect(change).toHaveBeenCalledWith(["topic", "reply", "boost", "reaction", "like"]);
    expect(menu()).not.toBeNull();
    await act(async () => root.render(null));
    expect(menu()).toBeNull();
  });

  it("does not let Escape close the parent and keeps composition intact", async () => {
    const parentEscape = vi.fn();
    window.addEventListener("keydown", parentEscape);
    try {
      await act(async () => root.render(<ActivityScopeSelect disabled={false} value={[]} onChange={() => {}} />));
      await act(async () => { trigger().focus(); trigger().click(); });
      await act(async () => trigger().dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true, isComposing: true })));
      expect(menu()).not.toBeNull();
      parentEscape.mockClear();
      await act(async () => trigger().dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })));
      expect(menu()).toBeNull();
      expect(parentEscape).not.toHaveBeenCalled();
      expect(document.activeElement).toBe(trigger());
    } finally { window.removeEventListener("keydown", parentEscape); }
  });

  it("treats popup clicks as inside and tabs out in form order", async () => {
    function Harness() { const [value, setValue] = useState<("reply" | "topic" | "boost" | "reaction" | "like")[]>([]); return <><ActivityScopeSelect disabled={false} value={value} onChange={setValue} /><button id="after-scope">下一项</button></>; }
    await act(async () => root.render(<Harness />));
    await act(async () => { trigger().focus(); trigger().click(); });
    await act(async () => menu()!.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, composed: true })));
    expect(menu()).not.toBeNull();
    await act(async () => trigger().dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true })));
    expect(document.activeElement).toBe(menu()!.querySelector("button"));
    const last = [...menu()!.querySelectorAll("button")].at(-1)!;
    await act(async () => { last.focus(); last.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true })); });
    expect(menu()).toBeNull();
    expect(document.activeElement).toBe(host.querySelector("#after-scope"));
  });
});

function NestedMenu({ label, children }: { label: string; children?: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  const layer = useAnchoredLayer({ open, onOpenChange: setOpen });
  return <><button ref={layer.refs.setReference} onClick={() => setOpen(!open)}>{label}</button>
    {open && layer.portalTarget ? createPortal(<div data-popup={label} ref={layer.refs.setFloating} style={layer.floatingStyles}><button>首项</button>{children}</div>, layer.portalTarget) : null}</>;
}

describe("shared overlay ownership", () => {
  it("keeps dialog portals outside clipped content but within the owning dialog", async () => {
    await act(async () => root.render(<section role="dialog"><OverlayScope><div className="scroll-body"><NestedMenu label="父菜单"><NestedMenu label="子菜单" /></NestedMenu></div></OverlayScope></section>));
    await act(async () => host.querySelector<HTMLButtonElement>("button")!.click());
    const parent = host.querySelector<HTMLElement>('[data-popup="父菜单"]')!;
    expect(host.querySelector(".scroll-body")!.contains(parent)).toBe(false);
    expect(host.querySelector('[role="dialog"]')!.contains(parent)).toBe(true);
    await act(async () => [...parent.querySelectorAll("button")].find((button) => button.textContent === "子菜单")!.click());
    const child = host.querySelector<HTMLElement>('[data-popup="子菜单"]')!;
    await act(async () => child.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, composed: true })));
    expect(parent.isConnected).toBe(true);
    await act(async () => child.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })));
    expect(child.isConnected).toBe(false);
    expect(parent.isConnected).toBe(true);
    await act(async () => document.body.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true })));
    expect(parent.isConnected).toBe(false);
  });

  it("uses a provided Shadow DOM host and recognizes its events as inside", async () => {
    const shadowHost = document.createElement("div"); document.body.append(shadowHost);
    const shadow = shadowHost.attachShadow({ mode: "open" });
    const target = document.createElement("div"); shadow.append(target);
    try {
      await act(async () => root.render(<OverlayProvider target={target}><NestedMenu label="站内菜单" /></OverlayProvider>));
      await act(async () => host.querySelector<HTMLButtonElement>("button")!.click());
      const popup = target.querySelector<HTMLElement>("[data-popup]")!;
      await act(async () => popup.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, composed: true })));
      expect(popup.isConnected).toBe(true);
      await act(async () => root.render(null));
      expect(target.children).toHaveLength(0);
    } finally { shadowHost.remove(); }
  });

  it("shares and releases the document host, without leaving detached menus", async () => {
    await act(async () => root.render(<OverlayProvider><NestedMenu label="一" /><NestedMenu label="二" /></OverlayProvider>));
    expect(document.querySelectorAll("[data-overlay-host]")).toHaveLength(1);
    await act(async () => host.querySelector<HTMLButtonElement>("button")!.click());
    expect(document.querySelector("[data-popup]")).not.toBeNull();
    await act(async () => root.render(null));
    expect(document.querySelector("[data-overlay-host]")).toBeNull();
    expect(document.querySelector("[data-popup]")).toBeNull();
  });
});
