import { describe, expect, it } from "vitest";
import { createExpressionDraftHistory, reduceExpressionDraftHistory, type ExpressionDraftHistoryState } from "./expressionDraftHistory";
import type { ExpressionDraft } from "./expressionDraft";

function draft(input = ""): ExpressionDraft {
  return { branches: [{ id: "branch-1", type: "all", expanded: true, children: [{ id: "value-1", type: "missing", expected: "number", input }] }] };
}
function commit(state: ExpressionDraftHistoryState, input: string, mergeKey?: string) {
  return reduceExpressionDraftHistory(state, { type: "commit", next: draft(input), mergeKey });
}

describe("expression draft history", () => {
  it("merges consecutive text edits and restores the entire draft including stable IDs and incomplete input", () => {
    let state = createExpressionDraftHistory(draft());
    state = commit(state, "1", "value-1");
    state = commit(state, "1e", "value-1");
    state = commit(state, "1e-", "value-1");
    expect(state.past).toHaveLength(1);
    expect(state.present).toEqual(draft("1e-"));
    state = reduceExpressionDraftHistory(state, { type: "undo" });
    expect(state.present).toEqual(draft());
    state = reduceExpressionDraftHistory(state, { type: "redo" });
    expect(state.present).toEqual(draft("1e-"));
  });

  it("records a structure action once and does not merge following typing into it", () => {
    let state = createExpressionDraftHistory(draft());
    state = commit(state, "123", "value-1");
    const moved: ExpressionDraft = { branches: [{ id: "other-group", type: "any", children: draft("123").branches }] };
    state = reduceExpressionDraftHistory(state, { type: "commit", next: moved });
    state = reduceExpressionDraftHistory(state, { type: "commit", next: draft("4"), mergeKey: "value-1" });
    expect(state.past).toHaveLength(3);
    state = reduceExpressionDraftHistory(state, { type: "undo" });
    expect(state.present).toEqual(moved);
    state = reduceExpressionDraftHistory(state, { type: "undo" });
    expect(state.present).toEqual(draft("123"));
  });

  it("ends typing merge boundaries on blur/composition end and when editing a different control", () => {
    let state = createExpressionDraftHistory(draft());
    state = commit(state, "补", "value-1");
    state = commit(state, "补货", "value-1");
    state = reduceExpressionDraftHistory(state, { type: "endEdit" });
    state = commit(state, "补货中", "value-1");
    state = commit(state, "另一处", "other-input");
    expect(state.past).toHaveLength(3);
    state = reduceExpressionDraftHistory(state, { type: "undo" });
    expect(state.present).toEqual(draft("补货中"));
    state = reduceExpressionDraftHistory(state, { type: "undo" });
    expect(state.present).toEqual(draft("补货"));
  });

  it("ends merge on undo and redo and discards the abandoned redo branch after a new edit", () => {
    let state = createExpressionDraftHistory(draft());
    state = commit(state, "1", "value-1");
    state = reduceExpressionDraftHistory(state, { type: "undo" });
    state = reduceExpressionDraftHistory(state, { type: "redo" });
    state = commit(state, "12", "value-1");
    expect(state.past).toHaveLength(2);
    state = reduceExpressionDraftHistory(state, { type: "undo" });
    state = commit(state, "新分支", "value-1");
    expect(state.future).toHaveLength(0);
    expect(reduceExpressionDraftHistory(state, { type: "redo" }).present).toEqual(draft("新分支"));
  });

  it("ignores unchanged snapshots without adding a step, while structural actions still end text merging", () => {
    let state = createExpressionDraftHistory(draft());
    state = commit(state, "1", "value-1");
    state = commit(state, "1", "value-1");
    expect(state.past).toHaveLength(1);
    state = commit(state, "1");
    state = commit(state, "12", "value-1");
    expect(state.past).toHaveLength(2);
  });

  it("does not merge a new field into the previous field after an unchanged focus event", () => {
    let state = createExpressionDraftHistory(draft());
    state = commit(state, "1", "first-control");
    state = commit(state, "1", "second-control");
    state = commit(state, "2", "second-control");
    expect(state.past).toHaveLength(2);
    state = reduceExpressionDraftHistory(state, { type: "undo" });
    expect(state.present).toEqual(draft("1"));
  });

  it("does not create history for object property order changes", () => {
    const state = createExpressionDraftHistory({ branches: [{ id: "a", type: "literal", value: "", expanded: false }] });
    const next = reduceExpressionDraftHistory(state, { type: "commit", next: { branches: [{ expanded: false, value: "", type: "literal", id: "a" }] } });
    expect(next).toBe(state);
  });

  it("resets external state without recording history and detaches snapshots from caller mutation", () => {
    const initial = draft("1");
    let state = createExpressionDraftHistory(initial);
    initial.branches.length = 0;
    expect(state.present).toEqual(draft("1"));
    const next = draft("2");
    state = reduceExpressionDraftHistory(state, { type: "commit", next });
    next.branches.length = 0;
    expect(state.present).toEqual(draft("2"));
    expect(state.past[0]).toEqual(draft("1"));
    const external = draft("外部");
    state = reduceExpressionDraftHistory(state, { type: "reset", next: external });
    external.branches.length = 0;
    expect(state.present).toEqual(draft("外部"));
    expect(state.past).toEqual([]);
    expect(state.future).toEqual([]);
    expect(state.mergeKey).toBeNull();
  });

  it("supports updater commits without exposing a stored snapshot to accidental mutation", () => {
    const initial = createExpressionDraftHistory(draft("1"));
    const state = reduceExpressionDraftHistory(initial, { type: "commit", next: (current) => {
      current.branches.push({ id: "new", type: "literal", value: false });
      return current;
    } });
    expect(state.present.branches).toHaveLength(2);
    expect(initial.present).toEqual(draft("1"));
    expect(state.past[0]).toEqual(draft("1"));
  });

  it("does not normalize literal null, false, empty strings or empty groups", () => {
    const incomplete: ExpressionDraft = { branches: [
      { id: "null", type: "literal", value: null },
      { id: "false", type: "literal", value: false },
      { id: "empty", type: "literal", value: "" },
      { id: "pending", type: "any", children: [] }
    ] };
    let state = createExpressionDraftHistory(incomplete);
    state = reduceExpressionDraftHistory(state, { type: "commit", next: { branches: [] } });
    state = reduceExpressionDraftHistory(state, { type: "undo" });
    expect(state.present).toEqual(incomplete);
  });
});
