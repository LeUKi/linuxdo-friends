import { describe, expect, it } from "vitest";
import { createCaseDraft, copyCaseDraft, caseDraftExpression, caseHistoryReducer, createCaseHistory, toggleSourceUser } from "./dredgeCaseDraft";
import { createConditionDraft, groupDraft } from "./expressionDraft";

describe("typed case drafts", () => {
  it("keeps explicit all separate from selecting every current friend", () => {
    expect(toggleSourceUser("all", "alice", ["alice", "bob"])).toEqual(["bob"]);
    expect(toggleSourceUser(["alice"], "alice", ["alice", "bob"])).toEqual([]);
    expect(toggleSourceUser(["alice"], "bob", ["alice", "bob"])).toEqual(["alice", "bob"]);
    expect(toggleSourceUser(["retired"], "alice", ["alice", "bob"])).toEqual(["retired", "alice"]);
  });
  it("distinguishes an unrestricted typed case from unfinished template values", () => {
    const empty = createCaseDraft("reply");
    expect(caseDraftExpression(empty)).toMatchObject({ ok: true, expression: null });
    const template = createCaseDraft("reply", { branches: [groupDraft([createConditionDraft("topic"), createConditionDraft("text")])] });
    expect(caseDraftExpression(template).ok).toBe(false);
  });
  it("copies IDs independently and preserves incompatible content for explicit handling", () => {
    const original = createCaseDraft("boost", { branches: [groupDraft([createConditionDraft("boost")])] });
    const copy = copyCaseDraft(original, "reply");
    expect(copy.id).not.toBe(original.id);
    expect(copy.draft.branches[0].id).not.toBe(original.draft.branches[0].id);
    expect(copy.needsReview).toEqual(["boost"]);
    expect(copy.draft.branches).toHaveLength(1);
    expect(original.kind).toBe("boost");
  });
  it("restores case order, removed incomplete nodes and their IDs in one undo", () => {
    const first = createCaseDraft("boost", { branches: [createConditionDraft("boost")] });
    const second = createCaseDraft("reply");
    let history = createCaseHistory([first, second]);
    history = caseHistoryReducer(history, { type: "commit", cases: [second] });
    history = caseHistoryReducer(history, { type: "undo" });
    expect(history.present).toEqual([first, second]);
    history = caseHistoryReducer(history, { type: "redo" });
    expect(history.present).toEqual([second]);
  });
  it("merges continuous typing but separates structure edits", () => {
    const item = createCaseDraft("reply");
    let history = createCaseHistory([item]);
    history = caseHistoryReducer(history, { type: "commit", cases: [{ ...item, needsReview: ["boost"] }], mergeKey: "input" });
    history = caseHistoryReducer(history, { type: "commit", cases: [{ ...item, needsReview: ["emoji"] }], mergeKey: "input" });
    expect(history.past).toHaveLength(1);
    history = caseHistoryReducer(history, { type: "endEdit" });
    history = caseHistoryReducer(history, { type: "commit", cases: [item], mergeKey: "input" });
    expect(history.past).toHaveLength(2);
  });
  it("preserves pending code while undoing and redoing case ordering", () => {
    const first = createCaseDraft("boost");
    const second = createCaseDraft("reply");
    let history = createCaseHistory([first, second]);
    history = caseHistoryReducer(history, { type: "commit", cases: [second, first] });
    const editor = { mode: "code" as const, source: 'contain(boost(), "未完成', lastValid: null };
    history = caseHistoryReducer(history, { type: "session", id: first.id, editor });
    history = caseHistoryReducer(history, { type: "undo" });
    expect(history.present.map((item) => item.id)).toEqual([first.id, second.id]);
    expect(history.present[0].editor).toEqual(editor);
    history = caseHistoryReducer(history, { type: "redo" });
    expect(history.present.map((item) => item.id)).toEqual([second.id, first.id]);
    expect(history.present[1].editor).toEqual(editor);
  });
});
