import React, { act, useEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ExpressionMenu } from "./ExpressionMenu";

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  host = document.createElement("div"); document.body.append(host); root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); });
const trigger = () => host.querySelector<HTMLElement>('summary[aria-label="条件操作"]')!;
const menu = () => document.querySelector<HTMLElement>(".expression-menu-items");
const after = () => host.querySelector<HTMLButtonElement>('[data-after="true"]')!;
async function click() { await act(async () => { trigger().focus(); trigger().click(); }); }
async function key(element: HTMLElement, value: string, options: { shiftKey?: boolean; isComposing?: boolean } = {}) {
  const event = new KeyboardEvent("keydown", { key: value, bubbles: true, cancelable: true, ...options });
  await act(async () => element.dispatchEvent(event));
  return event;
}
async function render(layer = true, onClick = vi.fn()) {
  const content = <><div className="clipped"><ExpressionMenu label="条件操作"><button type="button" onClick={onClick}>复制</button><button type="button">删除</button><select aria-label="移至组"><option>选择</option><option>另一组</option></select></ExpressionMenu></div><button type="button" data-after="true">后续控件</button></>;
  await act(async () => root.render(layer ? <section data-expression-layer-host="">{content}</section> : content));
  return onClick;
}

describe("ExpressionMenu", () => {
  it("retains details semantics and mounts contents only while open, outside clipping containers", async () => {
    await render();
    expect(menu()).toBeNull();
    expect(trigger().closest("details")?.open).toBe(false);
    await click();
    expect(trigger().closest("details")?.open).toBe(true);
    expect(host.querySelector(".clipped")?.contains(menu())).toBe(false);
    expect(host.querySelector("[data-expression-layer-host]")?.contains(menu())).toBe(true);
    expect(menu()?.style.position).toBe("fixed");
    expect(menu()?.style.right).toBe("auto");
    expect(trigger().getAttribute("aria-expanded")).toBe("true");
  });

  it("falls back to an owned document layer without a layer host", async () => {
    await render(false);
    await click();
    expect(trigger().closest("details")?.contains(menu())).toBe(false);
    expect(menu()?.closest(".app-overlay-host")).not.toBeNull();
    expect(menu()?.style.position).toBe("fixed");
  });

  it("runs a menu button once, closes, and leaves selects open until departure", async () => {
    const onClick = await render();
    await click();
    await act(async () => menu()!.querySelector("select")!.click());
    expect(menu()).not.toBeNull();
    await act(async () => menu()!.querySelector("button")!.click());
    expect(onClick).toHaveBeenCalledTimes(1);
    expect(menu()).toBeNull();
    expect(document.activeElement).toBe(trigger());
  });

  it("closes on outside click without stealing external focus", async () => {
    await render(); await click();
    await act(async () => { after().dispatchEvent(new MouseEvent("pointerdown", { bubbles: true })); after().focus(); });
    expect(menu()).toBeNull();
    expect(document.activeElement).toBe(after());
  });

  it("allows natural Tab entry and exits to the anchor's next control even when portaled", async () => {
    await render(); await click();
    await key(trigger(), "Tab");
    expect(document.activeElement).toBe(menu()!.querySelector("button"));
    await act(async () => menu()!.querySelector("select")!.focus());
    await key(document.activeElement as HTMLElement, "Tab");
    expect(menu()).toBeNull();
    expect(document.activeElement).toBe(after());
  });

  it("closes only the current layer on Escape and preserves IME events", async () => {
    const outer = vi.fn(); window.addEventListener("keydown", outer);
    try {
      await render(); await click();
      await key(trigger(), "Escape", { isComposing: true });
      expect(menu()).not.toBeNull();
      outer.mockClear();
      const event = await key(trigger(), "Escape");
      expect(event.defaultPrevented).toBe(true);
      expect(outer).not.toHaveBeenCalled();
      expect(menu()).toBeNull();
      expect(document.activeElement).toBe(trigger());
    } finally { window.removeEventListener("keydown", outer); }
  });

  it("supports an explicit compact trigger, start alignment, and popup cleanup on close", async () => {
    const mount = vi.fn(); const unmount = vi.fn();
    function Child() { useEffect(() => { mount(); return unmount; }, []); return <button>字段</button>; }
    await act(async () => root.render(<ExpressionMenu label="条件操作" align="start" trigger="▾" className="add-menu"><Child /></ExpressionMenu>));
    expect(mount).not.toHaveBeenCalled();
    await click();
    expect(trigger().textContent).toBe("▾");
    expect(trigger().closest("details")?.classList.contains("add-menu")).toBe(true);
    expect(mount).toHaveBeenCalledTimes(1);
    await click();
    expect(unmount).toHaveBeenCalledTimes(1);
    expect(menu()).toBeNull();
  });
});
