import { describe, expect, it } from "vitest";
import { defaultAppState } from "../domain/defaultState";
import { ALL_ACTIVITY_KINDS } from "../domain/friends";
import { parseDredgeExpression } from "../domain/dredgeExpression";
import type { ActivityRefreshKind, AppState, DredgeRule } from "../shared/types";
import { deriveDredgeRequestEstimates } from "./selectors";

function rule(id: string, kinds: ActivityRefreshKind[], patch: Partial<DredgeRule> = {}): DredgeRule {
  return {
    schemaVersion: 4, id, name: id, enabled: true, mode: "allow", usernames: "all",
    cases: kinds.map((kind, index) => ({ id: `${id}:${index}`, kind, expression: null })),
    createdAt: "2026-10-01T00:00:00.000Z", updatedAt: "2026-10-01T00:00:00.000Z", ...patch
  };
}

function stateWithFriends(kindsByUser: Record<string, ActivityRefreshKind[]>): AppState {
  const state = structuredClone(defaultAppState);
  state.settings.timedActivityRefreshScopeMode = "rules";
  for (const [username, activityKinds] of Object.entries(kindsByUser)) {
    state.friends[username] = {
      username, activityKinds, note: "", groups: [], pinned: false,
      upgradedAt: "2026-10-01T00:00:00.000Z", updatedAt: "2026-10-01T00:00:00.000Z"
    };
  }
  return state;
}

describe("dredge request estimates", () => {
  it("deduplicates repeated cases and overlapping rules by user and type", () => {
    const state = stateWithFriends({ alice: ["reply", "boost"], bob: ["reply", "boost"] });
    state.dredgeRules = [
      rule("first", ["reply", "reply", "boost"], { usernames: ["alice"] }),
      rule("second", ["reply"])
    ];
    const estimates = deriveDredgeRequestEstimates(state);
    expect(estimates.total).toBe(3);
    expect(Object.fromEntries(estimates.byRule)).toEqual({ first: 2, second: 2 });
  });

  it("estimates a disabled allow rule after enabling, while blocks add no requests", () => {
    const state = stateWithFriends({ alice: [...ALL_ACTIVITY_KINDS], bob: [...ALL_ACTIVITY_KINDS] });
    state.dredgeRules = [
      rule("active", ["reply"], { usernames: ["alice"] }),
      rule("disabled", ["reply", "boost"], { enabled: false }),
      rule("block", [...ALL_ACTIVITY_KINDS], { mode: "block" })
    ];
    const estimates = deriveDredgeRequestEstimates(state);
    expect(estimates.total).toBe(1);
    expect(Object.fromEntries(estimates.byRule)).toEqual({ active: 1, disabled: 4, block: 0 });
  });

  it("intersects friend ranges and excludes removed or empty user selections", () => {
    const state = stateWithFriends({ alice: ["reply"], bob: ["boost"], carol: [] });
    state.dredgeRules = [
      rule("mixed", ["reply", "boost", "reaction"]),
      rule("removed", ["reply"], { usernames: ["retired"] }),
      rule("empty", ["reply"], { usernames: [] }),
      rule("denied", ["boost"], { usernames: ["alice"] })
    ];
    expect(deriveDredgeRequestEstimates(state)).toEqual({
      total: 2, byRule: new Map([["mixed", 2], ["removed", 0], ["empty", 0], ["denied", 0]])
    });
    state.friends = {};
    expect(deriveDredgeRequestEstimates(state).total).toBe(0);
    expect([...deriveDredgeRequestEstimates(state).byRule.values()]).toEqual([0, 0, 0, 0]);
  });

  it("does not reduce requests for local topic or keyword conditions", () => {
    const state = stateWithFriends({ alice: ["reply"], bob: ["reply"] });
    const parsed = parseDredgeExpression('topic() == 123456 && contain(text(), "补货")');
    if (!parsed.ok) throw new Error("Fixture expression must parse");
    const restricted = rule("restricted", ["reply"]);
    restricted.cases[0].expression = parsed.expression;
    state.dredgeRules = [restricted];
    expect(deriveDredgeRequestEstimates(state).total).toBe(2);
  });

  it("uses all permitted types in full mode independently of enabled rules", () => {
    const state = stateWithFriends({ alice: [...ALL_ACTIVITY_KINDS], bob: ["reply", "boost"] });
    state.settings.timedActivityRefreshScopeMode = "all";
    state.dredgeRules = [rule("reference", ["reply"], { enabled: false }), rule("block", ["boost"], { mode: "block" })];
    expect(deriveDredgeRequestEstimates(state)).toEqual({ total: 7, byRule: new Map([["reference", 2], ["block", 0]]) });
    state.dredgeRules[0].enabled = true;
    expect(deriveDredgeRequestEstimates(state).total).toBe(7);
    state.settings.timedActivityRefreshScopeMode = "rules";
    expect(deriveDredgeRequestEstimates(state).total).toBe(2);
  });
});
