import { createSignal, onSettled } from "solid-js";
import { useToast } from "../components/UndoToast";
import type { PassAndPlayStore } from "./passAndPlayStorage";
import type { StorageLike } from "./storage";

export interface PassAndPlaySessionOptions<T extends object, M extends string> {
  store: PassAndPlayStore<T>;
  historyKey: string;
  defaultMode: M;
  getMode: (state: T) => M;
  isOver: (state: T) => boolean;
  hasProgress: (state: T) => boolean;
  createFresh: (mode: M) => T;
  persistFreshOnMount?: boolean;
  storage?: StorageLike;
  onBack: () => void;
  onStorageError?: () => void;
  onResetTransient?: () => void;
}

export function createPassAndPlaySession<T extends object, M extends string>(
  options: PassAndPlaySessionOptions<T, M>,
) {
  const toast = useToast();

  const initialSnap = options.store.loadSnapshot(options.storage);
  const saved = initialSnap.state;
  const resumable = saved && !options.isOver(saved) ? saved : null;
  const initial =
    resumable ?? options.createFresh(saved ? options.getMode(saved) : options.defaultMode);

  const [stateBox, setStateBox] = createSignal<{ value: T }>({ value: initial });
  const state = () => stateBox().value;
  const setState = (next: T) => setStateBox({ value: next });
  const [showNewGamePicker, setShowNewGamePicker] = createSignal(false);

  let persistedRaw: string | null | undefined = initialSnap.raw;
  let poppedByHistory = false;
  let disposed = false;
  let undoToastId: number | null = null;
  let pendingNewGameUndo: T | null = null;

  function dismissUndoToast() {
    if (undoToastId !== null) {
      const id = undoToastId;
      undoToastId = null;
      toast.dismissToast(id);
    }
  }

  function applyExternalSync(
    syncedState: T | null,
    syncedRaw: string | null | undefined,
    notifyConflict = false,
  ) {
    pendingNewGameUndo = null;
    dismissUndoToast();
    setShowNewGamePicker(false);
    options.onResetTransient?.();
    persistedRaw = syncedRaw;
    setState(syncedState ?? options.createFresh(options.defaultMode));
    if (notifyConflict) {
      toast.showToast(
        syncedState
          ? "Synced latest progress from another tab"
          : "Saved game was cleared in another tab",
      );
    }
  }

  function writeState(next: T, preserveNewGameUndo = false): boolean {
    if (!preserveNewGameUndo) {
      pendingNewGameUndo = null;
    }
    dismissUndoToast();
    const res = options.store.saveStateChecked(next, persistedRaw, options.storage);
    if (res.status === "conflict") {
      applyExternalSync(res.current, res.raw, true);
      return false;
    }
    if (res.status === "saved") {
      persistedRaw = res.raw;
    } else {
      options.onStorageError?.();
    }
    setState(next);
    return true;
  }

  function commitState(next: T): boolean {
    return writeState(next, false);
  }

  function showStateUndoToast(message: string, prev: T) {
    if (disposed) return;
    undoToastId = toast.showToast(message, () => {
      undoToastId = null;
      pendingNewGameUndo = null;
      if (disposed) return false;
      setShowNewGamePicker(false);
      if (writeState(prev, false)) {
        options.onResetTransient?.();
      }
      return true;
    });
  }

  function startNewGame(mode: M): boolean {
    setShowNewGamePicker(false);
    const prev = state();
    const activePendingUndo =
      pendingNewGameUndo !== null && undoToastId !== null && toast.isToastActive(undoToastId)
        ? pendingNewGameUndo
        : null;
    const restorePrev = options.hasProgress(prev) ? prev : activePendingUndo;
    const fresh = options.createFresh(mode);
    if (!writeState(fresh, restorePrev !== null)) return false;
    options.onResetTransient?.();

    if (restorePrev !== null) {
      pendingNewGameUndo = restorePrev;
      showStateUndoToast("Started a new game", restorePrev);
    }
    return true;
  }

  function selectFreshMode(mode: M): boolean {
    if (mode === options.getMode(state())) return true;
    return startNewGame(mode);
  }

  onSettled(() => {
    if (!resumable && options.persistFreshOnMount) {
      writeState(initial, false);
    }
    try {
      window.history.pushState({ [options.historyKey]: true }, "");
    } catch {
      // Ignore restricted history contexts.
    }
    const onPopState = () => {
      poppedByHistory = true;
      options.onBack();
    };
    const onStorage = (e: StorageEvent) => {
      if (e.key !== null && e.key !== options.store.storageKey) {
        return;
      }
      if (!options.storage) options.store.clearMemoryFallback();
      const synced = options.store.loadSnapshot(options.storage);
      applyExternalSync(synced.state, synced.raw);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && showNewGamePicker()) {
        setShowNewGamePicker(false);
      }
    };
    window.addEventListener("popstate", onPopState);
    window.addEventListener("storage", onStorage);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      disposed = true;
      pendingNewGameUndo = null;
      dismissUndoToast();
      window.removeEventListener("popstate", onPopState);
      window.removeEventListener("storage", onStorage);
      window.removeEventListener("keydown", onKeyDown);
    };
  });

  function handleBackClick() {
    pendingNewGameUndo = null;
    dismissUndoToast();
    if (
      !poppedByHistory &&
      window.history.state &&
      (window.history.state as Record<string, unknown>)[options.historyKey]
    ) {
      window.history.back();
      return;
    }
    options.onBack();
  }

  return {
    state,
    showNewGamePicker,
    setShowNewGamePicker,
    commitState,
    showStateUndoToast,
    dismissUndoToast,
    startNewGame,
    selectFreshMode,
    handleBackClick,
  };
}
