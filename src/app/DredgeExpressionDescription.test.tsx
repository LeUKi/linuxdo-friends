import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { describeDredgeExpression, parseDredgeExpression } from "../domain/dredgeExpression";
import { defaultAppState } from "../domain/defaultState";
import type { DredgeRule } from "../shared/types";
import { DredgeExpressionDescription } from "./DredgeExpressionDescription";
import { DredgeRuleEditor } from "./DredgeRuleEditor";

vi.mock("./EmojiText", () => ({
  EmojiByName: ({ name, label, showName }: { name: string; label?: string; showName?: boolean }) => <span data-emoji-name={name}><img alt="" src={`emoji/${name}.png`} />{showName ? label ?? name : null}</span>
}));

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});

async function render(source: string) {
  const parsed = parseDredgeExpression(source);
  if (!parsed.ok) throw new Error(parsed.diagnostics[0].message);
  await act(async () => root.render(<DredgeExpressionDescription expression={parsed.expression} />));
  return parsed.expression;
}

describe("DredgeExpressionDescription", () => {
  it("adds shared emoji images while preserving quoted names and the complete text description", async () => {
    const expression = await render('!(emoji() === "hugs" || "笑脸_+1" != emoji())\ncontain(text(), "hugs")');
    expect(host.textContent).toBe(describeDredgeExpression(expression));
    expect([...host.querySelectorAll("[data-emoji-name]")].map((element) => element.getAttribute("data-emoji-name"))).toEqual(["hugs", "笑脸_+1"]);
    expect(host.querySelector('[data-emoji-name="hugs"]')?.textContent).toBe('"hugs"');
    expect(host.querySelectorAll('img[alt=""]')).toHaveLength(2);
  });

  it("renders plain summaries without images for regex and substring values", async () => {
    const expression = await render('match(emoji(), "hugs")\ncontain(emoji(), "hugs")\ntext() == "hugs"');
    expect(host.textContent).toBe(describeDredgeExpression(expression));
    expect(host.querySelector("img")).toBeNull();
  });

  it("keeps an empty expression readable", async () => {
    await render("");
    expect(host.textContent).toBe("不限表达式条件");
  });

  it("keeps emoji summaries in the rule list without a duplicate editor meaning preview", async () => {
    const expression = await render('emoji() === "hugs"');
    const rule: DredgeRule = { schemaVersion: 4, id: "emoji", name: "回应", enabled: true, mode: "allow", usernames: "all", cases: [{ id: "reaction-case", kind: "reaction", expression }], createdAt: "2026-09-29T00:00:00.000Z", updatedAt: "2026-09-29T00:00:00.000Z" };
    const original = structuredClone(rule);
    const save = vi.fn();
    await act(async () => root.render(<DredgeRuleEditor rules={[rule]} state={defaultAppState} onUpsertRule={save} onRemoveRule={vi.fn()} />));
    const summary = host.querySelector(".dredge-rule-summary .dredge-expression-description");
    expect(summary?.querySelector("[data-emoji-name]")?.getAttribute("data-emoji-name")).toBe("hugs");
    expect(summary?.textContent).toBe('回应表情严格等于"hugs"');
    const edit = [...host.querySelectorAll("button")].find((button) => button.textContent === "编辑")!;
    await act(async () => edit.click());
    const preview = host.querySelector(".dredge-expression-preview .dredge-expression-description");
    expect(preview).toBeNull();
    expect(save).not.toHaveBeenCalled();
    expect(rule).toEqual(original);
  });
});
