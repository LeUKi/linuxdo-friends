import type { ActivityRefreshKind, Username } from "../shared/types";
import type { DredgeExpression, DredgeFunctionName } from "../domain/dredgeExpression";
import { cloneDraftNode, draftChildren, draftToExpression, type ExpressionDraft, type ExpressionDraftNode } from "./expressionDraft";

export interface CaseEditorSession {
  mode: "visual" | "code";
  source: string;
  lastValid: DredgeExpression | null;
}
export interface DredgeCaseDraft {
  id: string;
  kind: ActivityRefreshKind;
  draft: ExpressionDraft;
  needsReview?: DredgeFunctionName[];
  editor?: CaseEditorSession;
}
export function createCaseDraft(kind: ActivityRefreshKind, draft: ExpressionDraft = { branches: [] }): DredgeCaseDraft {
  return { id: crypto.randomUUID(), kind, draft };
}
export function copyCaseDraft(source: DredgeCaseDraft, kind = source.kind): DredgeCaseDraft {
  const copy = createCaseDraft(kind, { branches: source.draft.branches.map(cloneDraftNode) });
  if (kind === source.kind && source.needsReview) copy.needsReview = [...source.needsReview];
  if (source.editor) copy.editor = structuredClone(source.editor);
  const incompatible = new Set<DredgeFunctionName>();
  function visit(node: ExpressionDraftNode) {
    if (node.type === "call" && ((node.name === "boost" && kind !== "boost") || (node.name === "emoji" && kind !== "reaction"))) incompatible.add(node.name);
    draftChildren(node).forEach(visit);
  }
  if (kind !== source.kind) copy.draft.branches.forEach(visit);
  if (incompatible.size) copy.needsReview = [...incompatible];
  return copy;
}
export const caseDraftExpression = (value: DredgeCaseDraft) => draftToExpression(value.draft);

export function toggleSourceUser(selected: "all" | Username[], username: Username, currentUsers: Username[]): Username[] {
  const explicit = selected === "all" ? currentUsers : selected;
  return explicit.includes(username) ? explicit.filter((entry) => entry !== username) : [...explicit, username];
}

export interface CaseHistory {
  past: DredgeCaseDraft[][];
  present: DredgeCaseDraft[];
  future: DredgeCaseDraft[][];
  mergeKey: string | null;
}
export type CaseHistoryAction = { type: "commit"; cases: DredgeCaseDraft[]; mergeKey?: string; baseline?: DredgeCaseDraft[] } | { type: "session"; id: string; editor: CaseEditorSession } | { type: "undo" | "redo" | "endEdit" };
export const createCaseHistory = (cases: DredgeCaseDraft[]): CaseHistory => ({ past: [], present: structuredClone(cases), future: [], mergeKey: null });
function restoreCaseSnapshot(snapshot: DredgeCaseDraft[], present: DredgeCaseDraft[]): DredgeCaseDraft[] {
  return structuredClone(snapshot.map((entry) => {
    const current = present.find((item) => item.id === entry.id);
    // CodeMirror owns pending text until the user returns to the visual editor.
    // Moving cases or editing another case must not roll that text back.
    return current?.editor?.mode === "code" && JSON.stringify(current.draft) === JSON.stringify(entry.draft)
      ? { ...entry, editor: current.editor }
      : entry;
  }));
}
export function caseHistoryReducer(state: CaseHistory, action: CaseHistoryAction): CaseHistory {
  if (action.type === "session") {
    if (!state.present.some((item) => item.id === action.id && JSON.stringify(item.editor) !== JSON.stringify(action.editor))) return state;
    return { ...state, present: state.present.map((item) => item.id === action.id ? { ...item, editor: structuredClone(action.editor) } : item) };
  }
  if (action.type === "endEdit") return { ...state, mergeKey: null };
  if (action.type === "undo") return state.past.length ? {
    past: state.past.slice(0, -1), present: restoreCaseSnapshot(state.past.at(-1)!, state.present), future: [structuredClone(state.present), ...state.future], mergeKey: null
  } : state;
  if (action.type === "redo") return state.future.length ? {
    past: [...state.past, structuredClone(state.present)], present: restoreCaseSnapshot(state.future[0], state.present), future: state.future.slice(1), mergeKey: null
  } : state;
  if (action.type !== "commit") return state;
  if (JSON.stringify(state.present) === JSON.stringify(action.cases)) return state;
  const mergeKey = action.mergeKey ?? null;
  return { past: mergeKey && mergeKey === state.mergeKey ? state.past : [...state.past, structuredClone(action.baseline ?? state.present)], present: structuredClone(action.cases), future: [], mergeKey };
}
