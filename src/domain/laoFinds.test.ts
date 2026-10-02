import { describe, expect, it, vi } from "vitest";
import { defaultAppState } from "./defaultState";
import { parseDredgeExpression } from "./dredgeExpression";
import {
  archiveLaoFindsItem,
  evaluateDredgeRuleConditions,
  dredgeRuleMatches,
  clearLaoFindsItems,
  collectLaoFindsItems,
  deleteLaoFindsItem,
  markLaoFindsItemRead,
  normalizeDredgeRule,
  normalizeDredgeRules,
  removeDredgeRule,
  upsertDredgeRule
} from "./laoFinds";
import type { ActivityItem, AppState, DredgeRule, LegacyDredgeRule } from "../shared/types";

describe("lao finds collection", () => {
  it("collects nothing when there are no rules", () => {
    const result = collectLaoFindsItems(defaultAppState, [activity({ id: "a1", title: "AI 工具" })], "2026-06-30T00:00:00.000Z");

    expect(result.collectedCount).toBe(0);
    expect(result.state.laoFindsItems).toEqual({});
  });

  it("collects nothing when there is no enabled allow rule", () => {
    const state = withRules([rule({ id: "block-ai", mode: "block", patterns: ["AI"] })], "2026-06-29T00:00:00.000Z");

    const result = collectLaoFindsItems(state, [activity({ id: "a1", title: "AI 工具" })], "2026-06-30T00:00:00.000Z");

    expect(result.collectedCount).toBe(0);
    expect(result.state.laoFindsItems).toEqual({});
  });

  it("matches enabled allow rules by user, kind, and regex pattern", () => {
    const state = withRules([rule({ id: "rule-ai", usernames: ["Neo"], kinds: ["topic"], patterns: ["AI|LLM"] })], "2026-06-29T00:00:00.000Z");

    const result = collectLaoFindsItems(
      state,
      [
        activity({ id: "hit", username: "neo", kind: "topic", title: "一个 ai 工具" }),
        activity({ id: "wrong-user", username: "ada", kind: "topic", title: "一个 AI 工具" }),
        activity({ id: "wrong-kind", username: "neo", kind: "reply", title: "一个 AI 工具" }),
        activity({ id: "wrong-pattern", username: "neo", kind: "topic", title: "闲聊" })
      ],
      "2026-06-30T00:00:00.000Z"
    );

    expect(Object.keys(result.state.laoFindsItems)).toEqual(["hit"]);
    expect(result.state.laoFindsItems.hit).toMatchObject({ matchedRuleIds: ["rule-ai"], collectedAt: "2026-06-30T00:00:00.000Z" });
  });

  it("keeps historical activity names searchable for rule matching", () => {
    const state = withRules([rule({ id: "rule-old-name", usernames: ["neo"], kinds: ["topic"], patterns: ["旧名字"] })], "2026-06-29T00:00:00.000Z");

    const result = collectLaoFindsItems(
      state,
      [activity({ id: "old-name-hit", username: "neo", actorUsername: "neo", actorName: "旧名字", title: "普通标题" })],
      "2026-06-30T00:00:00.000Z"
    );

    expect(Object.keys(result.state.laoFindsItems)).toEqual(["old-name-hit"]);
    expect(result.state.laoFindsItems["old-name-hit"].matchedRuleIds).toEqual(["rule-old-name"]);
  });

  it("applies patterns only to topic, reply, and boost rule matches", () => {
    const state = withRules([rule({ id: "rule-ai", patterns: ["AI"] })], "2026-06-29T00:00:00.000Z");

    const result = collectLaoFindsItems(
      state,
      [
        activity({ id: "topic-hit", kind: "topic", title: "AI 工具" }),
        activity({ id: "topic-miss", kind: "topic", title: "闲聊" }),
        activity({ id: "boost-hit", kind: "boost", title: "转发", boostText: "AI 观点" }),
        activity({ id: "reply-miss", kind: "reply", title: "普通回复" }),
        activity({ id: "reaction-hit", kind: "reaction", title: "普通回应" }),
        activity({ id: "like-hit", kind: "like", title: "普通点赞" })
      ],
      "2026-06-30T00:00:00.000Z"
    );

    expect(Object.keys(result.state.laoFindsItems)).toEqual(["topic-hit", "boost-hit", "reaction-hit", "like-hit"]);
    expect(result.state.laoFindsItems["reaction-hit"].matchedRuleIds).toEqual(["rule-ai"]);
    expect(result.state.laoFindsItems["like-hit"].matchedRuleIds).toEqual(["rule-ai"]);
  });

  it("uses new reaction and like pattern semantics for existing stored rules", () => {
    const state = withRules(
      [
        rule({ id: "old-reaction", kinds: ["reaction"], patterns: ["AI"] }),
        rule({ id: "old-like", kinds: ["like"], patterns: ["AI"] })
      ],
      "2026-06-29T00:00:00.000Z"
    );

    const result = collectLaoFindsItems(
      state,
      [activity({ id: "reaction", kind: "reaction", title: "普通回应" }), activity({ id: "like", kind: "like", title: "普通点赞" })],
      "2026-06-30T00:00:00.000Z"
    );

    expect(result.state.laoFindsItems.reaction.matchedRuleIds).toEqual(["old-reaction"]);
    expect(result.state.laoFindsItems.like.matchedRuleIds).toEqual(["old-like"]);
  });

  it("lets a block rule globally veto an allow match", () => {
    const state = withRules(
      [
        rule({ id: "allow-ai", mode: "allow", patterns: ["AI"] }),
        rule({ id: "block-spam", mode: "block", patterns: ["spam"] })
      ],
      "2026-06-29T00:00:00.000Z"
    );

    const result = collectLaoFindsItems(state, [activity({ id: "blocked", title: "AI spam" })]);

    expect(result.collectedCount).toBe(0);
    expect(result.state.laoFindsItems).toEqual({});
  });

  it("does not let unrelated block rules prevent allow matches", () => {
    const state = withRules(
      [
        rule({ id: "allow-ai", mode: "allow", patterns: ["AI"] }),
        rule({ id: "block-spam", mode: "block", patterns: ["spam"] })
      ],
      "2026-06-29T00:00:00.000Z"
    );

    const result = collectLaoFindsItems(state, [activity({ id: "hit", title: "AI 工具" })]);

    expect(result.collectedCount).toBe(1);
    expect(result.state.laoFindsItems.hit.matchedRuleIds).toEqual(["allow-ai"]);
  });

  it("treats empty patterns as match-all inside selected user and kind scope", () => {
    const allowState = withRules([rule({ id: "allow-all-neo", mode: "allow", usernames: ["neo"], kinds: ["boost"], patterns: [] })], "2026-06-29T00:00:00.000Z");
    const allowed = collectLaoFindsItems(allowState, [activity({ id: "boost-1", username: "neo", kind: "boost", title: "Boost" })]);

    const blockState = withRules(
      [
        rule({ id: "allow-all", mode: "allow", patterns: [] }),
        rule({ id: "block-all-neo", mode: "block", usernames: ["neo"], kinds: ["boost"], patterns: [] })
      ],
      "2026-06-29T00:00:00.000Z"
    );
    const blocked = collectLaoFindsItems(blockState, [activity({ id: "boost-2", username: "neo", kind: "boost", title: "Boost" })]);

    expect(allowed.collectedCount).toBe(1);
    expect(allowed.state.laoFindsItems["boost-1"].matchedRuleIds).toEqual(["allow-all-neo"]);
    expect(blocked.collectedCount).toBe(0);
    expect(blocked.state.laoFindsItems).toEqual({});
  });

  it("ignores disabled rules", () => {
    const state = withRules([rule({ id: "disabled", enabled: false, patterns: ["AI"] })], "2026-06-29T00:00:00.000Z");

    const result = collectLaoFindsItems(state, [activity({ id: "a1", title: "AI" })]);

    expect(result.state.laoFindsItems).toEqual({});
  });

  it("deduplicates repeated refreshes and preserves read/archive flags", () => {
    const state = withRules([rule({ id: "rule-ai", patterns: ["AI"] })], "2026-06-29T00:00:00.000Z");
    const first = collectLaoFindsItems(state, [activity({ id: "a1", title: "AI", excerpt: "old" })], "2026-06-30T00:00:00.000Z").state;
    const marked = archiveLaoFindsItem(markLaoFindsItemRead(first, "a1", true), "a1", true);

    const second = collectLaoFindsItems(marked, [activity({ id: "a1", title: "AI", excerpt: "new" })], "2026-06-30T01:00:00.000Z");

    expect(second.collectedCount).toBe(0);
    expect(second.state.laoFindsItems.a1.collectedAt).toBe("2026-06-30T00:00:00.000Z");
    expect(second.state.laoFindsItems.a1.activity.excerpt).toBe("new");
    expect(second.state.laoFindsItems.a1.readAt).toBeTruthy();
    expect(second.state.laoFindsItems.a1.archivedAt).toBeTruthy();
  });

  it("deletes a lao finds item locally without creating tombstones", () => {
    const state = withRules([rule({ id: "rule-ai", patterns: ["AI"] })], "2026-06-29T00:00:00.000Z");
    const collected = collectLaoFindsItems(state, [activity({ id: "a1", title: "AI" }), activity({ id: "a2", title: "AI 2" })]).state;

    const deleted = deleteLaoFindsItem(collected, "a1");
    const unchanged = deleteLaoFindsItem(deleted, "missing");

    expect(Object.keys(deleted.laoFindsItems)).toEqual(["a2"]);
    expect(deleted.laoFindsItems.a1).toBeUndefined();
    expect(unchanged).toBe(deleted);
    expect(deleted.laoFindsStartedAt).toBe(collected.laoFindsStartedAt);
  });

  it("clears all lao finds items without changing the dredge start point", () => {
    const state = withRules([rule({ id: "rule-ai", patterns: ["AI"] })], "2026-06-29T00:00:00.000Z");
    const collected = collectLaoFindsItems(state, [activity({ id: "a1", title: "AI" }), activity({ id: "a2", title: "AI 2" })]).state;

    const cleared = clearLaoFindsItems(collected);
    const unchanged = clearLaoFindsItems(cleared);

    expect(cleared.laoFindsItems).toEqual({});
    expect(cleared.laoFindsStartedAt).toBe(collected.laoFindsStartedAt);
    expect(unchanged).toBe(cleared);
  });

  it("merges allow rule matches and removes deleted rule ids from existing items", () => {
    const state = withRules([rule({ id: "rule-ai", patterns: ["AI"] }), rule({ id: "rule-llm", patterns: ["LLM"] })], "2026-06-29T00:00:00.000Z");
    const collected = collectLaoFindsItems(state, [activity({ id: "a1", title: "AI LLM" })]).state;

    expect(collected.laoFindsItems.a1.matchedRuleIds).toEqual(["rule-ai", "rule-llm"]);

    const removed = removeDredgeRule(collected, "rule-ai");
    expect(removed.laoFindsItems.a1.matchedRuleIds).toEqual(["rule-llm"]);
    expect(removed.laoFindsStartedAt).toBeTruthy();
  });

  it("upserts current rules with normalized usernames, kinds, and patterns", () => {
    const state = upsertDredgeRule(defaultAppState, {
      schemaVersion: 2,
      id: "rule-1",
      name: "  AI  ",
      mode: "allow",
      usernames: ["@Neo", "neo"],
      kinds: ["reply", "topic"],
      patterns: [" AI  工具 ", "AI  工具"]
    });

    expect(state.dredgeRules[0]).toMatchObject({
      schemaVersion: 4,
      id: "rule-1",
      name: "AI",
      mode: "allow",
      usernames: ["neo"]
    });
    expect(caseKinds(state.dredgeRules[0])).toEqual(["topic", "reply"]);
    expect(state.dredgeRules[0].cases.map((ruleCase) => ruleCase.expression)).toEqual(rule({ kinds: ["topic", "reply"], patterns: ["AI  工具"] }).cases.map((ruleCase) => ruleCase.expression));
  });

  it("uses a random uppercase default name when a current rule name is blank", () => {
    const random = vi.spyOn(Math, "random")
      .mockReturnValueOnce(0)
      .mockReturnValueOnce(1 / 26)
      .mockReturnValueOnce(2 / 26);

    const state = upsertDredgeRule(defaultAppState, {
      schemaVersion: 2,
      id: "rule-blank-name",
      name: "   ",
      mode: "allow",
      usernames: "all",
      kinds: ["topic"],
      patterns: []
    });

    expect(state.dredgeRules[0].name).toBe("打捞规则ABC");
    random.mockRestore();
  });

  it("preserves current all-except-like rule scopes", () => {
    const state = upsertDredgeRule(defaultAppState, {
      schemaVersion: 2,
      id: "rule-no-like",
      mode: "allow",
      kinds: ["topic", "reply", "boost", "reaction"],
      patterns: []
    });

    expect(caseKinds(state.dredgeRules[0])).toEqual(["topic", "reply", "boost", "reaction"]);
  });

  it("rejects unsupported and invalid rules without silently dropping them", () => {
    expect(() => normalizeDredgeRules([
      { id: "legacy", name: "Legacy", enabled: true, usernames: "all", kinds: ["topic"], keywords: ["AI"] }
    ])).toThrow("版本不支持");
    expect(() => normalizeDredgeRules([
      { schemaVersion: 2, id: "invalid", name: "Invalid", enabled: true, mode: "allow", usernames: "all", kinds: ["topic"], patterns: ["["] },
      rule({ id: "valid", patterns: ["AI"] })
    ])).toThrow("正则表达式无效");
  });

  it("does not retroactively collect cached activity when a rule is edited", () => {
    const cachedActivityState: AppState = {
      ...defaultAppState,
      activity: {
        neo: {
          username: "neo",
          refreshedAt: "2026-06-30T00:00:00.000Z",
          items: [activity({ id: "cached-ai", username: "neo", title: "AI 工具" })]
        }
      }
    };

    const next = upsertDredgeRule(cachedActivityState, { schemaVersion: 2, id: "rule-ai", mode: "allow", patterns: ["AI"] });

    expect(next.dredgeRules).toHaveLength(1);
    expect(next.laoFindsItems).toEqual({});
    expect(next.laoFindsStartedAt).toBeTruthy();
  });

  it("resets the rule-set start point on semantic rule changes but not name-only edits", () => {
    const base: AppState = {
      ...defaultAppState,
      laoFindsStartedAt: "2026-06-29T00:00:00.000Z",
      dredgeRules: [rule({ id: "rule-ai", name: "AI", patterns: ["ai"] })]
    };

    const renamed = upsertDredgeRule(base, { id: "rule-ai", name: "AI 规则" });
    const retargeted = upsertDredgeRule(base, { id: "rule-ai", patterns: ["llm"] });
    const remoded = upsertDredgeRule(base, { id: "rule-ai", mode: "block" });
    const toggled = upsertDredgeRule(base, { id: "rule-ai", enabled: false });

    expect(renamed.laoFindsStartedAt).toBe("2026-06-29T00:00:00.000Z");
    expect(retargeted.laoFindsStartedAt).not.toBe("2026-06-29T00:00:00.000Z");
    expect(remoded.laoFindsStartedAt).not.toBe("2026-06-29T00:00:00.000Z");
    expect(toggled.laoFindsStartedAt).not.toBe("2026-06-29T00:00:00.000Z");
  });

  it("filters collection by the rule-set start point", () => {
    const state = withRules([rule({ id: "rule-ai", patterns: ["AI"] })], "2026-06-30T00:00:00.000Z");

    const result = collectLaoFindsItems(
      state,
      [
        activity({ id: "old", title: "AI old", occurredAt: "2026-06-29T23:59:59.000Z" }),
        activity({ id: "equal", title: "AI equal", occurredAt: "2026-06-30T00:00:00.000Z" }),
        activity({ id: "new", title: "AI new", occurredAt: "2026-06-30T00:00:01.000Z" }),
        activity({ id: "invalid", title: "AI invalid", occurredAt: "bad" })
      ],
      "2026-06-30T00:02:00.000Z"
    );

    expect(result.collectedCount).toBe(1);
    expect(Object.keys(result.state.laoFindsItems)).toEqual(["new"]);
  });

  it("establishes a missing or invalid start point without backfilling the current batch", () => {
    const missing = withRules([rule({ id: "rule-ai", patterns: ["AI"] })]);
    const invalid = { ...missing, laoFindsStartedAt: "bad" };

    const missingResult = collectLaoFindsItems(missing, [activity({ id: "a1", title: "AI" })], "2026-06-30T00:02:00.000Z");
    const invalidResult = collectLaoFindsItems(invalid, [activity({ id: "a2", title: "AI" })], "2026-06-30T00:03:00.000Z");

    expect(missingResult.collectedCount).toBe(0);
    expect(missingResult.state.laoFindsItems).toEqual({});
    expect(missingResult.state.laoFindsStartedAt).toBe("2026-06-30T00:02:00.000Z");
    expect(invalidResult.state.laoFindsItems).toEqual({});
    expect(invalidResult.state.laoFindsStartedAt).toBe("2026-06-30T00:03:00.000Z");
  });

  it("establishes a missing start point even when the current batch is empty", () => {
    const bootstrapped = collectLaoFindsItems(
      withRules([rule({ id: "rule-ai", patterns: ["AI"] })]),
      [],
      "2026-06-30T00:02:00.000Z"
    );
    const next = collectLaoFindsItems(
      bootstrapped.state,
      [activity({ id: "later-ai", title: "AI later", occurredAt: "2026-06-30T00:03:00.000Z" })],
      "2026-06-30T00:04:00.000Z"
    );

    expect(bootstrapped).toMatchObject({
      collectedCount: 0,
      state: { laoFindsStartedAt: "2026-06-30T00:02:00.000Z", laoFindsItems: {} }
    });
    expect(next.collectedCount).toBe(1);
    expect(Object.keys(next.state.laoFindsItems)).toEqual(["later-ai"]);
  });
});

describe("dredge expression migration", () => {
  it("preserves identity, metadata, and v2 matching across all five kinds", () => {
    const legacy: LegacyDredgeRule = {
      schemaVersion: 2, id: "migration", name: "Saved rule", mode: "allow", enabled: true,
      usernames: ["neo"], kinds: ["topic", "reply", "boost", "reaction", "like"],
      patterns: ["A[Ii]", "旧名字"], createdAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-01-02T00:00:00.000Z"
    };
    const migrated = normalizeDredgeRule(legacy);
    expect(migrated).toMatchObject({ schemaVersion: 4, id: legacy.id, name: legacy.name, createdAt: legacy.createdAt, updatedAt: legacy.updatedAt });
    expect(caseKinds(migrated)).toEqual(legacy.kinds);
    expect(migrated).not.toHaveProperty("patterns");
    expect(normalizeDredgeRule(migrated)).toEqual(migrated);
    const candidates = legacy.kinds.flatMap((kind) => [
      activity({ id: `${kind}-hit`, kind, title: "ai 工具" }),
      activity({ id: `${kind}-miss`, kind, title: "普通内容" }),
      activity({ id: `${kind}-wrong-user`, kind, username: "ada", title: "AI" })
    ]);
    const base = withRules([migrated], "2026-06-29T00:00:00.000Z");
    const result = collectLaoFindsItems(base, candidates);
    expect(Object.keys(result.state.laoFindsItems)).toEqual([
      "topic-hit", "reply-hit", "boost-hit", "reaction-hit", "reaction-miss", "like-hit", "like-miss"
    ]);
    expect(result.state.laoFindsStartedAt).toBe(base.laoFindsStartedAt);
    expect(result.state.laoFindsItems["reply-hit"].matchedRuleIds).toEqual([legacy.id]);
  });

  it("evaluates topic predicates for like and reaction instead of bypassing the entire expression", () => {
    const expression = parseDredgeExpression("topic() == 123");
    if (!expression.ok) throw new Error("fixture must parse");
    const current = withCaseExpression(rule({}), expression.expression);
    const result = collectLaoFindsItems(withRules([current], "2026-06-29T00:00:00.000Z"), [
      activity({ id: "like-hit", kind: "like", topicId: 123 }),
      activity({ id: "like-miss", kind: "like", topicId: 456 }),
      activity({ id: "reaction-missing", kind: "reaction", topicId: undefined })
    ]);
    expect(Object.keys(result.state.laoFindsItems)).toEqual(["like-hit"]);
  });

  it("does not reset the start point for equivalent formatting or singleton expression groups", () => {
    const parsed = parseDredgeExpression("topic() == 123 && contain(text(), \"补货\")");
    const equivalent = parseDredgeExpression(" (topic() == 123 && contain(text(), \"补货\")) ");
    if (!parsed.ok || !equivalent.ok || !parsed.expression) throw new Error("fixture must parse");
    const saved = withCaseExpression(rule({ id: "saved" }), parsed.expression);
    const base = withRules([saved], "2026-06-29T00:00:00.000Z");
    expect(upsertDredgeRule(base, { id: saved.id, cases: withCaseExpression(saved, equivalent.expression).cases }).laoFindsStartedAt).toBe(base.laoFindsStartedAt);
    const grouped = { type: "any" as const, children: [parsed.expression] };
    expect(upsertDredgeRule(base, { id: saved.id, cases: withCaseExpression(saved, grouped).cases }).laoFindsStartedAt).toBe(base.laoFindsStartedAt);
  });

  it("keeps legacy patch compatibility while rejecting mixed expression formats", () => {
    const saved = rule({ id: "saved", patterns: ["AI"] });
    const base = withRules([saved], "2026-06-29T00:00:00.000Z");
    const renamed = upsertDredgeRule(base, { schemaVersion: 2, id: "saved", name: "Renamed" });
    expect(renamed.dredgeRules[0]).toMatchObject({ schemaVersion: 4, name: "Renamed", cases: saved.cases });
    expect(renamed.laoFindsStartedAt).toBe(base.laoFindsStartedAt);
    expect(() => upsertDredgeRule(base, { id: "saved", schemaVersion: 3, expression: null, patterns: ["AI"] })).toThrow("不能同时包含");
  });

  it("preserves existing case kinds when an old v3-style expression patch updates a v4 rule", () => {
    const parsed = parseDredgeExpression("topic() == 123");
    if (!parsed.ok) throw new Error("fixture must parse");
    const saved = rule({ id: "saved", kinds: ["reply"], patterns: [] });
    const base = withRules([saved], "2026-06-29T00:00:00.000Z");
    const next = upsertDredgeRule(base, { id: "saved", expression: parsed.expression });

    expect(caseKinds(next.dredgeRules[0])).toEqual(["reply"]);
    expect(next.dredgeRules[0].cases).toHaveLength(1);
    expect(next.dredgeRules[0].cases[0].expression).toEqual(parsed.expression);
  });

  it("rejects old kind-only patches when existing v4 cases have different expressions", () => {
    const left = parseDredgeExpression("topic() == 1");
    const right = parseDredgeExpression("topic() == 2");
    if (!left.ok || !right.ok) throw new Error("fixture must parse");
    const saved = rule({ id: "saved", kinds: ["reply", "boost"], patterns: [] });
    const mixed = {
      ...saved,
      cases: saved.cases.map((ruleCase, index) => ({ ...ruleCase, expression: index === 0 ? left.expression : right.expression }))
    };
    expect(() => upsertDredgeRule(withRules([mixed], "2026-06-29T00:00:00.000Z"), { id: "saved", kinds: ["reply"] })).toThrow("无法表示多个条件组");
  });

  it("rejects malformed ASTs and duplicate rule ids before changing state", () => {
    expect(() => normalizeDredgeRule({ ...rule({}), cases: [{ id: "bad", kind: "topic", expression: { type: "anything" } }] })).toThrow("表达式无效");
    expect(() => normalizeDredgeRules([rule({ id: "same" }), rule({ id: "same" })])).toThrow("ID 重复");
  });

  it("rejects invalid v4 case fields and empty explicit source users", () => {
    const base = rule({});
    expect(() => normalizeDredgeRule({ ...base, usernames: [] })).toThrow("至少需要选择");
    for (const usernames of [undefined, null, 123, ["neo", null], [""]]) {
      expect(() => normalizeDredgeRule({ ...base, usernames })).toThrow("明确选择动态来源用户");
    }
    expect(() => normalizeDredgeRule({ ...base, cases: [{ id: "same", kind: "reply", expression: null }, { id: "same", kind: "boost", expression: null }] })).toThrow("条件组 ID 重复");
    expect(() => normalizeDredgeRule({ ...base, cases: [{ id: "bad-kind", kind: "bad", expression: null }] })).toThrow("条件组类型不正确");
    expect(() => normalizeDredgeRule({ ...base, kinds: ["reply"] })).toThrow("新版打捞规则不能同时包含旧版类型");
  });

  it("keeps v3 selected-kind behavior equivalent for allow and block rules", () => {
    const parsed = parseDredgeExpression("topic() == 123");
    if (!parsed.ok) throw new Error("fixture must parse");
    const allow = normalizeDredgeRule({
      schemaVersion: 3, id: "allow-v3", name: "Allow v3", enabled: true, mode: "allow",
      usernames: "all", kinds: ["reply", "boost"], expression: parsed.expression,
      createdAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-01-02T00:00:00.000Z"
    });
    const allowResult = collectLaoFindsItems(withRules([allow], "2026-06-29T00:00:00.000Z"), [
      activity({ id: "reply-hit", kind: "reply", topicId: 123 }),
      activity({ id: "boost-hit", kind: "boost", topicId: 123 }),
      activity({ id: "topic-out", kind: "topic", topicId: 123 }),
      activity({ id: "reply-miss", kind: "reply", topicId: 456 })
    ]);
    expect(Object.keys(allowResult.state.laoFindsItems)).toEqual(["reply-hit", "boost-hit"]);

    const block = normalizeDredgeRule({
      schemaVersion: 3, id: "block-v3", name: "Block v3", enabled: true, mode: "block",
      usernames: "all", kinds: ["reply"], expression: parsed.expression,
      createdAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-01-02T00:00:00.000Z"
    });
    const blocked = collectLaoFindsItems(withRules([rule({ id: "allow-all-reply", kinds: ["reply"], patterns: [] }), block], "2026-06-29T00:00:00.000Z"), [
      activity({ id: "blocked", kind: "reply", topicId: 123 }),
      activity({ id: "kept", kind: "reply", topicId: 456 })
    ]);
    expect(Object.keys(blocked.state.laoFindsItems)).toEqual(["kept"]);
  });
});

function withRules(rules: DredgeRule[], laoFindsStartedAt?: string): AppState {
  return { ...defaultAppState, dredgeRules: rules, laoFindsStartedAt };
}

function rule(patch: Partial<LegacyDredgeRule>): DredgeRule {
  return normalizeDredgeRule({
    schemaVersion: 2,
    id: "rule",
    name: "规则",
    enabled: true,
    mode: "allow",
    usernames: "all",
    kinds: ["topic", "reply", "boost", "reaction", "like"],
    patterns: [],
    createdAt: "2026-06-30T00:00:00.000Z",
    updatedAt: "2026-06-30T00:00:00.000Z",
    ...patch
  });
}

function activity(patch: Partial<ActivityItem>): ActivityItem {
  return {
    id: "activity",
    username: "neo",
    kind: "topic",
    title: "标题",
    occurredAt: "2026-06-30T00:00:00.000Z",
    ...patch
  };
}


describe("visual rule test and ordering compatibility", () => {
  it("uses username or actorUsername and kinds, ignoring enabled only for the condition test", () => {
    const saved = rule({ usernames: ["Alice"], kinds: ["reply"], enabled: false, patterns: [] });
    const item = activity({ username: "bob", actorUsername: "alice", kind: "reply" });
    expect(evaluateDredgeRuleConditions(saved, item, { trace: true })).toMatchObject({ matches: true, userMatches: true, kindMatches: true, expressionResult: true });
    expect(dredgeRuleMatches(saved, item)).toBe(false);
    expect(evaluateDredgeRuleConditions(saved, { ...item, kind: "topic" }, { trace: true })).toMatchObject({ matches: false, kindMatches: false, expressionResult: null, trace: null });
    expect(evaluateDredgeRuleConditions(saved, { ...item, actorUsername: "charlie" })).toMatchObject({ matches: false, userMatches: false });
  });

  it("short-circuits matching cases in trace mode and marks later cases as skipped", () => {
    const first = rule({ id: "first", kinds: ["reply"], patterns: [] }).cases[0];
    const badRegex = parseDredgeExpression('match(text(), "[")');
    const secondExpression = badRegex.ok ? badRegex.expression : { type: "any" as const, children: [{ type: "call" as const, name: "match" as const, args: [
      { type: "call" as const, name: "text" as const, args: [] },
      { type: "literal" as const, value: "[" }
    ] }] };
    const conditions = {
      usernames: "all" as const,
      cases: [
        { ...first, id: "first", expression: null },
        { ...first, id: "second", expression: secondExpression }
      ]
    };
    const item = activity({ kind: "reply", excerpt: "anything" });

    expect(evaluateDredgeRuleConditions(conditions, item)).toMatchObject({ matches: true, matchingCaseIds: ["first"], caseResults: [] });
    expect(evaluateDredgeRuleConditions(conditions, item, { trace: true })).toMatchObject({
      matches: true,
      matchingCaseIds: ["first"],
      caseResults: [
        { caseId: "first", skipped: false, expressionResult: true, matches: true },
        { caseId: "second", skipped: true, expressionResult: null, trace: null, matches: false }
      ]
    });
  });

  it("saves reordered conditions without resetting the start or changing history references", () => {
    const parse = (source: string) => { const result = parseDredgeExpression(source); if (!result.ok) throw new Error("parse"); return result.expression; };
    const saved = withCaseExpression(rule({ patterns: [] }), parse('topic() == 1 && (true || false)\nkind() === "reply"'));
    const state = withRules([saved], "2026-06-29T00:00:00.000Z");
    const reordered = parse('kind() === "reply"\n(false || true) && topic() == 1');
    const next = upsertDredgeRule(state, { ...saved, cases: withCaseExpression(saved, reordered).cases });
    expect(next.laoFindsStartedAt).toBe(state.laoFindsStartedAt);
    expect(next.laoFindsItems).toBe(state.laoFindsItems);
    expect(next.dredgeRules[0].cases.map((ruleCase) => ruleCase.expression)).toEqual(withCaseExpression(saved, reordered).cases.map((ruleCase) => ruleCase.expression));
    expect(upsertDredgeRule(state, { ...saved, cases: withCaseExpression(saved, parse('topic() === 1 && (true || false)\nkind() === "reply"')).cases }).laoFindsStartedAt).not.toBe(state.laoFindsStartedAt);
  });
});

function caseKinds(rule: DredgeRule): string[] {
  return rule.cases.map((ruleCase) => ruleCase.kind);
}

function withCaseExpression(rule: DredgeRule, expression: DredgeRule["cases"][number]["expression"]): DredgeRule {
  return { ...rule, cases: rule.cases.map((ruleCase) => ({ ...ruleCase, expression })) };
}
