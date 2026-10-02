import { describe, expect, it } from "vitest";
import { defaultAppState } from "./defaultState";
import { buildRuleTestSamples, createManualRuleTestActivity, runDredgeRuleTest } from "./dredgeRuleTest";
import { parseDredgeExpression } from "./dredgeExpression";
import type { ActivityItem, AppState } from "../shared/types";

const activity: ActivityItem = { id: "one", username: "alice", kind: "reply", title: "原文本", excerpt: "补货", topicId: 1 };

describe("local rule test samples", () => {
  it("deduplicates by activity id using newest cache before collected content without merging fields", () => {
    const state: AppState = { ...defaultAppState, activity: {
      alice: { username: "alice", refreshedAt: "2026-01-01T00:00:00Z", items: [{ ...activity, excerpt: "旧", boostText: "不能合并" }] },
      bob: { username: "bob", refreshedAt: "2026-01-02T00:00:00Z", items: [{ ...activity, excerpt: "新" }] }
    }, laoFindsItems: {
      one: { id: "one", activityId: "one", activity: { ...activity, excerpt: "收录" }, matchedRuleIds: [], collectedAt: "2026-01-03T00:00:00Z" },
      two: { id: "two", activityId: "two", activity: { ...activity, id: "two" }, matchedRuleIds: [], collectedAt: "2026-01-03T00:00:00Z" }
    } };
    const samples = buildRuleTestSamples(state);
    expect(samples).toHaveLength(2);
    expect(samples.find((entry) => entry.item.id === "one")).toMatchObject({ source: "activity", item: { excerpt: "新" } });
    expect(samples.find((entry) => entry.item.id === "one")?.item.boostText).toBeUndefined();
    expect(samples.find((entry) => entry.item.id === "two")?.source).toBe("collected");
  });

  it("validates a manual topic while retaining empty text and explicit kind fields", () => {
    expect(createManualRuleTestActivity({ username: "Alice", kind: "reply", topicId: "", title: "", excerpt: "", boostText: "", reactionValue: "" })).toMatchObject({ ok: true, item: { username: "alice", title: "", excerpt: "", kind: "reply" } });
    expect(createManualRuleTestActivity({ username: "alice", kind: "reply", topicId: "1e999", title: "", excerpt: "", boostText: "", reactionValue: "" }).ok).toBe(false);
  });

  it("tests raw fields without consulting enabled, saved data, or display text", () => {
    const parsed = parseDredgeExpression('contain(text(), "补货")');
    if (!parsed.ok) throw new Error("parse");
    const item = { ...activity, displayText: { excerpt: "不会匹配" } };
    const before = JSON.stringify(item);
    expect(runDredgeRuleTest({ usernames: "all", cases: [{ id: "reply-case", kind: "reply", expression: parsed.expression }] }, item).matches).toBe(true);
    expect(JSON.stringify(item)).toBe(before);
  });
});
