import { createMemo, createSignal, For, Show } from "solid-js";
import { createPassAndPlaySession } from "../lib/passAndPlaySession";
import type { StorageLike } from "../lib/storage";
import {
  createNewSumSlidersGame,
  evaluateSumSlidersPins,
  getSumSlidersOutcome,
  getTrackNumbers,
  hasSumSlidersProgress,
  moveSumSlidersPin,
  playerLabel,
  SUM_SLIDERS_MODES,
  SUM_SLIDERS_RULES,
  sumSlidersModeMeta,
  sumSlidersStore,
  type SumSlidersFeedback,
  type SumSlidersMode,
  type SumSlidersPin,
} from "../lib/sumSliders";
import {
  FreshModeSwitcher,
  GameOverPresetActions,
  NewGamePresetPicker,
} from "./PassAndPlayPresets";

export function SumSlidersView(props: {
  onBack: () => void;
  onStorageError?: () => void;
  storage?: StorageLike;
}) {
  const [selectedPin, setSelectedPin] = createSignal<SumSlidersPin>(0);
  const [feedback, setFeedback] = createSignal<SumSlidersFeedback | null>(null);

  const session = createPassAndPlaySession({
    store: sumSlidersStore,
    historyKey: "mathBitesSumSliders",
    defaultMode: "classic" as SumSlidersMode,
    getMode: (s) => s.mode,
    isOver: (s) => getSumSlidersOutcome(s).isOver,
    hasProgress: hasSumSlidersProgress,
    createFresh: (mode) => createNewSumSlidersGame(mode),
    persistFreshOnMount: false,
    storage: props.storage,
    onBack: () => props.onBack(),
    onStorageError: () => props.onStorageError?.(),
    onResetTransient: () => {
      setFeedback(null);
      setSelectedPin(0);
    },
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

  const modeMeta = createMemo(() => sumSlidersModeMeta(state().mode));
  const outcome = createMemo(() => getSumSlidersOutcome(state()));
  const winningSet = createMemo(() => new Set<number>(outcome().winningLine ?? []));
  const trackNumbers = createMemo(() => getTrackNumbers(state().mode));
  const currentTotal = createMemo(() => evaluateSumSlidersPins(state().mode, state().pins));
  const showFreshModeSwitcher = createMemo(
    () => !hasSumSlidersProgress(state()) && !outcome().isOver && !showNewGamePicker(),
  );

  const boardRows = createMemo(() => {
    const size = modeMeta().gridSize;
    const rows: number[][] = [];
    for (let r = 0; r < size; r += 1) {
      const row: number[] = [];
      for (let c = 0; c < size; c += 1) {
        row.push(r * size + c);
      }
      rows.push(row);
    }
    return rows;
  });

  const trackGridClass = createMemo(() => {
    const max = modeMeta().trackMax;
    if (max === 5) return "grid-cols-5";
    if (max === 6) return "grid-cols-3 sm:grid-cols-6";
    return "grid-cols-5 sm:grid-cols-9";
  });

  function handleSelectPin(pin: SumSlidersPin) {
    if (outcome().isOver) return;
    setShowNewGamePicker(false);
    setSelectedPin(pin);
    setFeedback(null);
  }

  function handleTapTrack(trackNum: number) {
    setShowNewGamePicker(false);
    const prev = state();
    const res = moveSumSlidersPin(prev, selectedPin(), trackNum);
    if (res.feedback.kind === "error") {
      setFeedback(res.feedback);
      return;
    }
    if (!commitState(res.state)) return;
    setFeedback(null);
    const meta = sumSlidersModeMeta(res.state.mode);
    const toastMsg = `${playerLabel(prev.currentPlayer)} claimed ${res.feedback.squareValue} (${res.state.pins[0]} ${meta.opSymbol} ${res.state.pins[1]})`;
    showStateUndoToast(toastMsg, prev);
  }

  const gameOverHeading = createMemo(() => {
    const o = outcome();
    if (o.winner) return `${playerLabel(o.winner)} wins!`;
    if (o.drawReason === "stuck") return "Draw - no legal moves left";
    return "Draw game";
  });

  return (
    <div class="min-h-dvh flex flex-col" data-game-play="sum_sliders">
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
            <span class="font-bold text-sm truncate">Sum Sliders</span>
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
            aria-controls="sum-sliders-new-game-picker"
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
            id="sum-sliders-new-game-picker"
            options={SUM_SLIDERS_MODES}
            currentMode={state().mode}
            onSelect={(mode) => startNewGame(mode)}
            onCancel={() => setShowNewGamePicker(false)}
          />
        </Show>

        <details class="w-full max-w-sm rounded-xl border border-base-300 bg-base-100 px-3 py-1.5 text-xs">
          <summary class="cursor-pointer font-medium text-muted select-none list-none flex items-center justify-between">
            <span>How to play Sum Sliders</span>
            <span aria-hidden="true">▾</span>
          </summary>
          <ul class="mt-2 mb-1 pl-4 list-disc space-y-1 text-base-content/85">
            <For each={SUM_SLIDERS_RULES}>{(rule) => <li>{rule}</li>}</For>
          </ul>
        </details>

        <Show when={showFreshModeSwitcher()}>
          <FreshModeSwitcher
            options={SUM_SLIDERS_MODES}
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
                      "inline-flex size-7 items-center justify-center rounded-lg font-extrabold text-xs",
                      state().currentPlayer === "P1"
                        ? "bg-primary text-primary-content"
                        : "bg-info text-info-content",
                    ]}
                    aria-hidden="true"
                  >
                    {state().currentPlayer}
                  </span>
                  <span class="font-bold text-sm">
                    {playerLabel(state().currentPlayer)}&apos;s turn
                  </span>
                </div>
                <span class="text-xs text-muted">{modeMeta().winLength} in a row</span>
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
              <h2 class="text-lg font-extrabold tracking-tight">{gameOverHeading()}</h2>
              <Show when={state().lastMove}>
                {(note) => <p class="text-xs text-muted">{note()}</p>}
              </Show>
            </div>
            <GameOverPresetActions
              options={SUM_SLIDERS_MODES}
              currentMode={state().mode}
              onSelect={(mode) => startNewGame(mode)}
              onHome={handleBackClick}
            />
          </section>
        </Show>

        <div
          class={[
            "w-full flex flex-col gap-2",
            modeMeta().gridSize === 3 ? "max-w-[264px]" : "max-w-[320px]",
          ]}
          role="grid"
          aria-label="Sum Sliders board"
        >
          <For each={boardRows()}>
            {(row) => (
              <div
                class={[
                  "grid gap-2",
                  modeMeta().gridSize === 3 ? "grid-cols-3" : "grid-cols-4",
                ]}
                role="row"
              >
                <For each={row}>
                  {(idx) => {
                    const cell = () => state().board[idx];
                    const targetVal = () => modeMeta().targets[idx];
                    const isWinCell = () => winningSet().has(idx);
                    const cellLabel = () => {
                      const owner = cell();
                      return owner
                        ? `Square ${targetVal()}, claimed by ${playerLabel(owner)}`
                        : `Square ${targetVal()}, open`;
                    };
                    return (
                      <div
                        role="gridcell"
                        aria-label={cellLabel()}
                        class={[
                          "aspect-square rounded-xl border-2 relative flex items-center justify-center select-none transition-colors",
                          isWinCell()
                            ? "bg-success border-success text-success-content ring-2 ring-success/45"
                            : cell() === "P1"
                              ? [
                                  "bg-primary/14 border-primary/45 text-primary",
                                  outcome().winner ? "opacity-55" : "",
                                ]
                              : cell() === "P2"
                                ? [
                                    "bg-info/14 border-info/45 text-info",
                                    outcome().winner ? "opacity-55" : "",
                                  ]
                                : [
                                    "bg-base-100 border-base-300 text-base-content",
                                    outcome().winner ? "opacity-55" : "",
                                  ],
                        ]}
                      >
                        <Show
                          when={cell()}
                          fallback={
                            <span class="text-xl font-bold tabular-nums">{targetVal()}</span>
                          }
                        >
                          {(owner) => (
                            <>
                              <span
                                class="absolute top-1 left-1.5 text-[11px] font-semibold tabular-nums opacity-70"
                                aria-hidden="true"
                              >
                                {targetVal()}
                              </span>
                              <span class="text-xl sm:text-2xl font-extrabold leading-none">
                                {owner()}
                              </span>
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

        <div class="w-full max-w-md rounded-2xl border border-base-300 bg-base-100 p-3 flex flex-col gap-3">
          <div class="flex items-center justify-between gap-2">
            <span class="text-[11px] font-semibold uppercase tracking-wider text-muted">
              Slider Pins
            </span>
            <span class="text-xs text-muted">
              {outcome().isOver
                ? "Round complete"
                : `Slide Pin ${selectedPin() === 0 ? "A" : "B"} to a new number`}
            </span>
          </div>

          <div
            class="flex items-center justify-center gap-2 sm:gap-3"
            role="group"
            aria-label="Choose a pin to slide"
          >
            <button
              type="button"
              disabled={outcome().isOver}
              aria-pressed={selectedPin() === 0 ? "true" : "false"}
              aria-label={`Select Pin A (on ${state().pins[0]})`}
              class={[
                "btn h-auto min-h-12 px-3 py-1.5 flex items-center gap-2 touch-manipulation",
                selectedPin() === 0 ? "btn-primary" : "btn-outline bg-base-100",
              ]}
              onClick={() => handleSelectPin(0)}
            >
              <span class="text-xs font-semibold opacity-85">Pin A</span>
              <span class="text-lg font-extrabold tabular-nums">{state().pins[0]}</span>
            </button>

            <span class="text-xl font-extrabold text-muted select-none" aria-hidden="true">
              {modeMeta().opSymbol}
            </span>

            <button
              type="button"
              disabled={outcome().isOver}
              aria-pressed={selectedPin() === 1 ? "true" : "false"}
              aria-label={`Select Pin B (on ${state().pins[1]})`}
              class={[
                "btn h-auto min-h-12 px-3 py-1.5 flex items-center gap-2 touch-manipulation",
                selectedPin() === 1 ? "btn-primary" : "btn-outline bg-base-100",
              ]}
              onClick={() => handleSelectPin(1)}
            >
              <span class="text-xs font-semibold opacity-85">Pin B</span>
              <span class="text-lg font-extrabold tabular-nums">{state().pins[1]}</span>
            </button>

            <span
              class="text-base font-bold tabular-nums text-muted select-none"
              aria-label={`Current pins make ${currentTotal()}`}
            >
              = {currentTotal()}
            </span>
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

          <div
            class={["grid gap-1.5", trackGridClass()]}
            role="group"
            aria-label={`Number track ${modeMeta().trackMin} to ${modeMeta().trackMax}`}
          >
            <For each={trackNumbers()}>
              {(num) => {
                const hasA = () => state().pins[0] === num;
                const hasB = () => state().pins[1] === num;
                const isSelectedPinHere = () => state().pins[selectedPin()] === num;
                const hasOtherPinHere = () => state().pins[selectedPin() === 0 ? 1 : 0] === num;

                const trackAriaLabel = () => {
                  const pinsHere: string[] = [];
                  if (hasA()) pinsHere.push("Pin A");
                  if (hasB()) pinsHere.push("Pin B");
                  const suffix = pinsHere.length > 0 ? `, ${pinsHere.join(" and ")} here` : "";
                  return `Slide to ${num}${suffix}`;
                };

                return (
                  <button
                    type="button"
                    disabled={outcome().isOver}
                    aria-current={isSelectedPinHere() ? "location" : undefined}
                    aria-label={trackAriaLabel()}
                    class={[
                      "btn h-auto min-h-13 px-1 py-1.5 flex flex-col items-center justify-center gap-0.5 rounded-xl border transition-colors touch-manipulation",
                      isSelectedPinHere()
                        ? "bg-primary/15 border-primary text-primary font-extrabold"
                        : hasOtherPinHere()
                          ? "bg-base-300/55 border-base-content/30 text-base-content font-bold"
                          : "bg-base-200/70 border-base-300 text-base-content hover:border-primary/50 font-bold",
                    ]}
                    onClick={() => handleTapTrack(num)}
                  >
                    <span class="text-lg leading-none tabular-nums">{num}</span>
                    <span class="flex items-center justify-center gap-0.5 min-h-4" aria-hidden="true">
                      <Show when={hasA()}>
                        <span
                          class={[
                            "inline-flex items-center justify-center rounded px-1 text-[10px] font-extrabold leading-4",
                            selectedPin() === 0
                              ? "bg-primary text-primary-content"
                              : "bg-base-300 text-base-content",
                          ]}
                        >
                          A
                        </span>
                      </Show>
                      <Show when={hasB()}>
                        <span
                          class={[
                            "inline-flex items-center justify-center rounded px-1 text-[10px] font-extrabold leading-4",
                            selectedPin() === 1
                              ? "bg-primary text-primary-content"
                              : "bg-base-300 text-base-content",
                          ]}
                        >
                          B
                        </span>
                      </Show>
                    </span>
                  </button>
                );
              }}
            </For>
          </div>
        </div>
      </main>
    </div>
  );
}
