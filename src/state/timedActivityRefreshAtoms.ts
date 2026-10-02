import { atom } from "jotai";
import { sendCommand } from "../messages/client";
import type { TimedActivitySessionCommand } from "../shared/types";
import type { Getter, Setter } from "jotai";
import {
  defaultTimedActivityRefreshSession,
  isTimedActivityRefreshSessionStorageChange,
  loadTimedActivityRefreshSessionState,
  type TimedActivityRefreshSession,
  type TimedActivityRefreshSessionPatch
} from "../storage/timedActivityRefreshSessionStorage";
import { addSessionStorageChangeListener } from "../storage/sessionStorageAdapter";

const sessionValueAtom = atom<TimedActivityRefreshSession>(defaultTimedActivityRefreshSession());
const sessionResponseRevisionAtom = atom(0);

// Direct authoritative updates (including stop replies) invalidate all older reads.
export const timedActivityRefreshSessionAtom = atom(
  (get) => get(sessionValueAtom),
  (get, set, session: TimedActivityRefreshSession) => {
    set(sessionResponseRevisionAtom, get(sessionResponseRevisionAtom) + 1);
    set(sessionValueAtom, session);
  }
);

export const applyTimedActivityRefreshSessionAtom = atom(null, (_get, set, session: TimedActivityRefreshSession) => {
  set(timedActivityRefreshSessionAtom, session);
});

let timedActivityRefreshSessionStorageListenerRegistered = false;
const timedActivityRefreshSessionSubscribers = new Set<Setter>();

export const loadTimedActivityRefreshSessionAtom = atom(null, async (get, set) => {
  await applySessionResponse(get, set, () => runSessionCommand({ type: "timedActivitySession", operation: "read" }).catch(() => loadTimedActivityRefreshSessionState()));
});

const reloadObservedSessionAtom = atom(null, async (get, set) => {
  await applySessionResponse(get, set, () => loadTimedActivityRefreshSessionState());
});

export const observeTimedActivityRefreshSessionAtom = atom(null, (_get, set) => {
  if (typeof chrome === "undefined" || !chrome.storage?.onChanged) return undefined;
  timedActivityRefreshSessionSubscribers.add(set);
  if (!timedActivityRefreshSessionStorageListenerRegistered) {
    const storageListener = (changes: Record<string, chrome.storage.StorageChange>, areaName: string) => {
      if (areaName !== "session") return;
      if (!isTimedActivityRefreshSessionStorageChange(changes)) return;
      timedActivityRefreshSessionSubscribers.forEach((subscriber) => {
        void subscriber(reloadObservedSessionAtom).catch(() => undefined);
      });
    };
    addSessionStorageChangeListener(storageListener);
    timedActivityRefreshSessionStorageListenerRegistered = true;
  }
  return () => {
    timedActivityRefreshSessionSubscribers.delete(set);
  };
});

export const patchTimedActivityRefreshSessionAtom = atom(null, async (get, set, patch: TimedActivityRefreshSessionPatch) => {
  return applySessionResponse(get, set, () => runSessionCommand(Object.keys(patch).length ? { type: "timedActivitySession", operation: "patch", patch } : { type: "timedActivitySession", operation: "read" }));
});

export const registerTimedActivityRefreshSurfaceAtom = atom(null, async (get, set, surfaceId: string) => {
  await applySessionResponse(get, set, () => runSessionCommand({ type: "timedActivitySession", operation: "register", surfaceId }).catch(() => loadTimedActivityRefreshSessionState()));
});

export const unregisterTimedActivityRefreshSurfaceAtom = atom(null, async (get, set, surfaceId: string) => {
  await applySessionResponse(get, set, () => runSessionCommand({ type: "timedActivitySession", operation: "unregister", surfaceId }).catch(() => loadTimedActivityRefreshSessionState()));
});

export const claimTimedActivityRefreshControllerAtom = atom(null, async (get, set, surfaceId: string) => {
  return applySessionResponse(get, set, () => runSessionCommand({ type: "timedActivitySession", operation: "claim", surfaceId }));
});

export function resetTimedActivityRefreshSessionObserverForTest() {
  timedActivityRefreshSessionStorageListenerRegistered = false;
  timedActivityRefreshSessionSubscribers.clear();
}

async function runSessionCommand(command: TimedActivitySessionCommand): Promise<TimedActivityRefreshSession> {
  const response = await sendCommand<TimedActivityRefreshSession>(command);
  if (!response.ok) throw new Error(response.error);
  return response.data;
}

async function applySessionResponse(get: Getter, set: Setter, load: () => Promise<TimedActivityRefreshSession>): Promise<TimedActivityRefreshSession> {
  const revision = get(sessionResponseRevisionAtom) + 1;
  set(sessionResponseRevisionAtom, revision);
  const session = await load();
  if (get(sessionResponseRevisionAtom) === revision) set(sessionValueAtom, session);
  // Callers must not continue a cancelled round using a rejected stale snapshot.
  return get(sessionValueAtom);
}
