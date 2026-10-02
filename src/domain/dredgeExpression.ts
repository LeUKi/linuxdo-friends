import type { ActivityItem, ActivityRefreshKind } from "../shared/types";

export type ExpressionValue = string | number | boolean | null;
export type DredgeFunctionName = "kind" | "topic" | "title" | "text" | "boost" | "emoji" | "allText" | "contain" | "match";
export type ExpressionNode =
  | { type: "literal"; value: ExpressionValue }
  | { type: "call"; name: DredgeFunctionName; args: ExpressionNode[] }
  | { type: "compare"; operator: "==" | "!=" | "===" | "!=="; left: ExpressionNode; right: ExpressionNode }
  | { type: "all" | "any"; children: ExpressionNode[] }
  | { type: "not"; operand: ExpressionNode };

export interface DredgeExpression {
  type: "any";
  children: ExpressionNode[];
}

export interface ExpressionDiagnostic {
  from: number;
  to: number;
  message: string;
}

export interface ExpressionToken {
  kind: "identifier" | "number" | "string" | "boolean" | "null" | "operator" | "punctuation" | "whitespace" | "newline" | "invalid";
  from: number;
  to: number;
  text: string;
}

interface FunctionDefinition {
  name: DredgeFunctionName;
  label: string;
  description: string;
  returnType: "string" | "number|null" | "boolean";
  parameters: { name: string; type: "string"; optional?: boolean; literal?: boolean }[];
}

export const DREDGE_FUNCTIONS: readonly FunctionDefinition[] = [
  { name: "kind", label: "动态类型", description: "返回 topic（话题）、reply（回复）、boost（Boost）、reaction（回应）或 like（点赞）。", returnType: "string", parameters: [] },
  { name: "topic", label: "帖子 ID", description: "返回所属主题的数字 ID；没有主题 ID 时返回 null。", returnType: "number|null", parameters: [] },
  { name: "title", label: "主题标题", description: "返回关联主题的标题。", returnType: "string", parameters: [] },
  { name: "text", label: "帖子摘要", description: "返回关联帖子的摘要，可能截断或包含引用；不包含 Boost 附言。", returnType: "string", parameters: [] },
  { name: "boost", label: "Boost 附言", description: "只返回 Boost 附言；其他动态或没有附言时返回空字符串。", returnType: "string", parameters: [] },
  { name: "emoji", label: "回应表情", description: "返回回应的原始表情名称；其他动态返回空字符串。", returnType: "string", parameters: [] },
  { name: "allText", label: "全部文本", description: "搜索旧版全部字段，包括标题、摘要、Boost 附言、表情及用户名称。", returnType: "string", parameters: [] },
  { name: "contain", label: "包含", description: "不区分大小写，判断文本是否包含关键词。", returnType: "boolean", parameters: [{ name: "文本", type: "string" }, { name: "关键词", type: "string" }] },
  { name: "match", label: "正则匹配", description: "以正则匹配文本；默认不区分大小写（i），支持 i、m、s、u。", returnType: "boolean", parameters: [{ name: "文本", type: "string" }, { name: "正则", type: "string", literal: true }, { name: "标志", type: "string", literal: true, optional: true }] }
];

const MAX_DEPTH = 64;
const MAX_NODES = 2048;
const MAX_SOURCE_LENGTH = 32768;
const functionDefinitions = new Map(DREDGE_FUNCTIONS.map((definition) => [definition.name, definition]));
type SpanMap = WeakMap<object, Pick<ExpressionDiagnostic, "from" | "to">>;

/** The editor and parser consume the same token boundaries, including incomplete strings. */
export function tokenizeDredgeExpression(source: string): ExpressionToken[] {
  const tokens: ExpressionToken[] = [];
  let offset = 0;
  while (offset < source.length) {
    const from = offset;
    let kind: ExpressionToken["kind"] = "invalid";
    const rest = source.slice(offset);
    const whitespace = /^[^\S\r\n]+/.exec(rest);
    const identifier = /^[A-Za-z_][A-Za-z0-9_]*/.exec(rest);
    const number = /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/.exec(rest);
    const operator = /^(?:===|!==|==|!=|&&|\|\||!)/.exec(rest);
    if (source[offset] === "\r" || source[offset] === "\n") {
      kind = "newline";
      offset += source.startsWith("\r\n", offset) ? 2 : 1;
    } else if (whitespace) {
      kind = "whitespace";
      offset += whitespace[0].length;
    } else if (source[offset] === '"') {
      offset += 1;
      while (offset < source.length && source[offset] !== "\r" && source[offset] !== "\n") {
        const character = source[offset++];
        if (character === '"') break;
        if (character === "\\" && offset < source.length && !/[\r\n]/.test(source[offset])) offset += 1;
      }
      try {
        if (typeof JSON.parse(source.slice(from, offset)) === "string") kind = "string";
      } catch { /* An unfinished string remains one invalid token for editor diagnostics. */ }
    } else if (identifier) {
      const value = identifier[0];
      kind = value === "true" || value === "false" ? "boolean" : value === "null" ? "null" : "identifier";
      offset += value.length;
    } else if (number) {
      kind = "number";
      offset += number[0].length;
    } else if (operator) {
      kind = "operator";
      offset += operator[0].length;
    } else if (/[(),]/.test(source[offset])) {
      kind = "punctuation";
      offset += 1;
    } else {
      offset += 1;
    }
    tokens.push({ kind, from, to: offset, text: source.slice(from, offset) });
  }
  return tokens;
}

export type DredgeExpressionParseResult =
  | { ok: true; expression: DredgeExpression | null; diagnostics: ExpressionDiagnostic[] }
  | { ok: false; diagnostics: ExpressionDiagnostic[] };

export function parseDredgeExpression(source: string): DredgeExpressionParseResult {
  if (source.length > MAX_SOURCE_LENGTH) {
    return { ok: false, diagnostics: [{ from: 0, to: source.length, message: `表达式不能超过 ${MAX_SOURCE_LENGTH} 个字符。` }] };
  }
  const spans: SpanMap = new WeakMap();
  const children: ExpressionNode[] = [];
  const diagnostics: ExpressionDiagnostic[] = [];
  let line: ExpressionToken[] = [];
  const parseLine = (end: number) => {
    if (line.length === 0) return;
    try {
      children.push(new LineParser(line, end, spans).parse());
    } catch (error) {
      if (!(error instanceof ParseFailure)) throw error;
      diagnostics.push(error.diagnostic);
    }
    line = [];
  };
  for (const token of tokenizeDredgeExpression(source)) {
    if (token.kind === "newline") parseLine(token.from);
    else if (token.kind !== "whitespace") line.push(token);
  }
  parseLine(source.length);
  if (diagnostics.length) return { ok: false, diagnostics };
  const expression: DredgeExpression | null = children.length ? { type: "any", children } : null;
  if (expression) spans.set(expression, { from: 0, to: source.length });
  diagnostics.push(...validateExpression(expression, spans));
  return diagnostics.length ? { ok: false, diagnostics } : { ok: true, expression, diagnostics: [] };
}

class ParseFailure extends Error {
  constructor(readonly diagnostic: ExpressionDiagnostic) {
    super(diagnostic.message);
  }
}

class LineParser {
  private offset = 0;
  private depth = 0;

  constructor(private tokens: ExpressionToken[], private end: number, private spans: SpanMap) {}

  parse(): ExpressionNode {
    const result = this.or();
    if (this.peek()) this.fail("此处不应出现该内容；每行需要是一条完整表达式。");
    return result;
  }

  private or(): ExpressionNode {
    const children = [this.and()];
    while (this.take("||")) children.push(this.and());
    return children.length === 1 ? children[0] : this.group("any", children);
  }

  private and(): ExpressionNode {
    const children = [this.compare()];
    while (this.take("&&")) children.push(this.compare());
    return children.length === 1 ? children[0] : this.group("all", children);
  }

  private compare(): ExpressionNode {
    let left = this.unary();
    while (["==", "!=", "===", "!=="].includes(this.peek()?.text ?? "")) {
      const operator = this.tokens[this.offset++].text as "==" | "!=" | "===" | "!==";
      const right = this.unary();
      left = this.mark({ type: "compare", operator, left, right }, this.start(left), this.finish(right));
    }
    return left;
  }

  private unary(): ExpressionNode {
    const token = this.peek();
    if (this.take("!")) {
      const operand = this.nested(() => this.unary());
      return this.mark({ type: "not", operand }, token!.from, this.finish(operand));
    }
    return this.primary();
  }

  private primary(): ExpressionNode {
    const token = this.peek();
    if (!token) this.fail("缺少表达式或参数。");
    this.offset += 1;
    if (["string", "number", "boolean", "null"].includes(token.kind)) {
      const value: ExpressionValue = JSON.parse(token.text);
      if (typeof value === "number" && !Number.isFinite(value)) this.fail("数字必须是有限数值。", token);
      return this.mark({ type: "literal", value }, token.from, token.to);
    }
    if (token.text === "(") {
      const value = this.nested(() => this.or());
      this.expect(")");
      return value;
    }
    if (token.kind === "identifier") {
      if (!functionDefinitions.has(token.text as DredgeFunctionName)) this.fail(`未知函数：${token.text}。`, token);
      this.expect("(");
      const args: ExpressionNode[] = [];
      if (!this.take(")")) {
        do { args.push(this.nested(() => this.or())); } while (this.take(","));
        this.expect(")");
      }
      return this.mark({ type: "call", name: token.text as DredgeFunctionName, args }, token.from, this.tokens[this.offset - 1].to);
    }
    this.fail(token.kind === "invalid" ? "无法识别的字符或字符串；字符串请使用 JSON 双引号转义。" : "此处需要值、函数调用或括号表达式。", token);
  }

  private nested<T>(read: () => T): T {
    this.depth += 1;
    if (this.depth > MAX_DEPTH) this.fail(`表达式嵌套不能超过 ${MAX_DEPTH} 层。`);
    try { return read(); } finally { this.depth -= 1; }
  }

  private group(type: "all" | "any", children: ExpressionNode[]): ExpressionNode {
    return this.mark({ type, children }, this.start(children[0]), this.finish(children[children.length - 1]));
  }

  private start(node: ExpressionNode): number { return this.spans.get(node)?.from ?? 0; }
  private finish(node: ExpressionNode): number { return this.spans.get(node)?.to ?? this.end; }
  private mark<T extends ExpressionNode>(node: T, from: number, to: number): T {
    this.spans.set(node, { from, to });
    return node;
  }
  private peek(): ExpressionToken | undefined { return this.tokens[this.offset]; }
  private take(text: string): boolean {
    if (this.peek()?.text !== text) return false;
    this.offset += 1;
    return true;
  }
  private expect(text: string): void {
    if (!this.take(text)) this.fail(`缺少 ${text}。`);
  }
  private fail(message: string, token: ExpressionToken | undefined = this.peek()): never {
    throw new ParseFailure({ from: token?.from ?? this.end, to: token?.to ?? this.end, message });
  }
}

export function validateDredgeExpression(value: unknown): ExpressionDiagnostic[] {
  return validateExpression(value);
}

type ValueType = "string" | "number" | "boolean" | "null" | "number|null";

function validateExpression(value: unknown, spans?: SpanMap): ExpressionDiagnostic[] {
  const diagnostics: ExpressionDiagnostic[] = [];
  if (value === null) return diagnostics;
  const ancestors = new Set<object>();
  let count = 0;
  let textLength = 0;
  let exhausted = false;
  const issue = (node: unknown, message: string) => {
    const span = isRecord(node) ? spans?.get(node) : undefined;
    diagnostics.push({ from: span?.from ?? 0, to: span?.to ?? 0, message });
  };
  const visit = (node: unknown, depth: number): ValueType | undefined => {
    if (exhausted) return undefined;
    count += 1;
    if (depth > MAX_DEPTH || count > MAX_NODES || textLength > MAX_SOURCE_LENGTH) {
      exhausted = true;
      issue(node, `表达式过大或过深（最多 ${MAX_NODES} 个节点、${MAX_DEPTH} 层）。`);
      return undefined;
    }
    if (!isRecord(node)) { issue(node, "无效的表达式节点。"); return undefined; }
    if (ancestors.has(node)) { issue(node, "表达式不能包含循环引用。"); return undefined; }
    ancestors.add(node);
    try {
      switch (node.type) {
        case "literal": {
          if (node.value === null) return "null";
          if (typeof node.value === "string") {
            textLength += node.value.length;
            if (textLength > MAX_SOURCE_LENGTH) issue(node, `表达式文本不能超过 ${MAX_SOURCE_LENGTH} 个字符。`);
            return "string";
          }
          if (typeof node.value === "boolean") return "boolean";
          if (typeof node.value === "number" && Number.isFinite(node.value)) return "number";
          issue(node, "固定值只能是字符串、有限数字、布尔值或 null。");
          return undefined;
        }
        case "call": {
          const definition = functionDefinitions.get(node.name as DredgeFunctionName);
          if (!definition) { issue(node, `未知函数：${String(node.name)}。`); return undefined; }
          if (!Array.isArray(node.args)) { issue(node, "函数参数必须是数组。"); return undefined; }
          const minimum = definition.parameters.filter((parameter) => !parameter.optional).length;
          if (node.args.length < minimum || node.args.length > definition.parameters.length) {
            issue(node, `${definition.name}() 需要 ${minimum === definition.parameters.length ? minimum : `${minimum} 至 ${definition.parameters.length}`} 个参数。`);
          }
          for (let index = 0; index < node.args.length && !exhausted; index += 1) {
            const arg = node.args[index];
            const type = visit(arg, depth + 1);
            const parameter = definition.parameters[index];
            if (parameter && type && type !== parameter.type) issue(arg, `${definition.name}() 的“${parameter.name}”必须是字符串。`);
            if (parameter?.literal && (!isRecord(arg) || arg.type !== "literal" || typeof arg.value !== "string")) {
              issue(arg, `${definition.name}() 的“${parameter.name}”必须直接填写字符串，不能使用函数或表达式。`);
            }
          }
          if (node.name === "match") {
            const pattern = node.args[1];
            const flags = node.args[2];
            if (isRecord(pattern) && pattern.type === "literal" && typeof pattern.value === "string" &&
              (flags === undefined || (isRecord(flags) && flags.type === "literal" && typeof flags.value === "string"))) {
              const flagText = flags === undefined ? "i" : flags.value as string;
              if (!/^[imsu]*$/.test(flagText) || new Set(flagText).size !== flagText.length) {
                issue(flags ?? node, "正则标志仅支持 i、m、s、u，且不能重复。");
              } else {
                try { new RegExp(pattern.value, flagText); }
                catch (error) { issue(pattern, `正则表达式不正确：${error instanceof Error ? error.message : String(error)}`); }
              }
            }
          }
          return definition.returnType;
        }
        case "compare":
          if (!["==", "!=", "===", "!=="].includes(node.operator as string)) issue(node, "不支持的比较运算符。");
          visit(node.left, depth + 1);
          visit(node.right, depth + 1);
          return "boolean";
        case "all":
        case "any":
          if (!Array.isArray(node.children) || node.children.length === 0) {
            issue(node, "条件组至少需要一个条件；不限条件请使用 null。");
          } else {
            for (const child of node.children) {
              if (exhausted) break;
              const type = visit(child, depth + 1);
              if (type && type !== "boolean") issue(child, "每条条件及逻辑运算的结果必须是布尔值。");
            }
          }
          return "boolean";
        case "not": {
          const type = visit(node.operand, depth + 1);
          if (type && type !== "boolean") issue(node.operand, "取反的操作数必须是布尔值。");
          return "boolean";
        }
        default:
          issue(node, "未知的表达式节点类型。");
          return undefined;
      }
    } finally { ancestors.delete(node); }
  };
  if (!isRecord(value) || value.type !== "any") issue(value, "表达式根节点必须是任一条件组，或使用 null 表示不限条件。");
  else visit(value, 0);
  // Count the actual code representation, including JSON escapes, punctuation,
  // and formatting. A valid visual AST must also fit the code parser's limit.
  // Shape validation finishes first; the unchecked serializer cannot recurse
  // into malformed or cyclic input, and does not call validation again.
  if (diagnostics.length === 0 && serializeValidatedExpression(value as DredgeExpression).length > MAX_SOURCE_LENGTH) {
    issue(value, `格式化后的表达式不能超过 ${MAX_SOURCE_LENGTH} 个字符。`);
  }
  return diagnostics;
}

export function serializeDredgeExpression(expression: DredgeExpression | null): string {
  assertValid(expression);
  return serializeValidatedExpression(expression);
}

function serializeValidatedExpression(expression: DredgeExpression | null): string {
  return expression?.children.map((child) => serializeNode(child)).join("\n") ?? "";
}

function precedence(node: ExpressionNode): number {
  if (node.type === "any") return 1;
  if (node.type === "all") return 2;
  if (node.type === "compare") return 3;
  if (node.type === "not") return 4;
  return 5;
}

function serializeNode(node: ExpressionNode, parentPrecedence = 0, preserveEqual = false): string {
  let text: string;
  switch (node.type) {
    case "literal": text = JSON.stringify(node.value); break;
    case "call": text = `${node.name}(${node.args.map((arg) => serializeNode(arg)).join(", ")})`; break;
    case "compare": text = `${serializeNode(node.left, 3)} ${node.operator} ${serializeNode(node.right, 3, true)}`; break;
    case "not": text = `!${serializeNode(node.operand, 4)}`; break;
    case "all":
    case "any": {
      if (node.children.length === 1) return serializeNode(node.children[0], parentPrecedence, preserveEqual);
      const level = precedence(node);
      text = node.children.map((child) => serializeNode(child, level, true)).join(node.type === "all" ? " && " : " || ");
      break;
    }
  }
  return precedence(node) < parentPrecedence || (preserveEqual && precedence(node) === parentPrecedence) ? `(${text})` : text;
}

export interface ExpressionTrace {
  node: ExpressionNode;
  status: "evaluated" | "skipped";
  value?: ExpressionValue;
  children: ExpressionTrace[];
}

type Evaluator = (item: ActivityItem, trace?: ExpressionTrace) => ExpressionValue;
// Compiled regexes belong to the AST and never have stateful g/y flags. Trace
// objects are created only for explicit local tests, not ordinary matching.
const compiledExpressions = new WeakMap<DredgeExpression, Evaluator>();

function expressionEvaluator(expression: DredgeExpression): Evaluator {
  let evaluate = compiledExpressions.get(expression);
  if (!evaluate) {
    assertValid(expression);
    evaluate = compileNode(expression);
    compiledExpressions.set(expression, evaluate);
  }
  return evaluate;
}

export function evaluateDredgeExpression(expression: DredgeExpression | null, item: ActivityItem): boolean {
  return expression === null || expressionEvaluator(expression)(item) === true;
}

export function evaluateDredgeExpressionWithTrace(expression: DredgeExpression | null, item: ActivityItem): { result: boolean; trace: ExpressionTrace | null } {
  if (expression === null) return { result: true, trace: null };
  const evaluate = expressionEvaluator(expression);
  const trace = createTrace(expression);
  return { result: evaluate(item, trace) === true, trace };
}

function createTrace(node: ExpressionNode): ExpressionTrace {
  const children = node.type === "all" || node.type === "any" ? node.children
    : node.type === "call" ? node.args
      : node.type === "compare" ? [node.left, node.right]
        : node.type === "not" ? [node.operand] : [];
  return { node, status: "skipped", children: children.map(createTrace) };
}

function compileNode(node: ExpressionNode): Evaluator {
  const evaluate = compileNodeValue(node);
  return (item, trace) => {
    const value = evaluate(item, trace);
    if (trace) { trace.status = "evaluated"; trace.value = value; }
    return value;
  };
}

function compileNodeValue(node: ExpressionNode): Evaluator {
  switch (node.type) {
    case "literal": return () => node.value;
    case "all": {
      const conditions = node.children.map(compileNode);
      return (item, trace) => conditions.every((condition, index) => condition(item, trace?.children[index]) === true);
    }
    case "any": {
      const conditions = node.children.map(compileNode);
      return (item, trace) => conditions.some((condition, index) => condition(item, trace?.children[index]) === true);
    }
    case "not": {
      const operand = compileNode(node.operand);
      return (item, trace) => !operand(item, trace?.children[0]);
    }
    case "compare": {
      const left = compileNode(node.left);
      const right = compileNode(node.right);
      const strict = node.operator === "===" || node.operator === "!==";
      const negated = node.operator === "!=" || node.operator === "!==";
      return (item, trace) => {
        const a = left(item, trace?.children[0]);
        const b = right(item, trace?.children[1]);
        const equal = strict ? a === b : scalarLooseEqual(a, b);
        return negated ? !equal : equal;
      };
    }
    case "call": {
      const args = node.args.map(compileNode);
      switch (node.name) {
        case "kind": return (item) => item.kind;
        case "topic": return (item) => typeof item.topicId === "number" && Number.isFinite(item.topicId) ? item.topicId : null;
        case "title": return (item) => item.topicTitle ?? item.title ?? "";
        case "text": return (item) => item.excerpt ?? "";
        case "boost": return (item) => item.kind === "boost" ? item.boostText ?? "" : "";
        case "emoji": return (item) => item.kind === "reaction" ? item.reactionValue ?? "" : "";
        case "allText": return searchableTextForActivity;
        case "contain": return (item, trace) => (args[0](item, trace?.children[0]) as string).toLowerCase().includes((args[1](item, trace?.children[1]) as string).toLowerCase());
        case "match": {
          const pattern = (node.args[1] as Extract<ExpressionNode, { type: "literal" }>).value as string;
          const flags = node.args[2] ? (node.args[2] as Extract<ExpressionNode, { type: "literal" }>).value as string : "i";
          const regex = new RegExp(pattern, flags);
          return (item, trace) => {
            const text = args[0](item, trace?.children[0]) as string;
            // These literal operands are compiled once; expose their values in
            // the explanation without allocating or re-evaluating normal calls.
            if (trace) {
              args[1](item, trace.children[1]);
              if (args[2]) args[2](item, trace.children[2]);
            }
            return regex.test(text);
          };
        }
      }
    }
  }
}

/** A comparison-only key. The stored tree and execution order are untouched. */
export function dredgeExpressionComparisonKey(expression: DredgeExpression | null): string {
  const parsed = parseDredgeExpression(serializeDredgeExpression(expression));
  if (!parsed.ok) throw new Error("打捞规则表达式无效。");
  const canonical = (node: ExpressionNode): unknown[] => {
    switch (node.type) {
      case "literal": return ["literal", node.value];
      case "call": return ["call", node.name, node.args.map(canonical)];
      case "compare": return ["compare", node.operator, canonical(node.left), canonical(node.right)];
      case "not": return ["not", canonical(node.operand)];
      case "all":
      case "any": {
        const children = node.children.map((child) => { const value = canonical(child); return { value, key: JSON.stringify(value) }; });
        children.sort((left, right) => left.key < right.key ? -1 : left.key > right.key ? 1 : 0);
        return [node.type, children.map((child) => child.value)];
      }
    }
  };
  return parsed.expression ? JSON.stringify(canonical(parsed.expression)) : "null";
}

function scalarLooseEqual(left: ExpressionValue, right: ExpressionValue): boolean {
  if (typeof left === typeof right) return left === right;
  // null has no equal value of another supported type (undefined is not in the language).
  if (left === null || right === null) return false;
  if (typeof left === "boolean") return scalarLooseEqual(Number(left), right);
  if (typeof right === "boolean") return scalarLooseEqual(left, Number(right));
  return Number(left) === Number(right);
}

export function searchableTextForActivity(item: ActivityItem): string {
  return [item.title, item.topicTitle, item.excerpt, item.boostText, item.reactionValue, item.username, item.actorUsername, item.actorName, item.targetUsername, item.targetName]
    .filter(Boolean)
    .join(" ");
}

export function legacyPatternsToExpression(patterns: string[], kinds: readonly ActivityRefreshKind[]): DredgeExpression | null {
  if (patterns.length === 0) return null;
  const children: ExpressionNode[] = patterns.map((pattern) => ({
    type: "call", name: "match", args: [
      { type: "call", name: "allText", args: [] },
      { type: "literal", value: pattern },
      { type: "literal", value: "i" }
    ]
  }));
  for (const kind of ["like", "reaction"] as const) {
    if (kinds.includes(kind)) children.push({ type: "compare", operator: "===", left: { type: "call", name: "kind", args: [] }, right: { type: "literal", value: kind } });
  }
  const expression: DredgeExpression = { type: "any", children };
  assertValid(expression);
  return expression;
}

export type DredgeExpressionDescriptionPart =
  | { type: "text"; text: string }
  | { type: "emoji"; text: string; name: string };

export function describeDredgeExpression(expression: DredgeExpression | null): string {
  return describeDredgeExpressionParts(expression).map((part) => part.text).join("");
}

export function describeDredgeExpressionParts(expression: DredgeExpression | null): DredgeExpressionDescriptionPart[] {
  const text = (value: string): DredgeExpressionDescriptionPart[] => [{ type: "text", text: value }];
  if (expression === null) return text("不限表达式条件");
  assertValid(expression);
  const kinds: Record<string, string> = { topic: "话题", reply: "回复", boost: "Boost", reaction: "回应", like: "点赞" };
  const join = (parts: DredgeExpressionDescriptionPart[][], separator: string): DredgeExpressionDescriptionPart[] => parts.flatMap((part, index) => index ? [...text(separator), ...part] : part);
  const isEmoji = (node: ExpressionNode) => node.type === "call" && node.name === "emoji";
  const describeOperand = (node: ExpressionNode, emoji: boolean): DredgeExpressionDescriptionPart[] => emoji && node.type === "literal" && typeof node.value === "string"
    ? [{ type: "emoji", text: JSON.stringify(node.value), name: node.value }]
    : describe(node);
  const describe = (node: ExpressionNode): DredgeExpressionDescriptionPart[] => {
    switch (node.type) {
      case "literal": return text(node.value === null ? "空值" : typeof node.value === "boolean" ? (node.value ? "成立" : "不成立") : JSON.stringify(node.value));
      case "call": {
        const definition = functionDefinitions.get(node.name)!;
        if (node.args.length === 0) return text(definition.label);
        if (node.name === "contain") return [...describe(node.args[0]), ...text("包含"), ...describe(node.args[1])];
        return [...describe(node.args[0]), ...text("匹配正则"), ...describe(node.args[1]), ...text("（标志："), ...(node.args[2] ? describe(node.args[2]) : text('"i"')), ...text("）")];
      }
      case "compare": {
        const operator = { "==": "等于", "!=": "不等于", "===": "严格等于", "!==": "严格不等于" }[node.operator];
        const isKind = node.left.type === "call" && node.left.name === "kind" && node.right.type === "literal" && typeof node.right.value === "string";
        const kind = isKind ? kinds[(node.right as { value: string }).value] : undefined;
        const right = kind ? text(kind) : describeOperand(node.right, isEmoji(node.left));
        return [...describeOperand(node.left, isEmoji(node.right)), ...text(operator), ...right];
      }
      case "not": return [...text("不满足（"), ...describe(node.operand), ...text("）")];
      case "all": return [...text("全部满足（"), ...join(node.children.map(describe), "；"), ...text("）")];
      case "any": return [...text("任一满足（"), ...join(node.children.map(describe), "；"), ...text("）")];
    }
  };
  return join(expression.children.map(describe), "；或者：");
}

function assertValid(expression: DredgeExpression | null): void {
  const diagnostics = validateDredgeExpression(expression);
  if (diagnostics.length) throw new Error(diagnostics[0].message);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
