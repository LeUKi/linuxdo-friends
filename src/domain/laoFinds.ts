import { nowIso } from "../shared/time";
import type { ActivityItem, ActivityRefreshKind, AppState, LaoFindsItem, DredgeExpression, DredgeRule, DredgeRuleCase, DredgeRuleInput, DredgeRuleMode, Username } from "../shared/types";
import { ALL_ACTIVITY_KINDS, normalizeActivityKinds, normalizeUsername } from "./friends";
import { dredgeExpressionComparisonKey, evaluateDredgeExpression, evaluateDredgeExpressionWithTrace, legacyPatternsToExpression, validateDredgeExpression, type ExpressionTrace } from "./dredgeExpression";
export { searchableTextForActivity } from "./dredgeExpression";

export function normalizeDredgeRules(value: unknown, fallback: DredgeRule[] = []): DredgeRule[] {
  if (value === undefined) return [...fallback];
  if (!Array.isArray(value)) throw new Error("打捞规则列表格式不正确。");
  const rules: DredgeRule[] = [];
  const seen = new Set<string>();
  for (const item of value) {
    const rule = normalizeDredgeRule(item);
    if (seen.has(rule.id)) throw new Error(`打捞规则 ID 重复：${rule.id}`);
    seen.add(rule.id);
    rules.push(rule);
  }
  return rules;
}

export function normalizeLaoFindsItems(value: unknown): Record<string, LaoFindsItem> {
  if (!isRecord(value)) return {};
  const items: Record<string, LaoFindsItem> = {};
  for (const [key, item] of Object.entries(value)) {
    if (!isRecord(item) || !isRecord(item.activity)) continue;
    const id = typeof item.id === "string" && item.id.trim() ? item.id.trim() : key;
    const activityId = typeof item.activityId === "string" && item.activityId.trim() ? item.activityId.trim() : id;
    items[id] = {
      id,
      activityId,
      activity: item.activity as unknown as ActivityItem,
      collectedAt: timestampOrNow(item.collectedAt),
      matchedRuleIds: normalizeStringList(item.matchedRuleIds),
      readAt: optionalTimestamp(item.readAt),
      archivedAt: optionalTimestamp(item.archivedAt)
    };
  }
  return items;
}

export function normalizeDredgeRule(value: unknown, timestamp: string = nowIso()): DredgeRule {
  if (!isRecord(value)) throw new Error("打捞规则格式不正确。");
  if (value.schemaVersion !== 2 && value.schemaVersion !== 3 && value.schemaVersion !== 4) throw new Error("打捞规则版本不支持。");
  if (!isDredgeRuleMode(value.mode)) throw new Error("打捞规则模式不正确。");
  const id = typeof value.id === "string" && value.id.trim() ? value.id.trim() : createDredgeRuleId(timestamp);
  let cases: DredgeRuleCase[];
  if (value.schemaVersion === 2) {
    if (value.expression !== undefined) throw new Error("旧版打捞规则不能同时包含表达式。");
    if (value.cases !== undefined) throw new Error("旧版打捞规则不能同时包含条件组。");
    const kinds = normalizeActivityKinds(value.kinds, ALL_ACTIVITY_KINDS);
    const patterns = normalizeDredgeRulePatterns(value.patterns);
    if (!patterns.valid) throw new Error(`打捞规则正则表达式无效：${patterns.invalidPattern ?? "格式不正确"}`);
    const expression = legacyPatternsToExpression(patterns.patterns, kinds);
    cases = casesFromLegacyScope(id, kinds, expression);
  } else if (value.schemaVersion === 3) {
    if (value.patterns !== undefined) throw new Error("新版打捞规则不能同时包含旧版正则列表。");
    if (value.cases !== undefined) throw new Error("规则不能同时包含旧版范围和条件组。");
    const diagnostics = validateDredgeExpression(value.expression);
    if (diagnostics.length > 0) throw new Error("打捞规则表达式无效。");
    const expression = value.expression as DredgeExpression | null;
    const kinds = normalizeActivityKinds(value.kinds, ALL_ACTIVITY_KINDS);
    cases = casesFromLegacyScope(id, kinds, expression);
  } else {
    if (value.patterns !== undefined || value.kinds !== undefined || value.expression !== undefined) throw new Error("新版打捞规则不能同时包含旧版类型或表达式字段。");
    cases = normalizeDredgeRuleCases(value.cases, timestamp);
  }
  const createdAt = typeof value.createdAt === "string" && value.createdAt.trim() ? value.createdAt : timestamp;
  const name = typeof value.name === "string" && value.name.trim() ? value.name.trim() : createDredgeRuleDefaultName();
  return {
    schemaVersion: 4,
    id,
    name,
    enabled: value.enabled !== false,
    mode: value.mode,
    usernames: normalizeRuleUsernames(value.usernames, value.schemaVersion !== 4),
    cases,
    createdAt,
    updatedAt: typeof value.updatedAt === "string" && value.updatedAt.trim() ? value.updatedAt : timestamp
  };
}

function casesFromLegacyScope(ruleId: string, kinds: readonly ActivityRefreshKind[], expression: DredgeExpression | null): DredgeRuleCase[] {
  return kinds.map((kind, index) => ({
    id: createMigratedDredgeRuleCaseId(ruleId, kind, index),
    kind,
    expression: cloneDredgeExpression(expression)
  }));
}

function createMigratedDredgeRuleCaseId(ruleId: string, kind: ActivityRefreshKind, index: number): string {
  return `dredge-case:${encodeURIComponent(ruleId)}:${kind}:${index}`;
}

export function createDredgeRuleCase(kind: ActivityRefreshKind, expression: DredgeExpression | null, timestamp: string = nowIso()): DredgeRuleCase {
  return {
    id: createDredgeRuleCaseId(kind, timestamp),
    kind,
    expression: cloneDredgeExpression(expression)
  };
}

function cloneDredgeExpression(expression: DredgeExpression | null): DredgeExpression | null {
  return expression === null ? null : structuredClone(expression);
}

export function createDredgeRuleCaseId(kind: ActivityRefreshKind, timestamp: string = nowIso()): string {
  const random = Math.random().toString(36).slice(2, 8);
  return `dredge-case:${kind}:${Date.parse(timestamp) || Date.now()}:${random}`;
}

function normalizeDredgeRuleCases(value: unknown, timestamp: string): DredgeRuleCase[] {
  if (!Array.isArray(value)) throw new Error("打捞规则条件组格式不正确。");
  const cases: DredgeRuleCase[] = [];
  const seen = new Set<string>();
  for (const item of value) {
    if (!isRecord(item)) throw new Error("打捞规则条件组格式不正确。");
    const kinds = normalizeActivityKinds([item.kind], []);
    const kind = kinds[0];
    if (!kind) throw new Error("打捞规则条件组类型不正确。");
    const diagnostics = validateDredgeExpression(item.expression);
    if (diagnostics.length > 0) throw new Error("打捞规则条件组表达式无效。");
    const id = typeof item.id === "string" && item.id.trim() ? item.id.trim() : createDredgeRuleCaseId(kind, timestamp);
    if (seen.has(id)) throw new Error(`打捞规则条件组 ID 重复：${id}`);
    seen.add(id);
    cases.push({ id, kind, expression: cloneDredgeExpression(item.expression as DredgeExpression | null) });
  }
  if (cases.length === 0) throw new Error("打捞规则至少需要一个条件组。");
  return cases;
}

export function createDredgeRuleId(timestamp: string = nowIso()): string {
  const random = Math.random().toString(36).slice(2, 8);
  return `dredge-rule:${Date.parse(timestamp) || Date.now()}:${random}`;
}

export function createDredgeRuleDefaultName(random: () => number = Math.random): string {
  const letters = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
  let suffix = "";
  for (let index = 0; index < 3; index += 1) {
    const letterIndex = Math.min(letters.length - 1, Math.floor(random() * letters.length));
    suffix += letters[letterIndex];
  }
  return `打捞规则${suffix}`;
}

export function upsertDredgeRule(state: AppState, input: DredgeRuleInput): AppState {
  const timestamp = nowIso();
  const existing = input.id ? state.dredgeRules.find((rule) => rule.id === input.id) : undefined;
  const patch = { ...(existing ?? {}), ...input, updatedAt: timestamp } as Record<string, unknown>;
  if (input.patterns !== undefined) {
    if (input.schemaVersion === 3 || input.schemaVersion === 4 || input.expression !== undefined || input.cases !== undefined) throw new Error("打捞规则不能同时包含表达式和旧版正则列表。");
    patch.schemaVersion = 2;
    delete patch.cases;
    delete patch.expression;
  } else if (input.schemaVersion === 2 && existing) {
    patch.schemaVersion = 4;
  } else if (input.cases !== undefined) {
    patch.schemaVersion = 4;
    delete patch.kinds;
    delete patch.expression;
  } else if (input.kinds !== undefined || input.expression !== undefined || input.schemaVersion === 3) {
    patch.schemaVersion = 3;
    if (input.kinds === undefined && existing) patch.kinds = dredgeRuleCaseKinds(existing.cases);
    if (input.expression === undefined && existing) patch.expression = legacyExpressionFromExistingCases(existing.cases);
    delete patch.cases;
  }
  const normalized = normalizeDredgeRule(patch, timestamp);
  const rules = existing
    ? state.dredgeRules.map((rule) => (rule.id === normalized.id ? normalized : rule))
    : [...state.dredgeRules, normalized];
  const nextState = { ...state, dredgeRules: rules };
  return dredgeRuleSemanticChanged(existing, normalized) ? resetLaoFindsStartedAt(nextState, timestamp) : nextState;
}

export function removeDredgeRule(state: AppState, id: string): AppState {
  const exists = state.dredgeRules.some((rule) => rule.id === id);
  const nextState = {
    ...state,
    dredgeRules: state.dredgeRules.filter((rule) => rule.id !== id),
    laoFindsItems: Object.fromEntries(
      Object.entries(state.laoFindsItems).map(([itemId, item]) => [
        itemId,
        { ...item, matchedRuleIds: item.matchedRuleIds.filter((ruleId) => ruleId !== id) }
      ])
    )
  };
  return exists ? resetLaoFindsStartedAt(nextState) : nextState;
}

export function resetLaoFindsStartedAt(state: AppState, timestamp: string = nowIso()): AppState {
  return { ...state, laoFindsStartedAt: timestamp };
}

export function markLaoFindsItemRead(state: AppState, id: string, read: boolean): AppState {
  const item = state.laoFindsItems[id];
  if (!item) return state;
  return {
    ...state,
    laoFindsItems: {
      ...state.laoFindsItems,
      [id]: { ...item, readAt: read ? (item.readAt ?? nowIso()) : undefined }
    }
  };
}

export function archiveLaoFindsItem(state: AppState, id: string, archived: boolean): AppState {
  const item = state.laoFindsItems[id];
  if (!item) return state;
  return {
    ...state,
    laoFindsItems: {
      ...state.laoFindsItems,
      [id]: { ...item, archivedAt: archived ? (item.archivedAt ?? nowIso()) : undefined }
    }
  };
}

export function deleteLaoFindsItem(state: AppState, id: string): AppState {
  if (!state.laoFindsItems[id]) return state;
  const { [id]: _deleted, ...laoFindsItems } = state.laoFindsItems;
  return { ...state, laoFindsItems };
}

export function clearLaoFindsItems(state: AppState): AppState {
  if (Object.keys(state.laoFindsItems).length === 0) return state;
  return { ...state, laoFindsItems: {} };
}

export function collectLaoFindsItems(
  state: AppState,
  candidates: ActivityItem[],
  collectedAt: string = nowIso()
): { state: AppState; collectedCount: number } {
  const activeAllowRules = state.dredgeRules.filter((rule) => rule.enabled && rule.mode === "allow");
  if (activeAllowRules.length === 0) return { state, collectedCount: 0 };
  const activeBlockRules = state.dredgeRules.filter((rule) => rule.enabled && rule.mode === "block");
  const startedAtMs = parseTimestamp(state.laoFindsStartedAt);
  if (startedAtMs === undefined) return { state: resetLaoFindsStartedAt(state, collectedAt), collectedCount: 0 };
  if (candidates.length === 0) return { state, collectedCount: 0 };

  let collectedCount = 0;
  let changed = false;
  const nextItems = { ...state.laoFindsItems };
  for (const candidate of candidates) {
    if (!isCollectableKind(candidate.kind)) continue;
    const occurredAtMs = parseTimestamp(candidate.occurredAt);
    if (occurredAtMs === undefined || occurredAtMs <= startedAtMs) continue;
    if (activeBlockRules.some((rule) => dredgeRuleMatches(rule, candidate))) continue;
    const matchedRuleIds = activeAllowRules.filter((rule) => dredgeRuleMatches(rule, candidate)).map((rule) => rule.id);
    if (matchedRuleIds.length === 0) continue;

    const existing = nextItems[candidate.id];
    const mergedRuleIds = mergeRuleIds(existing?.matchedRuleIds ?? [], matchedRuleIds);
    if (existing) {
      const sameRules = existing.matchedRuleIds.length === mergedRuleIds.length && existing.matchedRuleIds.every((id, index) => id === mergedRuleIds[index]);
      if (existing.activity === candidate && sameRules) continue;
      changed = true;
      nextItems[candidate.id] = {
        ...existing,
        activity: candidate,
        matchedRuleIds: mergedRuleIds
      };
      continue;
    }

    collectedCount += 1;
    changed = true;
    nextItems[candidate.id] = {
      id: candidate.id,
      activityId: candidate.id,
      activity: candidate,
      collectedAt,
      matchedRuleIds: mergedRuleIds
    };
  }

  if (!changed) return { state, collectedCount };
  return { state: { ...state, laoFindsItems: nextItems }, collectedCount };
}

function dredgeRuleSemanticChanged(existing: DredgeRule | undefined, next: DredgeRule): boolean {
  if (!existing) return true;
  return (
    existing.enabled !== next.enabled ||
    existing.mode !== next.mode ||
    !sameRuleUsernames(existing.usernames, next.usernames) ||
    dredgeRuleCasesComparisonKey(existing.cases) !== dredgeRuleCasesComparisonKey(next.cases)
  );
}

export function dredgeRuleCasesComparisonKey(cases: readonly DredgeRuleCase[]): string {
  const entries = cases.map((ruleCase) => ({
    value: [ruleCase.kind, dredgeExpressionComparisonKey(ruleCase.expression)],
    key: JSON.stringify([ruleCase.kind, dredgeExpressionComparisonKey(ruleCase.expression)])
  }));
  entries.sort((left, right) => left.key < right.key ? -1 : left.key > right.key ? 1 : 0);
  return JSON.stringify(entries.map((entry) => entry.value));
}

export function dredgeRuleCaseKinds(cases: readonly DredgeRuleCase[]): ActivityRefreshKind[] {
  return ALL_ACTIVITY_KINDS.filter((kind) => cases.some((ruleCase) => ruleCase.kind === kind));
}

function legacyExpressionFromExistingCases(cases: readonly DredgeRuleCase[]): DredgeExpression | null {
  if (!cases.length) return null;
  const first = cases[0].expression;
  const firstKey = dredgeExpressionComparisonKey(first);
  if (cases.every((ruleCase) => dredgeExpressionComparisonKey(ruleCase.expression) === firstKey)) {
    return cloneDredgeExpression(first);
  }
  throw new Error("旧版打捞规则更新无法表示多个条件组的不同条件。");
}

function sameRuleUsernames(left: DredgeRule["usernames"], right: DredgeRule["usernames"]): boolean {
  if (left === "all" || right === "all") return left === right;
  return sameStringList(left, right);
}

function sameStringList(left: readonly string[], right: readonly string[]): boolean {
  return left.length === right.length && left.every((value, index) => value === right[index]);
}

function parseTimestamp(value: unknown): number | undefined {
  if (typeof value !== "string" || !value.trim()) return undefined;
  const parsed = Date.parse(value);
  return Number.isNaN(parsed) ? undefined : parsed;
}

export type DredgeRuleConditions = Pick<DredgeRule, "usernames" | "cases">;

export interface DredgeRuleCaseResult {
  caseId: string;
  kind: ActivityRefreshKind;
  kindMatches: boolean;
  skipped: boolean;
  expressionResult: boolean | null;
  trace: ExpressionTrace | null;
  matches: boolean;
}

export interface DredgeRuleConditionResult {
  matches: boolean;
  userMatches: boolean;
  kindMatches: boolean;
  matchingCaseIds: string[];
  expressionResult: boolean | null;
  trace: ExpressionTrace | null;
  caseResults: DredgeRuleCaseResult[];
}

export function evaluateDredgeRuleConditions(rule: DredgeRuleConditions, item: ActivityItem, options: { trace?: boolean } = {}): DredgeRuleConditionResult {
  const userMatches = ruleUsernamesMatch(rule.usernames, item);
  const matchingCases = isCollectableKind(item.kind) ? rule.cases.filter((ruleCase) => ruleCase.kind === item.kind) : [];
  const kindMatches = matchingCases.length > 0;
  if (!userMatches || !kindMatches) return { matches: false, userMatches, kindMatches, matchingCaseIds: [], expressionResult: null, trace: null, caseResults: [] };
  let firstTrace: ExpressionTrace | null = null;
  let firstExpressionResult: boolean | null = null;
  const matchingCaseIds: string[] = [];
  const caseResults: DredgeRuleCaseResult[] = [];
  for (let index = 0; index < matchingCases.length; index += 1) {
    const ruleCase = matchingCases[index];
    const evaluated = options.trace ? evaluateDredgeExpressionWithTrace(ruleCase.expression, item) : null;
    const expressionResult = evaluated ? evaluated.result : evaluateDredgeExpression(ruleCase.expression, item);
    if (firstExpressionResult === null) firstExpressionResult = expressionResult;
    if (!firstTrace && evaluated?.trace) firstTrace = evaluated.trace;
    if (options.trace) {
      caseResults.push({
        caseId: ruleCase.id,
        kind: ruleCase.kind,
        kindMatches: true,
        skipped: false,
        expressionResult,
        trace: evaluated?.trace ?? null,
        matches: expressionResult
      });
    }
    if (expressionResult) {
      matchingCaseIds.push(ruleCase.id);
      if (options.trace) {
        for (const skippedCase of matchingCases.slice(index + 1)) {
          caseResults.push({
            caseId: skippedCase.id,
            kind: skippedCase.kind,
            kindMatches: true,
            skipped: true,
            expressionResult: null,
            trace: null,
            matches: false
          });
        }
      }
      return { matches: true, userMatches, kindMatches, matchingCaseIds, expressionResult, trace: evaluated?.trace ?? firstTrace, caseResults };
    }
  }
  const matches = matchingCaseIds.length > 0;
  return { matches, userMatches, kindMatches, matchingCaseIds, expressionResult: matches ? true : firstExpressionResult, trace: firstTrace, caseResults };
}

export function dredgeRuleMatches(rule: DredgeRule, item: ActivityItem): boolean {
  return rule.enabled && evaluateDredgeRuleConditions(rule, item).matches;
}

export function hasDredgeRuleTextPatternKind(kinds: readonly ActivityRefreshKind[]): boolean {
  return kinds.some(isDredgeRuleTextPatternKind);
}

export function isDredgeRuleTextPatternKind(kind: ActivityRefreshKind): boolean {
  return kind === "topic" || kind === "reply" || kind === "boost";
}

export interface DredgeRulePatternValidation {
  valid: boolean;
  patterns: string[];
  invalidPattern?: string;
  error?: string;
}

export function isDredgeRuleMode(value: unknown): value is DredgeRuleMode {
  return value === "allow" || value === "block";
}

export function normalizeDredgeRulePatterns(value: unknown): DredgeRulePatternValidation {
  if (!Array.isArray(value)) return { valid: false, patterns: [] };
  const seen = new Set<string>();
  const patterns: string[] = [];
  for (const item of value) {
    if (typeof item !== "string") return { valid: false, patterns: [] };
    const pattern = item.trim();
    if (!pattern || seen.has(pattern)) continue;
    const error = validateDredgeRulePattern(pattern);
    if (error) return { valid: false, patterns: [], invalidPattern: pattern, error };
    seen.add(pattern);
    patterns.push(pattern);
  }
  return { valid: true, patterns };
}

export function validateDredgeRulePattern(pattern: string): string | undefined {
  try {
    new RegExp(pattern, "i");
    return undefined;
  } catch (error) {
    return error instanceof Error ? error.message : "正则表达式不正确。";
  }
}

function normalizeRuleUsernames(value: unknown, emptyArrayAsAll = true): "all" | Username[] {
  if (!emptyArrayAsAll && value !== "all" && (!Array.isArray(value) || value.some((item) => typeof item !== "string" || !normalizeUsername(item)))) {
    throw new Error("打捞规则必须明确选择动态来源用户。");
  }
  if (value === "all" || value === undefined) return "all";
  if (!Array.isArray(value)) return "all";
  const seen = new Set<Username>();
  const usernames: Username[] = [];
  for (const item of value) {
    if (typeof item !== "string") continue;
    const username = normalizeUsername(item);
    if (!username || seen.has(username)) continue;
    seen.add(username);
    usernames.push(username);
  }
  if (usernames.length) return usernames;
  if (emptyArrayAsAll) return "all";
  throw new Error("打捞规则至少需要选择一个动态来源用户。");
}

function ruleUsernamesMatch(usernames: "all" | Username[], item: ActivityItem): boolean {
  if (usernames === "all") return true;
  const normalizedUsernames = usernames.map(normalizeUsername).filter(Boolean);
  const possible = [item.username, item.actorUsername].map((username) => normalizeUsername(username ?? "")).filter(Boolean);
  return possible.some((username) => normalizedUsernames.includes(username));
}

function isCollectableKind(kind: ActivityItem["kind"]): kind is ActivityRefreshKind {
  return kind === "topic" || kind === "reply" || kind === "boost" || kind === "reaction" || kind === "like";
}

function mergeRuleIds(existing: string[], incoming: string[]): string[] {
  return [...new Set([...existing, ...incoming])];
}

function normalizeStringList(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string" && item.trim().length > 0) : [];
}

function timestampOrNow(value: unknown): string {
  return typeof value === "string" && value.trim() ? value : nowIso();
}

function optionalTimestamp(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value : undefined;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value != null && !Array.isArray(value);
}
