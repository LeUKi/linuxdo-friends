import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createStore, Provider } from "jotai";
import { siteDataProgressAtom } from "../state/atoms";
import type { SiteDataTaskProgress } from "../shared/types";
import { StopActivityControl } from "./StopActivityControl";

const stop = vi.hoisted(() => vi.fn());
vi.mock("../state/atoms", async () => {
  const { atom } = await import("jotai");
  return { siteDataProgressAtom: atom<SiteDataTaskProgress | null>(null), stopActivityRefreshAtom: atom(null, (_get, _set, request: unknown) => stop(request)) };
});

let host: HTMLDivElement;
let feedbackTarget: HTMLDivElement;
let root: Root;
let store: ReturnType<typeof createStore>;
beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  host = document.createElement("div"); document.body.append(host); root = createRoot(host); stop.mockReset(); store = createStore();
  feedbackTarget = document.createElement("div"); document.body.append(feedbackTarget);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); feedbackTarget.remove(); });
const render = (props: React.ComponentProps<typeof StopActivityControl>) => act(async () => root.render(<Provider store={store}><StopActivityControl {...props} /></Provider>));
const click = () => act(async () => host.querySelector<HTMLButtonElement>("button")!.click());

describe("StopActivityControl", () => {
  it("disables duplicates, exposes failure beside the action, and lets the user retry", async () => {
    let resolve!: (value: unknown) => void;
    stop.mockImplementationOnce(() => new Promise((done) => { resolve = done; }));
    await render({ taskId: "activity-1" });
    await click(); await click();
    expect(stop).toHaveBeenCalledTimes(1);
    expect(stop).toHaveBeenCalledWith({ taskId: "activity-1", runId: undefined });
    expect(host.querySelector("button")!.disabled).toBe(true);
    expect(host.textContent).toContain("正在停止…");
    await act(async () => resolve({ ok: false, error: "后台未响应，尚未确认停止" }));
    expect(host.querySelector('[role="alert"]')!.textContent).toContain("尚未确认停止");
    expect(host.querySelector("button")!.textContent).toContain("重试停止");
    // A cross-page cancellation can clear visible progress before confirmation arrives.
    await render({ active: false });
    stop.mockResolvedValueOnce({ ok: true, data: { message: "已停止打捞，自动捞料已关闭" } });
    await click(); await render({ active: false });
    expect(stop).toHaveBeenLastCalledWith({ taskId: "activity-1", runId: undefined });
    expect(host.querySelector("button")).toBeNull();
    expect(host.innerHTML).toBe("");
  });

  it("keeps one pending action across scope changes but ignores a reply from an older round", async () => {
    let resolve!: (value: unknown) => void;
    stop.mockImplementationOnce(() => new Promise((done) => { resolve = done; }));
    await render({ runId: "round-1", taskId: "scope-1" }); await click();
    await render({ runId: "round-1", taskId: "scope-2" });
    expect(host.querySelector("button")!.disabled).toBe(true);
    await render({ runId: "round-2", taskId: "scope-3" });
    expect(host.querySelector("button")!.disabled).toBe(false);
    await act(async () => resolve({ ok: true, data: { message: "旧轮已停止" } }));
    expect(host.textContent).not.toContain("旧轮已停止");
    expect(host.querySelector("button")!.textContent).toBe("停止");
  });

  it("shows a delayed page cancellation warning for the stopped round after its active props disappear", async () => {
    stop.mockResolvedValue({ ok: true, data: { message: "已停止打捞，自动捞料已关闭" } });
    await render({ runId: "round-1", taskId: "scope-1" }); await click();
    await render({ active: false });
    const warning = "页面脚本尚不支持取消请求，请刷新页面以获得完整取消能力。";
    await act(async () => store.set(siteDataProgressAtom, {
      taskId: "scope-1", taskType: "activity", scope: { kind: "reply" }, timedRunId: "round-1", status: "cancelled",
      completed: 0, total: 1, startedAt: "2026-10-02T00:00:00.000Z", updatedAt: "2026-10-02T00:00:01.000Z", cancellationWarning: warning
    }));
    expect(host.textContent).not.toContain("已停止打捞，自动捞料已关闭");
    expect(host.textContent).toContain(warning);
    expect(host.querySelector("button")).toBeNull();
    await render({ runId: "round-2", taskId: "scope-2" });
    expect(host.textContent).not.toContain(warning);
    expect(host.querySelector("button")!.textContent).toBe("停止");
  });

  it("portals failure, keeps retry actions in the original host, and clears feedback on success", async () => {
    let resolve!: (value: unknown) => void;
    stop.mockImplementationOnce(() => new Promise((done) => { resolve = done; }));
    await render({ runId: "round-1", taskId: "scope-1", feedbackTarget });
    await click(); await click();
    expect(stop).toHaveBeenCalledTimes(1);
    expect(host.querySelector("button")!.disabled).toBe(true);
    expect(feedbackTarget.querySelector("button")).toBeNull();
    await render({ active: false, feedbackTarget });
    await act(async () => resolve({ ok: false, error: "后台未响应，尚未确认停止" }));
    expect(host.querySelector('[role="alert"]')).toBeNull();
    expect(feedbackTarget.querySelector('[role="alert"]')!.textContent).toBe("后台未响应，尚未确认停止");
    expect(host.querySelector("button")!.textContent).toBe("重试停止");

    stop.mockResolvedValueOnce({ ok: true, data: { message: "已停止打捞，自动捞料已关闭" } });
    await click();
    expect(stop).toHaveBeenLastCalledWith({ runId: "round-1", taskId: "scope-1" });
    expect(feedbackTarget.querySelector('[role="alert"]')).toBeNull();
    expect(feedbackTarget.innerHTML).toBe("");
    expect(host.querySelector(".stop-activity-control")).toBeNull();
    expect(host.textContent).toBe("");
  });

  it("withholds feedback until its portal target mounts and clears a delayed warning on the next round", async () => {
    stop.mockResolvedValue({ ok: true, data: { message: "已停止打捞，自动捞料已关闭" } });
    await render({ runId: "round-1", taskId: "scope-1", feedbackTarget: null }); await click();
    expect(host.querySelector('[role="status"]')).toBeNull();
    await render({ active: false, feedbackTarget: null });
    const warning = "页面脚本尚不支持取消请求，请刷新页面以获得完整取消能力。";
    await act(async () => store.set(siteDataProgressAtom, {
      taskId: "scope-1", taskType: "activity", scope: { kind: "reply" }, timedRunId: "round-1", status: "cancelled",
      completed: 0, total: 1, startedAt: "2026-10-02T00:00:00.000Z", updatedAt: "2026-10-02T00:00:01.000Z", cancellationWarning: warning
    }));
    expect(host.querySelector(".stop-activity-control")).toBeNull();
    expect(host.textContent).toBe("");
    expect(feedbackTarget.textContent).toBe("");

    await render({ active: false, feedbackTarget });
    expect([...feedbackTarget.querySelectorAll('[role="status"]')].map((element) => element.textContent)).toEqual([
      warning
    ]);
    expect(host.querySelector(".stop-activity-control")).toBeNull();
    await render({ runId: "round-2", taskId: "scope-2", feedbackTarget });
    expect(feedbackTarget.textContent).toBe("");
    expect(host.querySelector("button")!.textContent).toBe("停止");
  });

  it("removes portaled cancellation-only feedback on unmount without adding an empty action wrapper", async () => {
    await render({ taskId: "activity-1", feedbackTarget });
    await render({ active: false, feedbackTarget });
    await act(async () => store.set(siteDataProgressAtom, {
      taskId: "activity-1", taskType: "activity", scope: { kind: "reply" }, status: "cancelled",
      completed: 0, total: 1, startedAt: "2026-10-02T00:00:00.000Z", updatedAt: "2026-10-02T00:00:01.000Z",
      cancellationWarning: "页面请求可能仍在结束中。"
    }));
    expect(host.querySelector(".stop-activity-control")).toBeNull();
    expect(feedbackTarget.querySelector('[role="status"]')!.textContent).toBe("页面请求可能仍在结束中。");
    await act(async () => root.render(null));
    expect(feedbackTarget.textContent).toBe("");
  });
});
