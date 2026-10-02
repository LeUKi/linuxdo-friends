import React, { useEffect, useRef, useState } from "react";
import { DREDGE_FUNCTIONS, serializeDredgeExpression, type DredgeFunctionName, type ExpressionValue } from "../domain/dredgeExpression";
import { dredgeExpressionFieldView, ordinaryDredgeExpressionFields } from "../domain/dredgeExpressionContext";
import { ALL_ACTIVITY_KINDS } from "../domain/friends";
import type { ActivityRefreshKind } from "../shared/types";
import { kindText } from "./activityKinds";
import { EmojiValueInput } from "./EmojiValueInput";
import { createConditionDraft, draftId, draftToExpression, fieldDraft, groupDraft, literalDraft, missingDraft, parseTopicInput, type DraftError, type ExpressionDraftNode as Node } from "./expressionDraft";
import type { DredgeEmojiEntry } from "./DredgeExpressionEditor";

export const expressionFields = DREDGE_FUNCTIONS.filter((field) => !field.parameters.length);
const fieldOf = (node: Node): DredgeFunctionName | undefined => node.type === "call" && !node.args.length && expressionFields.some((field) => field.name === node.name) ? node.name : undefined;
type Simple = { field: DredgeFunctionName; operator: string; value: Node; flags?: Node; values?: Node[] };
const isTextField = (field: DredgeFunctionName) => !["topic", "kind", "emoji"].includes(field);
const isStringValue = (node: Node) => node.type === "literal" ? typeof node.value === "string" : node.type === "missing" && ["string", "kind", "emoji"].includes(node.expected);
function compatibleValue(field: DredgeFunctionName, value: Node) {
  if (field !== "topic") return isStringValue(value);
  return value.type === "missing" ? value.expected === "number" : value.type === "literal" && typeof value.value === "number" && Number.isSafeInteger(value.value) && value.value > 0;
}
export function simpleDraft(node: Node): Simple | undefined {
  if (node.type === "compare" && ["==", "!="].includes(node.operator)) {
    const field = fieldOf(node.left);
    if (field && compatibleValue(field, node.right)) return { field, operator: node.operator, value: node.right };
  }
  const inner = node.type === "not" ? node.operand : node;
  if (inner.type === "call" && (inner.name === "contain" && inner.args.length === 2 || inner.name === "match" && [2, 3].includes(inner.args.length))) {
    const field = fieldOf(inner.args[0]);
    if (field && isTextField(field) && inner.args.slice(1).every(isStringValue)) return { field, operator: `${node.type === "not" ? "not-" : ""}${inner.name}`, value: inner.args[1], flags: inner.args[2] };
  }
  if ((node.type === "all" || node.type === "any") && node.keywords !== false && node.children.length) {
    const parts = node.children.map(simpleDraft);
    const first = parts[0];
    if (first && parts.every((part) => part?.operator === "contain" && part.field === first.field)) {
      const values = parts.map((part) => part!.value);
      if (values.slice(0, -1).some((value) => value.type === "missing")) return;
      return { field: first.field, operator: `keywords-${node.type}`, value: first.value, values };
    }
  }
}
function fromSimple(value: Simple, previous: Node): Node {
  const { id } = previous;
  const field = (old?: Node): Node => old?.type === "call" && fieldOf(old) ? { ...old, name: value.field } : fieldDraft(value.field);
  if (value.operator.startsWith("keywords-")) {
    const oldChildren = previous.type === "all" || previous.type === "any" ? previous.children : [];
    return { id, type: value.operator === "keywords-all" ? "all" : "any", keywords: true, children: (value.values?.length ? value.values : [value.value]).map((item) => {
      const old = oldChildren.find((child) => child.type === "call" && child.name === "contain" && child.args[1]?.id === item.id);
      return { id: old?.id ?? draftId(), type: "call", name: "contain", args: [field(old?.type === "call" ? old.args[0] : undefined), item] };
    }) };
  }
  if (["==", "!="].includes(value.operator)) return { id, type: "compare", operator: value.operator as "==" | "!=", left: field(previous.type === "compare" ? previous.left : undefined), right: value.value };
  const name = value.operator.endsWith("match") ? "match" : "contain";
  const oldInner = previous.type === "not" ? previous.operand : previous;
  const inner: Node = { id: value.operator.startsWith("not-") ? previous.type === "not" ? oldInner.id : draftId() : id, type: "call", name, args: [field(oldInner.type === "call" ? oldInner.args[0] : undefined), value.value, ...(name === "match" && value.flags ? [value.flags] : [])] };
  return value.operator.startsWith("not-") ? { id, type: "not", operand: inner } : inner;
}
function regexErrors(node: Node): DraftError[] {
  const call = node.type === "not" ? node.operand : node;
  if (call.type !== "call" || call.name !== "match") return [];
  return draftToExpression({ branches: [call] }).errors.filter((error) => error.id === "root" && error.message.startsWith("正则")).map((error) => ({ ...error, id: error.message.startsWith("正则标志") ? call.args[2]?.id ?? call.id : call.args[1]?.id ?? call.id }));
}
export function draftLabel(node: Node): string {
  const simple = simpleDraft(node);
  if (simple) return dredgeExpressionFieldView(simple.field).label;
  if (node.type === "missing") return "待填写条件";
  const result = draftToExpression({ branches: [node] });
  return result.ok ? serializeDredgeExpression(result.expression) : "高级条件（待完善）";
}
export interface ConditionInputProps {
  node: Node; label: string; onChange: (node: Node, mergeKey?: string) => void; entries: DredgeEmojiEntry[]; readOnly?: boolean; errors: DraftError[]; onEndEdit: () => void; caseKind?: ActivityRefreshKind;
}
export function ExpressionConditionInputs(props: ConditionInputProps) {
  const { node, label, onChange, readOnly = false } = props;
  const fields = ordinaryDredgeExpressionFields(props.caseKind);
  if (node.type === "missing" && node.expected === "field") return <select aria-label={`${label}字段`} value="" disabled={readOnly} onChange={(event) => onChange({ ...createConditionDraft(event.target.value as DredgeFunctionName), id: node.id })}><option value="">选择字段…</option>{fields.map((field) => <option key={field.name} value={field.name}>{field.label}</option>)}</select>;
  const simple = simpleDraft(node);
  if (!simple || node.expanded) return <div className="expression-advanced-condition"><div className="expression-advanced-summary"><span title={draftLabel(node)}>高级条件：{draftLabel(node)}</span><button type="button" onClick={() => onChange({ ...node, expanded: !node.expanded })}>{node.expanded ? "收起" : "编辑"}</button></div>{node.expanded ? <OperandInput {...props} /> : null}</div>;
  return <SimpleInputs {...props} simple={simple} />;
}
function SimpleInputs({ simple, ...props }: ConditionInputProps & { simple: Simple }) {
  const { node, label, onChange, readOnly = false, errors } = props;
  const text = isTextField(simple.field);
  const operators = text ? [["contain", "包含"], ["not-contain", "不包含"], ["keywords-any", "包含任意关键词"], ["keywords-all", "包含全部关键词"], ["==", "等于"], ["!=", "不等于"], ["match", "正则匹配"], ["not-match", "正则不匹配"]] : [["==", "是"], ["!=", "不是"]];
  if (!operators.some(([key]) => key === simple.operator)) operators.push([simple.operator, ({ "===": "严格等于", "!==": "严格不等于", contain: "包含", "not-contain": "不包含", match: "正则匹配", "not-match": "正则不匹配" } as Record<string, string>)[simple.operator] ?? simple.operator]);
  const patch = (change: Partial<Simple>, mergeKey?: string) => onChange(fromSimple({ ...simple, ...change }, node), mergeKey);
  const match = simple.operator.endsWith("match");
  const flags = simple.flags?.type === "literal" ? String(simple.flags.value) : simple.flags?.type === "missing" ? simple.flags.input ?? "" : "i";
  const error = [...errors, ...regexErrors(node)].find((entry) => entry.id === simple.value.id || entry.id === simple.flags?.id);
  const fields = ordinaryDredgeExpressionFields(props.caseKind);
  const activeField = fields.some((field) => field.name === simple.field) ? dredgeExpressionFieldView(simple.field, props.caseKind) : dredgeExpressionFieldView(simple.field);
  return <div className="expression-condition-fields">
    <div className="expression-field-choice"><select aria-label={`${label}字段`} value={simple.field} disabled={readOnly} onChange={(event) => {
      const field = event.target.value as DredgeFunctionName;
      const compatible = (isTextField(field) || ["==", "!="].includes(simple.operator)) && (simple.values ?? [simple.value]).every((value) => compatibleValue(field, value));
      if (compatible) patch({ field });
      else onChange({ ...createConditionDraft(field), id: node.id });
    }}>{fields.map((field) => <option key={field.name} value={field.name}>{field.label}</option>)}{!fields.some((field) => field.name === simple.field) ? <option value={simple.field}>{dredgeExpressionFieldView(simple.field).label}</option> : null}</select><span tabIndex={0} className="expression-field-help" aria-label={activeField.description} title={activeField.description}>ⓘ</span></div>
    <select aria-label={`${label}判断`} value={simple.operator} disabled={readOnly} onChange={(event) => {
      const operator = event.target.value;
      const value = simple.values?.[0] ?? simple.value;
      patch({ operator, value, values: operator.startsWith("keywords-") ? simple.values ?? [value] : undefined });
    }}>{operators.map(([key, name]) => <option value={key} key={key}>{name}</option>)}</select>
    <div className="expression-value-cell">{simple.operator.startsWith("keywords-") ? <KeywordInput values={simple.values ?? [simple.value]} label={`${label}关键词`} readOnly={readOnly} onEndEdit={props.onEndEdit} onChange={(values, key) => patch({ values, value: values[0] }, key)} /> : <ValueInput {...props} node={simple.value} label={`${label}值`} field={simple.field} onChange={(value, key) => patch({ value }, key)} />}{error ? <small className="expression-inline-error" role="alert">{error.message}</small> : null}</div>
    {match ? <div className="expression-regex-options"><label><input type="checkbox" aria-label={`${label}忽略大小写`} disabled={readOnly} checked={flags.includes("i")} onChange={(event) => patch({ flags: literalDraft(event.target.checked ? `${flags}i` : flags.replace(/i/g, "")) })} />忽略大小写</label><details><summary>正则选项{simple.flags ? ` · ${flags || "无标志"}` : ""}</summary>{["m", "s", "u"].map((flag) => <label key={flag}><input type="checkbox" aria-label={`${label}正则标志 ${flag}`} disabled={readOnly} checked={flags.includes(flag)} onChange={(event) => patch({ flags: literalDraft(event.target.checked ? `${flags}${flag}` : flags.replaceAll(flag, "")) })} />{flag}</label>)}<button type="button" disabled={readOnly} onClick={() => patch({ flags: undefined })}>使用默认标志</button></details></div> : null}
  </div>;
}
function KeywordInput({ values, label, readOnly, onChange, onEndEdit }: { values: Node[]; label: string; readOnly: boolean; onChange: (values: Node[], mergeKey?: string) => void; onEndEdit: () => void }) {
  const composing = useRef(false);
  const literals = values.filter((value): value is Extract<Node, { type: "literal" }> => value.type === "literal");
  const pending = values.find((value): value is Extract<Node, { type: "missing" }> => value.type === "missing");
  const input = pending?.input ?? "";
  return <div className="expression-keywords">{literals.map((value) => <span className="expression-keyword" key={value.id}>{String(value.value) || "空文本"}<button type="button" aria-label={`删除关键词 ${String(value.value)}`} disabled={readOnly} onClick={() => { const next = values.filter((item) => item.id !== value.id); onChange(next.length ? next : [missingDraft("string")]); }}>×</button></span>)}<input value={input} aria-label={label} aria-invalid={Boolean(pending)} placeholder={literals.length ? "添加关键词…" : "输入关键词，按 Enter 添加"} disabled={readOnly} onBlur={onEndEdit} onCompositionStart={() => { composing.current = true; }} onCompositionEnd={() => { composing.current = false; }} onChange={(event) => {
    const next = pending ? { ...pending, input: event.target.value } : missingDraft("string", event.target.value);
    onChange(event.target.value || !literals.length ? [...literals, next] : literals, next.id);
  }} onKeyDown={(event) => {
    if (composing.current || event.nativeEvent.isComposing || event.keyCode === 229 || event.key !== "Enter") return;
    event.preventDefault();
    if (pending && input.length) { onChange([...literals, { id: pending.id, type: "literal", value: input }]); onEndEdit(); }
  }} />{input ? <small className="expression-inline-error" role="alert">按 Enter 添加关键词，未添加的内容仍保留在草稿中。</small> : null}</div>;
}
function ValueInput({ field, ...props }: ConditionInputProps & { field?: DredgeFunctionName }) {
  const { node, label, onChange, readOnly = false, onEndEdit, entries } = props;
  if (node.type !== "literal" && node.type !== "missing") return <OperandInput {...props} />;
  const value = node.type === "literal" ? node.value : node.input ?? "";
  const replace = (next: ExpressionValue | undefined, input = "") => onChange(next === undefined ? { id: node.id, type: "missing", expected: node.type === "missing" ? node.expected : typeof value === "number" ? "number" : "string", input } : { id: node.id, type: "literal", value: next }, node.id);
  if (node.type === "literal" && value === null) return <span className="expression-literal-badge">空值 null</span>;
  if (typeof value === "boolean" || node.type === "missing" && node.expected === "boolean") return <select aria-label={label} disabled={readOnly} value={node.type === "missing" ? "" : String(value)} onBlur={onEndEdit} onChange={(event) => replace(event.target.value === "true")}><option value="" disabled>选择是或否…</option><option value="true">是（true）</option><option value="false">否（false）</option></select>;
  if (field === "kind" && typeof value === "string") return <select aria-label={label} disabled={readOnly} value={value} onBlur={onEndEdit} onChange={(event) => onChange({ id: node.id, type: "literal", value: event.target.value })}><option value="" disabled={node.type === "missing"}>{node.type === "missing" ? "选择动态类型…" : "空文本"}</option>{value && !ALL_ACTIVITY_KINDS.includes(value as never) ? <option value={value}>{value}</option> : null}{ALL_ACTIVITY_KINDS.map((kind) => <option key={kind} value={kind}>{kindText(kind)}</option>)}</select>;
  if (field === "emoji" && typeof value === "string") return <><EmojiValueInput value={value} onChange={(next) => replace(next.length ? next : undefined)} entries={entries} label={label} readOnly={readOnly} onBlur={onEndEdit} />{node.type === "literal" && value === "" ? <small className="expression-literal-badge">空文本</small> : null}</>;
  const numeric = typeof value === "number" || node.type === "missing" && node.expected === "number";
  if (numeric && field === "topic") return <TopicValueInput node={node} label={label} readOnly={readOnly} onEndEdit={onEndEdit} replace={replace} />;
  return <><input aria-label={label} value={String(value)} inputMode={numeric ? "decimal" : undefined} disabled={readOnly} placeholder={numeric && field === "topic" ? "帖子 ID 或 linux.do 帖子链接" : "填写条件值…"} onBlur={onEndEdit} onChange={(event) => {
    const text = event.target.value;
    if (!numeric) { replace(text.length ? text : undefined, text); return; }
    const number = field === "topic" ? parseTopicInput(text) : /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?$/.test(text) && Number.isFinite(Number(text)) ? Number(text) : undefined;
    replace(number, text);
  }} />{node.type === "literal" && node.value === "" ? <small className="expression-literal-badge">空文本</small> : null}</>;
}
function TopicValueInput({ node, label, readOnly, onEndEdit, replace }: {
  node: Extract<Node, { type: "literal" | "missing" }>;
  label: string;
  readOnly: boolean;
  onEndEdit: () => void;
  replace: (next: ExpressionValue | undefined, input?: string) => void;
}) {
  const canonical = node.type === "literal" ? String(node.value) : node.input ?? "";
  const editing = useRef(false);
  const localEcho = useRef<string | null>(null);
  const previousId = useRef(node.id);
  const [display, setDisplay] = useState(canonical);
  useEffect(() => {
    if (previousId.current !== node.id) {
      previousId.current = node.id;
      editing.current = false;
      localEcho.current = null;
      setDisplay(canonical);
      return;
    }
    if (editing.current && localEcho.current === canonical) return;
    editing.current = false;
    localEcho.current = null;
    setDisplay(canonical);
  }, [canonical, node.id]);
  const parsed = parseTopicInput(display);
  const recognized = node.type === "literal" && typeof node.value === "number" && parsed === node.value && display.trim() !== canonical ? node.value : undefined;
  return <><input aria-label={label} value={display} inputMode="decimal" disabled={readOnly} placeholder="帖子 ID 或 linux.do 帖子链接" onBlur={() => {
    editing.current = false;
    localEcho.current = null;
    setDisplay(canonical);
    onEndEdit();
  }} onChange={(event) => {
    const text = event.target.value;
    const number = parseTopicInput(text);
    editing.current = true;
    localEcho.current = number === undefined ? text : String(number);
    setDisplay(text);
    replace(number, text);
  }} />{recognized ? <small className="expression-literal-badge">已识别帖子 ID：{recognized}</small> : null}</>;
}
export function OperandInput(props: ConditionInputProps) {
  const { node, label, onChange, readOnly = false } = props;
  const selection = node.type === "literal" ? `literal:${node.value === null ? "null" : typeof node.value}` : node.type === "call" ? `call:${node.name}` : node.type === "missing" ? `literal:${["number", "boolean"].includes(node.expected) ? node.expected : "string"}` : node.type;
  const replace = (next: Node, mergeKey?: string) => onChange({ ...next, id: node.id, expanded: node.expanded }, mergeKey);
  const localErrors = [...props.errors, ...regexErrors(node)];
  const child = (next: Node, childLabel: string, onChildChange: (value: Node, mergeKey?: string) => void) => <OperandInput {...props} errors={localErrors} key={next.id} node={next} label={childLabel} onChange={onChildChange} />;
  return <div className="expression-operand"><select aria-label={`${label}操作数类型`} disabled={readOnly} value={selection} onChange={(event) => {
    const selected = event.target.value;
    if (selected.startsWith("literal:")) replace(selected === "literal:null" ? literalDraft(null) : missingDraft(selected.slice(8) as "string" | "number" | "boolean"));
    else if (selected.startsWith("call:")) { const name = selected.slice(5) as DredgeFunctionName; replace({ id: node.id, type: "call", name, args: DREDGE_FUNCTIONS.find((entry) => entry.name === name)!.parameters.filter((parameter) => !parameter.optional).map(() => missingDraft("string")) }); }
    else if (selected === "compare") replace({ id: node.id, type: "compare", operator: "==", left: missingDraft("string"), right: missingDraft("string") });
    else if (selected === "not") replace({ id: node.id, type: "not", operand: missingDraft("boolean") });
    else replace(groupDraft([missingDraft("boolean")], selected as "all" | "any"));
  }}><optgroup label="固定值"><option value="literal:string">文本</option><option value="literal:number">数字</option><option value="literal:boolean">布尔值</option><option value="literal:null">空值 null</option></optgroup><optgroup label="字段或函数">{DREDGE_FUNCTIONS.map((field) => <option key={field.name} value={`call:${field.name}`}>{field.label} · {field.name}()</option>)}</optgroup><optgroup label="组合"><option value="compare">比较</option><option value="all">全部满足</option><option value="any">任意满足</option><option value="not">取反</option></optgroup></select>
    {node.type === "literal" || node.type === "missing" ? <div className="expression-operand-value"><ValueInput {...props} />{selection === "literal:string" ? <button type="button" disabled={readOnly} onClick={() => replace(literalDraft(""))}>使用空文本</button> : null}{localErrors.find((error) => error.id === node.id) ? <small className="expression-inline-error" role="alert">{localErrors.find((error) => error.id === node.id)!.message}</small> : null}</div> : null}
    {node.type === "call" ? <div className="expression-operand-children">{node.args.map((arg, index) => <div key={arg.id}><span>{DREDGE_FUNCTIONS.find((field) => field.name === node.name)?.parameters[index]?.name ?? `参数 ${index + 1}`}</span>{child(arg, `${label}参数 ${index + 1}`, (value, key) => replace({ ...node, args: node.args.map((item, at) => at === index ? value : item) }, key))}</div>)}{node.name === "match" ? <button type="button" disabled={readOnly} onClick={() => replace({ ...node, args: node.args.length === 3 ? node.args.slice(0, 2) : [...node.args, literalDraft("i")] })}>{node.args.length === 3 ? "使用默认正则标志" : "自定义正则标志"}</button> : null}</div> : null}
    {node.type === "compare" ? <div className="expression-operand-children">{child(node.left, `${label}左侧`, (left, key) => replace({ ...node, left }, key))}<select aria-label={`${label}比较符`} value={node.operator} disabled={readOnly} onChange={(event) => replace({ ...node, operator: event.target.value as "==" })}>{["==", "!=", "===", "!=="].map((operator) => <option key={operator}>{operator}</option>)}</select>{child(node.right, `${label}右侧`, (right, key) => replace({ ...node, right }, key))}</div> : null}
    {node.type === "not" ? child(node.operand, `${label}取反内容`, (operand, key) => replace({ ...node, operand }, key)) : null}
    {node.type === "all" || node.type === "any" ? <div className="expression-operand-children">{node.children.map((item, index) => <div key={item.id}>{child(item, `${label}条件 ${index + 1}`, (value, key) => replace({ ...node, children: node.children.map((old, at) => at === index ? value : old) }, key))}<button type="button" disabled={readOnly} onClick={() => replace({ ...node, children: node.children.length === 1 ? [missingDraft("boolean")] : node.children.filter((_, at) => at !== index) })}>删除操作数</button></div>)}<button type="button" disabled={readOnly} onClick={() => replace({ ...node, children: [...node.children, missingDraft("boolean")] })}>添加操作数</button></div> : null}
  </div>;
}
