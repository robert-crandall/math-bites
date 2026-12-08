import { createSignal, Match, onSettled, Show, Switch } from "solid-js";
import { getCatalogIndex, loadPuzzleById } from "../lib/catalog";
import type {
  Difficulty,
  GameType,
  LoadedPuzzle,
  OverviewResponse,
  PlaySessionResponse,
} from "../lib/games";
import { localDateISO } from "../lib/games";
import {
  defaultProgressStore,
  PROGRESS_KEY_PREFIX,
  type LocalProgressStore,
} from "../lib/storage";
import {
  clearMemoryConnectFourFallback,
  CONNECT_FOUR_STORAGE_KEY,
  hasResumableConnectFour,
} from "../lib/connectFour";
import {
  clearMemoryMake15Fallback,
  hasResumableMake15,
  MAKE_15_STORAGE_KEY,
} from "../lib/make15";
import {
  clearMemoryMathBumpFallback,
  hasResumableMathBump,
  MATH_BUMP_STORAGE_KEY,
} from "../lib/mathBump";
import {
  clearMemorySumSlidersFallback,
  hasResumableSumSliders,
  SUM_SLIDERS_STORAGE_KEY,
} from "../lib/sumSliders";
import {
  clearMemoryTicTacToeFallback,
  hasResumableTicTacToe,
  TIC_TAC_TOE_STORAGE_KEY,
} from "../lib/ticTacToe";
import { ConnectFourView } from "./ConnectFourView";
import { GamePlayView } from "./GamePlayView";
import { Make15View } from "./Make15View";
import { MathBumpView } from "./MathBumpView";
import { QuickPlayHome } from "./QuickPlayHome";
import { SumSlidersView } from "./SumSlidersView";
import { ThemePicker } from "./ThemePicker";
import { TicTacToeView } from "./TicTacToeView";
import { ToastProvider, useToast } from "./UndoToast";

export function AppShell(props: { store?: LocalProgressStore }) {
  return (
    <ToastProvider>
      <AppShellContent store={props.store ?? defaultProgressStore} />
    </ToastProvider>
  );
}

const DIFFICULTY_STORAGE_KEY = "mathBites.difficulty";

function loadSavedDifficulty(): Difficulty | null {
  try {
    const raw = window.localStorage.getItem(DIFFICULTY_STORAGE_KEY);
    if (raw === "easy" || raw === "medium" || raw === "hard") return raw;
  } catch {
    // Ignore unavailable storage.
  }
  return null;
}

function AppShellContent(props: { store: LocalProgressStore }) {
  const toast = useToast();
  const catalog = getCatalogIndex();
  const [view, setView] = createSignal<
    "home" | "play" | "tic_tac_toe" | "sum_sliders" | "connect_four" | "math_bump" | "make_15"
  >("home");
  const [overview, setOverview] = createSignal<OverviewResponse>(
    props.store.getOverview(catalog, localDateISO()),
  );
  const [resumableTicTacToe, setResumableTicTacToe] = createSignal(hasResumableTicTacToe());
  const [resumableSumSliders, setResumableSumSliders] = createSignal(hasResumableSumSliders());
  const [resumableConnectFour, setResumableConnectFour] = createSignal(hasResumableConnectFour());
  const [resumableMathBump, setResumableMathBump] = createSignal(hasResumableMathBump());
  const [resumableMake15, setResumableMake15] = createSignal(hasResumableMake15());
  const [loadError, setLoadError] = createSignal<string | null>(null);
  const [storageWarning, setStorageWarning] = createSignal(props.store.isMemoryOnly());
  const [difficulty, setDifficultyState] = createSignal<Difficulty | null>(loadSavedDifficulty());
  const [launching, setLaunching] = createSignal(false);
  const [activePuzzle, setActivePuzzle] = createSignal<LoadedPuzzle | null>(null);
  const [activeSession, setActiveSession] = createSignal<PlaySessionResponse | null>(null);
  const [externalSyncGen, setExternalSyncGen] = createSignal(0);
  let launchGeneration = 0;

  function syncStorageWarning() {
    if (props.store.isMemoryOnly() && !storageWarning()) {
      setStorageWarning(true);
    }
  }

  function refreshOverview() {
    setOverview(props.store.getOverview(catalog, localDateISO()));
    setResumableTicTacToe(hasResumableTicTacToe());
    setResumableSumSliders(hasResumableSumSliders());
    setResumableConnectFour(hasResumableConnectFour());
    setResumableMathBump(hasResumableMathBump());
    setResumableMake15(hasResumableMake15());
    syncStorageWarning();
  }

  function setDifficulty(next: Difficulty | null) {
    setDifficultyState(next);
    try {
      if (next) {
        window.localStorage.setItem(DIFFICULTY_STORAGE_KEY, next);
      } else {
        window.localStorage.removeItem(DIFFICULTY_STORAGE_KEY);
      }
    } catch {
      syncStorageWarning();
    }
  }

  onSettled(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key === null || e.key === DIFFICULTY_STORAGE_KEY) {
        setDifficultyState(loadSavedDifficulty());
        if (e.key !== null) return;
      }
      if (e.key === null || e.key === TIC_TAC_TOE_STORAGE_KEY) {
        clearMemoryTicTacToeFallback();
        setResumableTicTacToe(hasResumableTicTacToe());
        if (e.key !== null) return;
      }
      if (e.key === null || e.key === SUM_SLIDERS_STORAGE_KEY) {
        clearMemorySumSlidersFallback();
        setResumableSumSliders(hasResumableSumSliders());
        if (e.key !== null) return;
      }
      if (e.key === null || e.key === CONNECT_FOUR_STORAGE_KEY) {
        clearMemoryConnectFourFallback();
        setResumableConnectFour(hasResumableConnectFour());
        if (e.key !== null) return;
      }
      if (e.key === null || e.key === MATH_BUMP_STORAGE_KEY) {
        clearMemoryMathBumpFallback();
        setResumableMathBump(hasResumableMathBump());
        if (e.key !== null) return;
      }
      if (e.key === null || e.key === MAKE_15_STORAGE_KEY) {
        clearMemoryMake15Fallback();
        setResumableMake15(hasResumableMake15());
        if (e.key !== null) return;
      }
      if (e.key !== null && !e.key.startsWith(PROGRESS_KEY_PREFIX)) return;
      refreshOverview();
      const current = activePuzzle();
      if (
        view() === "play" &&
        current &&
        (e.key === null || e.key === `${PROGRESS_KEY_PREFIX}${current.id}`)
      ) {
        setActiveSession(props.store.buildSession(current));
        setExternalSyncGen((n) => n + 1);
      }
    };

    const onDayRefresh = () => {
      if (document.visibilityState === "hidden") return;
      refreshOverview();
    };

    window.addEventListener("storage", onStorage);
    window.addEventListener("focus", onDayRefresh);
    document.addEventListener("visibilitychange", onDayRefresh);
    return () => {
      window.removeEventListener("storage", onStorage);
      window.removeEventListener("focus", onDayRefresh);
      document.removeEventListener("visibilitychange", onDayRefresh);
    };
  });

  async function openPuzzleById(puzzleId: string) {
    const gen = ++launchGeneration;
    setLaunching(true);
    setLoadError(null);
    try {
      const loaded = await loadPuzzleById(puzzleId);
      if (gen !== launchGeneration) return;
      if (!loaded) {
        toast.showToast("Puzzle not found in catalog");
        refreshOverview();
        return;
      }
      setActivePuzzle(loaded);
      setActiveSession(props.store.buildSession(loaded));
      syncStorageWarning();
      setView("play");
    } catch {
      if (gen !== launchGeneration) return;
      setLoadError("Could not load puzzle pack. Reload the app if a new version was deployed.");
      toast.showToast("Could not load puzzle pack");
    } finally {
      if (gen === launchGeneration) {
        setLaunching(false);
      }
    }
  }

  async function launchNext(gameType?: GameType, excludeId?: string) {
    const nextId = props.store.pickNextPuzzleId(catalog, {
      gameType,
      difficulty: difficulty(),
      excludeId,
    });
    if (!nextId) {
      toast.showToast("No more unsolved puzzles match that filter");
      if (view() === "play") {
        returnHome();
      }
      return;
    }
    await openPuzzleById(nextId);
  }

  function returnHome() {
    launchGeneration += 1;
    setLaunching(false);
    setView("home");
    setActivePuzzle(null);
    setActiveSession(null);
    refreshOverview();
  }

  function handleSessionUpdate(next: PlaySessionResponse) {
    setActiveSession(next);
    syncStorageWarning();
  }

  return (
    <>
      <Show when={storageWarning()}>
        <div
          class="sticky top-0 z-50 bg-warning text-warning-content border-b border-warning/30 pt-[calc(0.45rem+env(safe-area-inset-top))] pb-2 px-4 text-xs text-center"
          role="alert"
        >
          Browser storage is unavailable - progress will only last for this tab.
        </div>
      </Show>

      <Switch
        fallback={
          <div class="min-h-dvh flex flex-col">
            <header class="navbar sticky top-0 z-30 bg-base-100 border-b border-base-300 min-h-0 pt-[calc(0.5rem+env(safe-area-inset-top))] pl-[env(safe-area-inset-left)] pr-[env(safe-area-inset-right)]">
              <div class="mx-auto w-full max-w-4xl px-5 py-3 flex flex-wrap items-center justify-between gap-4">
                <button
                  type="button"
                  class="inline-flex items-center gap-2.5 font-bold text-lg tracking-tight bg-transparent border-0 p-0 text-base-content cursor-pointer rounded-md hover:opacity-80"
                  onClick={returnHome}
                >
                  <img
                    class="size-7 rounded-md shrink-0"
                    src={`${import.meta.env.BASE_URL}icon-192.png`}
                    alt=""
                  />
                  <span>Math Bites</span>
                </button>

                <div class="flex flex-wrap items-center gap-3">
                  <ThemePicker />
                </div>
              </div>
            </header>

            <main class="mx-auto w-full max-w-4xl pt-6 pb-[calc(3.5rem+env(safe-area-inset-bottom))] pl-[calc(1rem+env(safe-area-inset-left))] pr-[calc(1rem+env(safe-area-inset-right))] flex flex-col gap-6">
              <QuickPlayHome
                overview={overview()}
                error={loadError()}
                difficulty={difficulty()}
                launching={launching()}
                hasResumableTicTacToe={resumableTicTacToe()}
                hasResumableSumSliders={resumableSumSliders()}
                hasResumableConnectFour={resumableConnectFour()}
                hasResumableMathBump={resumableMathBump()}
                hasResumableMake15={resumableMake15()}
                onSelectDifficulty={setDifficulty}
                onPlayNext={(gt) => void launchNext(gt)}
                onPlayTicTacToe={() => setView("tic_tac_toe")}
                onPlaySumSliders={() => setView("sum_sliders")}
                onPlayConnectFour={() => setView("connect_four")}
                onPlayMathBump={() => setView("math_bump")}
                onPlayMake15={() => setView("make_15")}
                onResume={(id) => void openPuzzleById(id)}
                onReload={() => window.location.reload()}
              />
            </main>
          </div>
        }
      >
        <Match when={view() === "tic_tac_toe"}>
          <TicTacToeView
            onBack={returnHome}
            onStorageError={() => setStorageWarning(true)}
          />
        </Match>
        <Match when={view() === "sum_sliders"}>
          <SumSlidersView
            onBack={returnHome}
            onStorageError={() => setStorageWarning(true)}
          />
        </Match>
        <Match when={view() === "connect_four"}>
          <ConnectFourView
            onBack={returnHome}
            onStorageError={() => setStorageWarning(true)}
          />
        </Match>
        <Match when={view() === "math_bump"}>
          <MathBumpView
            onBack={returnHome}
            onStorageError={() => setStorageWarning(true)}
          />
        </Match>
        <Match when={view() === "make_15"}>
          <Make15View
            onBack={returnHome}
            onStorageError={() => setStorageWarning(true)}
          />
        </Match>
        <Match when={view() === "play" && activePuzzle() && activeSession()}>
          <GamePlayView
            puzzle={activePuzzle()!}
            session={activeSession()!}
            store={props.store}
            externalSyncGen={externalSyncGen()}
            loadingNext={launching()}
            onUpdateSession={handleSessionUpdate}
            onPlayNext={(excludeId) => void launchNext(undefined, excludeId)}
            onBack={returnHome}
          />
        </Match>
      </Switch>
    </>
  );
}
