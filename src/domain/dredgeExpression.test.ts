import { describe, expect, it } from "vitest";
import type { ActivityItem, ActivityRefreshKind } from "../shared/types";
import {
  DREDGE_FUNCTIONS,
  describeDredgeExpression,
  describeDredgeExpressionParts,
  evaluateDredgeExpression,
  evaluateDredgeExpressionWithTrace,
  dredgeExpressionComparisonKey,
  legacyPatternsToExpression,
  parseDredgeExpression,
  searchableTextForActivity,
  serializeDredgeExpression,
  tokenizeDredgeExpression,
  validateDredgeExpression,
  type DredgeExpression,
  type ExpressionNode
} from "./dredgeExpression";

const allKinds: ActivityRefreshKind[] = ["topic", "reply", "boost", "reaction", "like"];
const sample: ActivityItem = { id: "reply-1", username: "alice", kind: "reply", title: "旧标题", topicTitle: "主题标题", topicId: 123456, excerpt: "今天补货，SALE 42", boostText: "推荐", reactionValue: "hugs" };

function parse(source: string): DredgeExpression | null {
  const result = parseDredgeExpression(source);
  if (!result.ok) throw new Error(JSON.stringify(result.diagnostics));
  return result.expression;
}

function matches(source: string, item: ActivityItem = sample): boolean {
  return evaluateDredgeExpression(parse(source), item);
}

describe("dredge expression parser and tokens", () => {
  it("uses shared lossless tokens with exact spans and CRLF support", () => {
    const source = ' topic() === 12 && true\r\ncontain(text(), "补货\\n") || null == false';
    const tokens = tokenizeDredgeExpression(source);
    expect(tokens.map((token) => token.text).join("")).toBe(source);
    for (const token of tokens) expect(source.slice(token.from, token.to)).toBe(token.text);
    expect(tokens.map((token) => token.kind)).toEqual(expect.arrayContaining(["identifier", "number", "string", "boolean", "null", "operator", "punctuation", "whitespace", "newline"]));
    expect(tokens.find((token) => token.kind === "newline")?.text).toBe("\r\n");
  });

  it("keeps an unfinished string in one invalid token for highlighting", () => {
    expect(tokenizeDredgeExpression('"abc\\q"')[0]).toMatchObject({ kind: "invalid", from: 0, to: 7 });
    expect(tokenizeDredgeExpression('"未结束\ntrue').map((token) => token.kind)).toEqual(["invalid", "newline", "boolean"]);
  });

  it("treats empty lines as absent and each complete line as an OR branch", () => {
    expect(parse(" \r\n\t")).toBeNull();
    const expression = parse('topic() == 1\n\n topic() == 123456\n');
    expect(expression?.children).toHaveLength(2);
    expect(evaluateDredgeExpression(expression, sample)).toBe(true);
    expect(serializeDredgeExpression(expression)).toBe('topic() == 1\ntopic() == 123456');
  });

  it.each([
    ["true || false && false", true],
    ["(true || false) && false", false],
    ["!false == true && true", true],
    ["!(false || true)", false],
    ["!(!true && false)", true],
    ["1 == 1 == true", true],
    ["1 == (1 == true)", true]
  ])("implements JS precedence for %s", (source, expected) => {
    expect(matches(source)).toBe(expected);
  });

  it("preserves root lines, operator choices, and nested groups on roundtrip", () => {
    const source = 'true && (false && true)\n(true || false) || (false || true)\n!(topic() !== 123456 || kind() != "reply")\ntrue === (false == false)';
    const expression = parse(source);
    expect(parse(serializeDredgeExpression(expression))).toEqual(expression);
    expect(expression?.children[0]).toMatchObject({ type: "all", children: [{ type: "literal" }, { type: "all" }] });
  });

  it("accepts signed, decimal, and exponent numbers and JSON string escapes", () => {
    expect(matches('-1.25e2 == -125 && 1E+2 === 100')).toBe(true);
    expect(matches('contain("a\\nb\\t\\\"c\\\"", "\\\"c\\\"")')).toBe(true);
    expect(parseDredgeExpression('match(text(), "\\d+")').ok).toBe(false);
  });

  it.each([
    'topic() = 1', 'topic() > 1', 'topic(1) == 1', 'topic', 'unknown()', 'source() == "boosts"',
    'has(text(), "a")', 'text().includes("a")', 'globalThis', '"unterminated', '"\\d" == "x"',
    '(true', 'true)', 'true false', 'true &&\nfalse', 'contain(text(),)', 'contain(, "a")',
    'true; false', 'true // comment', '1e999 == 1', '01 == 1', '[true]', '{"value":true}', 'undefined == null'
  ])("rejects syntax or unauthorized language: %s", (source) => {
    const result = parseDredgeExpression(source);
    expect(result.ok).toBe(false);
    expect(result.diagnostics.length).toBeGreaterThan(0);
  });

  it("diagnoses independent invalid lines with their document positions", () => {
    const source = 'true\nunknown()\ncontain(text(), 123)';
    const syntax = parseDredgeExpression(source);
    expect(syntax.diagnostics[0]).toMatchObject({ from: 5, to: 12 });
    const typed = parseDredgeExpression('true\ncontain(text(), 123)');
    expect(typed.diagnostics[0]).toMatchObject({ from: 21, to: 24 });
  });

  it("rejects deep or oversized input without a stack overflow", () => {
    expect(parseDredgeExpression("!".repeat(10000) + "true").ok).toBe(false);
    expect(parseDredgeExpression("(".repeat(10000) + "true" + ")".repeat(10000)).ok).toBe(false);
    expect(parseDredgeExpression("true || ".repeat(2200) + "true").ok).toBe(false);
    expect(parseDredgeExpression(" ".repeat(32769)).ok).toBe(false);
  });
});

describe("typed expression evaluation", () => {
  it.each([
    ['123 == "123"', true], ['123 === "123"', false], ['123 != "123"', false], ['123 !== "123"', true],
    ['false == 0', true], ['true == 1', true], ['false === 0', false], ['"" == 0', true], ['" " == false', true],
    ['"0x10" == 16', true], ['"not-a-number" == 0', false], ['"01" == "1"', false],
    ['null == 0', false], ['null == false', false], ['null == ""', false], ['null === null', true],
    ['null != null', false], ['null !== false', true], ['-0 == 0', true]
  ])("uses scalar JS comparison semantics for %s", (source, expected) => {
    expect(matches(source)).toBe(expected);
  });

  it("supports the requested reply, boost, and reaction recipes", () => {
    expect(matches('kind() == "reply" && topic() == 123456 && match(text(), "补货|上架")')).toBe(true);
    expect(matches('kind() == "reply" && topic() == 999 && match(text(), "补货|上架")')).toBe(false);
    expect(matches('kind() == "boost" && contain(boost(), "推荐") && !contain(text(), "推广")', { ...sample, kind: "boost" })).toBe(true);
    expect(matches('kind() == "reaction" && emoji() == "hugs"', { ...sample, kind: "reaction" })).toBe(true);
  });

  it("keeps related post text, boost note, and title separate", () => {
    const item = { ...sample, kind: "boost" as const, excerpt: "原帖正文", boostText: "我的附言", topicTitle: "实际主题标题" };
    expect(matches('text() == "原帖正文" && boost() == "我的附言" && title() == "实际主题标题"', item)).toBe(true);
    expect(matches('contain(text(), "附言") || contain(boost(), "原帖")', item)).toBe(false);
    expect(matches('title() == "旧标题"', { ...sample, topicTitle: undefined })).toBe(true);
  });

  it.each(allKinds)("uses the associated post excerpt for %s", (kind) => {
    expect(matches('text() == "今天补货，SALE 42"', { ...sample, kind })).toBe(true);
  });

  it.each(allKinds)("guards kind-specific getters for %s", (kind) => {
    const item = { ...sample, kind };
    expect(matches('boost() == "推荐"', item)).toBe(kind === "boost");
    expect(matches('emoji() == "hugs"', item)).toBe(kind === "reaction");
  });

  it("returns empty strings or null for absent data and follows ordinary NOT semantics", () => {
    const empty: ActivityItem = { id: "empty", username: "alice", title: "", kind: "reply" };
    expect(matches('topic() == null && text() == "" && boost() == "" && emoji() == ""', empty)).toBe(true);
    expect(matches('!contain(boost(), "广告")', empty)).toBe(true);
    expect(matches('kind() == "boost" && !contain(boost(), "广告")', empty)).toBe(false);
    expect(matches('contain(text(), "")', empty)).toBe(true);
    expect(matches('match(text(), "^$")', empty)).toBe(true);
  });

  it("short-circuits logical operations and root OR branches", () => {
    const item = { ...sample, get excerpt(): string { throw new Error("must not read text"); } };
    expect(matches('false && contain(text(), "x")', item)).toBe(false);
    expect(matches('true || contain(text(), "x")', item)).toBe(true);
    expect(matches('true\ncontain(text(), "x")', item)).toBe(true);
  });

  it("matches literal text case-insensitively and never treats it as regex", () => {
    expect(matches('contain(text(), "sale")')).toBe(true);
    expect(matches('contain(text(), "SALE|42")')).toBe(false);
    expect(matches('contain(title(), text())', { ...sample, topicTitle: "today Sale", excerpt: "SALE" })).toBe(true);
  });

  it("prevalidates regex and supports explicit or default flags", () => {
    expect(matches('match(text(), "sale")')).toBe(true);
    expect(matches('match(text(), "sale", "")')).toBe(false);
    expect(matches('match(text(), "\\\\d+")')).toBe(true);
    expect(matches('match("a\\nb", "^b$", "m")')).toBe(true);
    expect(matches('match("a\\nb", "a.b", "s")')).toBe(true);
    expect(matches('match("😀", "^.$", "u")')).toBe(true);
    const expression = parse('match(text(), "SALE", "i")');
    for (let index = 0; index < 3; index += 1) expect(evaluateDredgeExpression(expression, sample)).toBe(true);
  });

  it.each([
    'text()', 'topic()', '"true"', '1', 'null', 'true && "x"', 'false || 1', '!topic()',
    'contain(topic(), "1")', 'contain(text(), true)', 'contain(text())', 'contain(text(), "a", "b")',
    'match(text(), text())', 'match(text(), "a", text())', 'match(text(), "[")',
    'match(text(), "a", "g")', 'match(text(), "a", "y")', 'match(text(), "a", "ii")',
    'contain(text(), contain(text(), "a"))'
  ])("rejects invalid types, arity, or regular expressions: %s", (source) => {
    expect(parseDredgeExpression(source).ok).toBe(false);
  });

  it("accepts an unknown emoji name without a directory lookup", () => {
    expect(matches('emoji() == "future_custom_emoji"', { ...sample, kind: "reaction", reactionValue: "future_custom_emoji" })).toBe(true);
  });
});

describe("AST validation and serialization", () => {
  it("validates every supported node and rejects unsupported data", () => {
    expect(validateDredgeExpression(null)).toEqual([]);
    for (const value of [undefined, [], true, {}, { type: "any", children: [] }, { type: "all", children: [{ type: "literal", value: true }] }]) {
      expect(validateDredgeExpression(value).length).toBeGreaterThan(0);
    }
    for (const value of [NaN, Infinity, {}, [], undefined]) {
      expect(validateDredgeExpression({ type: "any", children: [{ type: "literal", value }] }).length).toBeGreaterThan(0);
    }
    expect(validateDredgeExpression({ type: "any", children: [{ type: "call", name: "constructor", args: [] }] }).length).toBeGreaterThan(0);
    expect(validateDredgeExpression({ type: "any", children: [{ type: "call", name: "kind", args: null }] }).length).toBeGreaterThan(0);
    expect(validateDredgeExpression({ type: "any", children: [{ type: "compare", operator: ">", left: { type: "literal", value: 1 } }] }).length).toBeGreaterThan(0);
  });

  it("rejects cycles and very deep ASTs", () => {
    const cyclic: DredgeExpression = { type: "any", children: [] };
    cyclic.children.push(cyclic);
    expect(validateDredgeExpression(cyclic).some((issue) => issue.message.includes("循环"))).toBe(true);
    let node: ExpressionNode = { type: "literal", value: true };
    for (let index = 0; index < 10000; index += 1) node = { type: "not", operand: node };
    expect(validateDredgeExpression({ type: "any", children: [node] }).length).toBeGreaterThan(0);
  });

  it("rejects a visual AST whose escaped code exceeds the parser length limit", () => {
    const expression: DredgeExpression = { type: "any", children: [{ type: "call", name: "contain", args: [
      { type: "call", name: "text", args: [] }, { type: "literal", value: "\\".repeat(17000) }
    ] }] };
    expect(validateDredgeExpression(expression).some((issue) => issue.message.includes("32768"))).toBe(true);
    expect(() => serializeDredgeExpression(expression)).toThrow("32768");
  });

  it.each(["a", "\\", '"', "\n", "\u0000"])("roundtrips the exact code length boundary with escaped character %j", (character) => {
    const overhead = 'contain(text(), "")'.length;
    const escapedWidth = JSON.stringify(character).length - 2;
    const repetitions = Math.floor((32768 - overhead) / escapedWidth);
    const padding = (32768 - overhead) % escapedWidth;
    const literal: ExpressionNode = { type: "literal", value: character.repeat(repetitions) + "x".repeat(padding) };
    const expression: DredgeExpression = { type: "any", children: [{ type: "call", name: "contain", args: [{ type: "call", name: "text", args: [] }, literal] }] };
    expect(validateDredgeExpression(expression)).toEqual([]);
    const source = serializeDredgeExpression(expression);
    expect(source.length).toBe(32768);
    expect(parse(source)).toEqual(expression);
    literal.value += "x";
    expect(validateDredgeExpression(expression).length).toBeGreaterThan(0);
    expect(() => serializeDredgeExpression(expression)).toThrow("32768");
  });

  it("rejects compact code whose canonical formatting exceeds the same limit", () => {
    const source = `contain(text(),"${"a".repeat(32750)}")`;
    expect(source.length).toBe(32768);
    const result = parseDredgeExpression(source);
    expect(result.ok).toBe(false);
    expect(result.diagnostics[0].message).toContain("格式化");
  });

  it("keeps the AST node limit consistent through root lines and inline groups", () => {
    for (const grouped of [false, true]) {
      const children = Array.from({ length: grouped ? 2046 : 2047 }, (): ExpressionNode => ({ type: "literal", value: true }));
      const expression: DredgeExpression = { type: "any", children: grouped ? [{ type: "all", children }] : children };
      expect(validateDredgeExpression(expression)).toEqual([]);
      expect(parse(serializeDredgeExpression(expression))).toEqual(expression);
      children.push({ type: "literal", value: true });
      expect(validateDredgeExpression(expression).length).toBeGreaterThan(0);
    }
  });

  it("keeps the exact AST depth limit consistent for unary and grouped conditions", () => {
    for (const grouped of [false, true]) {
      let node: ExpressionNode = { type: "literal", value: true };
      if (grouped) {
        node = { type: "not", operand: node };
        for (let index = 0; index < 31; index += 1) {
          node = { type: "not", operand: { type: "all", children: [node, { type: "literal", value: false }] } };
        }
      } else {
        for (let index = 0; index < 63; index += 1) node = { type: "not", operand: node };
      }
      const expression: DredgeExpression = { type: "any", children: [node] };
      expect(validateDredgeExpression(expression)).toEqual([]);
      expect(parse(serializeDredgeExpression(expression))).toEqual(expression);
      expression.children[0] = { type: "not", operand: node };
      expect(validateDredgeExpression(expression).length).toBeGreaterThan(0);
    }
  });

  it("normalizes redundant single-child group wrappers without changing root lines", () => {
    const expression: DredgeExpression = { type: "any", children: [{ type: "all", children: [{ type: "literal", value: true }] }, { type: "any", children: [{ type: "literal", value: false }] }] };
    expect(serializeDredgeExpression(expression)).toBe("true\nfalse");
    expect(parse(serializeDredgeExpression(expression))?.children).toHaveLength(2);
  });

  it("serializes legal scalar operands, nested calls, and comparisons losslessly", () => {
    const sources = ['contain(text(), title())', 'contain("\\\"quoted\\\"\\n", "\\n")', 'true === (false == false)', '(true == false) != true', 'contain(text(), "x") === !false', 'null !== topic()', 'true == contain("x", "X")'];
    for (const source of sources) {
      const expression = parse(source);
      expect(parse(serializeDredgeExpression(expression))).toEqual(expression);
      expect(evaluateDredgeExpression(parse(serializeDredgeExpression(expression)), sample)).toBe(evaluateDredgeExpression(expression, sample));
    }
  });

  it("offers a common Chinese registry and semantic preview", () => {
    expect(DREDGE_FUNCTIONS.map((definition) => definition.name)).toEqual(["kind", "topic", "title", "text", "boost", "emoji", "allText", "contain", "match"]);
    expect(DREDGE_FUNCTIONS.find((definition) => definition.name === "match")?.parameters.slice(1).every((parameter) => parameter.literal)).toBe(true);
    expect(describeDredgeExpression(parse('kind() == "reply" && !contain(text(), "广告")'))).toContain("动态类型等于回复");
    expect(describeDredgeExpression(parse('kind() == "reply" && !contain(text(), "广告")'))).toContain("不满足");
    expect(describeDredgeExpression(null)).toBe("不限表达式条件");
  });

  it.each(["==", "!=", "===", "!=="])("marks only the literal directly compared with emoji() using %s", (operator) => {
    for (const source of [`emoji() ${operator} "hugs"`, `"hugs" ${operator} emoji()`]) {
      const expression = parse(source);
      const before = structuredClone(expression);
      const parts = describeDredgeExpressionParts(expression);
      expect(parts.filter((part) => part.type === "emoji")).toEqual([{ type: "emoji", name: "hugs", text: '"hugs"' }]);
      expect(parts.map((part) => part.text).join("")).toBe(describeDredgeExpression(expression));
      expect(expression).toEqual(before);
    }
  });

  it("retains the existing wording, order, escaped strings and group boundaries in rich descriptions", () => {
    const expression = parse('!(emoji() == "hugs" || "笑脸_+1" !== emoji())\nkind() === "reaction" && contain(text(), "hugs")\nemoji() != "a\\\"b"');
    expect(describeDredgeExpression(expression)).toBe('不满足（任一满足（回应表情等于"hugs"；"笑脸_+1"严格不等于回应表情））；或者：全部满足（动态类型严格等于回应；帖子摘要包含"hugs"）；或者：回应表情不等于"a\\\"b"');
    expect(describeDredgeExpressionParts(expression).filter((part) => part.type === "emoji").map((part) => part.name)).toEqual(["hugs", "笑脸_+1", 'a"b']);
    expect(describeDredgeExpressionParts(null)).toEqual([{ type: "text", text: "不限表达式条件" }]);
  });

  it("does not mark containment, regex patterns, plain literals or computed operands as emoji names", () => {
    const expression = parse('contain(emoji(), "hugs")\nmatch(emoji(), "hugs", "i")\ntext() == "hugs"\n"hugs" == "hugs"\nemoji() == title()\n(emoji() == text()) == true\nemoji() == null');
    const parts = describeDredgeExpressionParts(expression);
    expect(parts.every((part) => part.type === "text")).toBe(true);
    expect(parts.map((part) => part.text).join("")).toBe('回应表情包含"hugs"；或者：回应表情匹配正则"hugs"（标志："i"）；或者：帖子摘要等于"hugs"；或者："hugs"等于"hugs"；或者：回应表情等于主题标题；或者：回应表情等于帖子摘要等于成立；或者：回应表情等于空值');
  });
});

describe("legacy matching compatibility", () => {
  it("preserves the exact old searchable text field order including historical names", () => {
    const item = { ...sample, actorUsername: "actor", actorName: "旧名", targetUsername: "target", targetName: "昵称" };
    expect(searchableTextForActivity(item)).toBe("旧标题 主题标题 今天补货，SALE 42 推荐 hugs alice actor 旧名 target 昵称");
    expect(searchableTextForActivity({ id: "x", kind: "reply", title: "", username: "a" })).toBe("a");
  });

  it.each(allKinds)("preserves old regexp and bypass semantics for %s", (kind) => {
    for (const mode of ["allow", "block"] as const) {
      for (const patterns of [[], ["sale"], ["absent"], ["absent", "补货"], ["\\d+"], ["旧名"]]) {
        for (const kinds of [allKinds, [kind]]) {
          const item = { ...sample, kind, actorName: "旧名" };
          const legacy = patterns.length === 0 || kind === "like" || kind === "reaction" || patterns.some((pattern) => new RegExp(pattern, "i").test(searchableTextForActivity(item)));
          const migrated = legacyPatternsToExpression(patterns, kinds);
          expect(evaluateDredgeExpression(migrated, item), `${mode} ${kind} ${patterns}`).toBe(legacy);
          expect(parse(serializeDredgeExpression(migrated))).toEqual(migrated);
        }
      }
    }
  });

  it("only includes bypass branches for selected legacy kinds", () => {
    expect(serializeDredgeExpression(legacyPatternsToExpression(["sale"], ["reply"]))).toBe('match(allText(), "sale", "i")');
    expect(serializeDredgeExpression(legacyPatternsToExpression(["sale"], ["like"]))).toContain('kind() === "like"');
    expect(serializeDredgeExpression(legacyPatternsToExpression(["sale"], ["like"]))).not.toContain('kind() === "reaction"');
  });

  it("does not apply old kind bypasses to newly authored expressions", () => {
    for (const kind of ["like", "reaction"] as const) {
      expect(matches('topic() == 999', { ...sample, kind })).toBe(false);
      expect(matches('match(text(), "absent")', { ...sample, kind })).toBe(false);
    }
  });
});


describe("expression explanation and comparison keys", () => {
  it("reports typed operands and skips unvisited branches with the same result as ordinary evaluation", () => {
    const expression = parse('topic() == "123456" || match(text(), "never")\nfalse');
    const result = evaluateDredgeExpressionWithTrace(expression, sample);
    expect(result.result).toBe(evaluateDredgeExpression(expression, sample));
    expect(result.trace?.children[0].children[0].children.map((entry) => entry.value)).toEqual([123456, "123456"]);
    expect(result.trace?.children[0].children[1].status).toBe("skipped");
    expect(result.trace?.children[0].children[1].children.every((entry) => entry.status === "skipped")).toBe(true);
    expect(result.trace?.children[1].status).toBe("skipped");
    expect(evaluateDredgeExpressionWithTrace(null, sample)).toEqual({ result: true, trace: null });
  });

  it.each(['!(topic() !== 123456 || false)', 'match(text(), "sale") && contain(title(), "主题")', '1 == true', '1 === true'])('traces the shared evaluator for %s', (source) => {
    const expression = parse(source);
    expect(evaluateDredgeExpressionWithTrace(expression, sample).result).toBe(evaluateDredgeExpression(expression, sample));
  });

  it("keeps comparison keys bounded for deeply nested legal expressions", () => {
    const expression = parse("!".repeat(50) + "true");
    expect(dredgeExpressionComparisonKey(expression).length).toBeLessThan(1000);
  });

  it("ignores sibling order only, preserving grouping, multiplicity, operators, value types and operand order", () => {
    const key = (source: string) => dredgeExpressionComparisonKey(parse(source));
    expect(key('topic() == 1 && (true || false)\nkind() === "reply"')).toBe(key('kind() === "reply"\n(false || true) && topic() == 1'));
    for (const source of ['topic() === 1 && (true || false)', 'topic() == "1" && (true || false)', '1 == topic() && (true || false)', 'topic() == 1 && true || false', 'topic() == 1 && (true || false || false)']) {
      expect(key(source)).not.toBe(key('topic() == 1 && (true || false)'));
    }
  });
});
