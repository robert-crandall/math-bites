import { createMemo, createSignal, For, Show } from "solid-js";
import {
  createNewMathBumpGame,
  getMathBumpOutcome,
  getMathBumpTokensRemaining,
  hasMathBumpProgress,
  isMathBumpSquareLocked,
  MATH_BUMP_MODES,
  MATH_BUMP_RULES,
  mathBumpModeMeta,
  mathBumpPlayerLabel,
  mathBumpStore,
  passMathBumpTurn,
  playMathBumpSquare,
  type MathBumpFeedback,
  type MathBumpMode,
} from "../lib/mathBump";
import { createPassAndPlaySession } from "../lib/passAndPlaySession";
import type { StorageLike } from "../lib/storage";
import {
  FreshModeSwitcher,
  GameOverPresetActions,
  NewGamePresetPicker,
} from "./PassAndPlayPresets";

const DIE_PIPS: Record<number, readonly (readonly [number, number])[]> = {
  1: [[16, 16]],
  2: [
    [9, 9],
    [23, 23],
  ],
  3: [
    [9, 9],
    [16, 16],
    [23, 23],
  ],
  4: [
    [9, 9],
    [23, 9],
    [9, 23],
    [23, 23],
  ],
  5: [
    [9, 9],
    [23, 9],
    [16, 16],
    [9, 23],
    [23, 23],
  ],
  6: [
    [9, 8],
    [23, 8],
    [9, 16],
    [23, 16],
    [9, 24],
    [23, 24],
  ],
};

function DieTile(props: { value: number; index: 1 | 2 }) {
  const pips = () => DIE_PIPS[props.value] ?? DIE_PIPS[1];
  return (
    <div
      class="flex flex-col items-center gap-1"
      role="img"
      aria-label={`Die ${props.index}: ${props.value}`}
    >
      <div class="size-13 rounded-xl border border-base-300 bg-base-100 shadow-xs flex items-center justify-center">
        <svg
          class="size-10 text-base-content"
          viewBox="0 0 32 32"
          fill="currentColor"
          aria-hidden="true"
        >
          <For each={pips()}>
            {([cx, cy]) => <circle cx={cx} cy={cy} r="2.7" />}
          </For>
        </svg>
      </div>
      <span
        class="text-sm font-extrabold tabular-nums leading-none text-base-content"
        aria-hidden="true"
      >
        {props.value}
      </span>
    </div>
  );
}

function LockIcon() {
  return (
    <svg
      class="size-3 shrink-0"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      stroke-width="1.75"
      stroke-linecap="round"
      stroke-linejoin="round"
      aria-hidden="true"
    >
      <rect x="3.25" y="7.25" width="9.5" height="6.5" rx="1.5" />
      <path d="M5.5 7.25V5a2.5 2.5 0 0 1 5 0v2.25" />
    </svg>
  );
}

export function MathBumpView(props: {
  onBack: () => void;
  onStorageError?: () => void;
  rng?: () => number;
  storage?: StorageLike;
}) {
  const [feedback, setFeedback] = createSignal<MathBumpFeedback | null>(null);

  const session = createPassAndPlaySession({
    store: mathBumpStore,
    historyKey: "mathBitesMathBump",
    defaultMode: "classic" as MathBumpMode,
    getMode: (s) => s.mode,
    isOver: (s) => getMathBumpOutcome(s).isOver,
    hasProgress: hasMathBumpProgress,
    createFresh: (mode) => createNewMathBumpGame(props.rng, mode),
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

  const modeMeta = createMemo(() => mathBumpModeMeta(state().mode));
  const outcome = createMemo(() => getMathBumpOutcome(state()));
  const p1Remaining = createMemo(() => getMathBumpTokensRemaining(state(), "P1"));
  const p2Remaining = createMemo(() => getMathBumpTokensRemaining(state(), "P2"));
  const showFreshModeSwitcher = createMemo(
    () => !hasMathBumpProgress(state()) && !outcome().isOver && !showNewGamePicker(),
  );

  function handleTapSquare(squareIndex: number) {
    setShowNewGamePicker(false);
    const prev = state();
    const res = playMathBumpSquare(prev, squareIndex, props.rng);
    if (res.feedback.kind === "error") {
      setFeedback(res.feedback);
      return;
    }
    if (!commitState(res.state)) {
      return;
    }
    setFeedback(null);
    showStateUndoToast(res.feedback.message, prev);
  }

  function handlePass() {
    setShowNewGamePicker(false);
    const prev = state();
    const res = passMathBumpTurn(prev, props.rng);
    if (res.state !== prev) {
      if (!commitState(res.state)) return;
      const toastMsg = prev.passedOnce
        ? "Both players passed - rolled fresh dice"
        : `${mathBumpPlayerLabel(prev.currentPlayer)} passed (same dice)`;
      showStateUndoToast(toastMsg, prev);
    }
    setFeedback(res.feedback);
  }

  return (
    <div class="min-h-dvh flex flex-col" data-game-play="math_bump">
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
            <span class="font-bold text-sm truncate">Math Bump</span>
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
            aria-controls="math-bump-new-game-picker"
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
            id="math-bump-new-game-picker"
            options={MATH_BUMP_MODES}
            currentMode={state().mode}
            onSelect={(mode) => startNewGame(mode)}
            onCancel={() => setShowNewGamePicker(false)}
          />
        </Show>

        <details class="w-full max-w-sm rounded-xl border border-base-300 bg-base-100 px-3 py-1.5 text-xs">
          <summary class="cursor-pointer font-medium text-muted select-none list-none flex items-center justify-between">
            <span>How to play Math Bump</span>
            <span aria-hidden="true">▾</span>
          </summary>
          <ul class="mt-2 mb-1 pl-4 list-disc space-y-1 text-base-content/85">
            <For each={MATH_BUMP_RULES}>{(rule) => <li>{rule}</li>}</For>
          </ul>
        </details>

        <Show when={showFreshModeSwitcher()}>
          <FreshModeSwitcher
            options={MATH_BUMP_MODES}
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
                "w-full max-w-sm rounded-2xl border px-3.5 py-2.5 flex flex-col gap-2",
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
                    {mathBumpPlayerLabel(state().currentPlayer)}&apos;s turn
                  </span>
                </div>
                <span
                  class={[
                    "text-xs",
                    state().passedOnce ? "font-semibold text-base-content" : "text-muted",
                  ]}
                >
                  {state().passedOnce ? "Same hand · pass to re-roll" : "Tap a square"}
                </span>
              </div>

              <div
                class="flex items-center justify-between gap-2 text-xs pt-1 border-t border-base-300/60"
                role="group"
                aria-label="Tokens remaining"
              >
                <span
                  class={[
                    "inline-flex items-center gap-1.5 tabular-nums",
                    state().currentPlayer === "P1"
                      ? "font-bold text-base-content"
                      : "text-muted",
                  ]}
                >
                  <span
                    class="inline-block size-2.5 rounded-full bg-primary"
                    aria-hidden="true"
                  />
                  P1: {p1Remaining()} left
                </span>
                <span
                  class={[
                    "inline-flex items-center gap-1.5 tabular-nums",
                    state().currentPlayer === "P2"
                      ? "font-bold text-base-content"
                      : "text-muted",
                  ]}
                >
                  <span
                    class="inline-block size-2.5 rounded-full bg-info"
                    aria-hidden="true"
                  />
                  P2: {p2Remaining()} left
                </span>
              </div>

              <Show when={state().lastMove}>
                {(note) => <p class="text-xs text-muted truncate">{note()}</p>}
              </Show>
            </div>
          }
        >
          <section
            class="w-full max-w-sm rounded-2xl border p-4 flex flex-col gap-3 text-center bg-success/12 border-success/40"
            role="status"
            aria-live="polite"
          >
            <div class="flex flex-col gap-0.5">
              <h2 class="text-lg font-extrabold tracking-tight">
                {mathBumpPlayerLabel(outcome().winner!)} wins!
              </h2>
              <Show when={state().lastMove}>
                {(note) => <p class="text-xs text-muted">{note()}</p>}
              </Show>
            </div>
            <GameOverPresetActions
              options={MATH_BUMP_MODES}
              currentMode={state().mode}
              onSelect={(mode) => startNewGame(mode)}
              onHome={handleBackClick}
            />
          </section>
        </Show>

        <section
          class="w-full max-w-sm rounded-2xl border border-base-300 bg-base-100 p-3 flex flex-col gap-2.5"
          aria-label={`Rolled ${state().dice[0]} and ${state().dice[1]}`}
        >
          <div class="flex items-center justify-between gap-3">
            <div class="flex items-center gap-3">
              <DieTile value={state().dice[0]} index={1} />
              <div class="flex flex-col items-center gap-1">
                <span class="badge badge-sm badge-ghost font-semibold text-base-content">
                  {modeMeta().operatorsLabel}
                </span>
              </div>
              <DieTile value={state().dice[1]} index={2} />
            </div>

            <button
              type="button"
              disabled={outcome().isOver}
              class="btn btn-outline min-h-11 font-semibold bg-base-100 touch-manipulation shrink-0"
              onClick={handlePass}
            >
              Pass Turn
            </button>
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
        </section>

        <div
          class="w-full max-w-sm rounded-2xl border border-base-300 bg-base-200/75 p-2.5 grid grid-cols-8 gap-2"
          role="group"
          aria-label="Math Bump board"
        >
          <For each={modeMeta().squares}>
            {(target, idx) => {
              const cell = () => state().board[idx()];
              const locked = () => isMathBumpSquareLocked(cell());
              const isLastSquare = () =>
                !outcome().isOver && state().lastSquareIndex === idx() && cell() !== null;
              const isWinnerSquare = () =>
                outcome().winner !== null && cell()?.owner === outcome().winner;
              const centerLastRow = () => modeMeta().squares.length === 11 && idx() === 8;

              const squareLabel = () => {
                const c = cell();
                if (!c) return `Square ${target}, empty`;
                const ownerLabel = mathBumpPlayerLabel(c.owner);
                if (c.count === 2) return `Square ${target}, locked by ${ownerLabel}`;
                return `Square ${target}, ${ownerLabel} token`;
              };

              return (
                <button
                  type="button"
                  disabled={outcome().isOver}
                  aria-label={squareLabel()}
                  data-square={target}
                  data-locked={locked() ? "true" : undefined}
                  data-last-move={isLastSquare() ? "true" : undefined}
                  class={[
                    "col-span-2 aspect-square rounded-xl border-2 p-1.5 flex flex-col items-center justify-between select-none transition-colors touch-manipulation",
                    centerLastRow() ? "col-start-2" : "",
                    outcome().isOver ? "cursor-default" : "cursor-pointer",
                    locked()
                      ? cell()!.owner === "P1"
                        ? [
                            "bg-primary border-primary text-primary-content",
                            outcome().winner && !isWinnerSquare() ? "opacity-55" : "",
                          ]
                        : [
                            "bg-info border-info text-info-content",
                            outcome().winner && !isWinnerSquare() ? "opacity-55" : "",
                          ]
                      : cell() !== null
                        ? cell()!.owner === "P1"
                          ? [
                              "bg-primary/14 border-primary/50 text-base-content hover:border-primary",
                              outcome().winner && !isWinnerSquare() ? "opacity-55" : "",
                            ]
                          : [
                              "bg-info/14 border-info/50 text-base-content hover:border-info",
                              outcome().winner && !isWinnerSquare() ? "opacity-55" : "",
                            ]
                        : [
                            "bg-base-100 border-base-300 text-base-content hover:border-primary/60",
                            outcome().winner ? "opacity-55" : "",
                          ],
                    isLastSquare() ? "ring-2 ring-base-content/45" : "",
                  ]}
                  onClick={() => handleTapSquare(idx())}
                >
                  <span class="text-xl sm:text-2xl font-extrabold tabular-nums leading-none mt-1">
                    {target}
                  </span>

                  <div class="h-5 flex items-center justify-center">
                    <Show when={cell()}>
                      {(c) => (
                        <Show
                          when={c().count === 2}
                          fallback={
                            <span
                              class={[
                                "inline-flex items-center justify-center rounded-full px-1.5 py-0.5 text-[10px] font-extrabold leading-none",
                                c().owner === "P1"
                                  ? "bg-primary text-primary-content"
                                  : "bg-info text-info-content",
                              ]}
                            >
                              {c().owner}
                            </span>
                          }
                        >
                          <span class="inline-flex items-center gap-0.5 text-[10px] font-extrabold leading-none">
                            <LockIcon />
                            <span>{c().owner}</span>
                          </span>
                        </Show>
                      )}
                    </Show>
                  </div>
                </button>
              );
            }}
          </For>
        </div>
      </main>
    </div>
  );
}
