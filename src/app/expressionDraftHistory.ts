import { useCallback, useReducer } from "react";
import type { ExpressionDraft } from "./expressionDraft";

export interface ExpressionDraftHistoryState {
  past: ExpressionDraft[];
  present: ExpressionDraft;
  future: ExpressionDraft[];
  mergeKey: string | null;
}
export type ExpressionDraftUpdate = ExpressionDraft | ((current: ExpressionDraft) => ExpressionDraft);
export type ExpressionDraftHistoryAction =
  | { type: "commit"; next: ExpressionDraftUpdate; mergeKey?: string }
  | { type: "undo" | "redo" | "endEdit" }
  | { type: "reset"; next: ExpressionDraft };

export function createExpressionDraftHistory(draft: ExpressionDraft): ExpressionDraftHistoryState {
  return { past: [], present: structuredClone(draft), future: [], mergeKey: null };
}

function sameSnapshot(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== "object" || a === null || typeof b !== "object" || b === null) return false;
  if (Array.isArray(a) || Array.isArray(b)) return Array.isArray(a) && Array.isArray(b)
    && a.length === b.length && a.every((value, index) => sameSnapshot(value, b[index]));
  const left = a as Record<string, unknown>;
  const right = b as Record<string, unknown>;
  const keys = Object.keys(left);
  return keys.length === Object.keys(right).length && keys.every((key) => Object.hasOwn(right, key) && sameSnapshot(left[key], right[key]));
}

/** History snapshots retain draft IDs and unfinished values; no expression parsing or normalization occurs. */
export function reduceExpressionDraftHistory(state: ExpressionDraftHistoryState, action: ExpressionDraftHistoryAction): ExpressionDraftHistoryState {
  switch (action.type) {
    case "reset": return createExpressionDraftHistory(action.next);
    case "endEdit": return state.mergeKey === null ? state : { ...state, mergeKey: null };
    case "undo": {
      if (!state.past.length) return state.mergeKey === null ? state : { ...state, mergeKey: null };
      return {
        past: state.past.slice(0, -1),
        present: structuredClone(state.past[state.past.length - 1]),
        future: [structuredClone(state.present), ...state.future],
        mergeKey: null
      };
    }
    case "redo": {
      if (!state.future.length) return state.mergeKey === null ? state : { ...state, mergeKey: null };
      return {
        past: [...state.past, structuredClone(state.present)],
        present: structuredClone(state.future[0]),
        future: state.future.slice(1),
        mergeKey: null
      };
    }
    case "commit": {
      const next = typeof action.next === "function" ? action.next(structuredClone(state.present)) : action.next;
      const mergeKey = action.mergeKey ?? null;
      if (sameSnapshot(state.present, next)) {
        // A no-op in a different field ends the old session but must not start a new merge into it.
        return mergeKey === state.mergeKey ? state : { ...state, mergeKey: null };
      }
      const merge = mergeKey !== null && state.mergeKey === mergeKey && state.past.length > 0;
      return {
        past: merge ? state.past : [...state.past, structuredClone(state.present)],
        present: structuredClone(next),
        future: [],
        mergeKey
      };
    }
  }
}

export function useExpressionDraftHistory(initialDraft: ExpressionDraft) {
  const [state, dispatch] = useReducer(reduceExpressionDraftHistory, initialDraft, createExpressionDraftHistory);
  const commit = useCallback((next: ExpressionDraftUpdate, options?: { mergeKey?: string }) => {
    dispatch({ type: "commit", next, mergeKey: options?.mergeKey });
  }, []);
  const undo = useCallback(() => dispatch({ type: "undo" }), []);
  const redo = useCallback(() => dispatch({ type: "redo" }), []);
  const endEdit = useCallback(() => dispatch({ type: "endEdit" }), []);
  const reset = useCallback((next: ExpressionDraft) => dispatch({ type: "reset", next }), []);
  return { draft: state.present, canUndo: state.past.length > 0, canRedo: state.future.length > 0, commit, undo, redo, endEdit, reset };
}
