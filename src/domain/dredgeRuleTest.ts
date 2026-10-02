import type { ActivityItem, ActivityRefreshKind, AppState } from "../shared/types";
import { normalizeUsername } from "./friends";
import { evaluateDredgeRuleConditions, type DredgeRuleConditions } from "./laoFinds";

export interface RuleTestSample {
  item: ActivityItem;
  source: "activity" | "collected";
  refreshedAt: string;
}

export function buildRuleTestSamples(state: Pick<AppState, "activity" | "laoFindsItems">): RuleTestSample[] {
  const samples = new Map<string, RuleTestSample>();
  const put = (sample: RuleTestSample) => {
    if (sample.item.kind === "summary") return;
    const existing = samples.get(sample.item.id);
    if (!existing || (sample.source === "activity" && existing.source === "collected") || (sample.source === existing.source && timestamp(sample.refreshedAt) > timestamp(existing.refreshedAt))) {
      samples.set(sample.item.id, sample);
    }
  };
  for (const entry of Object.values(state.laoFindsItems)) put({ item: entry.activity, source: "collected", refreshedAt: entry.collectedAt });
  for (const summary of Object.values(state.activity)) for (const item of summary.items) put({ item, source: "activity", refreshedAt: summary.refreshedAt });
  return [...samples.values()].sort((left, right) => timestamp(right.item.occurredAt ?? right.refreshedAt) - timestamp(left.item.occurredAt ?? left.refreshedAt));
}

function timestamp(value: string): number { return Date.parse(value) || 0; }

export interface ManualRuleTestInput {
  username: string;
  kind: ActivityRefreshKind;
  topicId: string;
  title: string;
  excerpt: string;
  boostText: string;
  reactionValue: string;
}

export function createManualRuleTestActivity(input: ManualRuleTestInput): { ok: true; item: ActivityItem } | { ok: false; error: string } {
  const username = normalizeUsername(input.username);
  if (!username) return { ok: false, error: "请填写样例用户。" };
  const topic = input.topicId.trim();
  if (topic && (!/^\d+$/.test(topic) || !Number.isSafeInteger(Number(topic)) || Number(topic) <= 0)) return { ok: false, error: "样例帖子 ID 需要是正整数，或留空表示缺失。" };
  return { ok: true, item: {
    id: "local-rule-test", username, actorUsername: username, kind: input.kind,
    title: input.title, topicTitle: input.title, excerpt: input.excerpt,
    ...(topic ? { topicId: Number(topic) } : {}),
    ...(input.kind === "boost" ? { boostText: input.boostText } : {}),
    ...(input.kind === "reaction" ? { reactionValue: input.reactionValue } : {})
  } };
}

export function runDredgeRuleTest(rule: DredgeRuleConditions, item: ActivityItem) {
  return evaluateDredgeRuleConditions(rule, item, { trace: true });
}
