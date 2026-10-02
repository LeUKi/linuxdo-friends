import React, { act, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { createPortal } from "react-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { OverlayProvider, useOverlayTarget } from "./FloatingLayer";
import { RetainedActivityPage } from "./RetainedActivityPage";

describe("RetainedActivityPage", () => {
  const roots: ReturnType<typeof createRoot>[] = [];
  afterEach(() => {
    act(() => roots.splice(0).forEach((root) => root.unmount()));
    document.body.replaceChildren();
  });

  it("mounts on first visit, retains state, freezes hidden inputs and suppresses external portals", async () => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    const setup = vi.fn();
    const cleanup = vi.fn();
    const renders = vi.fn();
    function Content({ value }: { value: string }) {
      const [count, setCount] = useState(0);
      const target = useOverlayTarget(null);
      renders(value);
      useEffect(() => { setup(); return cleanup; }, []);
      return <section><button onClick={() => setCount(count + 1)}>{value}:{count}</button>
        {target ? createPortal(<button data-popup="">弹层</button>, target) : null}
      </section>;
    }
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    roots.push(root);
    async function render(active: boolean, value: string) {
      await act(async () => root.render(<OverlayProvider><RetainedActivityPage active={active} name="feed"><Content value={value} /></RetainedActivityPage></OverlayProvider>));
    }
    await render(false, "未访问");
    expect(setup).not.toHaveBeenCalled();
    await render(true, "第一版");
    await act(async () => container.querySelector("button")!.click());
    const section = container.querySelector("section");
    expect(section?.textContent).toBe("第一版:1");
    await render(false, "不应计算");
    expect(container.querySelector("section")).toBe(section);
    expect(renders.mock.calls.flat()).not.toContain("不应计算");
    expect(cleanup).toHaveBeenCalledTimes(1);
    const host = document.querySelector<HTMLElement>("[data-activity-page-overlay]")!;
    expect(host.hidden).toBe(true);
    expect(host.inert).toBe(true);
    await render(true, "最新版");
    expect(container.querySelector("section")).toBe(section);
    expect(section?.textContent).toBe("最新版:1");
    expect(host.hidden).toBe(false);
    expect(host.inert).toBe(false);
    expect(setup).toHaveBeenCalledTimes(2);
  });
});
