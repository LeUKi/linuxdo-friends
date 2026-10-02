import type { EmojiCatalogState } from "../domain/emojiCatalog";
import { defaultEmojiImageProgress, normalizeEmojiImageProgress, normalizeEmojiImageDownloadUrl, type EmojiImageProgress } from "../domain/emojiImages";
import type { EmojiImageStore } from "../storage/emojiImageStorage";
import type { fetchEmojiImage } from "../api/emojiImages";

export const EMOJI_IMAGE_ALARM = "linuxdoFriends.emojiImages";
const RETRY_DELAY_MS = 24 * 60 * 60 * 1000;
const PROGRESS_INTERVAL_MS = 250;
const REQUEST_INTERVAL_MS = 2_000;

type FetchResult = Awaited<ReturnType<typeof fetchEmojiImage>>;
interface EmojiImageDependencies {
  catalog(): Promise<EmojiCatalogState>;
  isBundled?(url: string): boolean;
  loadProgress(): Promise<EmojiImageProgress>;
  saveProgress(progress: EmojiImageProgress): Promise<void>;
  store: EmojiImageStore;
  fetchImage(url: string, signal: AbortSignal, beforeFallbackRequest?: () => Promise<boolean>): Promise<FetchResult>;
  schedule(when: number): Promise<void>;
  cancelSchedule?(): Promise<void>;
  now?: () => number;
}
interface StartOptions { manual?: boolean; pageReady?: boolean; retryFailed?: boolean }
interface Target { url: string; names: string[]; error?: string }
interface ImageRun {
  generation: number;
  epoch: number;
  controller: AbortController;
  signature: string;
  targets: Target[];
  deferredFailures: Map<string, string>;
  deferredRetryAt?: string;
  pageRecoveryUsed: boolean;
  initialCachedUrls?: Set<string>;
  downloadedUrls: Set<string>;
  hasNewFailures: boolean;
  queue: Target[];
  bundledStoredBytes: number;
}

export function createEmojiImageService(deps: EmojiImageDependencies) {
  const now = deps.now ?? Date.now;
  let progress = defaultEmojiImageProgress();
  let initialized: Promise<void> | undefined;
  let controls: Promise<void> = Promise.resolve();
  let writes: Promise<void> = Promise.resolve();
  let generation = 0;
  let active: ImageRun | undefined;
  let progressTimer: ReturnType<typeof setTimeout> | undefined;
  let watchdogAt: number | undefined;
  let nextRequestAt = 0;
  let priorityUrls: string[] = [];

  function initialize() {
    return initialized ??= deps.loadProgress().then((value) => {
      progress = normalizeEmojiImageProgress(value);
      const lastStarted = Date.parse(progress.lastRequestStartedAt ?? "");
      nextRequestAt = Number.isFinite(lastStarted) ? lastStarted + REQUEST_INTERVAL_MS : 0;
      // A terminated worker may have sent its request before the timestamp write completed.
      if (progress.phase === "scanning" || progress.phase === "downloading") nextRequestAt = Math.max(nextRequestAt, now() + REQUEST_INTERVAL_MS);
    });
  }
  function control<T>(action: () => Promise<T>): Promise<T> {
    const task = controls.then(async () => { await initialize(); return action(); });
    controls = task.then(() => undefined, () => undefined);
    return task;
  }
  function current(run: ImageRun) { return active === run && run.generation === generation; }
  function snapshot(): EmojiImageProgress { return { ...progress, failures: progress.failures.map((failure) => ({ ...failure })) }; }
  function clearProgressTimer() {
    if (progressTimer !== undefined) clearTimeout(progressTimer);
    progressTimer = undefined;
  }
  function persist(): Promise<void> {
    clearProgressTimer();
    const value = snapshot();
    const savingGeneration = generation;
    const task = writes.then(async () => {
      if (savingGeneration === generation) await deps.saveProgress(value);
    });
    writes = task.catch(() => undefined);
    return task;
  }
  async function publish(patch: Partial<EmojiImageProgress>, immediate = false) {
    progress = { ...progress, ...patch, revision: progress.revision + 1, updatedAt: new Date(now()).toISOString() };
    if (immediate) return persist();
    if (progressTimer === undefined) {
      progressTimer = setTimeout(() => {
        progressTimer = undefined;
        void control(async () => {
          try { await persist(); }
          catch (error) { await pauseForStorage(error); }
        }).catch(() => undefined);
      }, PROGRESS_INTERVAL_MS);
    }
  }
  async function replaceProgress(next: Partial<EmojiImageProgress>) {
    progress = { ...defaultEmojiImageProgress(), lastRequestStartedAt: progress.lastRequestStartedAt, clearedEpoch: progress.clearedEpoch, ...next, revision: progress.revision };
    await publish({}, true);
  }
  function invalidate() {
    generation += 1;
    active?.controller.abort();
    active = undefined;
    watchdogAt = undefined;
    clearProgressTimer();
  }
  async function safeSchedule(when: number) {
    try { await deps.schedule(when); } catch { /* A later startup or manual action can resume from persisted progress. */ }
  }
  async function scheduleWatchdog() {
    if (watchdogAt !== undefined && watchdogAt > now()) return;
    watchdogAt = now() + 60_000;
    await safeSchedule(watchdogAt);
  }
  async function cancelSchedule() {
    watchdogAt = undefined;
    try { await deps.cancelSchedule?.(); } catch { /* Persisted paused/completed state makes a stale alarm harmless. */ }
  }
  function selection(catalog: EmojiCatalogState) {
    const all = imageTargets(catalog);
    const bundled = all.filter((target) => !target.error && deps.isBundled?.(target.url)).length;
    const targets = all.filter((target) => target.error || !deps.isBundled?.(target.url));
    return { bundled, targets };
  }
  function orderQueue(run: ImageRun) {
    const priority = new Map(priorityUrls.map((url, index) => [url, index]));
    run.queue.sort((left, right) => (priority.get(left.url) ?? Infinity) - (priority.get(right.url) ?? Infinity));
  }
  async function waitForRequestSlot(run: ImageRun) {
    while (current(run) && now() < nextRequestAt) {
      await new Promise<void>((resolve) => {
        const stop = () => { clearTimeout(timer); run.controller.signal.removeEventListener("abort", stop); resolve(); };
        const timer = setTimeout(stop, Math.max(1, nextRequestAt - now()));
        run.controller.signal.addEventListener("abort", stop, { once: true });
        if (run.controller.signal.aborted) stop();
      });
    }
    return current(run);
  }
  async function beforeFallbackRequest(run: ImageRun) {
    if (!await waitForRequestSlot(run)) return false;
    return control(async () => {
      if (!current(run) || now() < nextRequestAt) return false;
      nextRequestAt = now() + REQUEST_INTERVAL_MS;
      try { await publish({ lastRequestStartedAt: new Date(now()).toISOString() }, true); }
      catch (error) { await pauseForStorage(error); return false; }
      return current(run);
    });
  }
  async function updateRestrictedCounts(targets: Target[], bundled: number) {
    let images: Awaited<ReturnType<EmojiImageStore["inventory"]>>["images"] = [];
    try { images = (await deps.store.inventory()).images; } catch { /* Built-in assets remain usable when dynamic storage is unavailable. */ }
    const available = new Set(images.map((image) => image.url));
    const wanted = new Set(targets.map((target) => target.url));
    const cached = targets.filter((target) => !target.error && available.has(target.url)).length;
    const failures = progress.failures.filter((failure) => wanted.has(failure.url) && !available.has(failure.url));
    await publish({ bundled, total: targets.length, cached, reused: cached, downloaded: 0, failed: failures.length, failures, processed: cached + failures.length, bytes: images.filter((image) => !deps.isBundled?.(image.url)).reduce((total, image) => total + image.byteLength, 0) }, true);
  }
  async function committedCounts(run: ImageRun | undefined, failed = progress.failed): Promise<Partial<EmojiImageProgress>> {
    const inventory = await deps.store.inventory();
    const bytes = inventory.images.filter((image) => !deps.isBundled?.(image.url)).reduce((total, image) => total + image.byteLength, 0);
    if (!run) return { bytes };
    const available = new Set(inventory.images.map((image) => image.url));
    const cachedUrls = run.targets.filter((target) => !target.error && available.has(target.url)).map((target) => target.url);
    const reused = cachedUrls.filter((url) => !run.downloadedUrls.has(url) && (!run.initialCachedUrls || run.initialCachedUrls.has(url))).length;
    return { bytes, cached: cachedUrls.length, reused, downloaded: cachedUrls.length - reused, processed: Math.min(progress.total, cachedUrls.length + failed) };
  }
  async function pauseForStorage(error: unknown) {
    const run = active;
    invalidate();
    let epoch = progress.cacheEpoch;
    let counts: Partial<EmojiImageProgress> = {};
    try { epoch = await deps.store.beginBatch(); counts = await committedCounts(run); } catch { /* Storage can be unavailable while preserving the old files. */ }
    const retryAt = new Date(now() + RETRY_DELAY_MS).toISOString();
    try {
      await publish({ ...counts, phase: "paused", pauseReason: "storage", userPaused: false, lastError: errorMessage(error), retryAt, cacheEpoch: epoch }, true);
    } catch { /* Keep the in-memory error available when storage itself is full. */ }
    await safeSchedule(Date.parse(retryAt));
  }
  async function stopForFailure(run: ImageRun, url: string, result: Extract<FetchResult, { ok: false }>) {
    if (!current(run)) return;
    const reason = result.reason === "challenge" ? "challenge" : result.reason === "rate_limited" ? "rate_limited" : "network_error";
    const requestedDelay = result.retryAfterMs ?? (result.reason === "rate_limited" ? RETRY_DELAY_MS : 0);
    const cooldown = Number.isFinite(requestedDelay) ? Math.min(Math.max(0, requestedDelay), 8_640_000_000_000_000 - now()) : RETRY_DELAY_MS;
    const retryAt = new Date(now() + Math.max(RETRY_DELAY_MS, cooldown)).toISOString();
    invalidate();
    try {
      const epoch = await deps.store.beginBatch();
      const failed = progress.failed + 1;
      const counts = await committedCounts(run, failed);
      await publish({
        ...counts, phase: "paused", userPaused: false, pauseReason: reason, cacheEpoch: epoch,
        failed,
        failures: [...progress.failures, { url, message: result.message }], lastError: result.message,
        retryAt, rateLimitUntil: cooldown ? new Date(now() + cooldown).toISOString() : undefined,
        pageRecoveryUsed: run.pageRecoveryUsed
      }, true);
      await safeSchedule(Date.parse(retryAt));
    } catch (error) { await pauseForStorage(error); }
  }
  async function finish(run: ImageRun) {
    if (!current(run)) return;
    if (!await deps.store.prune(run.targets.filter((target) => !target.error).map((target) => target.url), run.epoch)) throw new Error("图片缓存已变化，请重试。");
    const counts = await committedCounts(run);
    const partial = progress.failed > 0;
    const retryAt = partial ? !run.hasNewFailures && run.deferredRetryAt ? run.deferredRetryAt : new Date(now() + RETRY_DELAY_MS).toISOString() : undefined;
    await publish({ ...counts, phase: partial ? "partial" : "complete", retryAt, lastError: partial ? "部分表情图片未能缓存。" : undefined }, true);
    active = undefined;
    watchdogAt = undefined;
    if (retryAt) await safeSchedule(Date.parse(retryAt));
    else await cancelSchedule();
  }

  async function runImages(run: ImageRun) {
    try {
      const inventory = await deps.store.inventory();
      if (!current(run)) return;
      if (inventory.epoch !== run.epoch) throw new Error("图片缓存已变化，请重试。");
      const existing = new Map(inventory.images.map((image) => [image.url, image]));
      run.initialCachedUrls = new Set(existing.keys());
      run.bundledStoredBytes = inventory.images.filter((image) => deps.isBundled?.(image.url)).reduce((total, image) => total + image.byteLength, 0);
      const queue = run.queue;
      const failures: EmojiImageProgress["failures"] = [];
      let reused = 0;
      for (const target of run.targets) {
        if (!current(run)) return;
        if (target.error) {
          failures.push({ url: target.url, message: target.error });
          if (!run.deferredFailures.has(target.url)) run.hasNewFailures = true;
          continue;
        }
        const record = existing.get(target.url);
        if (record) {
          if (target.names.some((name) => !record.names.includes(name)) && !await deps.store.link(target.url, target.names, run.epoch)) {
            if (!current(run)) return;
            const latest = await deps.store.inventory();
            if (latest.epoch !== run.epoch || latest.images.some((image) => image.url === target.url)) throw new Error("图片缓存已变化，请重试。");
            queue.push(target);
            continue;
          }
          reused += 1;
        } else if (run.deferredFailures.has(target.url)) {
          failures.push({ url: target.url, message: run.deferredFailures.get(target.url)! });
        } else queue.push(target);
      }
      await control(async () => {
        if (!current(run)) return;
        await publish({ phase: queue.length ? "downloading" : "scanning", reused, cached: reused, processed: reused + failures.length, failed: failures.length, failures, bytes: Math.max(0, inventory.bytes - run.bundledStoredBytes) });
        if (!queue.length) await finish(run);
        else await scheduleWatchdog();
      });
      if (!current(run)) return;
      while (current(run) && run.queue.length) {
        if (!await waitForRequestSlot(run)) return;
        const launched = await control(async () => {
          if (!current(run) || !run.queue.length || now() < nextRequestAt) return undefined;
          orderQueue(run);
          const target = run.queue.shift()!;
          const startedAt = now();
          nextRequestAt = startedAt + REQUEST_INTERVAL_MS;
          const saving = publish({ lastRequestStartedAt: new Date(startedAt).toISOString() }, true);
          let pending: Promise<FetchResult>;
          try { pending = deps.fetchImage(target.url, run.controller.signal, () => beforeFallbackRequest(run)).catch((error): FetchResult => ({ ok: false, reason: "network_error", message: errorMessage(error) })); }
          catch (error) { pending = Promise.resolve({ ok: false, reason: "network_error", message: errorMessage(error) }); }
          try { await saving; }
          catch (error) { await pauseForStorage(error); return undefined; }
          return { target, pending };
        });
        if (!launched) continue;
        const { target, pending } = launched;
        const result = await pending;
        if (!current(run)) return;
        if (!result.ok) {
          const failure = result;
          await control(async () => {
            if (!current(run)) return;
            if (failure.reason !== "invalid_response") return stopForFailure(run, target.url, failure);
            run.hasNewFailures = true;
            await publish({ processed: progress.processed + 1, failed: progress.failed + 1, failures: [...progress.failures, { url: target.url, message: failure.message }] });
          });
          continue;
        }
        const saved = await deps.store.put({ url: target.url, names: target.names, blob: result.blob, contentType: result.contentType, byteLength: result.byteLength, cachedAt: new Date(now()).toISOString() }, run.epoch);
        if (saved.stored) run.downloadedUrls.add(target.url);
        if (!current(run)) return;
        if (!saved.stored) throw new Error("图片缓存已变化，请重试。");
        await control(async () => {
          if (!current(run)) return;
          await publish({ processed: progress.processed + 1, cached: progress.cached + 1, downloaded: progress.downloaded + 1, bytes: Math.max(0, saved.bytes - run.bundledStoredBytes) });
        });
      }
      await control(async () => { if (current(run)) await finish(run); });
    } catch (error) {
      await control(async () => { if (current(run)) await pauseForStorage(error); });
    }
  }

  function start(options: StartOptions = {}): Promise<EmojiImageProgress> {
    return control(async () => {
      const manual = options.manual === true || options.retryFailed === true;
      const catalog = await deps.catalog();
      const { targets, bundled } = selection(catalog);
      if (!targets.length && (bundled > 0 || catalog.lastSuccessAt)) {
        const reconcileBytes = progress.bytes > 0 || Boolean(active);
        if (active) {
          invalidate();
          try { progress.cacheEpoch = await deps.store.beginBatch(); } catch { /* Built-ins do not depend on IndexedDB. */ }
        }
        let bytes = 0;
        if (reconcileBytes) {
          try { bytes = (await deps.store.inventory()).images.filter((image) => !deps.isBundled?.(image.url)).reduce((sum, image) => sum + image.byteLength, 0); }
          catch { bytes = progress.bytes; }
        }
        const userPaused = progress.userPaused && !manual;
        await replaceProgress({ bundled, bytes, phase: userPaused ? "paused" : "complete", userPaused, pauseReason: userPaused ? progress.pauseReason : undefined, rateLimitUntil: progress.rateLimitUntil, cacheEpoch: progress.cacheEpoch });
        await cancelSchedule();
        return snapshot();
      }
      if (progress.userPaused && !manual) { await updateRestrictedCounts(targets, bundled); return snapshot(); }
      const cooldown = Date.parse(progress.rateLimitUntil ?? "");
      if (Number.isFinite(cooldown) && cooldown > now()) {
        await updateRestrictedCounts(targets, bundled);
        await safeSchedule(cooldown);
        return snapshot();
      }
      const pageRecovery = options.pageReady === true && progress.pauseReason === "challenge" && !progress.pageRecoveryUsed;
      const retryAt = Date.parse(progress.retryAt ?? "");
      const deferred = Number.isFinite(retryAt) && retryAt > now();
      if (!manual && !pageRecovery && deferred && progress.phase !== "partial") {
        await updateRestrictedCounts(targets, bundled);
        await safeSchedule(retryAt);
        return snapshot();
      }
      const signature = JSON.stringify(targets.map((target) => ({ url: target.url, names: [...target.names].sort(), error: target.error })).sort((left, right) => left.url.localeCompare(right.url)));
      if (active?.signature === signature) { if (progress.bundled !== bundled) await publish({ bundled }); await scheduleWatchdog(); return snapshot(); }
      if (active) invalidate();
      if (!targets.length && !catalog.lastSuccessAt) {
        if (progress.phase === "catalog" && !progress.userPaused) return snapshot();
        await replaceProgress({ phase: "catalog", bundled, bytes: progress.bytes, cacheEpoch: progress.cacheEpoch });
        return snapshot();
      }
      try {
        const epoch = await deps.store.beginBatch();
        generation += 1;
        const run: ImageRun = {
          generation, epoch, controller: new AbortController(), signature, targets,
          deferredFailures: !manual && !pageRecovery && deferred ? new Map(progress.failures.map((failure) => [failure.url, failure.message])) : new Map(),
          deferredRetryAt: !manual && !pageRecovery && deferred ? progress.retryAt : undefined,
          pageRecoveryUsed: pageRecovery || (manual && deferred && progress.pageRecoveryUsed === true), downloadedUrls: new Set(), hasNewFailures: false, queue: [], bundledStoredBytes: 0
        };
        active = run;
        await replaceProgress({ bundled, phase: "scanning", jobId: `emoji-images:${now()}:${generation}`, total: targets.length, cacheEpoch: epoch, pageRecoveryUsed: run.pageRecoveryUsed });
        void runImages(run).catch(() => undefined);
      } catch (error) { await pauseForStorage(error); }
      return snapshot();
    });
  }

  return {
    async get() { await initialize(); return snapshot(); },
    start,
    prioritize: (urls: string[]) => control(async () => {
      const allowed = new Set(selection(await deps.catalog()).targets.filter((target) => !target.error).map((target) => target.url));
      priorityUrls = [...new Set(urls.flatMap((url) => {
        try { const normalized = normalizeEmojiImageDownloadUrl(url); return allowed.has(normalized) ? [normalized] : []; } catch { return []; }
      }))];
      if (active) orderQueue(active);
      return snapshot();
    }),
    pause: () => control(async () => {
      const run = active;
      invalidate();
      try {
        const epoch = await deps.store.beginBatch();
        const counts = await committedCounts(run);
        await publish({ ...counts, phase: "paused", userPaused: true, pauseReason: "user", cacheEpoch: epoch }, true);
        await cancelSchedule();
      } catch (error) {
        try { await publish({ phase: "paused", userPaused: true, pauseReason: "user", lastError: errorMessage(error) }, true); } catch { /* get() still exposes the paused state. */ }
      }
      return snapshot();
    }),
    clear: () => control(async () => {
      invalidate();
      try {
        const epoch = await deps.store.clear();
        const { bundled } = selection(await deps.catalog());
        await replaceProgress({ bundled, phase: "paused", userPaused: true, pauseReason: "cleared", cacheEpoch: epoch, clearedEpoch: epoch, rateLimitUntil: progress.rateLimitUntil });
        await cancelSchedule();
      } catch (error) {
        try { await publish({ phase: "paused", userPaused: true, pauseReason: "storage", lastError: errorMessage(error) }, true); } catch { /* get() still exposes the error. */ }
      }
      return snapshot();
    }),
    reset: () => control(async () => {
      invalidate();
      const epoch = await deps.store.clear();
      const { bundled, targets } = selection(await deps.catalog());
      await replaceProgress({ bundled, phase: bundled && !targets.length ? "complete" : "idle", cacheEpoch: epoch, clearedEpoch: epoch });
      await cancelSchedule();
    }),
    async reconcile() { await start(); },
    catalogStarted: () => control(async () => {
      if (!active && !progress.userPaused && progress.phase !== "paused" && progress.phase !== "partial" && progress.phase !== "catalog") await publish({ phase: "catalog", lastError: undefined }, true);
    }),
    catalogFailed: (message: string) => control(async () => {
      if (!active && !progress.userPaused && progress.phase === "catalog") await publish({ phase: "error", lastError: message }, true);
    })
  };
}

function imageTargets(catalog: EmojiCatalogState): Target[] {
  const targets = new Map<string, Target>();
  for (const entry of catalog.entries) {
    if (!entry.url) continue;
    let url = entry.url;
    let error: string | undefined;
    try { url = normalizeEmojiImageDownloadUrl(entry.url); }
    catch { error = "图片地址不受支持。"; }
    const existing = targets.get(url);
    if (existing) { if (!existing.names.includes(entry.name)) existing.names.push(entry.name); }
    else targets.set(url, { url, names: [entry.name], ...(error ? { error } : {}) });
  }
  return [...targets.values()];
}

function errorMessage(error: unknown): string {
  return error !== null && typeof error === "object" && "message" in error && typeof error.message === "string" ? error.message : "图片缓存暂不可用。";
}
