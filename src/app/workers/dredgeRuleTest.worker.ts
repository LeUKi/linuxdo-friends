import { runDredgeRuleTest } from "../../domain/dredgeRuleTest";
import type { DredgeRuleTestRequest, DredgeRuleTestResponse } from "../dredgeRuleTestClient";

self.onmessage = (event: MessageEvent<DredgeRuleTestRequest>) => {
  let response: DredgeRuleTestResponse;
  try {
    response = { ok: true, result: runDredgeRuleTest(event.data.rule, event.data.item) };
  } catch (error) {
    response = { ok: false, error: error instanceof Error ? error.message : "本地测试失败。" };
  }
  self.postMessage(response);
};
