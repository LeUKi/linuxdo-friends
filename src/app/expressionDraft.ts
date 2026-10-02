import { validateDredgeExpression, type DredgeExpression, type DredgeFunctionName, type ExpressionNode, type ExpressionValue } from "../domain/dredgeExpression";

export type DraftValueType = "string" | "number" | "boolean" | "kind" | "emoji" | "field";
type DraftMeta = { id: string; expanded?: boolean; keywords?: boolean };
export type ExpressionDraftNode = DraftMeta & (
  | { type: "missing"; expected: DraftValueType; input?: string }
  | { type: "literal"; value: ExpressionValue }
  | { type: "call"; name: DredgeFunctionName; args: ExpressionDraftNode[] }
  | { type: "compare"; operator: "==" | "!=" | "===" | "!=="; left: ExpressionDraftNode; right: ExpressionDraftNode }
  | { type: "all" | "any"; children: ExpressionDraftNode[] }
  | { type: "not"; operand: ExpressionDraftNode }
);
export interface ExpressionDraft { branches: ExpressionDraftNode[] }
export interface DraftError { id: string; message: string }
let nextId = 0;
export const draftId = () => `expression-${++nextId}`;
export const missingDraft = (expected: DraftValueType = "field", input = ""): ExpressionDraftNode => ({ id: draftId(), type: "missing", expected, input });
export const literalDraft = (value: ExpressionValue): ExpressionDraftNode => ({ id: draftId(), type: "literal", value });
export const fieldDraft = (name: DredgeFunctionName): ExpressionDraftNode => ({ id: draftId(), type: "call", name, args: [] });
export const groupDraft = (children: ExpressionDraftNode[], type: "all" | "any" = "all"): ExpressionDraftNode => ({ id: draftId(), type, children, keywords: false });

export function createConditionDraft(field: DredgeFunctionName): ExpressionDraftNode {
  if (["topic", "kind", "emoji"].includes(field)) return { id: draftId(), type: "compare", operator: "==", left: fieldDraft(field), right: missingDraft(field === "topic" ? "number" : field as "kind" | "emoji") };
  return { id: draftId(), type: "call", name: "contain", args: [fieldDraft(field), missingDraft("string")] };
}
export function nodeFromExpression(node: ExpressionNode): ExpressionDraftNode {
  const id = draftId();
  switch (node.type) {
    case "literal": return { ...node, id };
    case "call": return { ...node, id, args: node.args.map(nodeFromExpression) };
    case "compare": return { ...node, id, left: nodeFromExpression(node.left), right: nodeFromExpression(node.right) };
    case "not": return { ...node, id, operand: nodeFromExpression(node.operand) };
    case "all": case "any": return { ...node, id, children: node.children.map(nodeFromExpression) };
  }
}
export function draftFromExpression(expression: DredgeExpression | null): ExpressionDraft {
  return { branches: expression?.children.map(nodeFromExpression) ?? [] };
}
export function draftToExpression(draft: ExpressionDraft): { ok: boolean; expression: DredgeExpression | null; errors: DraftError[] } {
  const errors: DraftError[] = [];
  function convert(node: ExpressionDraftNode): ExpressionNode {
    switch (node.type) {
      case "missing": errors.push({ id: node.id, message: node.expected === "field" ? "请选择字段" : node.expected === "number" ? "请填写完整数字或帖子链接" : "请填写条件值" }); return { type: "literal", value: null };
      case "literal": return { type: node.type, value: node.value };
      case "call": return { type: node.type, name: node.name, args: node.args.map(convert) };
      case "compare": return { type: node.type, operator: node.operator, left: convert(node.left), right: convert(node.right) };
      case "not": return { type: node.type, operand: convert(node.operand) };
      case "all": case "any":
        if (!node.children.length) errors.push({ id: node.id, message: "请添加条件" });
        return { type: node.type, children: node.children.map(convert) };
    }
  }
  const expression: DredgeExpression | null = draft.branches.length ? { type: "any", children: draft.branches.map(convert) } : null;
  if (!errors.length) for (const error of validateDredgeExpression(expression)) errors.push({ id: "root", message: error.message });
  return { ok: !errors.length, expression, errors };
}
export function draftChildren(node: ExpressionDraftNode): ExpressionDraftNode[] {
  switch (node.type) {
    case "call": return node.args;
    case "compare": return [node.left, node.right];
    case "not": return [node.operand];
    case "all": case "any": return node.children;
    default: return [];
  }
}
export function findDraftNode(draft: ExpressionDraft, id: string): ExpressionDraftNode | undefined {
  function find(node: ExpressionDraftNode): ExpressionDraftNode | undefined { return node.id === id ? node : draftChildren(node).map(find).find(Boolean); }
  return draft.branches.map(find).find(Boolean);
}
function mapNode(node: ExpressionDraftNode, id: string, change: (node: ExpressionDraftNode) => ExpressionDraftNode): ExpressionDraftNode {
  if (node.id === id) return change(node);
  switch (node.type) {
    case "call": return { ...node, args: node.args.map((child) => mapNode(child, id, change)) };
    case "compare": return { ...node, left: mapNode(node.left, id, change), right: mapNode(node.right, id, change) };
    case "not": return { ...node, operand: mapNode(node.operand, id, change) };
    case "all": case "any": return { ...node, children: node.children.map((child) => mapNode(child, id, change)) };
    default: return node;
  }
}
export function updateDraftNode(draft: ExpressionDraft, id: string, change: (node: ExpressionDraftNode) => ExpressionDraftNode): ExpressionDraft {
  return { branches: draft.branches.map((node) => mapNode(node, id, change)) };
}
export function cloneDraftNode(node: ExpressionDraftNode): ExpressionDraftNode {
  const result = structuredClone(node);
  function renew(value: ExpressionDraftNode) { value.id = draftId(); draftChildren(value).forEach(renew); }
  renew(result);
  return result;
}
export function logicalDraftGroup(node: ExpressionDraftNode) {
  const inner = node.type === "not" ? node.operand : node;
  return inner.type === "all" || inner.type === "any" ? inner : null;
}
function detach(node: ExpressionDraftNode, id: string): ExpressionDraftNode | null {
  if (node.id === id) return null;
  if (node.type === "all" || node.type === "any") return { ...node, children: node.children.map((child) => detach(child, id)).filter((child): child is ExpressionDraftNode => child !== null) };
  if (node.type === "not") { const operand = detach(node.operand, id); return operand ? { ...node, operand } : null; }
  return node;
}
function prune(node: ExpressionDraftNode, preserve: Set<string>): ExpressionDraftNode | null {
  if (node.type === "all" || node.type === "any") { const children = node.children.map((child) => prune(child, preserve)).filter((child): child is ExpressionDraftNode => child !== null); return children.length || preserve.has(node.id) ? { ...node, children } : null; }
  if (node.type === "not") { const operand = prune(node.operand, preserve); return operand ? { ...node, operand } : null; }
  return node;
}
function emptyDraftGroups(draft: ExpressionDraft): Set<string> {
  const result = new Set<string>();
  function visit(node: ExpressionDraftNode) {
    if ((node.type === "all" || node.type === "any") && !node.children.length) result.add(node.id);
    draftChildren(node).forEach(visit);
  }
  draft.branches.forEach(visit);
  return result;
}
function movableNode(draft: ExpressionDraft, id: string): ExpressionDraftNode | undefined {
  function find(node: ExpressionDraftNode): ExpressionDraftNode | undefined {
    if (node.id === id) return node;
    const group = logicalDraftGroup(node);
    return group?.children.map(find).find(Boolean);
  }
  return draft.branches.map(find).find(Boolean);
}
function clean(draft: ExpressionDraft, preserve: Set<string>): ExpressionDraft { return { branches: draft.branches.map((node) => prune(node, preserve)).filter((node): node is ExpressionDraftNode => node !== null) }; }
export function removeDraftNode(draft: ExpressionDraft, id: string): ExpressionDraft {
  if (!movableNode(draft, id)) return draft;
  return clean({ branches: draft.branches.map((node) => detach(node, id)).filter((node): node is ExpressionDraftNode => node !== null) }, emptyDraftGroups(draft));
}
export function moveDraftNode(draft: ExpressionDraft, id: string, parentId: string, index: number): ExpressionDraft {
  const source = movableNode(draft, id);
  if (!source || findDraftNode({ branches: [source] }, parentId)) return draft;
  const parent = parentId === "root" ? undefined : findDraftNode(draft, parentId);
  if (parentId !== "root" && parent?.type !== "all" && parent?.type !== "any") return draft;
  const detached = { branches: draft.branches.map((node) => detach(node, id)).filter((node): node is ExpressionDraftNode => node !== null) };
  function insert(children: ExpressionDraftNode[]) { const next = [...children]; next.splice(Math.max(0, Math.min(index, next.length)), 0, source!); return next; }
  const moved = parentId === "root" ? { branches: insert(detached.branches) } : updateDraftNode(detached, parentId, (node) => node.type === "all" || node.type === "any" ? { ...node, children: insert(node.children) } : node);
  return clean(moved, emptyDraftGroups(draft));
}
export function insertDraftNode(draft: ExpressionDraft, parentId: string, node: ExpressionDraftNode, index?: number): ExpressionDraft {
  function insert(children: ExpressionDraftNode[]) { const result = [...children]; result.splice(index ?? children.length, 0, node); return result; }
  if (parentId === "root") return { branches: insert(draft.branches) };
  return updateDraftNode(draft, parentId, (parent) => parent.type === "all" || parent.type === "any" ? { ...parent, children: insert(parent.children) } : parent);
}
export function parseTopicInput(input: string): number | undefined {
  let text = input.trim();
  if (/^https?:\/\//i.test(text)) {
    try { const url = new URL(text); if (url.hostname !== "linux.do") return undefined; const parts = url.pathname.split("/"); if (parts[1] !== "t") return undefined; text = /^\d+$/.test(parts[2] ?? "") ? parts[2] : parts[3] ?? ""; } catch { return undefined; }
  }
  return /^[1-9]\d*$/.test(text) && Number.isSafeInteger(Number(text)) ? Number(text) : undefined;
}
