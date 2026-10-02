import { EditorView } from "@codemirror/view";
import React, { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { DredgeExpressionEditor } from "./DredgeExpressionEditor";
import { parseDredgeExpression, serializeDredgeExpression, type DredgeExpression } from "../domain/dredgeExpression";
import { draftFromExpression, draftToExpression, type ExpressionDraft } from "./expressionDraft";

let root: Root;
let host: HTMLDivElement;
let current: DredgeExpression | null;
let valid = true;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  host = document.createElement("div");
  host.setAttribute("data-expression-layer-host", "");
  document.body.append(host);
  root = createRoot(host);
  current = null;
  valid = true;
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});

function parse(source: string) {
  const result = parseDredgeExpression(source);
  if (!result.ok) throw new Error(result.diagnostics[0].message);
  return result.expression;
}

async function render(source: string | DredgeExpression | null = "", options: { readOnly?: boolean; controlled?: boolean; caseKind?: "reply" | "boost" | "reaction" } = {}) {
  function Harness() {
    const [value, setValue] = useState(typeof source === "string" ? parse(source) : structuredClone(source));
    const [draft, setDraft] = useState<ExpressionDraft>(() => draftFromExpression(value));
    current = value;
    return <DredgeExpressionEditor
      value={value}
      draft={options.controlled ? draft : undefined}
      onDraftCommit={(next) => setDraft(next)}
      onChange={setValue}
      onValidityChange={(next) => { valid = next; }}
      readOnly={options.readOnly}
      caseKind={options.caseKind}
    />;
  }
  await act(async () => root.render(<Harness />));
}

function summary(label: string) {
  const element = [...host.querySelectorAll("summary")].find((entry) => entry.getAttribute("aria-label") === label || entry.textContent === label);
  if (!element) throw new Error(`Summary not found: ${label}`);
  return element as HTMLElement;
}

function control<T extends HTMLElement>(label: string): T {
  const element = host.querySelector<T>(`[aria-label="${label}"]`);
  if (!element) throw new Error(`Control not found: ${label}`);
  return element;
}

async function openMenu(label: string) {
  await act(async () => summary(label).click());
}

async function clickButton(text: string) {
  const button = [...host.querySelectorAll("button")].find((entry) => entry.textContent === text);
  if (!button) throw new Error(`Button not found: ${text}`);
  await act(async () => button.click());
}


function byLabel<T extends HTMLElement>(label: string): T {
  const element = host.querySelector<T>(`[aria-label="${label}"]`);
  if (!element) throw new Error(`Label not found: ${label}`);
  return element;
}

async function clickLabel(label: string) {
  await act(async () => byLabel<HTMLElement>(label).click());
}

async function clickWithin(rootElement: ParentNode, label: string) {
  const element = rootElement.querySelector<HTMLElement>(`[aria-label="${label}"]`);
  if (!element) throw new Error(`Label not found within root: ${label}`);
  await act(async () => element.click());
}

async function key(label: string, event: KeyboardEvent) {
  await act(async () => byLabel<HTMLElement>(label).dispatchEvent(event));
}

async function input(label: string, value: string) {
  const element = control<HTMLInputElement | HTMLSelectElement>(label);
  await act(async () => {
    const prototype = element.tagName === "SELECT" ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(prototype, "value")?.set?.call(element, value);
    element.dispatchEvent(new Event(element.tagName === "SELECT" ? "change" : "input", { bubbles: true }));
  });
}

describe("DredgeExpressionEditor", () => {
  it("uses a field menu and contextual labels for a reply case", async () => {
    await render(null, { caseKind: "reply" });
    expect(host.textContent).toContain("匹配全部回复");
    await openMenu("添加条件");
    await clickButton("回复摘要");
    await input("子条件组 1 · 条件 1值", "补货");
    expect(valid).toBe(true);
    expect(serializeDredgeExpression(current)).toBe('contain(text(), "补货")');
    expect(host.textContent).not.toContain("含义");
  });

  it("keeps visual drafts controlled by the parent case session", async () => {
    let draft!: ExpressionDraft;
    function Harness() {
      const [value, setValue] = useState<DredgeExpression | null>(null);
      const [innerDraft, setInnerDraft] = useState<ExpressionDraft>(() => ({ branches: [] }));
      draft = innerDraft;
      return <DredgeExpressionEditor value={value} draft={innerDraft} onDraftCommit={setInnerDraft} onChange={setValue} onValidityChange={(next) => { valid = next; }} caseKind="boost" />;
    }
    await act(async () => root.render(<Harness />));
    await openMenu("添加条件");
    await clickButton("Boost 附言");
    expect(draftToExpression(draft).ok).toBe(false);
    await input("子条件组 1 · 条件 1值", "推荐");
    expect(draftToExpression(draft).ok).toBe(true);
  });

  it("allows read-only advanced expansion without writing back to the expression", async () => {
    await render('topic() === 123', { readOnly: true });
    await clickButton("编辑");
    expect(host.querySelector(".expression-operand")).not.toBeNull();
    expect(serializeDredgeExpression(current)).toBe("topic() === 123");
  });



  it("preserves strict comparison and explicit code line boundaries across visual/code switching", async () => {
    await render('topic() === 123\ncontain(text(), "补货")', { caseKind: "reply" });
    expect(serializeDredgeExpression(current)).toBe('topic() === 123\ncontain(text(), "补货")');
    await clickButton("代码");
    await clickButton("可视化");
    expect(serializeDredgeExpression(current)).toBe('topic() === 123\ncontain(text(), "补货")');
  });

  it("round-trips regex flags and JSON string escaping from the visual editor", async () => {
    await render('match(text(), "\\\\d+\\\"x", "ms")', { caseKind: "reply" });
    expect(host.textContent).toContain("正则选项 · ms");
    await clickButton("代码");
    expect(host.textContent).toContain("每个非空行独立匹配");
    await clickButton("可视化");
    expect(serializeDredgeExpression(current)).toBe('match(text(), "\\\\d+\\\"x", "ms")');
  });

  it("edits keyword tags without submitting incomplete IME text", async () => {
    await render(null, { caseKind: "reply" });
    await openMenu("添加条件");
    await clickButton("回复摘要");
    await input("子条件组 1 · 条件 1判断", "keywords-any");
    await input("子条件组 1 · 条件 1关键词", "补货");
    expect(valid).toBe(false);
    await key("子条件组 1 · 条件 1关键词", new KeyboardEvent("keydown", { key: "Enter", bubbles: true, isComposing: true }));
    expect(valid).toBe(false);
    await key("子条件组 1 · 条件 1关键词", new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    await input("子条件组 1 · 条件 1关键词", "上架 预售");
    await key("子条件组 1 · 条件 1关键词", new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    expect(valid).toBe(true);
    expect(serializeDredgeExpression(current)).toBe('contain(text(), "补货") || contain(text(), "上架 预售")');
  });

  it("moves visual branches with the menu while preserving the moved expressions", async () => {
    await render('contain(text(), "补货")\ntopic() == 123', { caseKind: "reply" });
    await clickLabel("条件 2更多操作");
    await clickLabel("条件 2上移");
    expect(serializeDredgeExpression(current)).toBe('topic() == 123\ncontain(text(), "补货")');
  });

  it("deletes a nested condition directly and focuses the adjacent sibling action", async () => {
    await render('contain(text(), "补货") && topic() == 123', { caseKind: "reply" });
    await clickLabel("删除子条件组 1 · 条件 1");
    expect(serializeDredgeExpression(current)).toBe("topic() == 123");
    expect(document.activeElement?.getAttribute("aria-label")).toBe("删除子条件组 1 · 条件 1");
    expect(host.textContent).not.toContain("删除子条件组 1 · 条件 2删除");
  });

  it("focuses the surviving collapsed parent row after deleting from a mixed group", async () => {
    await render('contain(text(), "补货") && topic() == 123', { caseKind: "reply" });
    await clickLabel("删除子条件组 1 · 条件 2");
    expect(serializeDredgeExpression(current)).toBe('contain(text(), "补货")');
    expect(document.activeElement?.getAttribute("aria-label")).toBe("删除条件 1");
  });

  it("cleans empty nested groups from one delete history entry and restores them with undo", async () => {
    await render('contain(text(), "补货") && topic() == 123', { caseKind: "reply" });
    await clickLabel("子条件组 1 · 条件 1更多操作");
    await clickButton("放入子条件组");
    expect(control("删除子条件组 1 · 子条件组 1")).not.toBeNull();
    await clickLabel("删除子条件组 1 · 子条件组 1 · 条件 1");
    expect(host.querySelector('[aria-label="删除子条件组 1 · 子条件组 1"]')).toBeNull();
    expect(serializeDredgeExpression(current)).toBe("topic() == 123");
    await clickLabel("撤销条件编辑");
    expect(control("删除子条件组 1 · 子条件组 1")).not.toBeNull();
    expect(serializeDredgeExpression(current)).toBe('contain(text(), "补货") && topic() == 123');
  });

  it("keeps root delete focus inside the editor that lost its last condition", async () => {
    function MultiHarness() {
      const [first, setFirst] = useState<DredgeExpression | null>(parse('contain(text(), "甲")'));
      const [second, setSecond] = useState<DredgeExpression | null>(parse('contain(text(), "乙")'));
      return <>
        <section data-testid="first"><DredgeExpressionEditor value={first} onChange={setFirst} onValidityChange={() => {}} caseKind="reply" /></section>
        <section data-testid="second"><DredgeExpressionEditor value={second} onChange={setSecond} onValidityChange={() => {}} caseKind="reply" /></section>
      </>;
    }
    await act(async () => root.render(<MultiHarness />));
    const sections = host.querySelectorAll("section");
    await clickWithin(sections[1], "删除条件 1");
    expect(sections[1].contains(document.activeElement)).toBe(true);
    expect(document.activeElement?.getAttribute("aria-label")).toBe("添加条件");
  });

  it("deletes a root condition from a multiline expression and focuses the remaining sibling", async () => {
    await render('contain(text(), "补货")\ntopic() == 123', { caseKind: "reply" });
    await clickLabel("删除条件 2");
    expect(serializeDredgeExpression(current)).toBe('contain(text(), "补货")');
    expect(document.activeElement?.getAttribute("aria-label")).toBe("删除条件 1");
  });

  it("disables direct delete in read-only mode and keeps delete out of the more menu", async () => {
    await render('contain(text(), "补货") && topic() == 123', { readOnly: true, caseKind: "reply" });
    expect(control<HTMLButtonElement>("删除子条件组 1 · 条件 1").disabled).toBe(true);
    await clickLabel("子条件组 1 · 条件 1更多操作");
    expect([...host.querySelectorAll("button")].map((button) => button.textContent)).not.toContain("删除");
    expect(serializeDredgeExpression(current)).toBe('contain(text(), "补货") && topic() == 123');
  });

  it("keeps invalid code drafts and can restore the last valid expression", async () => {
    await render('contain(text(), "补货")', { caseKind: "reply" });
    await clickButton("代码");
    await act(async () => { await import("./DredgeExpressionCodeEditor"); });
    const view = EditorView.findFromDOM(host.querySelector<HTMLElement>(".cm-editor")!)!;
    await act(async () => view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: 'contain(text(), "未完成' } }));
    expect(valid).toBe(false);
    expect(host.textContent).toContain("恢复上次有效表达式");
    await clickButton("恢复上次有效表达式");
    expect(EditorView.findFromDOM(host.querySelector<HTMLElement>(".cm-editor")!)!.state.doc.toString()).toBe('contain(text(), "补货")');
    expect(valid).toBe(true);
  });

  it("formats valid code and returns to visual mode without adding a meaning preview", async () => {
    await render('contain(text(),"补货")');
    await clickButton("代码");
    await clickButton("格式化");
    await clickButton("可视化");
    expect(host.querySelector(".dredge-expression-preview")).toBeNull();
    expect(serializeDredgeExpression(current)).toBe('contain(text(), "补货")');
  });
});
