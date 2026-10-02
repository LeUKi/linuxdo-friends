import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createVirtualActivityListController } from "./activityListViewport";
import { VirtualActivityList } from "./VirtualActivityList";

interface Row {
  id: string;
  label: string;
}

let host: HTMLDivElement;
let scroller: HTMLDivElement;
let root: Root;
let shadowHost: HTMLDivElement | null;
let shadowRoot: ShadowRoot | null;
let nativeRect: typeof HTMLElement.prototype.getBoundingClientRect;
let resizeObservers: Array<{ callback: ResizeObserverCallback; targets: Set<Element> }>;

function makeRows(count: number, prefix = "row"): Row[] {
  return Array.from({ length: count }, (_, index) => ({ id: `${prefix}-${index}`, label: `Row ${index}` }));
}

function sizeElement(element: HTMLElement, width: number, height: number) {
  Object.defineProperty(element, "clientWidth", { configurable: true, value: width });
  Object.defineProperty(element, "clientHeight", { configurable: true, value: height });
  Object.defineProperty(element, "scrollHeight", { configurable: true, value: 6000 });
  element.getBoundingClientRect = () => ({
    bottom: height,
    height,
    left: 0,
    right: width,
    top: 0,
    width,
    x: 0,
    y: 0,
    toJSON: () => ({})
  });
}

async function settle() {
  await act(async () => {
    for (let index = 0; index < 14; index += 1) {
      await Promise.resolve();
      await new Promise((done) => window.setTimeout(done, 0));
    }
  });
}

function rect({ height, top, width }: { height: number; top: number; width: number }): DOMRect {
  return {
    bottom: top + height,
    height,
    left: 0,
    right: width,
    top,
    width,
    x: 0,
    y: top,
    toJSON: () => ({})
  };
}

function renderList({
  controller = createVirtualActivityListController<string>({ estimateSize: 40 }),
  renderItem,
  rows = makeRows(100)
}: {
  controller?: ReturnType<typeof createVirtualActivityListController<string>>;
  renderItem?: (row: Row) => React.ReactNode;
  rows?: Row[];
} = {}) {
  root.render(
    <VirtualActivityList
      controller={controller}
      estimateSize={() => 40}
      getItemKey={(row) => row.id}
      items={rows}
      renderItem={({ item }) => renderItem?.(item) ?? (
        <article className="feed-card" data-testid={item.id}>
          <button type="button">{item.label}</button>
        </article>
      )}
      scrollTarget={scroller}
    />
  );
  return { controller, rows };
}

function renderActivityList({ active, controller, rows }: { active: boolean; controller: ReturnType<typeof createVirtualActivityListController<string>>; rows: Row[] }) {
  controller.setActive(active);
  renderExternalActivityList({ active, controller, rows });
}

function renderExternalActivityList({ active, controller, rows }: { active: boolean; controller: ReturnType<typeof createVirtualActivityListController<string>>; rows: Row[] }) {
  root.render(
    <React.Activity mode={active ? "visible" : "hidden"}>
      <VirtualActivityList
        controller={controller}
        estimateSize={() => 40}
        getItemKey={(row) => row.id}
        items={rows}
        renderItem={({ item }) => (
          <article className="feed-card" data-testid={item.id}>
            <button type="button">{item.label}</button>
          </article>
        )}
        scrollTarget={scroller}
      />
    </React.Activity>
  );
}

async function flushRaf() {
  await settle();
}

beforeEach(() => {
  resizeObservers = [];
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  nativeRect = HTMLElement.prototype.getBoundingClientRect;
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function getTestRect(this: HTMLElement) {
    if (this.classList.contains("virtual-activity-list")) return rect({ height: 240, top: -scroller.scrollTop, width: 320 });
    if (this.classList.contains("virtual-activity-row")) return rect({ height: 40, top: 0, width: 320 });
    return nativeRect.call(this);
  });
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => window.setTimeout(() => callback(Date.now()), 0));
  vi.stubGlobal("cancelAnimationFrame", (id: number) => window.clearTimeout(id));
  vi.stubGlobal("ResizeObserver", class {
    private callback: ResizeObserverCallback;
    private targets = new Set<Element>();
    constructor(callback: ResizeObserverCallback) {
      this.callback = callback;
      resizeObservers.push({ callback, targets: this.targets });
    }
    observe(target: Element) {
      this.targets.add(target);
      const rect = target.getBoundingClientRect();
      this.callback([{ target, borderBoxSize: [{ inlineSize: rect.width, blockSize: rect.height }] } as unknown as ResizeObserverEntry], this as unknown as ResizeObserver);
    }
    unobserve(target: Element) { this.targets.delete(target); }
    disconnect() { this.targets.clear(); }
  });
  host = document.createElement("div");
  shadowHost = null;
  shadowRoot = null;
  scroller = document.createElement("div");
  scroller.style.height = "240px";
  scroller.style.overflow = "auto";
  sizeElement(scroller, 320, 240);
  scroller.scrollTo = (options?: ScrollToOptions | number, y?: number) => {
    if (typeof options === "number") {
      scroller.scrollTop = y ?? 0;
      return;
    }
    scroller.scrollTop = options?.top ?? scroller.scrollTop;
  };
  host.append(scroller);
  document.body.append(host);
  root = createRoot(scroller);
});

afterEach(async () => {
  await act(async () => root.unmount());
  shadowHost?.remove();
  host.remove();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("VirtualActivityList", () => {
  it("uses TanStack virtualization to keep a long list to a bounded DOM window", async () => {
    await act(async () => renderList());
    await settle();
    const rendered = scroller.querySelectorAll(".virtual-activity-row");
    expect(rendered.length).toBeGreaterThan(0);
    expect(rendered.length).toBeLessThan(25);
    expect(scroller.querySelector('[data-testid="row-99"]')).toBeNull();
    expect(scroller.querySelector(".virtual-activity-spacer")?.getAttribute("style")).toContain("height:");
  });

  it("preserves the visible anchor when rows are prepended while deep in the list", async () => {
    const controller = createVirtualActivityListController<string>({ estimateSize: 40 });
    const initialRows = makeRows(40);
    await act(async () => renderList({ controller, rows: initialRows }));
    await settle();
    await act(async () => {
      scroller.scrollTop = 240;
      scroller.dispatchEvent(new Event("scroll"));
    });
    controller.takeSnapshot({
      items: initialRows,
      getItemKey: (row) => row.id,
      scrollOffset: 240,
      stickyHeight: 0,
      virtualItems: [{ key: "row-5", index: 5, start: 240, size: 40, end: 280 }],
      width: 320
    });
    const restores: Array<ReturnType<typeof controller.resolveRestore<Row>>> = [];
    const resolveRestore = controller.resolveRestore.bind(controller);
    controller.resolveRestore = (input) => {
      const restore = resolveRestore(input);
      restores.push(restore);
      return restore;
    };
    const prepended = [...makeRows(3, "new"), ...initialRows];
    await act(async () => renderList({ controller, rows: prepended }));
    await settle();
    expect(restores.at(-1)).toMatchObject({ key: "row-5", index: 8, reason: "anchor" });
    expect(scroller.scrollTop).toBeGreaterThan(240);
  });

  it("restores a deep anchor after a hidden React Activity sees shared scroll reset to top", async () => {
    const controller = createVirtualActivityListController<string>({ estimateSize: 40 });
    const rows = makeRows(200);
    await act(async () => renderActivityList({ active: true, controller, rows }));
    await settle();
    controller.takeSnapshot({
      items: rows,
      getItemKey: (row) => row.id,
      listStart: 0,
      scrollOffset: 3838,
      stickyHeight: 0,
      virtualItems: [{ key: "row-80", index: 80, start: 3840, size: 40, end: 3880 }],
      width: 320
    });
    await act(async () => {
      scroller.scrollTop = 3838;
      scroller.dispatchEvent(new Event("scroll"));
    });
    await act(async () => renderActivityList({ active: false, controller, rows }));
    await settle();
    await act(async () => {
      scroller.scrollTop = 0;
      scroller.dispatchEvent(new Event("scroll"));
    });
    await act(async () => renderActivityList({ active: true, controller, rows }));
    await settle();
    expect(scroller.scrollTop).toBeCloseTo(3838, 0);
  });

  it("captures within-row scroll before an externally hidden React Activity restores", async () => {
    const controller = createVirtualActivityListController<string>({ estimateSize: 40 });
    const rows = makeRows(120);
    await act(async () => renderExternalActivityList({ active: true, controller, rows }));
    await settle();
    await act(async () => {
      scroller.scrollTop = 3863;
      scroller.dispatchEvent(new Event("scroll"));
    });
    await act(async () => renderExternalActivityList({ active: false, controller, rows }));
    await settle();
    await act(async () => {
      scroller.scrollTop = 0;
      scroller.dispatchEvent(new Event("scroll"));
    });
    await act(async () => renderExternalActivityList({ active: true, controller, rows }));
    await settle();
    expect(scroller.scrollTop).toBeCloseTo(3863, 0);
  });

  it("keeps an unchanged-size anchor within 2px after prepend and deletion restores", async () => {
    const controller = createVirtualActivityListController<string>({ estimateSize: 40 });
    const rows = makeRows(40);
    await act(async () => renderList({ controller, rows }));
    await settle();
    controller.takeSnapshot({
      items: rows,
      getItemKey: (row) => row.id,
      scrollOffset: 478,
      stickyHeight: 0,
      virtualItems: [{ key: "row-10", index: 10, start: 480, size: 40, end: 520 }],
      width: 320
    });
    const prepended = [...makeRows(2, "new"), ...rows];
    await act(async () => renderList({ controller, rows: prepended }));
    await settle();
    expect(scroller.scrollTop).toBeCloseTo(574, 0);

    const afterDelete = prepended.filter((row) => row.id !== "row-10");
    controller.takeSnapshot({
      items: prepended,
      getItemKey: (row) => row.id,
      scrollOffset: 574,
      stickyHeight: 0,
      virtualItems: [{ key: "row-10", index: 12, start: 576, size: 40, end: 616 }],
      width: 320
    });
    await act(async () => renderList({ controller, rows: afterDelete }));
    await settle();
    expect(scroller.scrollTop).toBeCloseTo(574, 0);
  });

  it("clears cached row heights after the virtual root width changes", async () => {
    const controller = createVirtualActivityListController<string>({ estimateSize: 40 });
    await act(async () => renderList({ controller, rows: makeRows(20) }));
    await settle();
    const virtualRoot = scroller.querySelector<HTMLElement>(".virtual-activity-list");
    expect(virtualRoot).toBeTruthy();
    virtualRoot!.getBoundingClientRect = () => ({
      bottom: 240,
      height: 240,
      left: 0,
      right: 320,
      top: 0,
      width: 320,
      x: 0,
      y: 0,
      toJSON: () => ({})
    });
    window.dispatchEvent(new Event("resize"));
    controller.measure("row-0", 88);
    expect(controller.estimate("row-0", 40)).toBe(88);
    virtualRoot!.getBoundingClientRect = () => ({
      bottom: 240,
      height: 240,
      left: 0,
      right: 360,
      top: 0,
      width: 360,
      x: 0,
      y: 0,
      toJSON: () => ({})
    });
    window.dispatchEvent(new Event("resize"));
    await settle();
    expect(controller.estimate("row-0", 40)).toBe(40);
  });

  it("coalesces ancestor resize notifications outside observer delivery and cancels them when hidden", async () => {
    const controller = createVirtualActivityListController<string>({ estimateSize: 40 });
    const rows = makeRows(30);
    await act(async () => renderActivityList({ active: true, controller, rows }));
    await settle();
    const virtualRoot = scroller.querySelector<HTMLElement>(".virtual-activity-list")!;
    const observer = resizeObservers.find((candidate) => candidate.targets.has(virtualRoot))!;
    const readViewport = vi.fn(virtualRoot.getBoundingClientRect.bind(virtualRoot));
    virtualRoot.getBoundingClientRect = readViewport;
    const notify = () => observer.callback([], {} as ResizeObserver);
    notify();
    notify();
    expect(readViewport).not.toHaveBeenCalled();
    await settle();
    const oneScheduledRead = readViewport.mock.calls.length;
    expect(oneScheduledRead).toBeGreaterThan(0);
    readViewport.mockClear();
    notify();
    await settle();
    expect(readViewport).toHaveBeenCalledTimes(oneScheduledRead);

    readViewport.mockClear();
    notify();
    await act(async () => renderActivityList({ active: false, controller, rows }));
    readViewport.mockClear();
    await settle();
    expect(readViewport).not.toHaveBeenCalled();
    expect(observer.targets.size).toBe(0);
  });

  it("keeps the focused logical neighbor mounted at a virtual boundary for tab navigation", async () => {
    await act(async () => renderList({ rows: makeRows(60) }));
    await settle();
    const firstButton = scroller.querySelector<HTMLButtonElement>('[data-testid="row-0"] button');
    expect(firstButton).toBeTruthy();
    await act(async () => firstButton?.focus());
    await settle();
    expect(scroller.querySelector('[data-testid="row-1"]')).toBeTruthy();
  });

  it("prevents default Tab at a virtual boundary and focuses the adjacent logical row", async () => {
    await act(async () => renderList({ rows: makeRows(60) }));
    await settle();
    const firstButton = scroller.querySelector<HTMLButtonElement>('[data-testid="row-0"] button');
    expect(firstButton).toBeTruthy();
    await act(async () => firstButton?.focus());
    const tab = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, key: "Tab" });
    const allowed = firstButton!.dispatchEvent(tab);
    expect(allowed).toBe(false);
    expect(tab.defaultPrevented).toBe(true);
    await flushRaf();
    expect(document.activeElement?.textContent).toBe("Row 1");
  });

  it("traverses all virtual row boundaries and lets native Tab exit at real list ends", async () => {
    const rows = makeRows(60);
    await act(async () => renderList({ rows }));
    await settle();
    const baseMounted = scroller.querySelectorAll(".virtual-activity-row").length;
    const mountedLimit = baseMounted + 3;
    let maxMounted = baseMounted;
    const focusRow = async (index: number) => {
      const button = scroller.querySelector<HTMLButtonElement>(`[data-testid="row-${index}"] button`);
      expect(button).toBeTruthy();
      await act(async () => button?.focus());
      await settle();
    };
    const expectMountedWindow = (index: number) => {
      expect(scroller.querySelector(`[data-testid="row-${index}"]`)).toBeTruthy();
      maxMounted = Math.max(maxMounted, scroller.querySelectorAll(".virtual-activity-row").length);
      expect(maxMounted).toBeLessThanOrEqual(mountedLimit);
    };
    const dispatchTab = async (shiftKey = false) => {
      const active = document.activeElement as HTMLButtonElement | null;
      expect(active?.tagName).toBe("BUTTON");
      const event = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, key: "Tab", shiftKey });
      const allowed = active!.dispatchEvent(event);
      await flushRaf();
      return { allowed, event };
    };

    await focusRow(0);
    for (let index = 0; index < rows.length - 1; index += 1) {
      expect(document.activeElement?.textContent).toBe(`Row ${index}`);
      const { allowed, event } = await dispatchTab();
      expect(allowed).toBe(false);
      expect(event.defaultPrevented).toBe(true);
      expect(document.activeElement?.textContent).toBe(`Row ${index + 1}`);
      expectMountedWindow(index + 1);
    }
    expect(scroller.scrollTop).toBe(0);
    expectMountedWindow(rows.length - 1);
    const lastForward = await dispatchTab();
    expect(lastForward.allowed).toBe(true);
    expect(lastForward.event.defaultPrevented).toBe(false);

    await focusRow(rows.length - 1);
    for (let index = rows.length - 1; index > 0; index -= 1) {
      expect(document.activeElement?.textContent).toBe(`Row ${index}`);
      const { allowed, event } = await dispatchTab(true);
      expect(allowed).toBe(false);
      expect(event.defaultPrevented).toBe(true);
      expect(document.activeElement?.textContent).toBe(`Row ${index - 1}`);
      expectMountedWindow(index - 1);
    }
    expect(scroller.scrollTop).toBe(0);
    expectMountedWindow(0);
    const firstBackward = await dispatchTab(true);
    expect(firstBackward.allowed).toBe(true);
    expect(firstBackward.event.defaultPrevented).toBe(false);
    expect(maxMounted).toBeLessThanOrEqual(mountedLimit);
  });

  it("does not run an old focus RAF after unmounting", async () => {
    await act(async () => renderList({ rows: makeRows(60) }));
    await settle();
    vi.useFakeTimers();
    const firstButton = scroller.querySelector<HTMLButtonElement>('[data-testid="row-0"] button');
    await act(async () => firstButton?.focus());
    firstButton!.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, cancelable: true, key: "Tab" }));
    await act(async () => root.unmount());
    expect(() => vi.runAllTimers()).not.toThrow();
    expect(document.activeElement?.textContent).not.toBe("Row 1");
  });

  it("does not let pending restore frames steal scroll after user wheel input", async () => {
    const controller = createVirtualActivityListController<string>({ estimateSize: 40 });
    const rows = makeRows(160);
    await act(async () => renderList({ controller, rows }));
    await settle();
    controller.takeSnapshot({
      items: rows,
      getItemKey: (row) => row.id,
      listStart: 0,
      scrollOffset: 2878,
      stickyHeight: 0,
      virtualItems: [{ key: "row-60", index: 60, start: 2880, size: 40, end: 2920 }],
      width: 320
    });
    await act(async () => {
      controller.setActive(false);
      scroller.scrollTop = 0;
      controller.setActive(true);
    });
    await act(async () => {
      scroller.dispatchEvent(new WheelEvent("wheel", { bubbles: true }));
      scroller.scrollTop = 128;
      scroller.dispatchEvent(new Event("scroll"));
    });
    await settle();
    expect(scroller.scrollTop).toBe(128);
  });

  it("moves focus to the equivalent action after deleting a focused item inside a ShadowRoot", async () => {
    await act(async () => root.unmount());
    host.remove();
    shadowHost = document.createElement("div");
    shadowRoot = shadowHost.attachShadow({ mode: "open" });
    scroller = document.createElement("div");
    sizeElement(scroller, 320, 240);
    scroller.scrollTo = (options?: ScrollToOptions | number, y?: number) => {
      if (typeof options === "number") {
        scroller.scrollTop = y ?? 0;
        return;
      }
      scroller.scrollTop = options?.top ?? scroller.scrollTop;
    };
    shadowRoot.append(scroller);
    document.body.append(shadowHost);
    root = createRoot(scroller);
    const controller = createVirtualActivityListController<string>({ estimateSize: 40 });
    const renderActions = (item: Row) => (
      <article className="feed-card" data-testid={item.id}>
        <button type="button">open {item.id}</button>
        <button type="button">more {item.id}</button>
      </article>
    );
    const rows = makeRows(20);
    await act(async () => renderList({ controller, renderItem: renderActions, rows }));
    await settle();
    const focused = shadowRoot.querySelector<HTMLButtonElement>('[data-testid="row-5"] button:nth-of-type(2)');
    expect(focused).toBeTruthy();
    await act(async () => focused?.focus());
    await act(async () => renderList({ controller, renderItem: renderActions, rows: rows.filter((row) => row.id !== "row-5") }));
    await flushRaf();
    expect(shadowRoot.activeElement?.textContent).toBe("more row-6");
  });

  it("responds to controller top requests without a parent rerender", async () => {
    const controller = createVirtualActivityListController<string>({ estimateSize: 40 });
    await act(async () => renderList({ controller, rows: makeRows(60) }));
    await settle();
    await act(async () => {
      scroller.scrollTop = 320;
      scroller.dispatchEvent(new Event("scroll"));
    });
    const virtualRoot = scroller.querySelector<HTMLElement>(".virtual-activity-list");
    if (virtualRoot) {
      virtualRoot.getBoundingClientRect = () => ({
        bottom: -80,
        height: 240,
        left: 0,
        right: 320,
        top: -320,
        width: 320,
        x: 0,
        y: -320,
        toJSON: () => ({})
      });
    }
    await act(async () => controller.requestTop());
    await settle();
    expect(scroller.scrollTop).toBe(0);
  });
});
