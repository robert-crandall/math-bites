import { createEffect, createMemo, createSignal, For, Match, onSettled, Show, Switch } from "solid-js";
import { api } from "../lib/api/client";
import type {
  CrossmathPuzzle,
  CrossmathState,
  DigitsPuzzle,
  DigitsSolution,
  DigitsState,
  EquationSearchPuzzle,
  EquationSearchSolution,
  EquationSearchState,
  GameType,
  KenKenPuzzle,
  KenKenState,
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
  PlayPuzzleRequest,
  PlaySessionResponse,
  PuzzleSummary,
} from "../lib/games";
import {
  extractApiError,
  formatEquationDisplay,
  gameMeta,
  localDateISO,
} from "../lib/games";
import { CrossmathBoard } from "./boards/CrossmathBoard";
import { DigitsBoard } from "./boards/DigitsBoard";
import { EquationSearchBoard } from "./boards/EquationSearchBoard";
import { KenKenBoard } from "./boards/KenKenBoard";
import { Make1Board } from "./boards/Make1Board";
import { MiniSudokuBoard } from "./boards/MiniSudokuBoard";
import { NerdleBoard } from "./boards/NerdleBoard";
import { NoTouchBoard } from "./boards/NoTouchBoard";
import { useToast } from "./UndoToast";

export interface UnsavedDraft {
  puzzle: PuzzleSummary;
  stateData: unknown;
  expectedUpdatedAt: string | null;
}

export function GamePlayView(props: {
  session: PlaySessionResponse;
  unsavedDraft?: UnsavedDraft | null;
  loadingNext: boolean;
  onUpdateSession: (next: PlaySessionResponse) => void;
  onUnsavedChange?: (puzzleId: string, draft: UnsavedDraft | null, ifMatches?: UnsavedDraft) => void;
  onTrackSave?: (promise: Promise<unknown>) => void;
  onPlayNext: (gameType: GameType, excludeId: string) => void;
  onBack: () => void;
}) {
  const toast = useToast();
  const [busy, setBusy] = createSignal(false);
  const [saveState, setSaveState] = createSignal<"idle" | "saving" | "saved" | "error">("idle");
  const [actionError, setActionError] = createSignal<string | null>(null);
  const [hintNote, setHintNote] = createSignal<string | null>(null);
  const [wrongCells, setWrongCells] = createSignal<Set<string>>(new Set());
  const [confirmGiveUp, setConfirmGiveUp] = createSignal(false);

  // Serialized mutation queue with generation tracking so:
  // 1) Older save_state acknowledgments never overwrite newer local optimistic taps.
  // 2) Toolbar commands (Check, Hint, Reset, GiveUp, Undo) wait for any pending save_state first,
  //    and abort if flushing unsaved local edits fails.
  // 3) Every mutation sends expectedUpdatedAt (or expectUnstarted for never-started puzzles)
  //    so concurrent edits from another device trigger a clean 409 reconcile.
  type PendingSaveEntry = {
    puzzleId: string;
    stateData: unknown;
    generation: number;
    draft: UnsavedDraft;
  };
  let saveQueuePromise: Promise<boolean> = Promise.resolve(true);
  let saveInFlight = false;
  let saveGeneration = 0;
  let pendingSave: PendingSaveEntry | null = null;
  let lastFailedSave: PendingSaveEntry | null = null;
  let lastAck: { puzzleId: string; updatedAt: string | null } | null = null;
  let poppedByHistory = false;
  let disposed = false;
  let resetUndoToastId: number | null = null;
  let lastPuzzleId: string | null = null;

  function dismissResetUndoToast() {
    if (resetUndoToastId !== null) {
      const id = resetUndoToastId;
      resetUndoToastId = null;
      toast.dismissToast(id);
    }
  }

  function currentAckToken(puzzleId: string): string | null {
    if (lastAck?.puzzleId === puzzleId) return lastAck.updatedAt;
    if (props.session.puzzle.id === puzzleId) return props.session.progress.updatedAt ?? null;
    return null;
  }

  // Reset per-puzzle transient banners and queue pointers ONLY when the active puzzle ID actually changes.
  createEffect(
    () => props.session.puzzle.id,
    (puzzleId) => {
      if (puzzleId === lastPuzzleId) return;
      lastPuzzleId = puzzleId;
      dismissResetUndoToast();
      setHintNote(null);
      setWrongCells(new Set<string>());
      setConfirmGiveUp(false);
      pendingSave = null;
      saveGeneration += 1;
      const draft = props.unsavedDraft ?? null;
      if (draft) {
        lastAck = { puzzleId, updatedAt: draft.expectedUpdatedAt };
        lastFailedSave = {
          puzzleId,
          stateData: draft.stateData,
          generation: saveGeneration,
          draft,
        };
        setSaveState("error");
        setActionError("Unsaved changes - tap Retry to save");
      } else {
        lastAck = { puzzleId, updatedAt: props.session.progress.updatedAt ?? null };
        lastFailedSave = null;
        setSaveState("idle");
        setActionError(null);
      }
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

  async function handleBackClick() {
    if (busy()) return;
    dismissResetUndoToast();
    if (saveInFlight || pendingSave || lastFailedSave) {
      setBusy(true);
      try {
        await flushSaveQueue();
      } finally {
        if (!disposed) setBusy(false);
      }
      if (disposed) return;
      if (lastFailedSave || pendingSave) {
        toast.showToast("Unsaved edits kept locally - reopen puzzle to retry");
      }
    }
    if (!poppedByHistory && window.history.state?.mathBitesPlay) {
      window.history.back();
      return;
    }
    props.onBack();
  }

  const isTerminal = createMemo(
    () => props.session.progress.status === "solved" || props.session.progress.status === "given_up",
  );
  const isSolved = createMemo(() => props.session.progress.status === "solved");
  const allows = (action: string) => props.session.allowedActions.includes(action);

  async function refreshFromServer(puzzleId: string): Promise<boolean> {
    if (!disposed) setBusy(true);
    try {
      const { data } = await api.GET("/api/puzzles/{id}", {
        params: { path: { id: puzzleId } },
      });
      if (data) {
        if (lastAck?.puzzleId === puzzleId || props.session.puzzle.id === puzzleId) {
          lastAck = { puzzleId, updatedAt: data.progress.updatedAt ?? null };
        }
        if (!disposed && props.session.puzzle.id === puzzleId) {
          saveGeneration += 1;
          props.onUpdateSession(data);
        }
        return true;
      }
      return false;
    } catch {
      return false;
    } finally {
      if (!disposed) setBusy(false);
    }
  }

  async function sendPlay(
    puzzleId: string,
    body: PlayPuzzleRequest,
    opts?: { applyResponse?: boolean; generation?: number; draft?: UnsavedDraft },
  ): Promise<PlaySessionResponse | null> {
    if (!disposed) setActionError(null);
    const hasExplicitPrecondition =
      body.expectedUpdatedAt !== undefined || body.expectUnstarted !== undefined;
    const ackToken = currentAckToken(puzzleId);
    const precondition = hasExplicitPrecondition
      ? {}
      : ackToken
        ? { expectedUpdatedAt: ackToken }
        : { expectUnstarted: true };

    const postPromise = api
      .POST("/api/puzzles/{id}/play", {
        params: { path: { id: puzzleId } },
        body: {
          ...precondition,
          ...body,
          localDate: localDateISO(),
        },
      })
      .catch(() => null);
    props.onTrackSave?.(postPromise);
    const result = await postPromise;
    if (!result) {
      if (!disposed) {
        setActionError("Could not save move. Check your connection and try again.");
      }
      return null;
    }
    const { data, error, response } = result;
    if (error || !data) {
      if (response.status === 409) {
        const synced = await refreshFromServer(puzzleId);
        if (synced) {
          const latestDraft = pendingSave?.draft ?? opts?.draft;
          pendingSave = null;
          lastFailedSave = null;
          if (latestDraft) {
            props.onUnsavedChange?.(puzzleId, null, latestDraft);
          }
          if (!disposed) {
            toast.showToast("Synced latest progress from another device");
          }
        }
      }
      if (!disposed) {
        setActionError(extractApiError(error, "Could not save move"));
      }
      return null;
    }
    if (lastAck?.puzzleId === puzzleId || props.session.puzzle.id === puzzleId) {
      lastAck = { puzzleId, updatedAt: data.progress.updatedAt ?? null };
    }
    const ackTerminal =
      data.progress.status === "solved" || data.progress.status === "given_up";
    if (ackTerminal) {
      if (pendingSave && pendingSave.puzzleId === puzzleId) {
        props.onUnsavedChange?.(puzzleId, null, pendingSave.draft);
        pendingSave = null;
      }
      if (lastFailedSave && lastFailedSave.puzzleId === puzzleId) {
        props.onUnsavedChange?.(puzzleId, null, lastFailedSave.draft);
        lastFailedSave = null;
      }
      if (opts?.draft) {
        props.onUnsavedChange?.(puzzleId, null, opts.draft);
      }
      saveGeneration += 1;
    }
    if (!disposed && props.session.puzzle.id === puzzleId) {
      const shouldApply =
        opts?.applyResponse !== false &&
        (ackTerminal || opts?.generation === undefined || opts.generation === saveGeneration);
      if (shouldApply) {
        props.onUpdateSession(data);
      }
    }
    return data;
  }

  function flushSaveQueue(): Promise<boolean> {
    if (saveInFlight) return saveQueuePromise;
    if (!pendingSave && lastFailedSave) {
      pendingSave = lastFailedSave;
      lastFailedSave = null;
    }
    if (!pendingSave) return Promise.resolve(true);

    saveQueuePromise = (async () => {
      while (pendingSave) {
        const next = pendingSave;
        pendingSave = null;
        saveInFlight = true;
        if (!disposed) setSaveState("saving");
        try {
          next.draft.expectedUpdatedAt = currentAckToken(next.puzzleId);
          const updated = await sendPlay(
            next.puzzleId,
            {
              action: "save_state",
              stateData: next.stateData,
            },
            { generation: next.generation, draft: next.draft },
          );
          if (!updated) {
            // Preserve the newest unsaved edit for explicit Retry unless a 409 reconcile superseded it.
            lastFailedSave = pendingSave ?? (next.generation === saveGeneration ? next : null);
            pendingSave = null;
            if (!disposed) setSaveState(lastFailedSave ? "error" : "idle");
            return false;
          }
          props.onUnsavedChange?.(next.puzzleId, null, next.draft);
          lastFailedSave = null;
          if (updated.progress.status === "solved" || updated.progress.status === "given_up") {
            break;
          }
        } finally {
          saveInFlight = false;
        }
      }
      if (!disposed) setSaveState("saved");
      return true;
    })();
    props.onTrackSave?.(saveQueuePromise);
    return saveQueuePromise;
  }

  function handleStateChange(nextState: unknown) {
    if (isTerminal() || busy()) return;
    setWrongCells(new Set<string>());
    setHintNote(null);
    setConfirmGiveUp(false);
    const puzzleId = props.session.puzzle.id;
    saveGeneration += 1;
    const gen = saveGeneration;
    const draft: UnsavedDraft = {
      puzzle: props.session.puzzle,
      stateData: nextState,
      expectedUpdatedAt: currentAckToken(puzzleId),
    };
    props.onUnsavedChange?.(puzzleId, draft);
    // Optimistically reflect state immediately in UI while coalescing the immediate server commit.
    props.onUpdateSession({
      ...props.session,
      progress: {
        ...props.session.progress,
        stateData: nextState,
      },
    });
    lastFailedSave = null;
    pendingSave = { puzzleId, stateData: nextState, generation: gen, draft };
    void flushSaveQueue();
  }

  async function handleSubmitGuess(guess: string, guessIndex: number): Promise<boolean> {
    setBusy(true);
    setHintNote(null);
    setConfirmGiveUp(false);
    try {
      if (!(await flushSaveQueue())) return false;
      const updated = await sendPlay(props.session.puzzle.id, {
        action: "submit_guess",
        guess,
        guessIndex,
      });
      if (updated) setSaveState("saved");
      return updated !== null;
    } finally {
      setBusy(false);
    }
  }

  async function handleSelectLine(
    start: [number, number],
    end: [number, number],
  ): Promise<boolean> {
    setBusy(true);
    setHintNote(null);
    setConfirmGiveUp(false);
    try {
      if (!(await flushSaveQueue())) return false;
      const updated = await sendPlay(props.session.puzzle.id, {
        action: "select_line",
        start,
        end,
      });
      if (updated) setSaveState("saved");
      return updated !== null;
    } finally {
      setBusy(false);
    }
  }

  async function handleCheck() {
    setBusy(true);
    setConfirmGiveUp(false);
    try {
      if (!(await flushSaveQueue())) return;
      if (isTerminal()) return;
      const updated = await sendPlay(props.session.puzzle.id, { action: "check" });
      if (updated) {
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
    } finally {
      setBusy(false);
    }
  }

  async function handleHint() {
    setBusy(true);
    setConfirmGiveUp(false);
    try {
      if (!(await flushSaveQueue())) return;
      if (isTerminal()) return;
      const updated = await sendPlay(props.session.puzzle.id, { action: "hint" });
      if (updated) {
        setWrongCells(new Set<string>());
        setSaveState("saved");
        if (updated.hintMessage) {
          setHintNote(updated.hintMessage);
        }
      }
    } finally {
      setBusy(false);
    }
  }

  async function handleReset() {
    setBusy(true);
    setConfirmGiveUp(false);
    const puzzleId = props.session.puzzle.id;
    try {
      if (!(await flushSaveQueue())) return;
      if (isTerminal()) return;
      const updated = await sendPlay(puzzleId, { action: "reset" });
      if (updated) {
        setWrongCells(new Set<string>());
        setHintNote(null);
        setSaveState("saved");
        const prev = updated.previousStateData;
        const token = updated.progress.updatedAt;
        if (prev && token && !disposed && props.session.puzzle.id === puzzleId) {
          resetUndoToastId = toast.showToast("Board reset", async () => {
            resetUndoToastId = null;
            if (disposed || props.session.puzzle.id !== puzzleId) return;
            setBusy(true);
            try {
              if (!(await flushSaveQueue())) {
                throw new Error("Could not sync pending edits before undo");
              }
              const undoPromise = api
                .POST("/api/puzzles/{id}/play", {
                  params: { path: { id: puzzleId } },
                  body: {
                    action: "save_state",
                    stateData: prev,
                    expectedUpdatedAt: token,
                    localDate: localDateISO(),
                  },
                })
                .catch(() => null);
              props.onTrackSave?.(undoPromise);
              const res = await undoPromise;
              if (!res || res.error || !res.data) {
                throw new Error(extractApiError(res?.error, "Could not undo reset"));
              }
              if (!disposed && props.session.puzzle.id === puzzleId) {
                lastAck = { puzzleId, updatedAt: res.data.progress.updatedAt ?? null };
                saveGeneration += 1;
                setSaveState("saved");
                props.onUpdateSession(res.data);
              }
            } finally {
              setBusy(false);
            }
          });
        }
      }
    } finally {
      setBusy(false);
    }
  }

  async function handleGiveUp() {
    if (!confirmGiveUp()) {
      setConfirmGiveUp(true);
      return;
    }
    setBusy(true);
    setConfirmGiveUp(false);
    try {
      if (!(await flushSaveQueue())) return;
      if (isTerminal()) return;
      await sendPlay(props.session.puzzle.id, { action: "give_up" });
      setWrongCells(new Set<string>());
    } finally {
      setBusy(false);
    }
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

  // When a board game is given up, display the verified solution on the board so the player sees it!
  const effectiveState = createMemo(() => {
    const sess = props.session;
    if (sess.progress.status === "given_up" && sess.solution) {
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

  return (
    <div class="min-h-dvh flex flex-col" data-game-play={props.session.puzzle.gameType}>
      <header class="sticky top-0 z-30 bg-base-100 border-b border-base-300 pt-[calc(0.4rem+env(safe-area-inset-top))] pb-2 pl-[calc(0.75rem+env(safe-area-inset-left))] pr-[calc(0.75rem+env(safe-area-inset-right))]">
        <div class="mx-auto w-full max-w-lg flex items-center justify-between gap-2">
          <button
            type="button"
            class="btn btn-ghost btn-sm px-2 font-semibold touch-manipulation"
            onClick={() => void handleBackClick()}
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
              {(title) => <span class="text-[11px] text-muted truncate max-w-[180px]">{title()}</span>}
            </Show>
          </div>

          <div class="w-16 text-right flex justify-end items-center gap-1">
            <span role="status" aria-live="polite" aria-atomic="true">
              <Show when={saveState() === "saving"}>
                <span class="text-[11px] text-muted">Saving</span>
              </Show>
              <Show when={saveState() === "saved"}>
                <span class="text-[11px] text-success font-medium">✓ Saved</span>
              </Show>
            </span>
            <Show when={saveState() === "error"}>
              <button
                type="button"
                class="btn btn-xs btn-error btn-soft px-1.5"
                onClick={() => void flushSaveQueue()}
              >
                Retry
              </button>
            </Show>
          </div>
        </div>
      </header>

      <main class="flex-1 mx-auto w-full max-w-lg px-3.5 pt-3 pb-[calc(1.5rem+env(safe-area-inset-bottom))] flex flex-col items-center gap-3">
        <Show when={!isTerminal()}>
          <div class="flex flex-wrap items-center justify-center gap-1.5 w-full">
            <Show when={allows("hint")}>
              <button
                type="button"
                disabled={busy()}
                class="btn btn-xs btn-outline bg-base-100 touch-manipulation"
                onClick={() => void handleHint()}
              >
                Hint
              </button>
            </Show>
            <Show when={allows("check")}>
              <button
                type="button"
                disabled={busy()}
                class="btn btn-xs btn-outline bg-base-100 touch-manipulation"
                onClick={() => void handleCheck()}
              >
                Check
              </button>
            </Show>
            <Show when={allows("reset")}>
              <button
                type="button"
                disabled={busy()}
                class="btn btn-xs btn-outline bg-base-100 touch-manipulation"
                onClick={() => void handleReset()}
              >
                Reset
              </button>
            </Show>
            <Show when={allows("give_up")}>
              <button
                type="button"
                disabled={busy()}
                class={[
                  "btn btn-xs touch-manipulation",
                  confirmGiveUp() ? "btn-error" : "btn-ghost text-muted",
                ]}
                onClick={() => void handleGiveUp()}
              >
                {confirmGiveUp() ? "Confirm reveal" : "Reveal"}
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

        <Show when={isTerminal()}>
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
              <h2 class="text-lg font-extrabold tracking-tight">
                {isSolved() ? "✓ Solved" : "Solution revealed"}
              </h2>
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
                onClick={() =>
                  props.onPlayNext(props.session.puzzle.gameType, props.session.puzzle.id)
                }
              >
                <Show when={!props.loadingNext} fallback={<span class="loading loading-spinner loading-xs" />}>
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
                  disabled={isTerminal() || busy()}
                  onChangeState={handleStateChange}
                />
              </Match>
              <Match when={props.session.puzzle.gameType === "kenken"}>
                <KenKenBoard
                  puzzle={props.session.puzzleData as KenKenPuzzle}
                  state={effectiveState() as KenKenState}
                  wrongCells={wrongCells()}
                  disabled={isTerminal() || busy()}
                  onChangeState={handleStateChange}
                />
              </Match>
              <Match when={props.session.puzzle.gameType === "nerdle"}>
                <NerdleBoard
                  puzzle={props.session.puzzleData as NerdlePuzzle}
                  state={effectiveState() as NerdleState}
                  disabled={isTerminal()}
                  submitting={busy()}
                  onSubmitGuess={handleSubmitGuess}
                />
              </Match>
              <Match when={props.session.puzzle.gameType === "crossmath"}>
                <CrossmathBoard
                  puzzle={props.session.puzzleData as CrossmathPuzzle}
                  state={effectiveState() as CrossmathState}
                  wrongCells={wrongCells()}
                  disabled={isTerminal() || busy()}
                  onChangeState={handleStateChange}
                />
              </Match>
              <Match when={props.session.puzzle.gameType === "no_touch"}>
                <NoTouchBoard
                  puzzle={props.session.puzzleData as NoTouchPuzzle}
                  state={effectiveState() as NoTouchState}
                  wrongCells={wrongCells()}
                  disabled={isTerminal() || busy()}
                  onChangeState={handleStateChange}
                />
              </Match>
              <Match when={props.session.puzzle.gameType === "equation_search"}>
                <EquationSearchBoard
                  puzzle={props.session.puzzleData as EquationSearchPuzzle}
                  state={effectiveState() as EquationSearchState}
                  disabled={isTerminal()}
                  submitting={busy()}
                  onSelectLine={handleSelectLine}
                />
              </Match>
              <Match when={props.session.puzzle.gameType === "digits"}>
                <DigitsBoard
                  puzzle={props.session.puzzleData as DigitsPuzzle}
                  state={effectiveState() as DigitsState}
                  disabled={isTerminal() || busy()}
                  onChangeState={handleStateChange}
                />
              </Match>
              <Match when={props.session.puzzle.gameType === "make_1"}>
                <Make1Board
                  puzzle={props.session.puzzleData as Make1Puzzle}
                  state={effectiveState() as Make1State}
                  disabled={isTerminal() || busy()}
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
