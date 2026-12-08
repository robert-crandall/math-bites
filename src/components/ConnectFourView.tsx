import { createMemo, createSignal, For, Show } from "solid-js";
import {
  appendConnectFourToken,
  backspaceConnectFourToken,
  clearConnectFourTokens,
  CONNECT_FOUR_COLS,
  CONNECT_FOUR_MODES,
  CONNECT_FOUR_ROWS,
  CONNECT_FOUR_RULES,
  connectFourCellIndex,
  connectFourModeMeta,
  connectFourPlayerLabel,
  connectFourStore,
  countUsedConnectFourNumbers,
  createNewConnectFourGame,
  getConnectFourOutcome,
  hasConnectFourProgress,
  hasConnectFourTurnActivity,
  isConnectFourColumnFull,
  passConnectFourTurn,
  submitConnectFourExpression,
  type ConnectFourFeedback,
  type ConnectFourMode,
} from "../lib/connectFour";
import { formatMathSymbol, formatTokenSequence } from "../lib/games";
import { createPassAndPlaySession } from "../lib/passAndPlaySession";
import type { StorageLike } from "../lib/storage";
import {
  FreshModeSwitcher,
  GameOverPresetActions,
  NewGamePresetPicker,
} from "./PassAndPlayPresets";

const COLUMNS = Array.from({ length: CONNECT_FOUR_COLS }, (_, i) => i);
const ROWS = Array.from({ length: CONNECT_FOUR_ROWS }, (_, i) => i);
const NUMBER_INDICES = [0, 1, 2] as const;

const ADD_SUB_OPS = ["+", "-"] as const;
const WILD_OPS_ROW_1 = ["+", "-", "*", "/"] as const;
const WILD_OPS_ROW_2 = ["(", ")"] as const;

export function ConnectFourView(props: {
  onBack: () => void;
  onStorageError?: () => void;
  rng?: () => number;
  storage?: StorageLike;
}) {
  const [feedback, setFeedback] = createSignal<ConnectFourFeedback | null>(null);

  const session = createPassAndPlaySession({
    store: connectFourStore,
    historyKey: "mathBitesConnectFour",
    defaultMode: "classic" as ConnectFourMode,
    getMode: (s) => s.mode,
    isOver: (s) => getConnectFourOutcome(s.board).isOver,
    hasProgress: hasConnectFourProgress,
    createFresh: (mode) => createNewConnectFourGame(props.rng, mode),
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

  const outcome = createMemo(() => getConnectFourOutcome(state().board));
  const modeMeta = createMemo(() => connectFourModeMeta(state().mode));
  const winningSet = createMemo(() => new Set<number>(outcome().winningLine ?? []));
  const usedNumberCount = createMemo(() => countUsedConnectFourNumbers(state().tokens));
  const remainingNeeded = createMemo(() =>
    Math.max(0, modeMeta().requiredNumbers - usedNumberCount()),
  );
  const showFreshModeSwitcher = createMemo(
    () => !hasConnectFourTurnActivity(state()) && !outcome().isOver && !showNewGamePicker(),
  );

  const numberSlots = createMemo(() => {
    const usedCounts = new Map<number, number>();
    for (const tok of state().tokens) {
      if (/^[1-6]$/.test(tok)) {
        const n = Number(tok);
        usedCounts.set(n, (usedCounts.get(n) ?? 0) + 1);
      }
    }
    const seen = new Map<number, number>();
    return state().numbers.map((value, idx) => {
      const occ = seen.get(value) ?? 0;
      seen.set(value, occ + 1);
      const used = occ < (usedCounts.get(value) ?? 0);
      return { idx, value, used };
    });
  });

  const tileStatusLabel = createMemo(() => {
    const req = modeMeta().requiredNumbers;
    const rem = remainingNeeded();
    if (req === 2) {
      if (rem === 0) return "2 of 3 tiles ready";
      if (rem === 1) return "1 more number";
      return "Pick 2 of 3 numbers";
    }
    if (rem === 0) return "All 3 numbers placed";
    return `${rem} ${rem === 1 ? "number" : "numbers"} left`;
  });

  const expressionPlaceholder = createMemo(() => {
    const m = state().mode;
    if (m === "junior") return "Tap any 2 numbers with + or −...";
    if (m === "classic") return "Tap all 3 numbers with + or −...";
    return "Tap all 3 numbers and operators below...";
  });

  function handleAddToken(token: string) {
    setShowNewGamePicker(false);
    const res = appendConnectFourToken(state(), token);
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
    const next = backspaceConnectFourToken(state());
    if (next !== state() && commitState(next)) {
      setFeedback(null);
    }
  }

  function handleClear() {
    setShowNewGamePicker(false);
    const next = clearConnectFourTokens(state());
    if (next !== state() && commitState(next)) {
      setFeedback(null);
    }
  }

  function handleSubmit() {
    setShowNewGamePicker(false);
    const prev = state();
    const res = submitConnectFourExpression(prev, props.rng);
    if (res.feedback.kind === "error") {
      setFeedback(res.feedback);
      return;
    }
    if (!commitState(res.state)) {
      return;
    }
    setFeedback(null);
    if (res.feedback.kind === "dropped") {
      const exprDisplay = formatTokenSequence(prev.tokens);
      showStateUndoToast(
        `${connectFourPlayerLabel(prev.currentPlayer)} dropped in col ${res.feedback.column} (${exprDisplay})`,
        prev,
      );
    }
  }

  function handlePass() {
    setShowNewGamePicker(false);
    const prev = state();
    const res = passConnectFourTurn(prev, props.rng);
    if (res.state !== prev) {
      if (!commitState(res.state)) return;
      const toastMsg = prev.passedOnce
        ? "Both players passed - dealt fresh numbers"
        : `${connectFourPlayerLabel(prev.currentPlayer)} passed (same numbers)`;
      showStateUndoToast(toastMsg, prev);
    }
    setFeedback(res.feedback);
  }

  return (
    <div class="min-h-dvh flex flex-col" data-game-play="connect_four">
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
            <span class="font-bold text-sm truncate">Math Connect Four</span>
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
            aria-controls="c4-new-game-picker"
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
            id="c4-new-game-picker"
            options={CONNECT_FOUR_MODES}
            currentMode={state().mode}
            onSelect={(mode) => startNewGame(mode)}
            onCancel={() => setShowNewGamePicker(false)}
          />
        </Show>

        <details class="w-full max-w-sm rounded-xl border border-base-300 bg-base-100 px-3 py-1.5 text-xs">
          <summary class="cursor-pointer font-medium text-muted select-none list-none flex items-center justify-between">
            <span>How to play Math Connect Four</span>
            <span aria-hidden="true">▾</span>
          </summary>
          <ul class="mt-2 mb-1 pl-4 list-disc space-y-1 text-base-content/85">
            <For each={CONNECT_FOUR_RULES}>{(rule) => <li>{rule}</li>}</For>
          </ul>
        </details>

        <Show when={showFreshModeSwitcher()}>
          <FreshModeSwitcher
            options={CONNECT_FOUR_MODES}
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
                state().currentPlayer === "P1"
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
                      "inline-flex size-7 items-center justify-center rounded-full font-extrabold text-xs",
                      state().currentPlayer === "P1"
                        ? "bg-primary text-primary-content"
                        : "bg-info text-info-content",
                    ]}
                    aria-hidden="true"
                  >
                    {state().currentPlayer}
                  </span>
                  <span class="font-bold text-sm">
                    {connectFourPlayerLabel(state().currentPlayer)}&apos;s turn
                  </span>
                </div>
                <span
                  class={[
                    "text-xs",
                    state().passedOnce ? "font-semibold text-base-content" : "text-muted",
                  ]}
                >
                  {state().passedOnce ? "Same hand · pass to re-roll" : "Drop in 1–7"}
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
                {outcome().winner
                  ? `${connectFourPlayerLabel(outcome().winner!)} wins!`
                  : "Draw game"}
              </h2>
              <Show when={state().lastMove}>
                {(note) => <p class="text-xs text-muted">{note()}</p>}
              </Show>
            </div>
            <GameOverPresetActions
              options={CONNECT_FOUR_MODES}
              currentMode={state().mode}
              onSelect={(mode) => startNewGame(mode)}
              onHome={handleBackClick}
            />
          </section>
        </Show>

        <div
          class="w-full max-w-[356px] rounded-2xl border border-base-300 bg-base-200/75 p-2 flex flex-col gap-1.5"
          role="table"
          aria-label="Math Connect Four board"
        >
          <div class="grid grid-cols-7 gap-1.5" role="row">
            <For each={COLUMNS}>
              {(col) => {
                const colNum = col + 1;
                const full = () => isConnectFourColumnFull(state().board, col);
                return (
                  <div
                    role="columnheader"
                    aria-label={full() ? `Column ${colNum}, full` : `Column ${colNum}, open`}
                    class={[
                      "text-center text-xs font-extrabold tabular-nums py-0.5 rounded-md select-none",
                      full() ? "text-muted/45 line-through" : "text-base-content/85",
                    ]}
                  >
                    {colNum}
                  </div>
                );
              }}
            </For>
          </div>

          <For each={ROWS}>
            {(row) => (
              <div class="grid grid-cols-7 gap-1.5" role="row">
                <For each={COLUMNS}>
                  {(col) => {
                    const idx = connectFourCellIndex(row, col);
                    const cell = () => state().board[idx];
                    const isWinCell = () => winningSet().has(idx);
                    const isLastDrop = () =>
                      !outcome().isOver && state().lastDropIndex === idx && cell() !== null;
                    const cellLabel = () => {
                      const owner = cell();
                      return owner
                        ? `Column ${col + 1}, row ${row + 1}, ${connectFourPlayerLabel(owner)}`
                        : `Column ${col + 1}, row ${row + 1}, empty`;
                    };
                    return (
                      <div
                        role="cell"
                        aria-label={cellLabel()}
                        data-last-drop={isLastDrop() ? "true" : undefined}
                        class={[
                          "aspect-square rounded-full border-2 flex items-center justify-center select-none transition-colors",
                          isWinCell()
                            ? "bg-success border-success text-success-content ring-2 ring-success/45"
                            : cell() === "P1"
                              ? [
                                  "bg-primary border-primary text-primary-content",
                                  outcome().winner ? "opacity-55" : "",
                                  isLastDrop() ? "ring-2 ring-base-content/45" : "",
                                ]
                              : cell() === "P2"
                                ? [
                                    "bg-info border-info text-info-content",
                                    outcome().winner ? "opacity-55" : "",
                                    isLastDrop() ? "ring-2 ring-base-content/45" : "",
                                  ]
                                : [
                                    "bg-base-100 border-base-300",
                                    outcome().winner ? "opacity-55" : "",
                                  ],
                        ]}
                      >
                        <Show when={cell()}>
                          {(owner) => (
                            <span class="text-[11px] sm:text-xs font-extrabold leading-none">
                              {owner()}
                            </span>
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
                Expression → Column 1–7
              </span>
              <span
                class={[
                  "badge badge-xs font-semibold",
                  remainingNeeded() === 0 ? "badge-success badge-soft" : "badge-ghost text-muted",
                ]}
              >
                {tileStatusLabel()}
              </span>
            </div>

            <div
              class="min-h-13 rounded-xl bg-base-200/70 border border-base-300/80 px-3 py-2 flex items-center justify-between gap-2"
              role="region"
              aria-label="Current expression"
            >
              <Show
                when={state().tokens.length > 0}
                fallback={<span class="text-sm text-muted">{expressionPlaceholder()}</span>}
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
              Drop Disc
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

          <div
            class="w-full flex flex-col gap-2 pt-1 pb-[max(0.5rem,env(safe-area-inset-bottom))]"
            role="group"
            aria-label="Connect Four keypad"
          >
            <div class="grid grid-cols-3 gap-2" role="group" aria-label="Starting numbers">
              <For each={NUMBER_INDICES}>
                {(idx) => {
                  const slot = () => numberSlots()[idx];
                  const limitReached = () =>
                    !slot().used && usedNumberCount() >= modeMeta().requiredNumbers;
                  return (
                    <button
                      type="button"
                      disabled={outcome().isOver || slot().used || limitReached()}
                      aria-label={`Number ${slot().value}`}
                      class={[
                        "btn min-h-14 text-xl font-extrabold tabular-nums touch-manipulation",
                        slot().used || limitReached()
                          ? "btn-ghost bg-base-200/70 text-muted opacity-45"
                          : "btn-primary btn-outline bg-base-100",
                      ]}
                      onClick={() => handleAddToken(String(slot().value))}
                    >
                      {slot().value}
                    </button>
                  );
                }}
              </For>
            </div>

            <Show
              when={modeMeta().allowMulDiv}
              fallback={
                <div class="grid grid-cols-3 gap-2">
                  <For each={ADD_SUB_OPS}>
                    {(op) => (
                      <button
                        type="button"
                        disabled={outcome().isOver}
                        aria-label={`Operator ${op}`}
                        class="btn btn-sm btn-outline min-h-12 text-lg font-bold border-base-300 bg-base-100 text-base-content touch-manipulation"
                        onClick={() => handleAddToken(op)}
                      >
                        {formatMathSymbol(op)}
                      </button>
                    )}
                  </For>
                  <button
                    type="button"
                    disabled={outcome().isOver || state().tokens.length === 0}
                    aria-label="Backspace"
                    class="btn btn-sm btn-outline min-h-12 text-base font-bold border-base-300 bg-base-100 text-base-content touch-manipulation"
                    onClick={handleBackspace}
                  >
                    ⌫
                  </button>
                </div>
              }
            >
              <div class="grid grid-cols-4 gap-1.5">
                <For each={WILD_OPS_ROW_1}>
                  {(op) => (
                    <button
                      type="button"
                      disabled={outcome().isOver}
                      aria-label={`Operator ${op}`}
                      class="btn btn-sm btn-outline min-h-12 text-lg font-bold border-base-300 bg-base-100 text-base-content touch-manipulation"
                      onClick={() => handleAddToken(op)}
                    >
                      {formatMathSymbol(op)}
                    </button>
                  )}
                </For>
              </div>
              <div class="grid grid-cols-3 gap-1.5">
                <For each={WILD_OPS_ROW_2}>
                  {(op) => (
                    <button
                      type="button"
                      disabled={outcome().isOver}
                      aria-label={`Operator ${op}`}
                      class="btn btn-sm btn-outline min-h-12 text-lg font-bold border-base-300 bg-base-100 text-base-content touch-manipulation"
                      onClick={() => handleAddToken(op)}
                    >
                      {formatMathSymbol(op)}
                    </button>
                  )}
                </For>
                <button
                  type="button"
                  disabled={outcome().isOver || state().tokens.length === 0}
                  aria-label="Backspace"
                  class="btn btn-sm btn-outline min-h-12 text-base font-bold border-base-300 bg-base-100 text-base-content touch-manipulation"
                  onClick={handleBackspace}
                >
                  ⌫
                </button>
              </div>
            </Show>
          </div>
        </div>
      </main>
    </div>
  );
}
