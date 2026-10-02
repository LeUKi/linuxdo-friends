import { emojiCatalogDueAt, emptyEmojiCatalog, EMOJI_RETRY_DELAY_MS, parseEmojiCatalog, type EmojiCatalogState } from "../domain/emojiCatalog";
import type { ContentScriptEmojiResponse } from "../shared/types";

export const EMOJI_CATALOG_ALARM = "linuxdoFriends.emojiCatalog";

interface EmojiCatalogDependencies {
  load(): Promise<EmojiCatalogState>;
  save(state: EmojiCatalogState): Promise<void>;
  request(): Promise<ContentScriptEmojiResponse>;
  requestFromPage(): Promise<ContentScriptEmojiResponse | null>;
  isBusy(): boolean;
  recordAttempts(attemptedAts: string[]): Promise<void>;
  schedule(when: number): Promise<void>;
  requestStarted?(): Promise<void>;
  updated?(state: EmojiCatalogState): Promise<void>;
  now?: () => number;
}

export function createEmojiCatalogService(deps: EmojiCatalogDependencies) {
  let inFlight: Promise<EmojiCatalogState> | undefined;
  let generation = 0;
  const now = deps.now ?? Date.now;

  function retryDelay(value: unknown): number {
    return typeof value === "number" && value > 0 ? Math.min(value, Math.max(0, 8_640_000_000_000_000 - now())) : 0;
  }

  function deadline(delay: number): string {
    return new Date(Math.min(8_640_000_000_000_000, now() + delay)).toISOString();
  }

  async function schedule(state: EmojiCatalogState) {
    await deps.schedule(Math.max(now() + 1_000, emojiCatalogDueAt(state, now())));
  }

  async function update(options: { force?: boolean; pageReady?: boolean }, runGeneration: number) {
    const previous = await deps.load();
    const recoverWithPage = options.pageReady === true && previous.waitingForPage === true;
    if (previous.rateLimitUntil && Date.parse(previous.rateLimitUntil) > now()) {
      if (recoverWithPage) await deps.schedule(Math.max(now() + 1_000, Date.parse(previous.rateLimitUntil)));
      else await schedule(previous);
      return previous;
    }
    if (!options.force && !recoverWithPage && emojiCatalogDueAt(previous, now()) > now()) {
      await schedule(previous);
      return previous;
    }
    if (deps.isBusy()) {
      await deps.schedule(now() + 60_000);
      return options.force ? { ...previous, lastError: "后台任务正在运行，请稍后更新表情目录。" } : previous;
    }
    const attemptedAt = new Date(now()).toISOString();
    if (deps.requestStarted) await deps.requestStarted();
    if (runGeneration !== generation) return deps.load();
    // Consume the page recovery flag before issuing a request, including after worker restarts.
    if (recoverWithPage) await deps.save({ ...previous, waitingForPage: false });
    let response: ContentScriptEmojiResponse | null;
    const attempts: string[] = [];
    try {
      response = recoverWithPage ? await deps.requestFromPage() : await deps.request();
      attempts.push(...(response?.requestAttemptedAts ?? []));
      if (response && !response.ok && !recoverWithPage && response.reason !== "rate_limited" && retryDelay(response.retryAfterMs) === 0) {
        const fallback = await deps.requestFromPage();
        if (fallback) {
          attempts.push(...(fallback.requestAttemptedAts ?? []));
          if (fallback.ok || fallback.reason !== "unavailable") response = fallback;
        }
      }
    } catch {
      response = { ok: false, reason: "network_error", error: "表情目录请求失败，继续使用已有缓存。" };
    }
    if (runGeneration !== generation) return deps.load();
    let next: EmojiCatalogState;
    try {
      if (!response?.ok) throw new Error(response?.error ?? "没有可用的 linux.do 页面，继续使用缓存。");
      next = { schemaVersion: 1, entries: parseEmojiCatalog(response.catalog), lastAttemptAt: attemptedAt, lastSuccessAt: new Date(now()).toISOString() };
    } catch (error) {
      const retry = response && !response.ok ? retryDelay(response.retryAfterMs) : 0;
      next = {
        ...previous,
        lastAttemptAt: attemptedAt,
        nextRetryAt: deadline(Math.max(EMOJI_RETRY_DELAY_MS, retry)),
        rateLimitUntil: retry > 0 ? deadline(retry) : undefined,
        lastError: error instanceof Error ? error.message : "表情目录更新失败。",
        waitingForPage: !recoverWithPage && response?.ok === false && response.reason === "challenge"
      };
    }
    if (runGeneration !== generation) return deps.load();
    await deps.save(next);
    if (runGeneration !== generation) return deps.load();
    await deps.recordAttempts(attempts);
    if (runGeneration === generation) {
      await schedule(next);
      await deps.updated?.(next);
    }
    return next;
  }

  return {
    get: deps.load,
    get active() { return inFlight; },
    refresh(options: { force?: boolean; pageReady?: boolean } = {}): Promise<EmojiCatalogState> {
      if (inFlight) return inFlight;
      const run = update(options, generation);
      inFlight = run;
      void run.finally(() => { if (inFlight === run) inFlight = undefined; }).catch(() => undefined);
      return run;
    },
    async reconcile() { await schedule(await deps.load()); },
    async reset() {
      generation += 1;
      const previous = inFlight;
      if (previous) await previous.catch(() => undefined);
      await deps.save(emptyEmojiCatalog());
      await deps.schedule(now() + 60_000);
    }
  };
}
