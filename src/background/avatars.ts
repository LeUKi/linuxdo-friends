import { avatarTargets, isUsableAvatarCacheEntry, normalizeAvatarUrl } from "../domain/avatar";
import type { AppState, AvatarCacheEntry, ContentScriptAvatarResponse } from "../shared/types";
import { emptyAvatarFetchState, loadAvatarFetchState, saveAvatarFetchState, type AvatarFetchState } from "../storage/avatarFetchStorage";

const REQUEST_INTERVAL = 2_000;
const FAILURE_COOLDOWN = 5 * 60_000;
const IN_FLIGHT_LEASE = 35_000;
type Target = { username: string; avatarUrl: string };
interface Dependencies {
  loadState(): Promise<AppState>;
  request(target: Target, signal: AbortSignal): Promise<ContentScriptAvatarResponse | null>;
  validateCache(entry: AvatarCacheEntry): Promise<boolean>;
  commit(url: string, response: ContentScriptAvatarResponse, isCurrent: () => boolean): Promise<void>;
  canRequest(): boolean;
  pageReady?(): boolean;
  now?(): number;
  loadProgress?(): Promise<AvatarFetchState>;
  saveProgress?(value: AvatarFetchState): Promise<void>;
}

/** The queue only retries on a new explicit enqueue; timers space an existing batch. */
export function createAvatarCacheService(deps: Dependencies) {
  const now = deps.now ?? Date.now;
  let epoch = 0;
  let progress: AvatarFetchState | undefined;
  let serial: Promise<unknown> = Promise.resolve();
  let running: Promise<void> | undefined;
  let controller: AbortController | undefined;
  const pending = new Set<string>();
  const validated = new Map<string, Promise<boolean>>();
  const save = deps.saveProgress ?? saveAvatarFetchState;
  function serialize<T>(operation: () => Promise<T>): Promise<T> {
    const next = serial.then(operation);
    serial = next.catch(() => undefined);
    return next;
  }
  async function readProgress() {
    return progress ??= await (deps.loadProgress ?? loadAvatarFetchState)();
  }
  async function persist() {
    if (!progress) return;
    progress.retryAt = Object.fromEntries(Object.entries(progress.retryAt).filter(([, until]) => until > now()));
    await save(progress);
  }
  function validate(entry: AvatarCacheEntry): Promise<boolean> {
    if (!isUsableAvatarCacheEntry(entry)) return Promise.resolve(false);
    const existing = validated.get(entry.dataUrl);
    if (existing) return existing;
    let timer: ReturnType<typeof setTimeout>;
    const result = Promise.race([
      deps.validateCache(entry).catch(() => false),
      new Promise<boolean>((resolve) => { timer = setTimeout(() => resolve(false), 10_000); })
    ]).finally(() => clearTimeout(timer));
    if (validated.size >= 128) validated.delete(validated.keys().next().value!);
    validated.set(entry.dataUrl, result);
    return result;
  }
  async function enqueue(usernames?: string[], options: { pageReady?: boolean } = {}) {
    const generation = epoch;
    await serialize(async () => {
      const saved = await readProgress();
      const state = await deps.loadState();
      if (generation !== epoch) return;
      // Another worker lifetime may have left a page fetch alive; do not overlap it.
      if (!running && saved.inFlightUntil > now()) return;
      if (saved.receiverUnavailable) {
        if (!options.pageReady || !deps.pageReady?.()) return;
        saved.receiverUnavailable = false;
        await persist();
      }
      if (generation !== epoch || !deps.canRequest() || saved.blockedUntil > now() || (saved.awaitingReady && !deps.pageReady?.())) return;
      for (const target of avatarTargets(state, usernames)) {
        if ((saved.retryAt[target.avatarUrl] ?? 0) <= now()) pending.add(target.avatarUrl);
      }
    });
    start();
  }
  function start() {
    if (running || !pending.size) return;
    const generation = epoch;
    const active = new AbortController();
    controller = active;
    const task = drain(generation, active.signal).catch(() => {
      // Storage failure must stop the batch, never turn into a retry loop.
      if (generation === epoch) pending.clear();
    }).finally(() => {
      if (running !== task) return;
      running = undefined;
      if (controller === active) controller = undefined;
      if (pending.size) start();
    });
    running = task;
  }
  async function drain(generation: number, signal: AbortSignal) {
    const current = () => generation === epoch && !signal.aborted;
    while (current() && pending.size) {
      const source = pending.values().next().value!;
      let state = await deps.loadState();
      if (!current()) return;
      const target = avatarTargets(state).find((item) => item.avatarUrl === source);
      if (!target) { pending.delete(source); continue; }
      const cache = Object.values(state.avatarCache).filter((entry) => normalizeAvatarUrl(entry?.sourceUrl) === source);
      let reusable: AvatarCacheEntry | undefined;
      for (const entry of cache) {
        if (await validate(entry)) { reusable = entry; break; }
        if (!current()) return;
      }
      if (!current()) return;
      if (reusable) {
        const targets = avatarTargets(state).filter((item) => item.avatarUrl === source);
        if (targets.some((item) => !isUsableAvatarCacheEntry(state.avatarCache[item.username]) || state.avatarCache[item.username]?.dataUrl !== reusable.dataUrl || normalizeAvatarUrl(state.avatarCache[item.username]?.sourceUrl) !== source)) {
          await deps.commit(source, { ...reusable, ok: true, requestCount: 0 }, current);
        }
        if (current()) pending.delete(source);
        continue;
      }
      const saved = await readProgress();
      if (!current()) return;
      if (!deps.canRequest() || saved.blockedUntil > now()) { pending.clear(); return; }
      if ((saved.retryAt[source] ?? 0) > now()) { pending.delete(source); continue; }
      await wait(Math.max(0, saved.nextStartAt - now(), saved.lastStartedAt + REQUEST_INTERVAL - now()), signal);
      if (!current()) return;
      state = await deps.loadState();
      if (!current()) return;
      const latest = avatarTargets(state).find((item) => item.avatarUrl === source);
      if (!latest) { pending.delete(source); continue; }
      const started = await serialize(async () => {
        if (!current() || !deps.canRequest()) return false;
        progress!.lastStartedAt = now();
        progress!.nextStartAt = now() + REQUEST_INTERVAL;
        progress!.inFlightUntil = now() + IN_FLIGHT_LEASE;
        progress!.awaitingReady = false;
        progress!.retryAt[source] = now() + IN_FLIGHT_LEASE;
        await persist();
        return current();
      });
      if (!started) { if (current()) pending.clear(); return; }
      let response: ContentScriptAvatarResponse | null;
      try { response = await deps.request(latest, signal); }
      catch { response = { ok: false, reason: "network_error", error: "头像下载失败。" }; }
      if (!current()) return;
      if (response) await deps.commit(source, response, current);
      if (!current()) return;
      await serialize(async () => {
        if (!current()) return;
        pending.delete(source);
        progress!.inFlightUntil = 0;
        // Space after completion too: tab lookup and message delivery can delay actual fetch start.
        progress!.nextStartAt = now() + REQUEST_INTERVAL;
        if (!response || response.ok) delete progress!.retryAt[source];
        else {
          const retryAfter = typeof response.retryAfterMs === "number" && Number.isFinite(response.retryAfterMs) ? response.retryAfterMs : 0;
          const cooldown = Math.max(FAILURE_COOLDOWN, retryAfter);
          progress!.retryAt[source] = now() + cooldown;
          if (["rate_limited", "challenge", "blocked"].includes(response.reason)) {
            progress!.blockedUntil = now() + cooldown;
            progress!.awaitingReady = response.reason === "challenge";
            pending.clear();
          }
        }
        if (!response) { progress!.receiverUnavailable = true; pending.clear(); }
        await persist();
      });
    }
  }
  function cancel() {
    epoch += 1;
    controller?.abort();
    pending.clear();
    validated.clear();
  }
  async function reset() {
    cancel();
    await serialize(async () => {
      progress = emptyAvatarFetchState();
      await save(progress);
    });
  }
  return { enqueue, cancel, reset, async idle() { while (running) await running; } };
}

function wait(ms: number, signal: AbortSignal): Promise<void> {
  if (ms <= 0 || signal.aborted) return Promise.resolve();
  return new Promise((resolve) => {
    const finish = () => { clearTimeout(timer); signal.removeEventListener("abort", finish); resolve(); };
    const timer = setTimeout(finish, ms);
    signal.addEventListener("abort", finish, { once: true });
  });
}
