import React, { useLayoutEffect, useMemo, useReducer, useRef, useState } from "react";
import { ChevronDown, Plus, Redo2, Trash2, Undo2 } from "lucide-react";
import { ALL_ACTIVITY_KINDS } from "../domain/friends";
import { createDredgeRuleDefaultName } from "../domain/laoFinds";
import type { ActivityRefreshKind, AppState, DredgeRule, DredgeRuleInput, DredgeRuleMode, Username } from "../shared/types";
import { deriveFeedUserOptions, deriveDredgeRuleScopeWarning, deriveDredgeRequestEstimates } from "../popup/selectors";
import { kindIcon, kindText } from "./activityKinds";
import { DredgeExpressionEditor, type DredgeEmojiEntry } from "./DredgeExpressionEditor";
import { parseDredgeExpression } from "../domain/dredgeExpression";
import { DredgeExpressionDescription } from "./DredgeExpressionDescription";
import { DredgeRuleTester } from "./DredgeRuleTester";
import { ExpressionMenu } from "./ExpressionMenu";
import { ExpressionDragDrop, ExpressionDragGroup, ExpressionDragHandle, ExpressionSortableItem } from "./ExpressionDragDrop";
import { OverlayPortal, OverlayScope } from "./FloatingLayer";
import { useModalKeyboardFocus } from "./useModalKeyboardFocus";
import { createConditionDraft, draftFromExpression, draftToExpression, groupDraft, type ExpressionDraft } from "./expressionDraft";
import { caseHistoryReducer, copyCaseDraft, createCaseDraft, createCaseHistory, toggleSourceUser, type DredgeCaseDraft } from "./dredgeCaseDraft";
import "../styles/parts/11-dredge-rule-tester.css";
import "../styles/parts/14-dredge-cases.css";

interface RuleDraft {
  id?: string;
  name: string;
  fallbackName: string;
  enabled: boolean;
  mode: DredgeRuleMode;
  usernames: "all" | Username[];
  cases: DredgeCaseDraft[];
}

export function DredgeRuleEditor({ emojiEntries = [], locked = false, lockReason, togglesLocked = locked, onSetRuleEnabled, onRemoveRule, onUpsertRule, rules, state }: {
  emojiEntries?: DredgeEmojiEntry[];
  locked?: boolean;
  lockReason?: string;
  togglesLocked?: boolean;
  onSetRuleEnabled?: (id: string, enabled: boolean) => Promise<void>;
  onRemoveRule: (id: string) => void;
  onUpsertRule: (rule: DredgeRuleInput) => void;
  rules: DredgeRule[];
  state: AppState;
}) {
  const [draft, setDraft] = useState<RuleDraft | null>(null);
  const [pendingToggles, setPendingToggles] = useState<Set<string>>(() => new Set());
  const [toggleErrors, setToggleErrors] = useState<Record<string, string | undefined>>({});
  const pendingToggleIds = useRef(new Set<string>());
  const estimates = useMemo(() => deriveDredgeRequestEstimates({ ...state, dredgeRules: rules }),
    [state.friends, state.settings.timedActivityRefreshScopeMode, rules]);
  const fullScope = state.settings.timedActivityRefreshScopeMode === "all";
  const restoreFocusRef = useRef<HTMLElement | null>(null);
  async function toggle(rule: DredgeRule) {
    if (!onSetRuleEnabled || togglesLocked || draft || pendingToggleIds.current.has(rule.id)) return;
    pendingToggleIds.current.add(rule.id);
    setPendingToggles(new Set(pendingToggleIds.current));
    setToggleErrors((previous) => ({ ...previous, [rule.id]: undefined }));
    try { await onSetRuleEnabled(rule.id, !rule.enabled); }
    catch (error) { setToggleErrors((previous) => ({ ...previous, [rule.id]: error instanceof Error ? error.message : "启停失败，请重试。" })); }
    finally { pendingToggleIds.current.delete(rule.id); setPendingToggles(new Set(pendingToggleIds.current)); }
  }
  function begin(rule?: DredgeRule) {
    if (draft || (!rule && locked)) return;
    setDraft(rule ? {
      id: rule.id, name: rule.name, fallbackName: rule.name, enabled: rule.enabled, mode: rule.mode,
      usernames: structuredClone(rule.usernames), cases: rule.cases.map((entry) => ({ id: entry.id, kind: entry.kind, draft: draftFromExpression(entry.expression) }))
    } : { name: "", fallbackName: createDredgeRuleDefaultName(), enabled: true, mode: "allow", usernames: [], cases: [] });
  }
  return <section className="panel settings-card dredge-rule-panel">
    <div className="settings-card-header"><div className="settings-card-title-block"><h2>打捞规则</h2></div><div className="settings-card-actions"><button className="small-action" type="button" disabled={locked || !!draft} onClick={(event) => { restoreFocusRef.current = event.currentTarget; begin(); }}>新建</button></div></div>
    <div className="settings-card-body">
      <div className="dredge-request-overview">
        <strong>当前{fullScope ? "全量" : "按规则"}范围：每轮预计 {estimates.total} 次请求</strong>
        <span>按当前佬朋友及视奸范围计算，不含失败回退等额外请求。</span>
        {fullScope ? <span>全量模式下，停用规则不会减少请求量；各规则数量仅供按规则模式参考。</span> : null}
      </div>
      {estimates.total > 10 ? <p className="dredge-rule-warning">单轮预计发起 {estimates.total} 次请求，请求较多，可能触发网站验证或限流。建议缩小请求范围或延长打捞间隔。</p> : null}
      {locked && lockReason ? <p className="dredge-rule-lock">{lockReason}</p> : null}
      {!rules.length ? <p className="empty finds-empty">当前没有打捞规则。</p> : <div className="dredge-rule-list">{rules.map((rule) => {
        const warning = deriveDredgeRuleScopeWarning(state, rule);
        const count = estimates.byRule.get(rule.id) ?? 0;
        const toggleHint = togglesLocked ? "整轮打捞运行中，完成后可启停。" : "启停会将打捞起点重设为现在，保留历史收录。";
        return <article className="dredge-rule-row" key={rule.id}>
          <div className="dredge-rule-row-main"><div className="dredge-rule-row-title"><strong>{rule.name}</strong><span className={`dredge-rule-badge is-${rule.mode}`}>{rule.mode === "block" ? "屏蔽" : "允许"}</span><button className={`switch-button${rule.enabled ? " active" : ""}`} type="button" role="switch" aria-checked={rule.enabled} aria-label={`${rule.name}：${rule.enabled ? "已启用" : "已停用"}`} title={toggleHint} disabled={togglesLocked || !!draft || pendingToggles.has(rule.id) || !onSetRuleEnabled} onClick={() => void toggle(rule)}>{pendingToggles.has(rule.id) ? "保存中…" : rule.enabled ? "已启用" : "已停用"}</button></div>
            <div className="dredge-rule-summary"><span>{summarizeUsers(rule.usernames)}</span>{rule.cases.map((entry, index) => <span className="dredge-case-summary" key={entry.id}>{index ? "或者 · " : ""}{kindText(entry.kind)}{entry.expression ? <>：<DredgeExpressionDescription expression={entry.expression} /></> : " · 全部"}</span>)}</div>
            <div className="dredge-rule-request-count"><span>{rule.mode === "block" ? "本地屏蔽，不额外请求" : !count ? "当前无可请求对象" : `${rule.enabled ? "" : "启用后"}每轮预计 ${count} 次请求${fullScope ? "（按规则模式参考）" : ""}`}</span>{count > 10 ? <span className="dredge-request-warning">{rule.enabled ? "请求较多" : "启用后请求较多"}</span> : null}</div>
            {toggleErrors[rule.id] ? <p className="dredge-rule-toggle-error" role="alert">{toggleErrors[rule.id]}</p> : null}
            {warning ? <p className="dredge-rule-warning compact">{warning}</p> : null}
          </div>
          <div className="dredge-rule-row-actions"><button className="small-action" type="button" disabled={!!draft || pendingToggles.has(rule.id)} onClick={(event) => { restoreFocusRef.current = event.currentTarget; begin(rule); }}>{locked ? "查看与测试" : "编辑"}</button><button className="danger-action" type="button" disabled={locked || !!draft || pendingToggles.has(rule.id)} onClick={() => onRemoveRule(rule.id)}>删除</button></div>
        </article>;
      })}</div>}
    </div>
    {draft ? <RuleModal restoreFocusRef={restoreFocusRef} initial={draft} state={state} locked={locked} emojiEntries={emojiEntries} onClose={() => setDraft(null)} onSave={(rule) => { onUpsertRule(rule); setDraft(null); }} /> : null}
  </section>;
}

function RuleModal({ initial, state, locked, emojiEntries, onClose, onSave, restoreFocusRef }: {
  restoreFocusRef: React.RefObject<HTMLElement | null>;
  initial: RuleDraft; state: AppState; locked: boolean; emojiEntries: DredgeEmojiEntry[];
  onClose: () => void; onSave: (rule: DredgeRuleInput) => void;
}) {
  const dialogRef = useModalKeyboardFocus({ onKeyboardClose: onClose, restoreFocusRef, initialFocusSelector: "input" });
  const [metadata, setMetadata] = useState(initial);
  const [history, dispatch] = useReducer(caseHistoryReducer, initial.cases, createCaseHistory);
  const cases = history.present;
  const caseSection = useRef<HTMLElement>(null);
  const pendingDeleteFocus = useRef<string | null>(null);
  useLayoutEffect(() => {
    const id = pendingDeleteFocus.current;
    if (id === null) return;
    pendingDeleteFocus.current = null;
    const adjacent = [...(caseSection.current?.querySelectorAll<HTMLElement>(".dredge-case") ?? [])]
      .find((element) => element.dataset.expressionItem === id);
    const target = adjacent?.querySelector<HTMLButtonElement>(".dredge-case-delete")
      ?? caseSection.current?.querySelector<HTMLElement>('summary[aria-label="添加条件组"]');
    target?.focus();
  }, [cases]);
  const [revision, setRevision] = useState(0);
  const [query, setQuery] = useState("");
  const users = useMemo(() => deriveFeedUserOptions(state), [state]);
  const currentNames = users.map((user) => user.username);
  const retired = [...new Set([
    ...(initial.usernames === "all" ? [] : initial.usernames),
    ...(metadata.usernames === "all" ? [] : metadata.usernames)
  ])].filter((name) => !currentNames.includes(name));
  const displayUsers = [...users.map((user) => ({ username: user.username, primary: user.primary, secondary: user.secondary, retired: false })), ...retired.map((username) => ({ username, primary: username, secondary: "已不在佬朋友名单", retired: true }))];
  const filtered = displayUsers.filter((user) => `${user.username} ${user.primary} ${user.secondary}`.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()));
  const results = cases.map((entry) => entry.editor?.mode === "code" ? parseDredgeExpression(entry.editor.source) : draftToExpression(entry.draft));
  const compiled = cases.map((entry, index) => ({ id: entry.id, kind: entry.kind, expression: results[index].ok ? results[index].expression : null }));
  const validUsers = metadata.usernames === "all" || metadata.usernames.length > 0;
  const validCases = cases.length > 0 && cases.every((entry, index) => !entry.needsReview?.length && results[index].ok);
  const valid = validUsers && validCases;
  const rule = { ...metadata, cases: compiled };
  const warning = deriveDredgeRuleScopeWarning(state, rule);
  const patch = (value: Partial<RuleDraft>) => { if (!locked) setMetadata((previous) => ({ ...previous, ...value })); };
  const commit = (next: DredgeCaseDraft[], mergeKey?: string) => { if (!locked) dispatch({ type: "commit", cases: next, mergeKey }); };
  function updateDraft(id: string, draft: ExpressionDraft, mergeKey?: string) {
    if (locked) return;
    const baseline = cases.map((entry) => entry.id === id && entry.editor?.mode === "code" ? { ...entry, editor: undefined } : entry);
    dispatch({ type: "commit", cases: cases.map((entry) => entry.id === id ? { ...entry, draft, editor: undefined } : entry), baseline, mergeKey: mergeKey ? `${id}:${mergeKey}` : undefined });
  }
  function undo(redo = false) {
    if (locked) return;
    dispatch({ type: redo ? "redo" : "undo" });
    setRevision((value) => value + 1);
  }
  function copy(entry: DredgeCaseDraft, index: number, kind = entry.kind) {
    const source = entry.editor?.mode === "code" && results[index].ok ? { ...entry, draft: draftFromExpression(compiled[index].expression) } : entry;
    const next = [...cases]; next.splice(index + 1, 0, copyCaseDraft(source, kind)); commit(next);
  }
  function move(id: string, index: number) {
    const item = cases.find((entry) => entry.id === id);
    if (!item) return;
    const next = cases.filter((entry) => entry.id !== id); next.splice(index, 0, item); commit(next);
  }
  function removeCase(entry: DredgeCaseDraft, index: number) {
    if (locked) return;
    pendingDeleteFocus.current = cases[index + 1]?.id ?? cases[index - 1]?.id ?? "";
    commit(cases.filter((item) => item.id !== entry.id));
  }
  function template(kind: "reply" | "reaction" | "boost") {
    const conditions = kind === "reply" ? [createConditionDraft("topic"), createConditionDraft("text")] : [createConditionDraft(kind === "reaction" ? "emoji" : "boost")];
    commit([...cases, createCaseDraft(kind, { branches: [groupDraft(conditions)] })]);
  }
  function caseMenu(entry: DredgeCaseDraft, index: number) {
    return <ExpressionMenu label={`${kindText(entry.kind)}条件组更多操作`}>
      <button type="button" disabled={locked} onClick={() => copy(entry, index)}>复制条件组</button>
      <button type="button" disabled={locked || index === 0} onClick={() => move(entry.id, index - 1)}>上移</button>
      <button type="button" disabled={locked || index === cases.length - 1} onClick={() => move(entry.id, index + 1)}>下移</button>
      {ALL_ACTIVITY_KINDS.filter((kind) => kind !== entry.kind).map((kind) => {
        return <button type="button" disabled={locked} key={kind} onClick={() => copy(entry, index, kind)}>复制为{kind === "boost" ? " Boost " : kindText(kind)}条件组</button>;
      })}
    </ExpressionMenu>;
  }
  const templateButtons = ([['reply', '帖子回复含关键词'], ['reaction', '回应指定表情'], ['boost', 'Boost 内容筛选']] as const).map(([kind, label]) => <button type="button" disabled={locked} key={kind} onClick={() => template(kind)}>{label}</button>);
  return <OverlayPortal><div className="modal-backdrop" role="presentation"><section ref={dialogRef} className="modal dredge-rule-modal" role="dialog" data-expression-layer-host aria-modal="true" aria-labelledby="dredge-rule-modal-title" onClick={(event) => event.stopPropagation()}>
    <OverlayScope className="modal-overlay-host">
    <div className="modal-head"><h2 id="dredge-rule-modal-title">{initial.id ? "编辑打捞规则" : "新建打捞规则"}</h2><button className="icon-button" type="button" aria-label="关闭规则弹窗" onClick={onClose}>×</button></div>
    <div className="dredge-rule-draft" onKeyDown={(event) => {
      if (event.defaultPrevented || event.nativeEvent.isComposing || event.keyCode === 229 || (event.target as HTMLElement).closest('.cm-editor,[data-expression-layer]')) return;
      if (!locked && (event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'z') { event.preventDefault(); undo(event.shiftKey); }
    }}>
      <section className="dredge-metadata" aria-label="规则基本信息">
        <label className="dredge-rule-field"><span>名称</span><input disabled={locked} value={metadata.name} placeholder={metadata.fallbackName} onChange={(event) => patch({ name: event.target.value })} /></label>
        <div className="dredge-metadata-actions"><div className="dredge-segmented" role="group" aria-label="规则作用">{(['allow','block'] as const).map((mode) => <button key={mode} type="button" aria-pressed={metadata.mode === mode} disabled={locked} onClick={() => patch({ mode })}>{mode === "allow" ? "允许" : "屏蔽"}</button>)}</div><label className="toggle compact-toggle"><input type="checkbox" disabled={locked} checked={metadata.enabled} onChange={(event) => patch({ enabled: event.target.checked })} /><span>{metadata.enabled ? "启用" : "停用"}</span></label></div>
      </section>
      <section className="dredge-source-section" aria-label={metadata.mode === 'block' ? '屏蔽对象' : '动态来源'}>
        <div className="dredge-section-heading"><strong>{metadata.mode === "block" ? "屏蔽对象" : "动态来源"}</strong><span>{metadata.usernames === 'all' ? '包括以后新增的佬朋友' : `已选 ${metadata.usernames.length} 人`}</span></div>
        <button type="button" className={`dredge-all-users${metadata.usernames === 'all' ? ' active' : ''}`} aria-pressed={metadata.usernames === "all"} disabled={locked} onClick={() => patch({ usernames: "all" })}>全部佬朋友（包括以后新增）</button>
        <input type="search" aria-label="搜索来源用户" placeholder="搜索昵称或用户名" value={query} onChange={(event) => setQuery(event.target.value)} />
        <div className="dredge-choice-row dredge-user-choice-row">{filtered.map((identity) => {
          const selected = metadata.usernames === "all" ? !identity.retired : metadata.usernames.includes(identity.username);
          return <button key={identity.username} type="button" data-username={identity.username} aria-pressed={selected} className={selected ? "active" : ""} disabled={locked} onClick={() => patch({ usernames: toggleSourceUser(metadata.usernames, identity.username, currentNames) })}><span>{identity.primary}</span><small>{identity.retired ? `@${identity.username} · 已移出名单` : `@${identity.username}`}</small></button>;
        })}</div>
        {!validUsers ? <p className="dredge-draft-hint">请选择来源用户，或明确选择全部佬朋友。</p> : null}
        {retired.length ? <p className="dredge-rule-warning compact">保留了已移出佬朋友名单的用户名；它们不会单独产生请求。</p> : null}
      </section>
      <section ref={caseSection} className="dredge-cases-section" aria-label="匹配条件">
        <div className="dredge-section-heading"><strong>匹配条件</strong><div className="dredge-history"><button type="button" aria-label="撤销规则编辑" title="撤销条件组操作；代码文本使用编辑器内撤销" disabled={locked || !history.past.length} onClick={() => undo()}><Undo2 size={14} aria-hidden="true" />撤销</button><button type="button" aria-label="重做规则编辑" disabled={locked || !history.future.length} onClick={() => undo(true)}><Redo2 size={14} aria-hidden="true" />重做</button></div></div>
        <div className="dredge-case-add-actions">
          <ExpressionMenu label="添加条件组" trigger={<><Plus size={15} aria-hidden="true" />添加条件组<ChevronDown size={14} aria-hidden="true" /></>} className="dredge-menu-trigger is-primary" align="start">{ALL_ACTIVITY_KINDS.map((kind) => <button key={kind} type="button" disabled={locked} onClick={() => commit([...cases, createCaseDraft(kind)])}>{kindText(kind)}</button>)}<button type="button" disabled={locked} onClick={() => commit([...cases, ...ALL_ACTIVITY_KINDS.map((kind) => createCaseDraft(kind))])}>添加全部类型</button></ExpressionMenu>
          <ExpressionMenu label="添加模板" trigger={<>添加模板<ChevronDown size={14} aria-hidden="true" /></>} className="dredge-menu-trigger" align="start">{templateButtons}</ExpressionMenu>
        </div>
        <ExpressionDragDrop items={cases.map((entry) => ({ id: entry.id, parentId: "root", label: `${kindText(entry.kind)}条件组`, isGroup: false }))} groups={[{ id: "root", label: "匹配条件 · 或者", children: cases.map((entry) => entry.id) }]} readOnly={locked} onMove={(id, _parent, index) => move(id, index)}>
          <ExpressionDragGroup id="root" className="dredge-cases">{cases.map((entry, index) => <React.Fragment key={entry.id}>{index ? <div className="expression-or">或者</div> : null}<ExpressionSortableItem id={entry.id} className="dredge-case">
            <DredgeExpressionEditor key={entry.id} value={compiled[index].expression} session={entry.editor ?? { mode: "visual", source: "", lastValid: compiled[index].expression }} onSessionChange={(editor) => dispatch({ type: "session", id: entry.id, editor })} draft={entry.draft} onDraftCommit={(draft, key) => updateDraft(entry.id, draft, key)} onEndEdit={() => dispatch({ type: "endEdit" })} caseKind={entry.kind}
              heading={<div className="dredge-case-heading"><ExpressionDragHandle />{kindIcon(entry.kind)}<strong>{kindText(entry.kind)}</strong></div>}
              toolbarActions={<div className="expression-node-actions"><button className="expression-delete-action dredge-case-delete" type="button" aria-label={`删除${kindText(entry.kind)}条件组`} title={`删除${kindText(entry.kind)}条件组`} disabled={locked} onClick={() => removeCase(entry, index)}><Trash2 size={16} aria-hidden="true" /></button>{caseMenu(entry, index)}</div>}
              onChange={() => {}} onValidityChange={() => {}}
              onDraftChange={() => setRevision((value) => value + 1)} readOnly={locked} emojiEntries={emojiEntries} />
            {entry.needsReview?.length ? <div className="dredge-case-review" role="alert"><p>此条件组包含 {entry.needsReview.map((field) => `${field}()`).join('、')}，在{kindText(entry.kind)}中可能返回空值。原条件已保留。</p><button type="button" disabled={locked} onClick={() => commit(cases.map((item) => item.id === entry.id ? { ...item, needsReview: undefined } : item))}>保留为高级条件</button><button type="button" disabled={locked} onClick={() => removeCase(entry, index)}>取消复制</button></div> : null}
          </ExpressionSortableItem></React.Fragment>)}</ExpressionDragGroup>
        </ExpressionDragDrop>
        {!cases.length ? <p className="dredge-draft-hint">选择动态类型，添加条件组。</p> : null}
      </section>
      <DredgeRuleTester state={state} rule={rule} valid={valid} revision={revision} />
      {warning ? <p className="dredge-rule-warning">{warning}</p> : null}
      <div className="dredge-rule-draft-actions"><button className="primary-action" type="button" disabled={locked || !valid} onClick={() => { if (valid && !locked) onSave({ schemaVersion: 4, id: metadata.id, name: metadata.name.trim() || metadata.fallbackName, enabled: metadata.enabled, mode: metadata.mode, usernames: metadata.usernames, cases: compiled }); }}>保存</button><button className="small-action" type="button" onClick={onClose}>取消</button></div>
    </div>
    </OverlayScope>
  </section></div></OverlayPortal>;
}
function summarizeUsers(usernames: DredgeRule["usernames"]): string {
  if (usernames === "all") return "全部佬朋友";
  return usernames.length <= 2 ? usernames.map((username) => `@${username}`).join("、") : `${usernames.length} 位用户`;
}
