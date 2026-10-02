import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { defaultAppState } from "../domain/defaultState";
import type { AppState } from "../shared/types";
import { DredgeRuleEditor } from "./DredgeRuleEditor";

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); });

function fixture(friendCount = 1): AppState {
  const state = structuredClone(defaultAppState);
  state.settings.timedActivityRefreshScopeMode = "rules";
  for (let index = 0; index < friendCount; index++) {
    const username = `friend${index}`;
    state.friends[username] = {
      username, note: "", groups: [], pinned: false, activityKinds: ["reply"],
      upgradedAt: "2026-10-01T00:00:00.000Z", updatedAt: "2026-10-01T00:00:00.000Z"
    };
  }
  state.dredgeRules = [{
    schemaVersion: 4, id: "test-rule", name: "回复补货", mode: "allow", enabled: true, usernames: "all",
    cases: [{ id: "reply", kind: "reply", expression: null }],
    createdAt: "2026-10-01T00:00:00.000Z", updatedAt: "2026-10-01T00:00:00.000Z"
  }];
  return state;
}

async function render(state: AppState, props: Partial<React.ComponentProps<typeof DredgeRuleEditor>> = {}) {
  await act(async () => root.render(<DredgeRuleEditor state={state} rules={state.dredgeRules}
    onUpsertRule={() => {}} onRemoveRule={() => {}} onSetRuleEnabled={async () => {}} {...props} />));
}
function toggle(): HTMLButtonElement { return host.querySelector<HTMLButtonElement>('[role="switch"]')!; }
function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((yes) => { resolve = yes; });
  return { promise, resolve };
}

describe("dredge rule quick toggle and estimates", () => {
  it("allows quick toggling while automatic dredging is idle and rule editing stays locked", async () => {
    const state = fixture();
    state.settings.timedActivityRefreshEnabled = true;
    const onSetRuleEnabled = vi.fn(async () => {});
    await render(state, { locked: true, togglesLocked: false, onSetRuleEnabled });
    expect(toggle().disabled).toBe(false);
    expect(toggle().title).toContain("打捞起点重设为现在，保留历史收录");
    expect([...host.querySelectorAll("button")].find((button) => button.textContent === "新建")!.disabled).toBe(true);
    await act(async () => toggle().click());
    expect(onSetRuleEnabled).toHaveBeenCalledExactlyOnceWith("test-rule", false);
  });

  it("locks the switch throughout a running round even without an individual request", async () => {
    const onSetRuleEnabled = vi.fn(async () => {});
    await render(fixture(), { locked: true, togglesLocked: true, onSetRuleEnabled });
    expect(toggle().disabled).toBe(true);
    expect(toggle().title).toContain("整轮打捞运行中");
    await act(async () => toggle().click());
    expect(onSetRuleEnabled).not.toHaveBeenCalled();
  });

  it("blocks repeated submission without optimistically changing state and follows synchronized props", async () => {
    const state = fixture();
    const request = deferred();
    const onSetRuleEnabled = vi.fn(() => request.promise);
    await render(state, { onSetRuleEnabled });
    await act(async () => { toggle().click(); toggle().click(); });
    expect(onSetRuleEnabled).toHaveBeenCalledExactlyOnceWith("test-rule", false);
    expect(toggle().disabled).toBe(true);
    expect(toggle().getAttribute("aria-checked")).toBe("true");
    expect(toggle().textContent).toBe("保存中…");
    await act(async () => request.resolve());
    expect(toggle().disabled).toBe(false);
    expect(toggle().getAttribute("aria-checked")).toBe("true");
    const synced = { ...state, dredgeRules: state.dredgeRules.map((rule) => ({ ...rule, enabled: false })) };
    await render(synced, { onSetRuleEnabled });
    expect(toggle().getAttribute("aria-checked")).toBe("false");
    expect(toggle().textContent).toBe("已停用");
    expect(host.querySelector(".dredge-request-overview")!.textContent).toContain("每轮预计 0 次请求");
    expect(host.querySelector(".dredge-rule-request-count")!.textContent).toContain("启用后每轮预计 1 次请求");
  });

  it("shows a failed save inline, keeps the previous state and permits retry", async () => {
    const onSetRuleEnabled = vi.fn().mockRejectedValueOnce(new Error("整轮打捞已开始，请稍后再试。")).mockResolvedValue(undefined);
    await render(fixture(), { onSetRuleEnabled });
    await act(async () => toggle().click());
    expect(host.querySelector('[role="alert"]')!.textContent).toBe("整轮打捞已开始，请稍后再试。");
    expect(toggle().getAttribute("aria-checked")).toBe("true");
    expect(toggle().disabled).toBe(false);
    await act(async () => toggle().click());
    expect(onSetRuleEnabled).toHaveBeenCalledTimes(2);
    expect(host.querySelector('[role="alert"]')).toBeNull();
  });

  it("warns only above ten requests and recomputes when friend permissions change", async () => {
    const state = fixture(10);
    await render(state);
    expect(host.querySelector(".dredge-rule-request-count")!.textContent).toBe("每轮预计 10 次请求");
    expect(host.querySelector(".dredge-request-warning")).toBeNull();
    expect(host.textContent).not.toContain("单轮预计发起");
    const expanded = fixture(11);
    await render(expanded);
    expect(host.querySelector(".dredge-request-warning")!.textContent).toBe("请求较多");
    expect(host.textContent).toContain("单轮预计发起 11 次请求，请求较多，可能触发网站验证或限流");
    const limited = { ...expanded, friends: { ...expanded.friends, friend10: { ...expanded.friends.friend10, activityKinds: [] } } };
    await render(limited);
    expect(host.querySelector(".dredge-rule-request-count")!.textContent).toBe("每轮预计 10 次请求");
    expect(host.querySelector(".dredge-request-warning")).toBeNull();
  });

  it("labels disabled estimates, local blocks and absent targets distinctly", async () => {
    const state = fixture(11);
    const base = state.dredgeRules[0];
    state.dredgeRules = [
      { ...base, enabled: false },
      { ...base, id: "block", name: "屏蔽", mode: "block" },
      { ...base, id: "removed", name: "已移除好友", usernames: ["retired"] }
    ];
    await render(state);
    const rows = [...host.querySelectorAll(".dredge-rule-request-count")];
    expect(rows[0].textContent).toContain("启用后每轮预计 11 次请求");
    expect(rows[0].querySelector(".dredge-request-warning")!.textContent).toBe("启用后请求较多");
    expect(rows[1].textContent).toBe("本地屏蔽，不额外请求");
    expect(rows[2].textContent).toBe("当前无可请求对象");
    expect(host.querySelector(".dredge-request-overview")!.textContent).toContain("每轮预计 0 次请求");
    expect(host.textContent).not.toContain("单轮预计发起");
  });

  it("labels full mode totals separately from per-rule reference estimates", async () => {
    const state = fixture(11);
    state.settings.timedActivityRefreshScopeMode = "all";
    state.dredgeRules[0].enabled = false;
    await render(state);
    expect(host.textContent).toContain("当前全量范围：每轮预计 11 次请求");
    expect(host.textContent).toContain("全量模式下，停用规则不会减少请求量");
    expect(host.querySelector(".dredge-rule-request-count")!.textContent).toContain("启用后每轮预计 11 次请求（按规则模式参考）");
  });
});
