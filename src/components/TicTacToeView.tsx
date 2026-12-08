import { createMemo, createSignal, For, Show } from "solid-js";
import { formatTokenSequence } from "../lib/games";
import { createPassAndPlaySession } from "../lib/passAndPlaySession";
import type { StorageLike } from "../lib/storage";
import {
  appendTicTacToeToken,
  backspaceTicTacToeToken,
  clearTicTacToeTokens,
  countRemainingTicTacToeNumbers,
  createNewTicTacToeGame,
  getTicTacToeOutcome,
  hasTicTacToeProgress,
  hasTicTacToeTurnActivity,
  passTicTacToeTurn,
  submitTicTacToeExpression,
  TIC_TAC_TOE_MODES,
  TIC_TAC_TOE_RULES,
  ticTacToeModeMeta,
  ticTacToeStore,
  type TicTacToeFeedback,
  type TicTacToeMode,
} from "../lib/ticTacToe";
import { Make1Keypad } from "./MathKeypad";
import {
  FreshModeSwitcher,
  GameOverPresetActions,
  NewGamePresetPicker,
} from "./PassAndPlayPresets";

const BOARD_ROWS: readonly (readonly [number, number, number])[] = [
  [0, 1, 2],
  [3, 4, 5],
  [6, 7, 8],
];

export function TicTacToeView(props: {
  onBack: () => void;
  onStorageError?: () => void;
  rng?: () => number;
  storage?: StorageLike;
}) {
  const [feedback, setFeedback] = createSignal<TicTacToeFeedback | null>(null);

  const session = createPassAndPlaySession({
    store: ticTacToeStore,
    historyKey: "mathBitesTicTacToe",
    defaultMode: "classic" as TicTacToeMode,
    getMode: (s) => s.mode,
    isOver: (s) => getTicTacToeOutcome(s.board).isOver,
    hasProgress: hasTicTacToeProgress,
    createFresh: (mode) => createNewTicTacToeGame(props.rng, mode),
    persistFreshOnMount: true,
    storage: props.storage,
    onBack: () => props.onBack(),
    onStorageError: () => props.onStorageError?.(),
    onResetTransient: () => setFeedback(null),
  });

  const {
    state,
    showNewGamePicker,
    setShowNewGamePicker,
    commitState,
    showStateUndoToast,
    startNewGame,
    selectFreshMode,
    handleBackClick,
  } = session;

  const outcome = createMemo(() => getTicTacToeOutcome(state().board));
  const modeMeta = createMemo(() => ticTacToeModeMeta(state().mode));
  const winningSet = createMemo(() => new Set<number>(outcome().winningLine ?? []));
  const remainingNumbers = createMemo(() =>
    countRemainingTicTacToeNumbers(state().numbers, state().tokens),
  );
  const showFreshModeSwitcher = createMemo(
    () => !hasTicTacToeTurnActivity(state()) && !outcome().isOver && !showNewGamePicker(),
  );

  function handleAddToken(token: string) {
    setShowNewGamePicker(false);
    const res = appendTicTacToeToken(state(), token);
    if (res.error) {
      setFeedback({ kind: "error", message: res.error });
      return;
    }
    if (res.state !== state() && commitState(res.state)) {
      setFeedback(null);
    }
  }

  function handleBackspace() {
    setShowNewGamePicker(false);
    const next = backspaceTicTacToeToken(state());
    if (next !== state() && commitState(next)) {
      setFeedback(null);
    }
  }

  function handleClear() {
    setShowNewGamePicker(false);
    const next = clearTicTacToeTokens(state());
    if (next !== state() && commitState(next)) {
      setFeedback(null);
    }
  }

  function handleSubmit() {
    setShowNewGamePicker(false);
    const res = submitTicTacToeExpression(state(), props.rng);
    if (res.state !== state() && !commitState(res.state)) {
      return;
    }
    setFeedback(res.feedback);
  }

  function handlePass() {
    setShowNewGamePicker(false);
    const prev = state();
    const res = passTicTacToeTurn(prev, props.rng);
    if (res.state !== prev) {
      if (!commitState(res.state)) return;
      const toastMsg = prev.passedOnce
        ? "Both players passed - dealt fresh numbers"
        : `Player ${prev.currentPlayer} passed (same numbers)`;
      showStateUndoToast(toastMsg, prev);
    }
    setFeedback(res.feedback);
  }

  return (
    <div class="min-h-dvh flex flex-col" data-game-play="tic_tac_toe">
      <header class="sticky top-0 z-30 bg-base-100 border-b border-base-300 pt-[calc(0.4rem+env(safe-area-inset-top))] pb-2 pl-[calc(0.75rem+env(safe-area-inset-left))] pr-[calc(0.75rem+env(safe-area-inset-right))]">
        <div class="mx-auto w-full max-w-lg flex items-center justify-between gap-2">
          <button
            type="button"
            class="btn btn-ghost btn-sm min-h-9 px-2 font-semibold touch-manipulation"
            onClick={handleBackClick}
          >
            ← Home
          </button>

          <div class="flex items-center gap-1.5 min-w-0">
            <span class="font-bold text-sm truncate">Math Tic-Tac-Toe</span>
            <span class="badge badge-xs badge-soft badge-primary font-semibold">2P</span>
            <span
              class="badge badge-xs badge-ghost text-muted font-semibold"
              aria-label={`Mode: ${modeMeta().label}`}
            >
              {modeMeta().label}
            </span>
          </div>

          <button
            type="button"
            aria-expanded={showNewGamePicker() ? "true" : "false"}
            aria-controls="ttt-new-game-picker"
            class="btn btn-ghost btn-sm min-h-9 px-2 font-semibold text-muted hover:text-base-content touch-manipulation"
            onClick={() => setShowNewGamePicker((open) => !open)}
          >
            New Game
          </button>
        </div>
      </header>

      <main class="flex-1 mx-auto w-full max-w-lg px-3.5 pt-3 pb-[calc(1.5rem+env(safe-area-inset-bottom))] flex flex-col items-center gap-3">
        <Show when={showNewGamePicker()}>
          <NewGamePresetPicker
            id="ttt-new-game-picker"
            options={TIC_TAC_TOE_MODES}
            currentMode={state().mode}
            onSelect={(mode) => startNewGame(mode)}
            onCancel={() => setShowNewGamePicker(false)}
          />
        </Show>

        <details class="w-full max-w-sm rounded-xl border border-base-300 bg-base-100 px-3 py-1.5 text-xs">
          <summary class="cursor-pointer font-medium text-muted select-none list-none flex items-center justify-between">
            <span>How to play Math Tic-Tac-Toe</span>
            <span aria-hidden="true">▾</span>
          </summary>
          <ul class="mt-2 mb-1 pl-4 list-disc space-y-1 text-base-content/85">
            <For each={TIC_TAC_TOE_RULES}>{(rule) => <li>{rule}</li>}</For>
          </ul>
        </details>

        <Show when={showFreshModeSwitcher()}>
          <FreshModeSwitcher
            options={TIC_TAC_TOE_MODES}
            currentMode={state().mode}
            description={modeMeta().description}
            onSelect={selectFreshMode}
          />
        </Show>

        <Show
          when={outcome().isOver}
          fallback={
            <div
              class={[
                "w-full max-w-sm rounded-2xl border px-3.5 py-2.5 flex flex-col gap-1",
                state().currentPlayer === "X"
                  ? "bg-primary/10 border-primary/35"
                  : "bg-info/10 border-info/35",
              ]}
              role="status"
              aria-live="polite"
            >
              <div class="flex items-center justify-between gap-2">
                <div class="flex items-center gap-2">
                  <span
                    class={[
                      "inline-flex size-7 items-center justify-center rounded-lg font-extrabold text-sm",
                      state().currentPlayer === "X"
                        ? "bg-primary text-primary-content"
                        : "bg-info text-info-content",
                    ]}
                    aria-hidden="true"
                  >
                    {state().currentPlayer}
                  </span>
                  <span class="font-bold text-sm">
                    Player {state().currentPlayer}&apos;s turn
                  </span>
                </div>
                <span
                  class={[
                    "text-xs",
                    state().passedOnce ? "font-semibold text-base-content" : "text-muted",
                  ]}
                >
                  {state().passedOnce ? "Same hand · pass to re-roll" : "Make 1–9"}
                </span>
              </div>
              <Show when={state().lastMove}>
                {(note) => <p class="text-xs text-muted truncate">{note()}</p>}
              </Show>
            </div>
          }
        >
          <section
            class={[
              "w-full max-w-sm rounded-2xl border p-4 flex flex-col gap-3 text-center",
              outcome().winner
                ? "bg-success/12 border-success/40"
                : "bg-base-100 border-base-300",
            ]}
            role="status"
            aria-live="polite"
          >
            <div class="flex flex-col gap-0.5">
              <h2 class="text-lg font-extrabold tracking-tight">
                {outcome().winner ? `Player ${outcome().winner} wins!` : "Draw game"}
              </h2>
              <Show when={state().lastMove}>
                {(note) => <p class="text-xs text-muted">{note()}</p>}
              </Show>
            </div>
            <GameOverPresetActions
              options={TIC_TAC_TOE_MODES}
              currentMode={state().mode}
              onSelect={(mode) => startNewGame(mode)}
              onHome={handleBackClick}
            />
          </section>
        </Show>

        <div
          class="w-full max-w-[252px] flex flex-col gap-2"
          role="grid"
          aria-label="Math Tic-Tac-Toe board"
        >
          <For each={BOARD_ROWS}>
            {(row) => (
              <div class="grid grid-cols-3 gap-2" role="row">
                <For each={row}>
                  {(idx) => {
                    const cell = () => state().board[idx];
                    const squareNum = idx + 1;
                    const isWinCell = () => winningSet().has(idx);
                    const cellLabel = () => {
                      const mark = cell();
                      return mark
                        ? `Square ${squareNum}, claimed by ${mark}`
                        : `Square ${squareNum}, open`;
                    };
                    return (
                      <div
                        role="gridcell"
                        aria-label={cellLabel()}
                        class={[
                          "aspect-square rounded-xl border-2 relative flex items-center justify-center select-none transition-colors",
                          isWinCell()
                            ? "bg-success border-success text-success-content ring-2 ring-success/45"
                            : cell() === "X"
                              ? [
                                  "bg-primary/14 border-primary/45 text-primary",
                                  outcome().winner ? "opacity-55" : "",
                                ]
                              : cell() === "O"
                                ? [
                                    "bg-info/14 border-info/45 text-info",
                                    outcome().winner ? "opacity-55" : "",
                                  ]
                                : [
                                    "bg-base-100 border-base-300 text-muted",
                                    outcome().winner ? "opacity-55" : "",
                                  ],
                        ]}
                      >
                        <Show
                          when={cell()}
                          fallback={
                            <span class="text-xl font-bold tabular-nums text-muted/90">
                              {squareNum}
                            </span>
                          }
                        >
                          {(owner) => (
                            <>
                              <span
                                class="absolute top-1 left-1.5 text-[11px] font-semibold tabular-nums opacity-65"
                                aria-hidden="true"
                              >
                                {squareNum}
                              </span>
                              <span class="text-3xl font-extrabold leading-none">{owner()}</span>
                            </>
                          )}
                        </Show>
                      </div>
                    );
                  }}
                </For>
              </div>
            )}
          </For>
        </div>

        <div class="w-full max-w-sm flex flex-col gap-2.5">
          <div class="w-full rounded-2xl border border-base-300 bg-base-100 p-3 flex flex-col gap-2">
            <div class="flex items-center justify-between gap-2">
              <span class="text-[11px] font-semibold uppercase tracking-wider text-muted">
                Expression → Square 1–9
              </span>
              <span
                class={[
                  "badge badge-xs font-semibold",
                  remainingNumbers() === 0 ? "badge-success badge-soft" : "badge-ghost text-muted",
                ]}
              >
                {remainingNumbers() === 0
                  ? "All numbers placed"
                  : `${remainingNumbers()} ${remainingNumbers() === 1 ? "number" : "numbers"} left`}
              </span>
            </div>

            <div
              class="min-h-13 rounded-xl bg-base-200/70 border border-base-300/80 px-3 py-2 flex items-center justify-between gap-2"
              role="region"
              aria-label="Current expression"
            >
              <Show
                when={state().tokens.length > 0}
                fallback={
                  <span class="text-sm text-muted">Tap all 4 numbers and operators below...</span>
                }
              >
                <span class="font-mono text-xl font-bold tracking-tight break-all text-base-content">
                  {formatTokenSequence(state().tokens)}
                </span>
              </Show>
              <Show when={state().tokens.length > 0 && !outcome().isOver}>
                <button
                  type="button"
                  class="btn btn-ghost btn-xs text-muted shrink-0 touch-manipulation"
                  aria-label="Clear expression"
                  onClick={handleClear}
                >
                  Clear
                </button>
              </Show>
            </div>

            <Show when={feedback()?.kind === "error" ? feedback() : null}>
              {(err) => (
                <div
                  class="alert alert-error alert-soft py-2 px-3 text-xs"
                  role="alert"
                  aria-live="polite"
                >
                  {err().message}
                </div>
              )}
            </Show>
          </div>

          <div class="flex items-center gap-2">
            <button
              type="button"
              disabled={outcome().isOver || state().tokens.length === 0}
              class="btn btn-primary flex-1 min-h-11 font-bold touch-manipulation"
              onClick={handleSubmit}
            >
              Claim Square
            </button>
            <button
              type="button"
              disabled={outcome().isOver}
              class="btn btn-outline min-h-11 font-semibold bg-base-100 touch-manipulation"
              onClick={handlePass}
            >
              Pass Turn
            </button>
          </div>

          <Make1Keypad
            numbers={state().numbers}
            tokens={state().tokens}
            basicOpsOnly={modeMeta().basicOpsOnly}
            disabled={outcome().isOver}
            onAddToken={handleAddToken}
            onBackspace={handleBackspace}
          />
        </div>
      </main>
    </div>
  );
}
