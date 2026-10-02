import { nowIso } from "./time";
import type { RefreshFailureResult, RefreshSource } from "./types";

export const ACTIVITY_REQUEST_TIMEOUT_MS = 30_000;

export class ActivityRequestError extends Error {
  constructor(readonly reason: "cancelled" | "timeout") {
    super(reason === "cancelled" ? "已停止打捞。" : "请求超过 30 秒未完成，已停止本轮打捞。");
    this.name = "ActivityRequestError";
  }
}

export function throwIfActivityRequestAborted(signal?: AbortSignal): void {
  if (signal?.aborted) throw new ActivityRequestError("cancelled");
}

/** Bounds the whole operation, including body reads and non-cooperative promises. */
export function runActivityRequest<T>(
  operation: (signal: AbortSignal) => Promise<T>,
  options: { signal?: AbortSignal; timeoutMs?: number } = {}
): Promise<T> {
  if (options.signal?.aborted) return Promise.reject(new ActivityRequestError("cancelled"));
  return new Promise<T>((resolve, reject) => {
    const controller = new AbortController();
    let settled = false;
    const cleanUp = () => {
      clearTimeout(timer);
      options.signal?.removeEventListener("abort", cancel);
    };
    const interrupt = (reason: "cancelled" | "timeout") => {
      if (settled) return;
      settled = true;
      const error = new ActivityRequestError(reason);
      controller.abort(error);
      cleanUp();
      reject(error);
    };
    const cancel = () => interrupt("cancelled");
    const timer = setTimeout(() => interrupt("timeout"), options.timeoutMs ?? ACTIVITY_REQUEST_TIMEOUT_MS);
    options.signal?.addEventListener("abort", cancel, { once: true });
    try {
      operation(controller.signal).then(
        (value) => {
          if (settled) return;
          settled = true;
          cleanUp();
          resolve(value);
        },
        (error: unknown) => {
          if (settled) return;
          settled = true;
          cleanUp();
          reject(error);
        }
      );
    } catch (error) {
      settled = true;
      cleanUp();
      reject(error);
    }
  });
}

export function activityRequestFailure(error: unknown, source: RefreshSource): RefreshFailureResult | undefined {
  if (!(error instanceof ActivityRequestError)) return undefined;
  return { ok: false, source, reason: error.reason, message: error.message, refreshedAt: nowIso() };
}
