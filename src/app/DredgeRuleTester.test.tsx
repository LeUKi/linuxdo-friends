import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DredgeRuleTester, type DredgeRuleTesterProps } from "./DredgeRuleTester";
import { defaultAppState } from "../domain/defaultState";
import { runDredgeRuleTest } from "../domain/dredgeRuleTest";
import { parseDredgeExpression } from "../domain/dredgeExpression";
import type { ActivityItem } from "../shared/types";

const mocks = vi.hoisted(() => ({ run: vi.fn(), cancel: vi.fn() }));
vi.mock("./dredgeRuleTestClient", () => ({ DredgeRuleTestRunner: class { run = mocks.run; cancel = mocks.cancel; } }));
let host: HTMLDivElement;
let root: Root;
const item: ActivityItem = { id: "cached", username: "alice", kind: "reply", title: "缓存样例", excerpt: "补货", topicId: 123 };
function parsed(source: string) { const result = parseDredgeExpression(source); if (!result.ok) throw new Error("parse"); return result.expression; }
function props(): DredgeRuleTesterProps {
  return {
    state: { ...defaultAppState, activity: { alice: { username: "alice", refreshedAt: "2026-01-01", items: [item] } } },
    rule: { usernames: "all", cases: [{ id: "reply-case", kind: "reply", expression: parsed('topic() == 123 && contain(text(), "补货")') }], enabled: true, mode: "allow" },
    valid: true
  };
}
beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  host = document.createElement("div"); document.body.append(host); root = createRoot(host);
  mocks.cancel.mockReset(); mocks.run.mockReset().mockImplementation(async (rule, activity) => runDredgeRuleTest(rule, activity));
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); });
async function render(value = props()) { await act(async () => root.render(<DredgeRuleTester {...value} />)); }
async function click(label: string) {
  const target = [...host.querySelectorAll<HTMLElement>("button, summary")].find((entry) => entry.textContent === label);
  if (!target) throw new Error(label);
  await act(async () => target.click());
}
async function input(label: string, value: string) { const element = host.querySelector<HTMLInputElement>(`[aria-label="${label}"]`)!; await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(element, value); element.dispatchEvent(new Event("input", { bubbles: true })); }); }

describe("DredgeRuleTester", () => {
  it("starts collapsed and runs the valid draft only on an explicit test", async () => {
    await render();
    expect(host.querySelector("details")?.open).toBe(false);
    expect(mocks.run).not.toHaveBeenCalled();
    await click("用一条动态验证");
    expect(host.textContent).toContain("缓存样例");
    expect(host.querySelector('[role="listbox"]')).toBeNull();
    expect(host.textContent).toContain("更换动态");
    await click("开始验证");
    expect(mocks.run).toHaveBeenCalledOnce();
    expect(host.textContent).toContain("符合当前规则条件");
    expect(host.textContent).toContain("至少一个回复条件组符合");
    expect(host.textContent).toContain("第 1 个回复条件组");
    expect(host.textContent).toContain("符合");
    expect(host.textContent).toContain("执行轨迹和函数值");
    expect(host.textContent).toContain("数字：123");
    expect([...host.querySelectorAll("details")].some((entry) => entry.textContent?.includes("执行轨迹和函数值") && !entry.open)).toBe(true);
  });

  it("retains a selected sample snapshot when storage changes and marks results stale when the draft changes", async () => {
    const initial = props(); await render(initial); await click("用一条动态验证"); await click("开始验证");
    const changed = { ...initial, state: { ...initial.state, activity: { alice: { username: "alice", refreshedAt: "2026-01-02", items: [{ ...item, excerpt: "变化" }] } } } };
    await render(changed); await click("开始验证");
    expect(mocks.run.mock.lastCall?.[1].excerpt).toBe("补货");
    await render({ ...changed, revision: 1, valid: false });
    expect(host.textContent).toContain("结果已过期");
    expect([...host.querySelectorAll("button")].find((entry) => entry.textContent === "开始验证")?.disabled).toBe(true);
  });

  it("defaults to manual data without cached items and reports scope and enabled separately", async () => {
    const initial = props(); await render({ ...initial, state: defaultAppState, rule: { ...initial.rule, enabled: false, usernames: ["alice"] } });
    await click("用一条动态验证");
    expect(host.textContent).toContain("手填样例");
    await input("样例用户", "bob"); await click("开始验证");
    expect(host.textContent).toContain("不符合当前规则条件");
    expect(host.textContent).toContain("用户范围：不符合");
    expect(host.textContent).toContain("样例用户不在当前来源范围内");
    expect(host.textContent).toContain("此规则已停用");
  });

  it("cancels on close and shows worker failure inside the test panel", async () => {
    mocks.run.mockRejectedValueOnce(new Error("测试超过 2 秒"));
    await render(); await click("用一条动态验证"); await click("开始验证");
    expect(host.querySelector('[role="alert"]')?.textContent).toBe("测试超过 2 秒");
    await click("用一条动态验证");
    expect(mocks.cancel).toHaveBeenCalled();
  });
  it("keeps large sample lists virtualized while keyboard navigation can reach the final item", async () => {
    const value = props();
    value.state.activity.alice.items = Array.from({ length: 1000 }, (_, index) => ({ ...item, id: `item-${index}`, title: `样例 ${index}` }));
    await render(value); await click("用一条动态验证"); await click("更换动态");
    expect(host.querySelectorAll('[role="option"]').length).toBeLessThan(12);
    const list = host.querySelector('[role="listbox"]')!;
    await act(async () => list.dispatchEvent(new KeyboardEvent("keydown", { key: "End", bubbles: true })));
    await act(async () => list.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })));
    await click("开始验证");
    expect(mocks.run.mock.lastCall?.[1].id).toBe("item-999");
  });

  it("ignores a completed worker result when the edited draft changed while running", async () => {
    let finish: (result: ReturnType<typeof runDredgeRuleTest>) => void = () => undefined;
    mocks.run.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
    const initial = props(); await render(initial); await click("用一条动态验证"); await click("开始验证");
    await render({ ...initial, revision: 1 });
    await act(async () => finish(runDredgeRuleTest(initial.rule, item)));
    expect(host.querySelector('.dredge-rule-test-result')).toBeNull();
    expect(mocks.cancel).toHaveBeenCalled();
  });

  it("keeps stale results tied to the tested type when switching the manual sample type", async () => {
    const initial = props();
    await render({ ...initial, state: defaultAppState });
    await click("用一条动态验证"); await input("样例用户", "alice"); await click("开始验证");
    const select = host.querySelector<HTMLSelectElement>('[aria-label="样例动态类型"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")!.set!.call(select, "boost");
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });
    const result = host.querySelector('.dredge-rule-test-result')!;
    expect(result.textContent).toContain("结果已过期");
    expect(result.textContent).toContain("回复条件组");
    expect(result.textContent).not.toContain("Boost条件组");
    expect(host.querySelector('[aria-label="样例关联帖子摘要"]')).not.toBeNull();
    await click("开始验证");
    expect(result.textContent).toContain("本规则未配置Boost条件组");
  });

});
