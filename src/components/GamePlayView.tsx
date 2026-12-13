import { createEffect, createMemo, createSignal, For, Match, onSettled, Show, Switch } from "solid-js";
import type {
  CrossmathPuzzle,
  CrossmathState,
  DigitsPuzzle,
  DigitsSolution,
  DigitsState,
  EquationSearchPuzzle,
  EquationSearchSolution,
  EquationSearchState,
  KenKenPuzzle,
  KenKenState,
  LoadedPuzzle,
  Make1Puzzle,
  Make1Solution,
  Make1State,
  MiniSudokuPuzzle,
  MiniSudokuState,
  NerdlePuzzle,
  NerdleSolution,
  NerdleState,
  NoTouchPuzzle,
  NoTouchState,
  PlayAction,
  PlaySessionResponse,
} from "../lib/games";
import { formatEquationDisplay, gameMeta, localDateISO } from "../lib/games";
import type { LocalProgressStore } from "../lib/storage";
import {
  digitsStarsForDistance,
  digitsTierLabel,
  formatDigitsDiff,
  formatDigitsStars,
  isSolvedDigitsLocked,
  parseDigitsPuzzle,
  parseDigitsState,
  PlayError,
  replayDigitsStrict,
} from "../puzzles";
import { CrossmathBoard } from "./boards/CrossmathBoard";
import { DigitsBoard } from "./boards/DigitsBoard";
import { EquationSearchBoard } from "./boards/EquationSearchBoard";
import { KenKenBoard } from "./boards/KenKenBoard";
import { Make1Board } from "./boards/Make1Board";
import { MiniSudokuBoard } from "./boards/MiniSudokuBoard";
import { NerdleBoard } from "./boards/NerdleBoard";
import { NoTouchBoard } from "./boards/NoTouchBoard";
import { useToast } from "./UndoToast";

function summarizeDigitsSession(session: PlaySessionResponse) {
  if (session.puzzle.gameType !== "digits") return null;
  const puzzle = parseDigitsPuzzle(session.puzzleData);
  if (!puzzle) return null;
  const state = parseDigitsState(session.progress.stateData, puzzle);
  if (!state) return null;
  const replay = replayDigitsStrict(puzzle, state.steps);
  const reachedTarget = replay.ok && replay.value.reachedTarget;
  const banked = state.bankedValue;
  const bankedInfo =
    banked !== undefined
      ? (() => {
          const stars = digitsStarsForDistance(Math.abs(banked - puzzle.target));
          return {
            value: banked,
            stars,
            starsText: formatDigitsStars(stars),
            diffText: formatDigitsDiff(banked, puzzle.target),
            tierLabel: digitsTierLabel(stars),
          };
        })()
      : null;
  return {
    puzzle,
    state,
    reachedTarget,
    lockedWhenSolved: isSolvedDigitsLocked(puzzle, state),
    bankedInfo,
  };
}

export function GamePlayView(props: {
  puzzle: LoadedPuzzle;
  session: PlaySessionResponse;
  store: LocalProgressStore;
  externalSyncGen?: number;
  loadingNext: boolean;
  onUpdateSession: (next: PlaySessionResponse) => void;
  onPlayNext: (excludeId: string) => void;
  onBack: () => void;
}) {
  const toast = useToast();
  const [actionError, setActionError] = createSignal<string | null>(null);
  const [hintNote, setHintNote] = createSignal<string | null>(null);
  const [wrongCells, setWrongCells] = createSignal<Set<string>>(new Set());
  const [confirmGiveUp, setConfirmGiveUp] = createSignal(false);

  let poppedByHistory = false;
  let disposed = false;
  let resetUndoToastId: number | null = null;
  let lastPuzzleKey: string | null = null;

  function dismissResetUndoToast() {
    if (resetUndoToastId !== null) {
      const id = resetUndoToastId;
      resetUndoToastId = null;
      toast.dismissToast(id);
    }
  }

  // Reset per-puzzle transient banners when switching puzzles or receiving an external cross-tab sync.
  createEffect(
    () => `${props.session.puzzle.id}:${props.externalSyncGen ?? 0}`,
    (puzzleKey) => {
      if (puzzleKey === lastPuzzleKey) return;
      lastPuzzleKey = puzzleKey;
      dismissResetUndoToast();
      setHintNote(null);
      setWrongCells(new Set<string>());
      setConfirmGiveUp(false);
      setActionError(null);
    },
  );

  onSettled(() => {
    try {
      window.history.pushState({ mathBitesPlay: true }, "");
    } catch {
      // Ignore restricted history contexts.
    }
    const onPopState = () => {
      poppedByHistory = true;
      props.onBack();
    };
    window.addEventListener("popstate", onPopState);
    return () => {
      disposed = true;
      dismissResetUndoToast();
      window.removeEventListener("popstate", onPopState);
    };
  });

  function handleBackClick() {
    dismissResetUndoToast();
    if (!poppedByHistory && window.history.state?.mathBitesPlay) {
      window.history.back();
      return;
    }
    props.onBack();
  }

  const digitsSummary = createMemo(() => summarizeDigitsSession(props.session));

  const isSolved = createMemo(() => props.session.progress.status === "solved");
  const isLocked = createMemo(() => {
    const status = props.session.progress.status;
    if (status === "given_up") return true;
    if (status !== "solved") return false;
    const ds = digitsSummary();
    return ds ? ds.lockedWhenSolved : true;
  });
  const isBankedOpen = createMemo(
    () => isSolved() && !isLocked() && digitsSummary()?.bankedInfo !== null,
  );
  const allows = (action: string) => props.session.allowedActions.includes(action);

  function runAction(action: PlayAction): { session: PlaySessionResponse; rev: number } | null {
    setActionError(null);
    try {
      const res = props.store.applyAction(
        props.puzzle,
        action,
        localDateISO(),
        props.session.progress.rev,
      );
      props.onUpdateSession(res.session);
      return res;
    } catch (err) {
      if (err instanceof PlayError && err.kind === "conflict") {
        setWrongCells(new Set<string>());
        setHintNote(null);
        setConfirmGiveUp(false);
        props.onUpdateSession(props.store.buildSession(props.puzzle));
        toast.showToast("Synced latest progress from another tab");
        return null;
      }
      setActionError(err instanceof Error ? err.message : "Could not apply move");
      return null;
    }
  }

  function handleStateChange(nextState: unknown, opts?: { preserveFeedback?: boolean }) {
    if (isLocked()) return;
    if (!opts?.preserveFeedback) {
      setWrongCells(new Set<string>());
      setHintNote(null);
    }
    setConfirmGiveUp(false);
    runAction({ action: "save_state", stateData: nextState });
  }

  function handleSubmitClose() {
    if (isLocked()) return;
    setConfirmGiveUp(false);
    setHintNote(null);
    const res = runAction({ action: "submit_close" });
    if (!res) return;
    const banked = summarizeDigitsSession(res.session)?.bankedInfo;
    if (banked) {
      toast.showToast(
        `Banked ${banked.value} (${banked.starsText}) - keep trying for exact, or move on`,
      );
    }
  }

  async function handleSubmitGuess(guess: string, guessIndex: number): Promise<boolean> {
    setHintNote(null);
    setConfirmGiveUp(false);
    return runAction({ action: "submit_guess", guess, guessIndex }) !== null;
  }

  async function handleSelectLine(
    start: [number, number],
    end: [number, number],
  ): Promise<boolean> {
    setHintNote(null);
    setConfirmGiveUp(false);
    return runAction({ action: "select_line", start, end }) !== null;
  }

  function handleCheck() {
    if (isLocked()) return;
    setConfirmGiveUp(false);
    const res = runAction({ action: "check" });
    if (!res) return;
    const updated = res.session;
    if (updated.hintMessage) {
      setWrongCells(new Set<string>());
      setHintNote(updated.hintMessage);
      return;
    }
    const wrong = updated.wrongCells ?? [];
    setWrongCells(new Set(wrong));
    if (wrong.length === 0) {
      toast.showToast("Looks good so far");
    } else {
      toast.showToast(`${wrong.length} ${wrong.length === 1 ? "cell" : "cells"} need another look`);
    }
  }

  function handleHint() {
    if (isLocked()) return;
    setConfirmGiveUp(false);
    const res = runAction({ action: "hint" });
    if (!res) return;
    setWrongCells(new Set<string>());
    if (res.session.hintMessage) {
      setHintNote(res.session.hintMessage);
    }
  }

  function handleReset() {
    if (isLocked()) return;
    setConfirmGiveUp(false);
    const puzzle = props.puzzle;
    const res = runAction({ action: "reset" });
    if (!res) return;
    setWrongCells(new Set<string>());
    setHintNote(null);

    const prev = res.session.previousStateData;
    const expectedRev = res.rev;
    if (prev && !disposed && props.session.puzzle.id === puzzle.id) {
      resetUndoToastId = toast.showToast("Board reset", () => {
        resetUndoToastId = null;
        if (disposed || props.session.puzzle.id !== puzzle.id) return;
        const restored = props.store.undoReset(puzzle, prev, expectedRev, localDateISO());
        props.onUpdateSession(restored);
      });
    }
  }

  function handleGiveUp() {
    if (isLocked()) return;
    if (!confirmGiveUp()) {
      setConfirmGiveUp(true);
      return;
    }
    setConfirmGiveUp(false);
    runAction({ action: "give_up" });
    setWrongCells(new Set<string>());
  }

  const solutionRevealText = createMemo(() => {
    const sol = props.session.solution;
    if (!sol) return null;
    if (props.session.puzzle.gameType === "nerdle") {
      const ns = sol as NerdleSolution;
      return formatEquationDisplay(ns.equation);
    }
    if (props.session.puzzle.gameType === "equation_search") {
      const es = sol as EquationSearchSolution;
      return es.equations.map((e) => formatEquationDisplay(e.text)).join(" · ");
    }
    if (props.session.puzzle.gameType === "make_1") {
      const ms = sol as Make1Solution;
      return `${formatEquationDisplay(ms.expression)} = 1`;
    }
    return null;
  });

  // When a board game is given up (or Digits exact solution is revealed after banking), display the verified solution on the board.
  const effectiveState = createMemo(() => {
    const sess = props.session;
    const ds = digitsSummary();
    if (sess.solution && (sess.progress.status === "given_up" || Boolean(ds?.state.revealed))) {
      const gt = sess.puzzle.gameType;
      if (gt === "mini_sudoku" || gt === "kenken") {
        return { grid: (sess.solution as { grid: number[][] }).grid };
      }
      if (gt === "crossmath") {
        return { values: (sess.solution as { values: Record<string, string> }).values };
      }
      if (gt === "no_touch") {
        return { values: (sess.solution as { values: number[] }).values };
      }
      if (gt === "digits") {
        return { steps: (sess.solution as DigitsSolution).steps };
      }
    }
    return sess.progress.stateData;
  });

  const completionHeading = createMemo(() => {
    if (!isSolved()) return "Solution revealed";
    const ds = digitsSummary();
    if (!ds) return "✓ Solved";
    if (ds.state.revealed && ds.bankedInfo) {
      return `✓ Solved · ${ds.bankedInfo.starsText} ${ds.bankedInfo.tierLabel}`;
    }
    return ds.reachedTarget ? "✓ Solved · ★★★ Exact" : "✓ Solved";
  });

  const revealButtonLabel = createMemo(() => {
    const banked = isBankedOpen() ? digitsSummary()?.bankedInfo : null;
    if (confirmGiveUp()) {
      return banked ? `Confirm reveal (keeps ${banked.starsText})` : "Confirm reveal";
    }
    return banked ? "Reveal exact" : "Reveal";
  });

  return (
    <div class="min-h-dvh flex flex-col" data-game-play={props.session.puzzle.gameType}>
      <header class="sticky top-0 z-30 bg-base-100 border-b border-base-300 pt-[calc(0.4rem+env(safe-area-inset-top))] pb-2 pl-[calc(0.75rem+env(safe-area-inset-left))] pr-[calc(0.75rem+env(safe-area-inset-right))]">
        <div class="mx-auto w-full max-w-lg flex items-center justify-between gap-2">
          <button
            type="button"
            class="btn btn-ghost btn-sm px-2 font-semibold touch-manipulation"
            onClick={handleBackClick}
          >
            ← Home
          </button>

          <div class="flex flex-col items-center min-w-0">
            <div class="flex items-center gap-1.5">
              <span class="font-bold text-sm truncate">
                {gameMeta(props.session.puzzle.gameType).label}
              </span>
              <span class="badge badge-xs badge-soft badge-primary capitalize">
                {props.session.puzzle.difficulty}
              </span>
            </div>
            <Show when={props.session.puzzle.title}>
              {(title) => (
                <span class="text-[11px] text-muted truncate max-w-[180px]">{title()}</span>
              )}
            </Show>
          </div>

          <div class="w-16" aria-hidden="true" />
        </div>
      </header>

      <main class="flex-1 mx-auto w-full max-w-lg px-3.5 pt-3 pb-[calc(1.5rem+env(safe-area-inset-bottom))] flex flex-col items-center gap-3">
        <Show when={!isLocked()}>
          <div class="flex flex-wrap items-center justify-center gap-1.5 w-full">
            <Show when={allows("hint")}>
              <button
                type="button"
                class="btn btn-xs btn-outline bg-base-100 touch-manipulation"
                onClick={handleHint}
              >
                Hint
              </button>
            </Show>
            <Show when={allows("check")}>
              <button
                type="button"
                class="btn btn-xs btn-outline bg-base-100 touch-manipulation"
                onClick={handleCheck}
              >
                Check
              </button>
            </Show>
            <Show when={allows("reset")}>
              <button
                type="button"
                class="btn btn-xs btn-outline bg-base-100 touch-manipulation"
                onClick={handleReset}
              >
                Reset
              </button>
            </Show>
            <Show when={allows("give_up")}>
              <button
                type="button"
                class={[
                  "btn btn-xs touch-manipulation",
                  confirmGiveUp() ? "btn-error" : "btn-ghost text-muted",
                ]}
                onClick={handleGiveUp}
              >
                {revealButtonLabel()}
              </button>
            </Show>
          </div>
        </Show>

        <details class="w-full max-w-sm rounded-xl border border-base-300 bg-base-100 px-3 py-1.5 text-xs">
          <summary class="cursor-pointer font-medium text-muted select-none list-none flex items-center justify-between">
            <span>How to play {gameMeta(props.session.puzzle.gameType).label}</span>
            <span aria-hidden="true">▾</span>
          </summary>
          <ul class="mt-2 mb-1 pl-4 list-disc space-y-1 text-base-content/85">
            <For each={gameMeta(props.session.puzzle.gameType).rules}>
              {(rule) => <li>{rule}</li>}
            </For>
          </ul>
        </details>

        <Show when={actionError()}>
          {(msg) => (
            <div class="alert alert-error alert-soft py-2 px-3 text-xs w-full max-w-sm" role="alert">
              {msg()}
            </div>
          )}
        </Show>

        <Show when={hintNote()}>
          {(msg) => (
            <div class="alert alert-info alert-soft py-2 px-3 text-xs w-full max-w-sm" role="status">
              {msg()}
            </div>
          )}
        </Show>

        <Show when={isBankedOpen() ? digitsSummary()?.bankedInfo : null}>
          {(banked) => (
            <section
              class="w-full max-w-sm rounded-2xl border border-success/40 bg-success/10 px-3.5 py-2.5 flex items-center justify-between gap-3"
              role="status"
            >
              <div class="min-w-0 text-left">
                <div class="text-sm font-bold tabular-nums text-base-content">
                  ✓ Banked {banked().value} · {banked().diffText} ({banked().starsText})
                </div>
                <div class="text-xs text-muted">Keep trying for exact (★★★), or move on.</div>
              </div>
              <button
                type="button"
                disabled={props.loadingNext}
                class="btn btn-primary btn-sm font-bold shrink-0 touch-manipulation"
                onClick={() => props.onPlayNext(props.session.puzzle.id)}
              >
                <Show
                  when={!props.loadingNext}
                  fallback={<span class="loading loading-spinner loading-xs" />}
                >
                  Next Puzzle →
                </Show>
              </button>
            </section>
          )}
        </Show>

        <Show when={isLocked()}>
          <section
            class={[
              "w-full max-w-sm rounded-2xl border p-4 flex flex-col gap-3 text-center",
              isSolved()
                ? "bg-success/12 border-success/40"
                : "bg-base-100 border-base-300",
            ]}
            role="status"
          >
            <div class="flex flex-col gap-0.5">
              <h2 class="text-lg font-extrabold tracking-tight">{completionHeading()}</h2>
              <Show when={digitsSummary()?.state.revealed ? digitsSummary()?.bankedInfo : null}>
                {(banked) => (
                  <p class="text-xs text-muted tabular-nums">
                    Banked {banked().value} ({banked().diffText}) · Exact solution shown below
                  </p>
                )}
              </Show>
              <Show when={solutionRevealText()}>
                {(text) => (
                  <p class="font-mono font-bold text-base text-base-content">{text()}</p>
                )}
              </Show>
              <Show when={props.session.puzzle.authorNote}>
                {(note) => <p class="text-xs text-muted">{note()}</p>}
              </Show>
            </div>
            <div class="flex items-center gap-2">
              <button
                type="button"
                disabled={props.loadingNext}
                class="btn btn-primary flex-1 font-bold touch-manipulation"
                onClick={() => props.onPlayNext(props.session.puzzle.id)}
              >
                <Show
                  when={!props.loadingNext}
                  fallback={<span class="loading loading-spinner loading-xs" />}
                >
                  Next Puzzle →
                </Show>
              </button>
              <button
                type="button"
                class="btn btn-outline touch-manipulation"
                onClick={handleBackClick}
              >
                Home
              </button>
            </div>
          </section>
        </Show>

        <For each={[props.session.puzzle.id]}>
          {() => (
            <Switch>
              <Match when={props.session.puzzle.gameType === "mini_sudoku"}>
                <MiniSudokuBoard
                  puzzle={props.session.puzzleData as MiniSudokuPuzzle}
                  state={effectiveState() as MiniSudokuState}
                  wrongCells={wrongCells()}
                  disabled={isLocked()}
                  onChangeState={handleStateChange}
                />
              </Match>
              <Match when={props.session.puzzle.gameType === "kenken"}>
                <KenKenBoard
                  puzzle={props.session.puzzleData as KenKenPuzzle}
                  state={effectiveState() as KenKenState}
                  wrongCells={wrongCells()}
                  disabled={isLocked()}
                  onChangeState={handleStateChange}
                />
              </Match>
              <Match when={props.session.puzzle.gameType === "nerdle"}>
                <NerdleBoard
                  puzzle={props.session.puzzleData as NerdlePuzzle}
                  state={effectiveState() as NerdleState}
                  disabled={isLocked()}
                  submitting={false}
                  onSubmitGuess={handleSubmitGuess}
                />
              </Match>
              <Match when={props.session.puzzle.gameType === "crossmath"}>
                <CrossmathBoard
                  puzzle={props.session.puzzleData as CrossmathPuzzle}
                  state={effectiveState() as CrossmathState}
                  wrongCells={wrongCells()}
                  disabled={isLocked()}
                  onChangeState={handleStateChange}
                />
              </Match>
              <Match when={props.session.puzzle.gameType === "no_touch"}>
                <NoTouchBoard
                  puzzle={props.session.puzzleData as NoTouchPuzzle}
                  state={effectiveState() as NoTouchState}
                  wrongCells={wrongCells()}
                  disabled={isLocked()}
                  onChangeState={handleStateChange}
                />
              </Match>
              <Match when={props.session.puzzle.gameType === "equation_search"}>
                <EquationSearchBoard
                  puzzle={props.session.puzzleData as EquationSearchPuzzle}
                  state={effectiveState() as EquationSearchState}
                  disabled={isLocked()}
                  submitting={false}
                  onSelectLine={handleSelectLine}
                />
              </Match>
              <Match when={props.session.puzzle.gameType === "digits"}>
                <DigitsBoard
                  puzzle={props.session.puzzleData as DigitsPuzzle}
                  state={effectiveState() as DigitsState}
                  disabled={isLocked()}
                  isRevealed={
                    props.session.progress.status === "given_up" ||
                    Boolean(digitsSummary()?.state.revealed)
                  }
                  onChangeState={handleStateChange}
                  onSubmitClose={handleSubmitClose}
                />
              </Match>
              <Match when={props.session.puzzle.gameType === "make_1"}>
                <Make1Board
                  puzzle={props.session.puzzleData as Make1Puzzle}
                  state={effectiveState() as Make1State}
                  disabled={isLocked()}
                  onChangeState={handleStateChange}
                />
              </Match>
            </Switch>
          )}
        </For>
      </main>
    </div>
  );
}
