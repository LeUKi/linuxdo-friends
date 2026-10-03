export const AVATAR_FETCH_STORAGE_KEY = "linuxdoFriendsAvatarFetch";

export interface AvatarFetchState {
  lastStartedAt: number;
  nextStartAt: number;
  inFlightUntil: number;
  blockedUntil: number;
  awaitingReady: boolean;
  receiverUnavailable: boolean;
  retryAt: Record<string, number>;
}

export function emptyAvatarFetchState(): AvatarFetchState {
  return { lastStartedAt: 0, nextStartAt: 0, inFlightUntil: 0, blockedUntil: 0, awaitingReady: false, receiverUnavailable: false, retryAt: {} };
}

export async function loadAvatarFetchState(): Promise<AvatarFetchState> {
  const stored = await chrome.storage.local.get(AVATAR_FETCH_STORAGE_KEY);
  const value = stored[AVATAR_FETCH_STORAGE_KEY] as Partial<AvatarFetchState> | undefined;
  const timestamp = (input: unknown) => typeof input === "number" && Number.isFinite(input) && input > 0 ? input : 0;
  return {
    lastStartedAt: timestamp(value?.lastStartedAt),
    nextStartAt: timestamp(value?.nextStartAt),
    inFlightUntil: timestamp(value?.inFlightUntil),
    blockedUntil: timestamp(value?.blockedUntil),
    awaitingReady: value?.awaitingReady === true,
    receiverUnavailable: value?.receiverUnavailable === true,
    retryAt: Object.fromEntries(Object.entries(value?.retryAt && typeof value.retryAt === "object" ? value.retryAt : {}).filter(([, at]) => timestamp(at) > Date.now()))
  };
}

export async function saveAvatarFetchState(state: AvatarFetchState): Promise<void> {
  await chrome.storage.local.set({ [AVATAR_FETCH_STORAGE_KEY]: state });
}
