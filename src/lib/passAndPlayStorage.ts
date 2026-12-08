import type { StorageLike } from "./storage";

export type PassAndPlaySaveResult<T> =
  | { status: "saved"; raw: string }
  | { status: "conflict"; current: T | null; raw: string | null }
  | { status: "error" };

export interface PassAndPlaySnapshot<T> {
  state: T | null;
  raw: string | null | undefined;
}

export interface PassAndPlayStore<T> {
  readonly storageKey: string;
  loadSnapshot: (storage?: StorageLike) => PassAndPlaySnapshot<T>;
  loadState: (storage?: StorageLike) => T | null;
  saveStateChecked: (
    state: T,
    expectedRaw: string | null | undefined,
    storage?: StorageLike,
  ) => PassAndPlaySaveResult<T>;
  saveState: (state: T, storage?: StorageLike) => boolean;
  clearMemoryFallback: () => void;
  hasResumable: (storage?: StorageLike) => boolean;
}

function resolveStorage(storage?: StorageLike): StorageLike | null {
  if (storage) return storage;
  try {
    if (typeof window !== "undefined" && window.localStorage) {
      return window.localStorage;
    }
  } catch {
    // Ignore unavailable storage.
  }
  return null;
}

export function createPassAndPlayStore<T>(options: {
  storageKey: string;
  parse: (raw: unknown) => T | null;
  isResumable: (state: T) => boolean;
}): PassAndPlayStore<T> {
  const { storageKey, parse, isResumable } = options;
  let memoryFallback: T | null = null;
  let memoryFallbackBaseRaw: string | null | undefined = undefined;

  function clearMemoryFallback(): void {
    memoryFallback = null;
    memoryFallbackBaseRaw = undefined;
  }

  function parseRaw(raw: string | null): T | null {
    if (raw === null) return null;
    try {
      return parse(JSON.parse(raw));
    } catch {
      return null;
    }
  }

  function loadSnapshot(storage?: StorageLike): PassAndPlaySnapshot<T> {
    if (!storage && memoryFallback !== null) {
      return { state: memoryFallback, raw: memoryFallbackBaseRaw };
    }
    const target = resolveStorage(storage);
    if (!target) return { state: null, raw: undefined };
    try {
      const raw = target.getItem(storageKey);
      return { state: parseRaw(raw), raw };
    } catch {
      return { state: null, raw: undefined };
    }
  }

  function loadState(storage?: StorageLike): T | null {
    return loadSnapshot(storage).state;
  }

  function saveStateChecked(
    state: T,
    expectedRaw: string | null | undefined,
    storage?: StorageLike,
  ): PassAndPlaySaveResult<T> {
    const target = resolveStorage(storage);
    if (!target) {
      if (!storage) {
        memoryFallback = state;
        memoryFallbackBaseRaw = undefined;
      }
      return { status: "error" };
    }
    try {
      if (expectedRaw !== undefined) {
        const currentRaw = target.getItem(storageKey);
        if (currentRaw !== expectedRaw) {
          if (!storage) clearMemoryFallback();
          return {
            status: "conflict",
            current: parseRaw(currentRaw),
            raw: currentRaw,
          };
        }
      }
      const raw = JSON.stringify(state);
      target.setItem(storageKey, raw);
      if (!storage) clearMemoryFallback();
      return { status: "saved", raw };
    } catch {
      if (!storage) {
        memoryFallback = state;
        memoryFallbackBaseRaw = expectedRaw;
      }
      return { status: "error" };
    }
  }

  function saveState(state: T, storage?: StorageLike): boolean {
    return saveStateChecked(state, undefined, storage).status === "saved";
  }

  function hasResumable(storage?: StorageLike): boolean {
    const state = loadState(storage);
    return state !== null && isResumable(state);
  }

  return {
    storageKey,
    loadSnapshot,
    loadState,
    saveStateChecked,
    saveState,
    clearMemoryFallback,
    hasResumable,
  };
}
