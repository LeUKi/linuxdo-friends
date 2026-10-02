import { describe, expect, it } from "vitest";
import { parseDredgeExpression, serializeDredgeExpression } from "../domain/dredgeExpression";
import { createConditionDraft, groupDraft, parseTopicInput, draftFromExpression, draftToExpression, moveDraftNode, removeDraftNode, updateDraftNode } from "./expressionDraft";

function draft(source: string) {
  const parsed = parseDredgeExpression(source);
  if (!parsed.ok) throw new Error("bad fixture");
  return draftFromExpression(parsed.expression);
}
function source(tree: ReturnType<typeof draft>) {
  const result = draftToExpression(tree);
  if (!result.ok) throw new Error(result.errors.map((error) => error.message).join(";"));
  return serializeDredgeExpression(result.expression);
}
describe("expression visual drafts", () => {
  it("keeps exact operators, types and nested expressions through projection", () => {
    const text = 'topic() === 123 && (contain(text(), "") || false)\n!(emoji() != "hugs")';
    expect(source(draft(text))).toBe(text);
  });
  it("new conditions require input instead of silently matching a sample topic", () => {
    const tree = { branches: [createConditionDraft("topic")] };
    expect(draftToExpression(tree).ok).toBe(false);
    expect(JSON.stringify(tree)).not.toContain("123456");
  });
  it("deletes empty groups and negation ancestors without creating true", () => {
    const tree = draft('!(topic() == 1 && text() == "a")\nemoji() == "hugs"');
    const first = tree.branches[0];
    if (first.type !== "not" || first.operand.type !== "all") throw new Error("fixture");
    const removed = removeDraftNode(removeDraftNode(tree, first.operand.children[0].id), first.operand.children[1].id);
    expect(source(removed)).toBe('emoji() == "hugs"');
    expect(draftToExpression(removeDraftNode(removed, removed.branches[0].id))).toEqual({ ok: true, expression: null, errors: [] });
  });
  it("moves across groups atomically and preserves node identity", () => {
    const tree = draft('topic() == 1 && text() == "a"\nemoji() == "hugs" || kind() == "like"');
    const [from, to] = tree.branches;
    if (from.type !== "all" || to.type !== "any") throw new Error("fixture");
    const id = from.children[0].id;
    const moved = moveDraftNode(tree, id, to.id, 1);
    expect(source(moved)).toBe('text() == "a"\nemoji() == "hugs" || topic() == 1 || kind() == "like"');
    expect(moved.branches[1].type === "any" && moved.branches[1].children[1].id).toBe(id);
    expect(source(tree)).toContain('topic() == 1 &&');
  });
  it("rejects cyclic moves and can lift the sole child into its ancestor", () => {
    const tree = draft('(topic() == 1 && text() == "a") || kind() == "reply"');
    const branch = tree.branches[0];
    if (branch.type !== "any" || branch.children[0].type !== "all") throw new Error("fixture");
    expect(moveDraftNode(tree, branch.id, branch.children[0].id, 0)).toBe(tree);
    const child = branch.children[0];
    const without = removeDraftNode(tree, child.children[1].id);
    expect(source(moveDraftNode(without, child.children[0].id, branch.id, 1))).toBe('topic() == 1 || kind() == "reply"');
  });
  it("keeps incomplete values in the draft and exact empty literals valid", () => {
    const tree = draft('topic() == 1');
    const node = tree.branches[0];
    if (node.type !== "compare") throw new Error("fixture");
    const changed = updateDraftNode(tree, node.right.id, () => ({ id: node.right.id, type: "missing", expected: "number", input: "1e" }));
    expect(draftToExpression(changed).ok).toBe(false);
    expect(source(draft('text() == ""\nfalse\ntopic() === null'))).toBe('text() == ""\nfalse\ntopic() === null');
  });
  it("preserves unrelated newly empty draft groups during deletion and movement", () => {
    const tree = draft('topic() == 1 && text() == "a"');
    const empty = groupDraft([]);
    tree.branches.unshift(empty);
    const branch = tree.branches[1];
    if (branch.type !== "all") throw new Error("fixture");
    expect(removeDraftNode(tree, branch.children[0].id).branches[0]).toEqual(empty);
    expect(removeDraftNode(tree, "does-not-exist")).toBe(tree);
    const moved = moveDraftNode(tree, branch.children[0].id, empty.id, 0);
    expect(moved.branches[0].type === "all" && moved.branches[0].children).toHaveLength(1);
  });
  it("does not duplicate operands through condition moves", () => {
    const tree = draft('topic() == 1');
    const node = tree.branches[0];
    if (node.type !== "compare") throw new Error("fixture");
    expect(moveDraftNode(tree, node.right.id, "root", 0)).toBe(tree);
  });
  it("recognizes topic IDs with or without slugs without using post numbers", () => {
    expect(parseTopicInput(" https://linux.do/t/123456/2?v=1 ")).toBe(123456);
    expect(parseTopicInput("https://linux.do/t/topic/123456/2")).toBe(123456);
    expect(parseTopicInput("https://example.com/t/123456")).toBeUndefined();
    expect(parseTopicInput("https://linux.do/u/123456")).toBeUndefined();
    expect(parseTopicInput("0")).toBeUndefined();
  });

});
