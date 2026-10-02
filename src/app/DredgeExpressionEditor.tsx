import React, { lazy, Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ChevronDown, Plus, Trash2 } from "lucide-react";
import { parseDredgeExpression, serializeDredgeExpression, type DredgeExpression, type DredgeFunctionName } from "../domain/dredgeExpression";
import { ordinaryDredgeExpressionFields } from "../domain/dredgeExpressionContext";
import type { ActivityRefreshKind } from "../shared/types";
import { ExpressionConditionInputs, draftLabel, simpleDraft } from "./ExpressionConditionInputs";
import { ExpressionDragDrop, ExpressionDragGroup, ExpressionSortableItem, ExpressionDragHandle, ExpressionGroupDrop, isExpressionMoveAllowed, type ExpressionDragItem, type ExpressionDragGroupData } from "./ExpressionDragDrop";
import { cloneDraftNode, createConditionDraft, draftFromExpression, draftId, draftToExpression, findDraftNode, groupDraft, insertDraftNode, logicalDraftGroup, missingDraft, moveDraftNode, removeDraftNode, updateDraftNode, type ExpressionDraft, type ExpressionDraftNode as Node } from "./expressionDraft";
import { ExpressionMenu } from "./ExpressionMenu";
import { useExpressionDraftHistory } from "./expressionDraftHistory";
import { kindText } from "./activityKinds";
import "../styles/parts/13-expression-builder.css";
import type { CaseEditorSession } from "./dredgeCaseDraft";

const CodeEditor = lazy(() => import("./DredgeExpressionCodeEditor").then((module) => ({ default: module.DredgeExpressionCodeEditor })));
export interface DredgeEmojiEntry { name: string; url?: string; group: string }

// Only actual condition lists are draggable. Group aliases keep NOT wrappers intact.
function dragStructure(draft: ExpressionDraft) {
  const items: ExpressionDragItem[] = [];
  const groups: ExpressionDragGroupData[] = [{ id: "root", label: "匹配条件 · 任意满足", children: draft.branches.map((node) => node.id) }];
  const targets = new Map<string, string>([["root", "root"]]);
  function childLabel(parentLabel: string, child: Node, index: number) {
    const childGroup = logicalDraftGroup(child);
    return `${parentLabel} · ${childGroup && !child.expanded && !simpleDraft(child) ? "子条件组" : "条件"} ${index + 1}`;
  }
  function visit(node: Node, parentId: string, label: string) {
    const group = logicalDraftGroup(node);
    const visibleGroup = group && !node.expanded && !simpleDraft(node);
    items.push({ id: node.id, parentId, label, isGroup: parentId === "root" || !!visibleGroup });
    if (!visibleGroup) return;
    targets.set(node.id, group.id);
    groups.push({ id: node.id, label: `${label} · ${group.type === "all" ? "全部满足" : "任意满足"}`, children: group.children.map((child) => child.id) });
    group.children.forEach((child, index) => visit(child, node.id, childLabel(label, child, index)));
  }
  draft.branches.forEach((node, index) => visit(node, "root", logicalDraftGroup(node) && !node.expanded && !simpleDraft(node) ? `子条件组 ${index + 1}` : `条件 ${index + 1}`));
  return { items, groups, targets };
}

export function DredgeExpressionEditor({ value, onChange, onValidityChange, onDraftChange, readOnly = false, emojiEntries = [], caseKind, heading, toolbarActions, draft: controlledDraft, onDraftCommit, onEndEdit, session, onSessionChange }: {
  value: DredgeExpression | null;
  onChange: (value: DredgeExpression | null) => void;
  onValidityChange: (valid: boolean) => void;
  onDraftChange?: () => void;
  readOnly?: boolean;
  emojiEntries?: DredgeEmojiEntry[];
  caseKind?: ActivityRefreshKind;
  heading?: React.ReactNode;
  toolbarActions?: ReactNode;
  draft?: ExpressionDraft;
  onDraftCommit?: (draft: ExpressionDraft, mergeKey?: string) => void;
  onEndEdit?: () => void;
  session?: CaseEditorSession;
  onSessionChange?: (session: CaseEditorSession) => void;
}) {
  const editorRef = useRef<HTMLDivElement>(null);
  const history = useExpressionDraftHistory(useMemo(() => controlledDraft ?? draftFromExpression(value), []));
  const controlled = controlledDraft !== undefined;
  const draft = controlledDraft ?? history.draft;
  const [localMode, setLocalMode] = useState<"visual" | "code">("visual");
  const [localSource, setLocalSource] = useState(() => serializeDredgeExpression(value));
  const mode = session?.mode ?? localMode;
  const source = session?.source ?? localSource;
  const [readOnlyExpanded, setReadOnlyExpanded] = useState<Record<string, boolean>>({});
  const visual = useMemo(() => draftToExpression(draft), [draft]);
  const parsed = useMemo(() => parseDredgeExpression(source), [source]);
  const valid = mode === "visual" ? visual.ok : parsed.ok;
  const codeExpression = parsed.ok && visual.ok && serializeDredgeExpression(parsed.expression) === serializeDredgeExpression(visual.expression) ? visual.expression : parsed.ok ? parsed.expression : null;
  const current = mode === "visual" ? visual.expression : codeExpression;
  const callbacks = useRef({ onChange, onValidityChange, onDraftChange, onSessionChange });
  callbacks.current = { onChange, onValidityChange, onDraftChange, onSessionChange };
  const lastValid = useRef(session?.lastValid ?? value);
  const pendingFocus = useRef<string | null>(null);
  if (session) lastValid.current = session.lastValid;
  const published = useRef(JSON.stringify(value));
  const external = JSON.stringify(value);
  const externalChanged = external !== published.current;
  const structure = useMemo(() => dragStructure(draft), [draft]);

  useEffect(() => {
    if (external === published.current) return;
    published.current = external;
    lastValid.current = value;
    if (!controlled) history.reset(draftFromExpression(value));
    if (!session) setLocalSource(serializeDredgeExpression(value));
  }, [external, controlled, session]);
  useEffect(() => {
    if (externalChanged && !controlled) return;
    callbacks.current.onValidityChange(valid);
    if (valid) {
      lastValid.current = current;
      if (session && JSON.stringify(session.lastValid) !== JSON.stringify(current)) callbacks.current.onSessionChange?.({ ...session, lastValid: current });
      const key = JSON.stringify(current);
      if (key !== published.current) {
        published.current = key;
        callbacks.current.onChange(current);
      }
    }
  }, [valid, current]);
  useEffect(() => { callbacks.current.onDraftChange?.(); }, [draft, source]);
  useLayoutEffect(() => {
    const target = pendingFocus.current;
    if (!target) return;
    pendingFocus.current = null;
    const selector = target === "root"
      ? `[data-expression-add-parent="root"]`
      : `[data-expression-node-action="${target}"], [data-expression-add-parent="${target}"]`;
    const element = editorRef.current?.querySelector<HTMLElement>(selector);
    const focusTarget = element?.closest<HTMLElement>("summary, button") ?? element;
    if (focusTarget?.isConnected) focusTarget.focus({ preventScroll: true });
  }, [draft]);

  function setSource(next: string) {
    if (session) callbacks.current.onSessionChange?.({ ...session, source: next });
    else setLocalSource(next);
  }
  function commit(next: ExpressionDraft, mergeKey?: string) {
    if (readOnly) return;
    if (controlled) onDraftCommit?.(next, mergeKey);
    else history.commit(next, { mergeKey });
  }
  function edit(id: string, node: Node, mergeKey?: string) {
    if (readOnly) {
      const previous = findDraftNode(draft, id);
      if (previous && previous.expanded !== node.expanded) setReadOnlyExpanded((current) => ({ ...current, [id]: Boolean(node.expanded) }));
      return;
    }
    commit(updateDraftNode(draft, id, () => node), mergeKey);
  }
  function switchMode(next: "visual" | "code") {
    if (!valid || mode === next) return;
    if (controlled) onEndEdit?.();
    else history.endEdit();
    if (next === "code") {
      const source = serializeDredgeExpression(visual.expression);
      if (session) callbacks.current.onSessionChange?.({ mode: next, source, lastValid: visual.expression });
      else setLocalSource(source);
    }
    else if (parsed.ok) {
      // Formatting alone must retain even singleton groups and draft IDs.
      if (serializeDredgeExpression(parsed.expression) !== serializeDredgeExpression(visual.expression)) commit(draftFromExpression(parsed.expression));
    }
    if (session && next === "visual") callbacks.current.onSessionChange?.({ mode: next, source, lastValid: current });
    else if (!session) setLocalMode(next);
  }
  function add(parentId: string, field?: DredgeFunctionName, subgroup = false) {
    let node = field ? createConditionDraft(field) : missingDraft();
    if (subgroup || parentId === "root") node = groupDraft([node]);
    commit(insertDraftNode(draft, structure.targets.get(parentId) ?? parentId, node));
  }
  function move(id: string, parentId: string, index: number) {
    if (isExpressionMoveAllowed(structure.items, structure.groups, id, parentId)) commit(moveDraftNode(draft, id, structure.targets.get(parentId) ?? parentId, index));
  }
  function focusAfterDelete(next: ExpressionDraft, id: string, parentId: string, index: number) {
    const rendered = new Set(dragStructure(next).items.map((item) => item.id));
    const parentById = new Map<string, string>();
    structure.groups.forEach((group) => group.children.forEach((child) => parentById.set(child, group.id)));
    let currentId = id;
    let currentParent = parentId;
    let currentIndex = index;
    while (true) {
      const siblings = structure.groups.find((item) => item.id === currentParent)?.children ?? [];
      const adjacent = [siblings[currentIndex + 1], siblings[currentIndex - 1]].find((candidate) => candidate && candidate !== currentId && rendered.has(candidate));
      if (adjacent) return adjacent;
      if (currentParent !== "root" && rendered.has(currentParent)) return currentParent;
      if (currentParent === "root") break;
      const nextParent = parentById.get(currentParent) ?? "root";
      const nextSiblings = structure.groups.find((item) => item.id === nextParent)?.children ?? [];
      currentId = currentParent;
      currentParent = nextParent;
      currentIndex = Math.max(0, nextSiblings.indexOf(currentId));
    }
    return "root";
  }
  function deleteNode(node: Node, parentId: string, index: number) {
    const next = removeDraftNode(draft, node.id);
    pendingFocus.current = focusAfterDelete(next, node.id, parentId, index);
    commit(next);
  }
  function restore() {
    if (readOnly) return;
    if (mode === "code") setSource(serializeDredgeExpression(lastValid.current));
    else commit(draftFromExpression(lastValid.current));
  }
  function menu(node: Node, parentId: string, index: number, count: number, label: string) {
    const group = logicalDraftGroup(node);
    const actionKind = group && !node.expanded && !simpleDraft(node) ? "子条件组" : "条件";
    return <ExpressionMenu label={`${label}更多操作`}>
      <button type="button" disabled={readOnly} aria-label={`复制${label}`} onClick={() => commit(insertDraftNode(draft, structure.targets.get(parentId) ?? parentId, cloneDraftNode(node), index + 1))}>复制{actionKind}</button>
      <button type="button" disabled={readOnly || index === 0} aria-label={`${label}上移`} onClick={() => move(node.id, parentId, index - 1)}>上移</button>
      <button type="button" disabled={readOnly || index === count - 1} aria-label={`${label}下移`} onClick={() => move(node.id, parentId, index + 1)}>下移</button>
      <select aria-label={`${label}移至组`} disabled={readOnly} value="" onChange={(event) => { const target = structure.groups.find((item) => item.id === event.target.value); if (target) move(node.id, target.id, target.children.filter((id) => id !== node.id).length); }}><option value="">移至组…</option>{structure.groups.filter((item) => item.id !== parentId && isExpressionMoveAllowed(structure.items, structure.groups, node.id, item.id)).map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}</select>
      <button type="button" disabled={readOnly} onClick={() => edit(node.id, groupDraft([node]))}>放入子条件组</button>
      <button type="button" disabled={readOnly} onClick={() => edit(node.id, node.type === "not" ? node.operand : { id: draftId(), type: "not", operand: node })}>{node.type === "not" ? "取消取反" : group ? "排除以下情况" : "取反"}</button>
      {simpleDraft(node)?.operator.startsWith("keywords-") ? <button type="button" disabled={readOnly} onClick={() => edit(node.id, { ...node, keywords: false })}>展开为子条件组</button> : null}
      <button type="button" disabled={readOnly} onClick={() => commit(updateDraftNode(draft, node.id, () => ({ ...node, expanded: !node.expanded })))}>高级编辑</button>
    </ExpressionMenu>;
  }
  function nodeActions(node: Node, parentId: string, index: number, count: number, label: string) {
    return <div className="expression-node-actions">
      <button
        className="expression-delete-action"
        type="button"
        aria-label={`删除${label}`}
        title={`删除${label}`}
        disabled={readOnly}
        data-expression-node-action={node.id}
        onClick={() => deleteNode(node, parentId, index)}
      ><Trash2 size={15} aria-hidden="true" /></button>
      {menu(node, parentId, index, count, label)}
    </div>;
  }
  function renderNode(node: Node, parentId: string, index: number, count: number, label: string): React.ReactNode {
    const viewNode = readOnly && readOnlyExpanded[node.id] !== undefined ? { ...node, expanded: readOnlyExpanded[node.id] } : node;
    const group = logicalDraftGroup(viewNode);
    const visibleGroup = group && !viewNode.expanded && !simpleDraft(viewNode);
    return <ExpressionSortableItem id={node.id} key={node.id} className={visibleGroup ? `expression-group${parentId === "root" ? " is-branch" : " is-nested"}` : "expression-condition"}>
      {visibleGroup ? <>
        <div className="expression-group-header"><ExpressionDragHandle /><span>{parentId === "root" ? viewNode.type === "not" ? "排除以下情况" : "以下条件" : "子条件组"}</span><select aria-label={`${label}组合方式`} value={group.type} disabled={readOnly} onChange={(event) => edit(group.id, { ...group, type: event.target.value as "all" | "any" })}><option value="all">全部满足</option><option value="any">任意满足</option></select>{viewNode.type === "not" ? <button type="button" disabled={readOnly} onClick={() => edit(viewNode.id, viewNode.operand)}>取消排除</button> : null}{nodeActions(viewNode, parentId, index, count, label)}</div>
        <ExpressionDragGroup id={node.id} className="expression-group-children">{group.children.map((child, at) => {
          const childGroup = logicalDraftGroup(child);
          const childLabel = `${label} · ${childGroup && !child.expanded && !simpleDraft(child) ? "子条件组" : "条件"} ${at + 1}`;
          return renderNode(child, node.id, at, group.children.length, childLabel);
        })}<ExpressionGroupDrop id={node.id} /></ExpressionDragGroup>
        <AddControls readOnly={readOnly} onAdd={(field, subgroup) => add(node.id, field, subgroup)} caseKind={caseKind} parentId={node.id} />
      </> : <>
        <div className="expression-condition-line"><ExpressionDragHandle /><ExpressionConditionInputs node={viewNode} label={label} onChange={(next, key) => edit(node.id, next, key)} entries={emojiEntries} errors={visual.errors} readOnly={readOnly} onEndEdit={controlled ? () => onEndEdit?.() : history.endEdit} caseKind={caseKind} />{nodeActions(viewNode, parentId, index, count, label)}</div>
        {parentId === "root" ? <AddControls readOnly={readOnly} onAdd={(field, subgroup) => { const next = field ? createConditionDraft(field) : missingDraft(); edit(node.id, groupDraft([node, subgroup ? groupDraft([next]) : next])); }} caseKind={caseKind} /> : null}
      </>}
    </ExpressionSortableItem>;
  }
  return <div ref={editorRef} className="dredge-expression-editor expression-builder" onKeyDown={(event) => {
    if (event.defaultPrevented || (event.target as HTMLElement).closest('[data-expression-layer="emoji"]')) return;
    if (event.nativeEvent.isComposing || event.keyCode === 229) { if (event.key === "Escape") event.stopPropagation(); return; }
    if (!controlled && mode === "visual" && !readOnly && (event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "z") { event.preventDefault(); event.stopPropagation(); if (event.shiftKey) history.redo(); else history.undo(); return; }

  }}>
    <div className="dredge-expression-toolbar">{heading ?? <strong>匹配条件</strong>}<div className="expression-toolbar-actions">{!controlled && mode === "visual" ? <><button className="expression-icon-action" type="button" aria-label="撤销条件编辑" title="撤销" disabled={readOnly || !history.canUndo} onClick={history.undo}>↶ 撤销</button><button className="expression-icon-action" type="button" aria-label="重做条件编辑" title="重做" disabled={readOnly || !history.canRedo} onClick={history.redo}>↷ 重做</button></> : null}<div className="dredge-expression-tabs dredge-segmented" role="tablist" aria-label="表达式编辑方式"><button type="button" role="tab" aria-selected={mode === "visual"} disabled={mode !== "visual" && !valid} onClick={() => switchMode("visual")}>可视化</button><button type="button" role="tab" aria-selected={mode === "code"} disabled={mode !== "code" && !valid} onClick={() => switchMode("code")}>代码</button></div>{toolbarActions}</div></div>
    {mode === "visual" ? <>
      <ExpressionDragDrop items={structure.items} groups={structure.groups} readOnly={readOnly} onMove={move}>
        <ExpressionDragGroup id="root" className="expression-branches">{draft.branches.map((node, index) => {
          const group = logicalDraftGroup(node);
          const label = group && !node.expanded && !simpleDraft(node) ? `子条件组 ${index + 1}` : `条件 ${index + 1}`;
          return <React.Fragment key={node.id}>{index ? <div className="expression-or">或者</div> : null}{renderNode(node, "root", index, draft.branches.length, label)}</React.Fragment>;
        })}<ExpressionGroupDrop id="root" /></ExpressionDragGroup>
      </ExpressionDragDrop>
      {!draft.branches.length ? <><p className="dredge-expression-empty">匹配全部{caseKind ? kindText(caseKind) : "此类型动态"}。</p><AddControls readOnly={readOnly} onAdd={(field) => add("root", field)} simple caseKind={caseKind} parentId="root" /></> : <button className="expression-add-branch" type="button" data-expression-add-parent="root" disabled={readOnly} onClick={() => add("root")}>＋ 添加任一满足的条件</button>}
      {!valid ? <div className="dredge-expression-errors" role="alert">{visual.errors.map((error) => error.message).filter((error, at, all) => all.indexOf(error) === at).join("；")}<button type="button" disabled={readOnly} onClick={restore}>恢复上次有效表达式</button></div> : null}
    </> : <div className="dredge-expression-code"><Suspense fallback={<p>正在加载代码编辑器…</p>}><CodeEditor value={source} onChange={setSource} readOnly={readOnly} emojiEntries={emojiEntries} caseKind={caseKind} /></Suspense><div className="dredge-expression-actions"><button type="button" disabled={readOnly || !parsed.ok} onClick={() => { if (parsed.ok) setSource(serializeDredgeExpression(parsed.expression)); }}>格式化</button>{!valid ? <button type="button" disabled={readOnly} onClick={restore}>恢复上次有效表达式</button> : null}</div><p className="dredge-expression-hint">每个非空行独立匹配，行间为“或”。自动折行不改变含义。</p></div>}
  </div>;
}

function AddControls({ onAdd, readOnly, simple = false, caseKind, parentId }: { onAdd: (field?: DredgeFunctionName, subgroup?: boolean) => void; readOnly: boolean; simple?: boolean; caseKind?: ActivityRefreshKind; parentId?: string }) {
  return <div className="expression-add-controls"><ExpressionMenu label="添加条件" align="start" trigger={<span className="expression-add-trigger-content" data-expression-add-parent={parentId}><Plus size={15} aria-hidden="true" />添加条件<ChevronDown size={14} aria-hidden="true" /></span>}>{ordinaryDredgeExpressionFields(caseKind).map((field) => <button type="button" key={field.name} disabled={readOnly} onClick={() => onAdd(field.name)}>{field.label}</button>)}{!simple ? <button type="button" disabled={readOnly} onClick={() => onAdd(undefined, true)}>添加子条件组</button> : null}</ExpressionMenu></div>;
}
