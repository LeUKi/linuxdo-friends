import { OverlayProvider } from "./FloatingLayer";
import { EditorView } from "@codemirror/view";
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { beforeEach, afterEach, describe, it, expect, vi } from "vitest";
import { DredgeRuleEditor } from "./DredgeRuleEditor";
import { defaultAppState } from "../domain/defaultState";
import type { AppState } from "../shared/types";

let host: HTMLDivElement;
let root: Root;
const save = vi.fn();
beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  host = document.createElement("div"); document.body.append(host); root = createRoot(host); save.mockClear();
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); });
function button(text: string): HTMLButtonElement { const el = [...host.querySelectorAll("button")].find((entry) => entry.textContent === text); if (!el) throw Error(`Missing button ${text}`); return el; }
async function click(text: string) { await act(async () => button(text).click()); }
async function menu(label: string, text: string) {
  await act(async () => host.querySelector<HTMLElement>(`summary[aria-label="${label}"]`)!.click());
  await click(text);
}
async function removeCase(kind: string) {
  const control = host.querySelector<HTMLButtonElement>(`button[aria-label="删除${kind}条件组"]`)!;
  await act(async () => { control.focus(); control.click(); });
}
async function render() {
  const state: AppState = structuredClone(defaultAppState);
  for (const username of ["alice", "bob"]) state.friends[username] = { username, note: "", groups: [], pinned: false, activityKinds: ["reply", "boost"], upgradedAt: "2026-01-01", updatedAt: "2026-01-01" };
  await act(async () => root.render(<OverlayProvider target={host}><DredgeRuleEditor state={state} rules={[]} onUpsertRule={save} onRemoveRule={() => {}} /></OverlayProvider>));
  await click("新建");
}
describe("typed rule editor", () => {
  it("focuses the portaled draft, shields it from menu Escape, and restores the opener after closing", async () => {
    await render();
    const dialog = host.querySelector<HTMLElement>('[role="dialog"]')!;
    expect(dialog.contains(document.activeElement)).toBe(true);
    const trigger = host.querySelector<HTMLElement>('summary[aria-label="添加条件组"]')!;
    await act(async () => { trigger.focus(); trigger.click(); });
    await act(async () => trigger.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })));
    expect(dialog.isConnected).toBe(true);
    await act(async () => trigger.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true, isComposing: true })));
    expect(dialog.isConnected).toBe(true);
    await act(async () => trigger.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })));
    expect(dialog.isConnected).toBe(false);
    expect(document.activeElement).toBe(button("新建"));
    expect(save).not.toHaveBeenCalled();
  });
  it("keeps one add/template dropdown toolbar above both empty and populated lists and only appends templates", async () => {
    await render();
    const triggers = () => [...host.querySelectorAll('.dredge-case-add-actions summary')].map((el) => el.getAttribute('aria-label'));
    expect(triggers()).toEqual(["添加条件组", "添加模板"]);
    expect([...host.querySelectorAll('button')].some((el) => el.textContent === "帖子回复含关键词")).toBe(false);
    await act(async () => host.querySelector<HTMLButtonElement>('[data-username="alice"]')!.click());
    await menu("添加条件组", "点赞");
    const firstId = host.querySelector('.dredge-case')!.getAttribute('data-expression-item');
    await menu("添加模板", "帖子回复含关键词");
    await menu("添加模板", "回应指定表情");
    expect(triggers()).toEqual(["添加条件组", "添加模板"]);
    expect(host.querySelectorAll('summary[aria-label="添加条件组"]')).toHaveLength(1);
    expect([...host.querySelectorAll('.dredge-case-heading strong')].map((el) => el.textContent)).toEqual(["点赞", "回复", "回应"]);
    expect(host.querySelector('.dredge-case')!.getAttribute('data-expression-item')).toBe(firstId);
    expect(host.querySelector('[data-username="alice"]')!.getAttribute('aria-pressed')).toBe('true');
    expect(host.querySelector('[data-username="bob"]')!.getAttribute('aria-pressed')).toBe('false');
    expect(button("保存").disabled).toBe(true);
    const toolbar = host.querySelector('.dredge-case-add-actions')!;
    expect(toolbar.compareDocumentPosition(host.querySelector('.dredge-cases')!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
  it("deletes directly, focuses the adjacent group or add menu, and restores order with undo", async () => {
    await render(); await click("全部佬朋友（包括以后新增）");
    for (const kind of ["回复", "Boost", "回应"]) await menu("添加条件组", kind);
    await removeCase("Boost");
    expect(document.activeElement?.getAttribute('aria-label')).toBe("删除回应条件组");
    await click("撤销");
    expect([...host.querySelectorAll('.dredge-case-heading strong')].map((el) => el.textContent)).toEqual(["回复", "Boost", "回应"]);
    await removeCase("回应");
    expect(document.activeElement?.getAttribute('aria-label')).toBe("删除Boost条件组");
    await removeCase("Boost"); await removeCase("回复");
    expect(document.activeElement?.getAttribute('aria-label')).toBe("添加条件组");
    expect(button("保存").disabled).toBe(true);
  });
  it("requires an explicit source and case, then saves an unrestricted typed case", async () => {
    await render();
    expect(button("保存").disabled).toBe(true);
    await click("全部佬朋友（包括以后新增）");
    expect(host.querySelectorAll('.dredge-user-choice-row button[aria-pressed="true"]')).toHaveLength(2);
    await menu("添加条件组", "回复");
    expect(host.textContent).toContain("匹配全部回复");
    expect(button("保存").disabled).toBe(false);
    await click("保存");
    expect(save).toHaveBeenCalledWith(expect.objectContaining({ schemaVersion: 4, usernames: "all", cases: [expect.objectContaining({ kind: "reply", expression: null })] }));
  });
  it("deselects a friend from all and leaves no selection after removing the last user", async () => {
    await render(); await click("全部佬朋友（包括以后新增）");
    await act(async () => host.querySelector<HTMLButtonElement>('[data-username="alice"]')!.click());
    expect(host.querySelector<HTMLButtonElement>('[data-username="bob"]')!.getAttribute("aria-pressed")).toBe("true");
    expect(button("全部佬朋友（包括以后新增）").getAttribute("aria-pressed")).toBe("false");
    await act(async () => host.querySelector<HTMLButtonElement>('[data-username="bob"]')!.click());
    await menu("添加条件组", "Boost");
    expect(button("保存").disabled).toBe(true);
  });
  it("disables direct group deletion while automatic dredging locks the editor", async () => {
    const state = structuredClone(defaultAppState);
    const rule = { schemaVersion: 4 as const, id: "locked", name: "只读规则", mode: "allow" as const, enabled: true, usernames: "all" as const, cases: [{ id: "reply", kind: "reply" as const, expression: null }], createdAt: "2026-01-01", updatedAt: "2026-01-01" };
    await act(async () => root.render(<OverlayProvider target={host}><DredgeRuleEditor locked state={state} rules={[rule]} onUpsertRule={save} onRemoveRule={() => {}} /></OverlayProvider>));
    await click("查看与测试");
    const remove = host.querySelector<HTMLButtonElement>('button[aria-label="删除回复条件组"]')!;
    expect(remove.disabled).toBe(true);
    await act(async () => remove.click());
    expect(host.querySelectorAll('.dredge-case')).toHaveLength(1);
    await act(async () => host.querySelector<HTMLElement>('summary[aria-label="回复条件组更多操作"]')!.click());
    expect(host.querySelector('.expression-menu-items')!.textContent).not.toContain('删除');
  });
  it("keeps removed source usernames available after deselecting them", async () => {
    const state = structuredClone(defaultAppState);
    const rule = { schemaVersion: 4 as const, id: "old", name: "旧名单", mode: "allow" as const, enabled: true, usernames: ["retired"], cases: [{ id: "reply", kind: "reply" as const, expression: null }], createdAt: "2026-01-01", updatedAt: "2026-01-01" };
    await act(async () => root.render(<OverlayProvider target={host}><DredgeRuleEditor state={state} rules={[rule]} onUpsertRule={save} onRemoveRule={() => {}} /></OverlayProvider>));
    await click("编辑");
    const choice = () => host.querySelector<HTMLButtonElement>('[data-username="retired"]')!;
    await act(async () => choice().click());
    expect(choice().getAttribute("aria-pressed")).toBe("false");
    expect(button("保存").disabled).toBe(true);
    await act(async () => choice().click());
    expect(button("保存").disabled).toBe(false);
    await click("全部佬朋友（包括以后新增）");
    expect(choice().getAttribute("aria-pressed")).toBe("false");
  });
  it("keeps template values unfinished and restores deleted cases with session undo", async () => {
    await render(); await click("全部佬朋友（包括以后新增）"); await menu("添加模板", "帖子回复含关键词");
    expect(button("保存").disabled).toBe(true);
    expect(host.querySelectorAll('.dredge-case')).toHaveLength(1);
    await removeCase("回复");
    expect(host.querySelectorAll('.dredge-case')).toHaveLength(0);
    await click("撤销");
    expect(host.querySelectorAll('.dredge-case')).toHaveLength(1);
    expect(button("保存").disabled).toBe(true);
  });
  it("keeps a typed card when its final content is deleted and restores unfinished content with one undo", async () => {
    await render(); await click("全部佬朋友（包括以后新增）");
    await menu("添加模板", "Boost 内容筛选");
    const card = host.querySelector('.dredge-case')!;
    const id = card.getAttribute('data-expression-item');
    await act(async () => card.querySelector<HTMLButtonElement>('.expression-condition .expression-delete-action')!.click());
    expect(host.querySelectorAll('.dredge-case')).toHaveLength(1);
    expect(host.querySelector('.dredge-case')!.getAttribute('data-expression-item')).toBe(id);
    expect(card.textContent).toContain("匹配全部Boost");
    expect(button("保存").disabled).toBe(false);
    expect(document.activeElement).toBe(card.querySelector('summary[aria-label="添加条件"]'));
    await click("撤销");
    expect(host.querySelectorAll('.expression-condition')).toHaveLength(1);
    expect(button("保存").disabled).toBe(true);
  });
  it("retains unfinished operands when copying a template into another type", async () => {
    await render(); await click("全部佬朋友（包括以后新增）"); await menu("添加模板", "Boost 内容筛选");
    await menu("Boost条件组更多操作", "复制为回复条件组");
    expect(host.querySelectorAll('.dredge-case')).toHaveLength(2);
    expect(host.textContent).toContain("保留为高级条件");
    await click("保留为高级条件");
    expect(button("保存").disabled).toBe(true);
    const reply = host.querySelectorAll('.dredge-case')[1];
    expect(reply.querySelectorAll('input')).not.toHaveLength(0);
    expect(reply.textContent).toContain("请填写");
  });

  it("restores unfinished code after deleting and undoing a case", async () => {
    await render(); await click("全部佬朋友（包括以后新增）"); await menu("添加条件组", "Boost");
    await act(async () => { button("代码").click(); await import("./DredgeExpressionCodeEditor"); });
    let view = EditorView.findFromDOM(host.querySelector<HTMLElement>('.cm-editor')!)!;
    await act(async () => view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: 'contain(boost(), "未完成' } }));
    expect(button("保存").disabled).toBe(true);
    await removeCase("Boost"); await click("撤销");
    view = EditorView.findFromDOM(host.querySelector<HTMLElement>('.cm-editor')!)!;
    expect(view.state.doc.toString()).toBe('contain(boost(), "未完成');
    expect(button("保存").disabled).toBe(true);
    expect(button("可视化").disabled).toBe(true);
  });
  it("commits a valid code return as one undoable structure edit", async () => {
    await render(); await click("全部佬朋友（包括以后新增）"); await menu("添加条件组", "回复");
    await act(async () => { button("代码").click(); await import("./DredgeExpressionCodeEditor"); });
    const view = EditorView.findFromDOM(host.querySelector<HTMLElement>('.cm-editor')!)!;
    await act(async () => view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: 'topic() === 123' } }));
    await click("可视化"); expect(host.textContent).not.toContain("匹配全部回复");
    await click("撤销"); expect(host.textContent).toContain("匹配全部回复");
    expect(host.querySelector('.cm-editor')).toBeNull();
    await click("重做"); expect(host.textContent).not.toContain("匹配全部回复");
    await click("保存");
    expect(save.mock.calls[0][0].cases[0].expression.children[0].operator).toBe("===");
  });

  it("can undo a case move while preserving invalid code and its mode", async () => {
    await render(); await click("全部佬朋友（包括以后新增）"); await menu("添加条件组", "Boost");
    await act(async () => { button("代码").click(); await import("./DredgeExpressionCodeEditor"); });
    const view = EditorView.findFromDOM(host.querySelector<HTMLElement>('.cm-editor')!)!;
    await act(async () => view.dispatch({ changes: { from: 0, insert: 'contain(boost(), "未完成' } }));
    await menu("添加条件组", "回复");
    await menu("回复条件组更多操作", "上移");
    expect([...host.querySelectorAll('.dredge-case-heading strong')].map((node) => node.textContent)).toEqual(["回复", "Boost"]);
    expect(button("撤销").disabled).toBe(false);
    await click("撤销");
    expect([...host.querySelectorAll('.dredge-case-heading strong')].map((node) => node.textContent)).toEqual(["Boost", "回复"]);
    expect(EditorView.findFromDOM(host.querySelector<HTMLElement>('.cm-editor')!)!.state.doc.toString()).toBe('contain(boost(), "未完成');
    expect(button("保存").disabled).toBe(true);
  });

  it("recovers the last valid code instead of replacing an invalid draft with no restriction", async () => {
    await render(); await click("全部佬朋友（包括以后新增）"); await menu("添加条件组", "回复");
    await act(async () => { button("代码").click(); await import("./DredgeExpressionCodeEditor"); });
    const view = EditorView.findFromDOM(host.querySelector<HTMLElement>('.cm-editor')!)!;
    await act(async () => view.dispatch({ changes: { from: 0, insert: 'topic() === 42' } }));
    await act(async () => view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: 'topic() === ' } }));
    await click("恢复上次有效表达式");
    expect(view.state.doc.toString()).toBe('topic() === 42');
    expect(button("保存").disabled).toBe(false);
  });

});
