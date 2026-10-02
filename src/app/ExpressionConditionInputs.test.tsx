import React, { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parseDredgeExpression, serializeDredgeExpression } from "../domain/dredgeExpression";
import { ExpressionConditionInputs, simpleDraft } from "./ExpressionConditionInputs";
import { createConditionDraft, draftFromExpression, draftToExpression, type ExpressionDraftNode } from "./expressionDraft";

vi.mock("./EmojiValueInput", () => ({ EmojiValueInput: ({ value, label, onChange }: { value: string; label: string; onChange: (value: string) => void }) => <input aria-label={label} value={value} onChange={(event) => onChange(event.target.value)} /> }));

let root: Root;
let host: HTMLDivElement;
const changed = vi.fn();
const ended = vi.fn();
let current: ExpressionDraftNode;
let restore: (node: ExpressionDraftNode) => void;
function fixture(source: string): ExpressionDraftNode {
  const parsed = parseDredgeExpression(source);
  if (!parsed.ok) throw new Error(parsed.diagnostics.map((item) => item.message).join(";"));
  return draftFromExpression(parsed.expression).branches[0];
}
function source(node = current) {
  const result = draftToExpression({ branches: [node] });
  if (!result.ok) throw new Error(result.errors.map((item) => item.message).join(";"));
  return serializeDredgeExpression(result.expression);
}
function Harness({ initial, readOnly = false }: { initial: ExpressionDraftNode; readOnly?: boolean }) {
  const [node, setNode] = useState(initial);
  current = node; restore = setNode;
  return <ExpressionConditionInputs node={node} label="条件" entries={[]} readOnly={readOnly} errors={draftToExpression({ branches: [node] }).errors} onEndEdit={ended} onChange={(next, mergeKey) => { changed(next, mergeKey); setNode(next); }} />;
}
beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  host = document.createElement("div"); document.body.append(host); root = createRoot(host);
  changed.mockReset(); ended.mockReset();
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); });
async function render(node: ExpressionDraftNode, readOnly = false) { await act(async () => root.render(<Harness initial={node} readOnly={readOnly} />)); }
function input(label: string) { return host.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`)!; }
async function type(label: string, value: string) {
  await act(async () => {
    const element = input(label);
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(element, value);
    element.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
async function typeChars(label: string, value: string) {
  for (const char of value) {
    await act(async () => {
      const element = input(label);
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(element, `${element.value}${char}`);
      element.dispatchEvent(new Event("input", { bubbles: true }));
    });
  }
}
async function blur(label: string) {
  await act(async () => input(label).dispatchEvent(new FocusEvent("focusout", { bubbles: true })));
}
async function select(label: string, value: string) {
  await act(async () => {
    const element = host.querySelector<HTMLSelectElement>(`select[aria-label="${label}"]`)!;
    element.value = value; element.dispatchEvent(new Event("change", { bubbles: true }));
  });
}
async function button(text: string) { await act(async () => [...host.querySelectorAll("button")].find((element) => element.textContent === text)!.click()); }

describe("condition input projection", () => {
  it.each([
    'topic() === 123', 'topic() !== 123', 'topic() == "123"', 'topic() == null', 'topic() == true', 'topic() == -1',
    'title() == false', 'contain(kind(), "reply")', 'match(emoji(), "hugs")', 'contain(text(), title())', '"hugs" == emoji()'
  ])("keeps %s in advanced mode without rewriting it", async (text) => {
    const node = fixture(text);
    expect(simpleDraft(node)).toBeUndefined();
    await render(node);
    expect(host.textContent).toContain("高级条件");
    expect(host.textContent).toContain(text);
    expect(changed).not.toHaveBeenCalled();
    expect(source()).toBe(text);
  });

  it("offers compact ordinary conditions and preserves keyword order", () => {
    expect(simpleDraft(fixture('topic() == 123'))).toMatchObject({ field: "topic", operator: "==" });
    expect(simpleDraft(fixture('match(text(), "a", "")'))).toMatchObject({ field: "text", operator: "match", flags: { type: "literal", value: "" } });
    expect(simpleDraft(fixture('contain(text(), "b") || contain(text(), "a")'))?.values?.map((value) => value.type === "literal" && value.value)).toEqual(["b", "a"]);
  });

  it("keeps pending keyword text in an invalid, undoable draft and commits only outside IME", async () => {
    await render(fixture('contain(text(), "已有") || contain(text(), "次序")'));
    await type("条件关键词", "半 成品");
    const pending = current;
    expect(draftToExpression({ branches: [current] }).ok).toBe(false);
    const key = changed.mock.calls.at(-1)![1];
    expect(typeof key).toBe("string");
    expect(JSON.stringify(current)).toContain("半 成品");
    await type("条件关键词", "半 成品二");
    expect(changed.mock.calls.at(-1)![1]).toBe(key);
    await act(async () => input("条件关键词").dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true, isComposing: true })));
    expect(draftToExpression({ branches: [current] }).ok).toBe(false);
    await act(async () => input("条件关键词").dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true })));
    await act(async () => input("条件关键词").dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })));
    expect(draftToExpression({ branches: [current] }).ok).toBe(false);
    await act(async () => input("条件关键词").dispatchEvent(new CompositionEvent("compositionend", { bubbles: true })));
    await act(async () => input("条件关键词").dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })));
    expect(source()).toBe('contain(text(), "已有") || contain(text(), "次序") || contain(text(), "半 成品二")');
    expect(input("条件关键词").value).toBe("");
    await act(async () => restore(pending));
    expect(input("条件关键词").value).toBe("半 成品");
    expect(draftToExpression({ branches: [current] }).ok).toBe(false);
    await type("条件关键词", "");
    expect(source()).toBe('contain(text(), "已有") || contain(text(), "次序")');
  });

  it("preserves compatible fields, operations, values and operand identities", async () => {
    const node = fixture('text() != "保持"');
    if (node.type !== "compare") throw new Error("fixture");
    await render(node);
    await select("条件字段", "title");
    expect(source()).toBe('title() != "保持"');
    expect(current.type === "compare" && current.right.id).toBe(node.right.id);
    expect(current.type === "compare" && current.left.id).toBe(node.left.id);
    await select("条件字段", "emoji");
    expect(source()).toBe('emoji() != "保持"');
    await select("条件字段", "topic");
    expect(draftToExpression({ branches: [current] }).ok).toBe(false);
    expect(current.type === "compare" && current.right.type).toBe("missing");
  });

  it("passes the leaf merge key through nested advanced operand edits", async () => {
    const node = { ...fixture('match(title(), "old") == false'), expanded: true };
    if (node.type !== "compare" || node.left.type !== "call") throw new Error("fixture");
    const leafId = node.left.args[1].id;
    await render(node);
    await type("条件左侧参数 2", "new");
    expect(changed.mock.calls.at(-1)![1]).toBe(leafId);
    expect(source()).toBe('match(title(), "new") == false');
    await type("条件左侧参数 2", "newer");
    expect(changed.mock.calls.at(-1)![1]).toBe(leafId);
  });

  it("locates invalid regex at the value and keeps implicit flags distinct from empty flags", async () => {
    await render(fixture('match(text(), "ok")'));
    await type("条件值", "[");
    expect(host.querySelector('[role="alert"]')?.textContent).toContain("正则表达式不正确");
    expect(draftToExpression({ branches: [current] }).ok).toBe(false);
    await type("条件值", "ok");
    expect(source()).toBe('match(text(), "ok")');
    await act(async () => input("条件忽略大小写").click());
    expect(source()).toBe('match(text(), "ok", "")');
    await button("使用默认标志");
    expect(source()).toBe('match(text(), "ok")');
  });

  it("pastes a topic URL into a numeric condition without fetching and preserves invalid input", async () => {
    await render(createConditionDraft("topic"));
    await type("条件值", "https://linux.do/t/123456/2");
    expect(source()).toBe("topic() == 123456");
    expect(input("条件值").value).toBe("https://linux.do/t/123456/2");
    await blur("条件值");
    expect(input("条件值").value).toBe("123456");
    await type("条件值", "https://example.org/t/123456");
    expect(input("条件值").value).toBe("https://example.org/t/123456");
    expect(draftToExpression({ branches: [current] }).ok).toBe(false);
    expect(host.querySelector('[role="alert"]')?.textContent).toContain("数字");
  });

  it("keeps topic URL text stable while it is typed character by character", async () => {
    await render(createConditionDraft("topic"));
    await typeChars("条件值", "https://linux.do/t/123456/2");
    expect(input("条件值").value).toBe("https://linux.do/t/123456/2");
    expect(source()).toBe("topic() == 123456");
    await blur("条件值");
    expect(input("条件值").value).toBe("123456");
    expect(source()).toBe("topic() == 123456");
  });

  it("keeps nested regex errors beside the advanced pattern and flag inputs", async () => {
    await render({ ...fixture('match(title(), "ok", "i") === true'), expanded: true });
    await type("条件左侧参数 2", "[");
    const pattern = input("条件左侧参数 2");
    expect(pattern.parentElement?.querySelector('[role="alert"]')?.textContent).toContain("正则表达式不正确");
    await type("条件左侧参数 2", "ok");
    await type("条件左侧参数 3", "ii");
    const flags = input("条件左侧参数 3");
    expect(flags.parentElement?.querySelector('[role="alert"]')?.textContent).toContain("不能重复");
    expect(draftToExpression({ branches: [current] }).ok).toBe(false);
  });

  it("requires a new value when the target field cannot use the current operation", async () => {
    await render(fixture('contain(text(), "123")'));
    await select("条件字段", "topic");
    expect(draftToExpression({ branches: [current] }).ok).toBe(false);
    expect(current.type === "compare" && current.operator).toBe("==");
    expect(input("条件值").value).toBe("");
    await type("条件值", "123");
    expect(source()).toBe("topic() == 123");
  });

  it("preserves explicit empty text and can set it through the advanced control", async () => {
    await render({ ...fixture('text() === ""'), expanded: true });
    expect(source()).toBe('text() === ""');
    expect(host.textContent).toContain("空文本");
    await type("条件右侧", "changed");
    await button("使用空文本");
    expect(source()).toBe('text() === ""');
  });
});
