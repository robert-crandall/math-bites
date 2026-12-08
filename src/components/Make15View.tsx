import { createMemo, For, Show } from "solid-js";
import {
  createNewMake15Game,
  formatMake15WinningEquation,
  getMake15Hand,
  getMake15Outcome,
  hasMake15Progress,
  MAKE_15_MODES,
  MAKE_15_RULES,
  make15ModeMeta,
  make15PlayerLabel,
  make15Store,
  pickMake15Card,
  type Make15Mode,
  type Make15Player,
} from "../lib/make15";
import { createPassAndPlaySession } from "../lib/passAndPlaySession";
import type { StorageLike } from "../lib/storage";
import {
  FreshModeSwitcher,
  GameOverPresetActions,
  NewGamePresetPicker,
} from "./PassAndPlayPresets";

export function Make15View(props: {
  onBack: () => void;
  onStorageError?: () => void;
  storage?: StorageLike;
}) {
  const session = createPassAndPlaySession({
    store: make15Store,
    historyKey: "mathBitesMake15",
    defaultMode: "make_15" as Make15Mode,
    getMode: (s) => s.mode,
    isOver: (s) => getMake15Outcome(s).isOver,
    hasProgress: hasMake15Progress,
    createFresh: (mode) => createNewMake15Game(mode),
    persistFreshOnMount: false,
    storage: props.storage,
    onBack: () => props.onBack(),
    onStorageError: () => props.onStorageError?.(),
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

  const modeMeta = createMemo(() => make15ModeMeta(state().mode));
  const outcome = createMemo(() => getMake15Outcome(state()));
  const winningSet = createMemo(() => new Set<number>(outcome().winningCards ?? []));
  const p1Hand = createMemo(() => getMake15Hand(state().cards, "P1"));
  const p2Hand = createMemo(() => getMake15Hand(state().cards, "P2"));
  const remainingCount = createMemo(
    () => state().cards.filter((owner) => owner === null).length,
  );
  const showFreshModeSwitcher = createMemo(
    () => !hasMake15Progress(state()) && !outcome().isOver && !showNewGamePicker(),
  );

  const poolNumbers = createMemo(() => {
    const max = modeMeta().maxCard;
    return Array.from({ length: max }, (_, idx) => idx + 1);
  });

  const magicSquareRows = createMemo(() => {
    const { magicSquare, magicSquareSize: size } = modeMeta();
    const rows: number[][] = [];
    for (let r = 0; r < size; r += 1) {
      rows.push(magicSquare.slice(r * size, (r + 1) * size));
    }
    return rows;
  });

  function handlePickCard(card: number) {
    setShowNewGamePicker(false);
    const prev = state();
    const res = pickMake15Card(prev, card);
    if (res.feedback.kind === "error") return;
    if (!commitState(res.state)) return;
    showStateUndoToast(res.feedback.message, prev);
  }

  function renderHandCard(player: Make15Player, hand: () => number[]) {
    const isActiveTurn = () => !outcome().isOver && state().currentPlayer === player;
    const isWinner = () => outcome().winner === player;
    const isP1 = player === "P1";

    return (
      <section
        class={[
          "rounded-2xl border p-3 flex flex-col gap-2 transition-colors",
          isWinner()
            ? "bg-success/10 border-success/45"
            : isActiveTurn()
              ? isP1
                ? "bg-primary/8 border-primary/45"
                : "bg-info/8 border-info/45"
              : "bg-base-100 border-base-300",
        ]}
        aria-label={`${make15PlayerLabel(player)}'s hand`}
      >
        <div class="flex items-center justify-between gap-1.5">
          <div class="flex items-center gap-1.5 min-w-0">
            <span
              class={[
                "inline-flex size-6 items-center justify-center rounded-md font-extrabold text-[11px] shrink-0",
                isP1 ? "bg-primary text-primary-content" : "bg-info text-info-content",
              ]}
              aria-hidden="true"
            >
              {player}
            </span>
            <span class="font-bold text-xs truncate">{make15PlayerLabel(player)}</span>
          </div>
          <span class="text-[11px] text-muted tabular-nums shrink-0">
            {hand().length} {hand().length === 1 ? "card" : "cards"}
          </span>
        </div>

        <Show
          when={hand().length > 0}
          fallback={<p class="text-xs text-muted py-1">No cards yet</p>}
        >
          <div class="flex flex-wrap gap-1.5">
            <For each={hand()}>
              {(card) => {
                const isWinCard = () => isWinner() && winningSet().has(card);
                const isLastPicked = () => !outcome().isOver && state().lastCard === card;
                return (
                  <span
                    data-hand-card={card}
                    class={[
                      "inline-flex min-w-8 h-8 px-1.5 items-center justify-center rounded-lg border text-sm font-extrabold tabular-nums select-none",
                      isWinCard()
                        ? "bg-success border-success text-success-content ring-2 ring-success/40"
                        : isP1
                          ? [
                              "bg-primary/14 border-primary/40 text-base-content",
                              outcome().winner && !isWinCard() ? "opacity-55" : "",
                            ]
                          : [
                              "bg-info/14 border-info/40 text-base-content",
                              outcome().winner && !isWinCard() ? "opacity-55" : "",
                            ],
                      isLastPicked() ? "ring-2 ring-base-content/45" : "",
                    ]}
                  >
                    {card}
                  </span>
                );
              }}
            </For>
          </div>
        </Show>
      </section>
    );
  }

  return (
    <div class="min-h-dvh flex flex-col" data-game-play="make_15">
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
            <span class="font-bold text-sm truncate">Make 15</span>
            <span class="badge badge-xs badge-soft badge-primary font-semibold">2P</span>
            <span
              class="badge badge-xs badge-ghost text-muted font-semibold"
              aria-label={`Mode: ${modeMeta().label}`}
            >
              {modeMeta().shortLabel}
            </span>
          </div>

          <button
            type="button"
            aria-expanded={showNewGamePicker() ? "true" : "false"}
            aria-controls="make-15-new-game-picker"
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
            id="make-15-new-game-picker"
            options={MAKE_15_MODES}
            currentMode={state().mode}
            onSelect={(mode) => startNewGame(mode)}
            onCancel={() => setShowNewGamePicker(false)}
          />
        </Show>

        <details class="w-full max-w-sm rounded-xl border border-base-300 bg-base-100 px-3 py-1.5 text-xs">
          <summary class="cursor-pointer font-medium text-muted select-none list-none flex items-center justify-between">
            <span>How to play Make 15</span>
            <span aria-hidden="true">▾</span>
          </summary>
          <ul class="mt-2 mb-1 pl-4 list-disc space-y-1 text-base-content/85">
            <For each={MAKE_15_RULES}>{(rule) => <li>{rule}</li>}</For>
          </ul>
        </details>

        <Show when={showFreshModeSwitcher()}>
          <FreshModeSwitcher
            options={MAKE_15_MODES}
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
                    {make15PlayerLabel(state().currentPlayer)}&apos;s turn
                  </span>
                </div>
                <span class="text-xs text-muted tabular-nums">
                  {modeMeta().pickCount} cards = {modeMeta().targetSum}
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
            <div class="flex flex-col gap-1">
              <h2 class="text-lg font-extrabold tracking-tight">
                {outcome().winner ? `${make15PlayerLabel(outcome().winner!)} wins!` : "Draw game"}
              </h2>
              <Show
                when={outcome().winningCards}
                fallback={
                  <p class="text-xs text-muted">
                    All cards claimed with no {modeMeta().pickCount}-card sum of{" "}
                    {modeMeta().targetSum}
                  </p>
                }
              >
                {(combo) => (
                  <p class="text-sm font-bold tabular-nums text-base-content">
                    {formatMake15WinningEquation(combo(), modeMeta().targetSum)}
                  </p>
                )}
              </Show>
            </div>

            <GameOverPresetActions
              options={MAKE_15_MODES}
              currentMode={state().mode}
              onSelect={(mode) => startNewGame(mode)}
              onHome={handleBackClick}
            />
          </section>

          <details class="w-full max-w-sm rounded-2xl border border-base-300 bg-base-100 px-3.5 py-2.5 text-xs">
            <summary class="cursor-pointer font-semibold text-base-content select-none list-none flex items-center justify-between gap-2">
              <span>
                See the {modeMeta().magicSquareSize}×{modeMeta().magicSquareSize} Magic Square
              </span>
              <span class="text-muted" aria-hidden="true">
                ▾
              </span>
            </summary>
            <div class="mt-3 flex flex-col items-center gap-2.5">
              <p class="text-xs text-muted text-center leading-snug">
                {modeMeta().magicSquareNote}
              </p>
              <div
                class={[
                  "w-full flex flex-col gap-1.5",
                  modeMeta().magicSquareSize === 3 ? "max-w-[228px]" : "max-w-[280px]",
                ]}
                role="table"
                aria-label={`${modeMeta().magicSquareSize} by ${modeMeta().magicSquareSize} magic square`}
              >
                <For each={magicSquareRows()}>
                  {(row) => (
                    <div
                      class={[
                        "grid gap-1.5",
                        modeMeta().magicSquareSize === 3 ? "grid-cols-3" : "grid-cols-4",
                      ]}
                      role="row"
                    >
                      <For each={row}>
                        {(num) => {
                          const owner = () => state().cards[num - 1];
                          const isWinCell = () =>
                            outcome().winner !== null &&
                            owner() === outcome().winner &&
                            winningSet().has(num);
                          const cellAriaLabel = () => {
                            const o = owner();
                            return o
                              ? `Magic square ${num}, claimed by ${make15PlayerLabel(o)}`
                              : `Magic square ${num}, unclaimed`;
                          };
                          return (
                            <div
                              role="cell"
                              aria-label={cellAriaLabel()}
                              class={[
                                "aspect-square rounded-xl border-2 relative flex flex-col items-center justify-center select-none",
                                isWinCell()
                                  ? "bg-success border-success text-success-content ring-2 ring-success/45"
                                  : owner() === "P1"
                                    ? [
                                        "bg-primary/14 border-primary/45 text-base-content",
                                        outcome().winner ? "opacity-55" : "",
                                      ]
                                    : owner() === "P2"
                                      ? [
                                          "bg-info/14 border-info/45 text-base-content",
                                          outcome().winner ? "opacity-55" : "",
                                        ]
                                      : "bg-base-200/60 border-base-300 text-muted opacity-45",
                              ]}
                            >
                              <span class="text-lg font-extrabold tabular-nums leading-none">
                                {num}
                              </span>
                              <Show when={owner()}>
                                {(o) => (
                                  <span class="text-[10px] font-bold leading-none mt-1 opacity-85">
                                    {o()}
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
            </div>
          </details>
        </Show>

        <div class="w-full max-w-sm grid grid-cols-2 gap-2.5">
          {renderHandCard("P1", p1Hand)}
          {renderHandCard("P2", p2Hand)}
        </div>

        <section
          class="w-full max-w-sm rounded-2xl border border-base-300 bg-base-100 p-3 flex flex-col gap-2.5"
          aria-label="Number pool"
        >
          <div class="flex items-center justify-between gap-2">
            <span class="text-[11px] font-semibold uppercase tracking-wider text-muted">
              Number Pool
            </span>
            <span class="text-xs text-muted tabular-nums">
              {outcome().isOver
                ? "Round complete"
                : `${remainingCount()} ${remainingCount() === 1 ? "card" : "cards"} left`}
            </span>
          </div>

          <div
            class={[
              "grid gap-2",
              modeMeta().maxCard === 9 ? "grid-cols-3" : "grid-cols-4",
            ]}
            role="group"
            aria-label={`Cards 1 to ${modeMeta().maxCard}`}
          >
            <For each={poolNumbers()}>
              {(card) => {
                const owner = () => state().cards[card - 1];
                const isClaimed = () => owner() !== null;
                const isDisabled = () => isClaimed() || outcome().isOver;
                const isWinCard = () =>
                  outcome().winner !== null &&
                  owner() === outcome().winner &&
                  winningSet().has(card);
                const isLastCard = () => !outcome().isOver && state().lastCard === card;

                const cardAriaLabel = () => {
                  const o = owner();
                  if (!o) return `Pick card ${card}`;
                  return `Card ${card}, claimed by ${make15PlayerLabel(o)}`;
                };

                return (
                  <button
                    type="button"
                    disabled={isDisabled()}
                    aria-label={cardAriaLabel()}
                    data-card={card}
                    data-owner={owner() ?? undefined}
                    class={[
                      "rounded-xl border-2 p-1.5 flex flex-col items-center justify-center gap-0.5 select-none transition-colors touch-manipulation",
                      modeMeta().maxCard === 9 ? "min-h-16" : "min-h-13",
                      isDisabled() ? "cursor-default" : "cursor-pointer",
                      isWinCard()
                        ? "bg-success border-success text-success-content ring-2 ring-success/45"
                        : owner() === "P1"
                          ? [
                              "bg-primary/14 border-primary/40 text-base-content",
                              outcome().winner ? "opacity-55" : "opacity-80",
                            ]
                          : owner() === "P2"
                            ? [
                                "bg-info/14 border-info/40 text-base-content",
                                outcome().winner ? "opacity-55" : "opacity-80",
                              ]
                            : [
                                "bg-base-100 border-base-300 text-base-content hover:border-primary/60 hover:bg-base-200/50",
                                outcome().isOver ? "opacity-45" : "",
                              ],
                      isLastCard() ? "ring-2 ring-base-content/45" : "",
                    ]}
                    onClick={() => handlePickCard(card)}
                  >
                    <span
                      class={[
                        "font-extrabold tabular-nums leading-none",
                        modeMeta().maxCard === 9 ? "text-2xl" : "text-xl",
                      ]}
                    >
                      {card}
                    </span>
                    <Show when={owner()}>
                      {(o) => (
                        <span
                          class={[
                            "inline-flex items-center justify-center rounded px-1.5 py-0.5 text-[10px] font-extrabold leading-none mt-0.5",
                            isWinCard()
                              ? "bg-success-content/20 text-success-content"
                              : o() === "P1"
                                ? "bg-primary text-primary-content"
                                : "bg-info text-info-content",
                          ]}
                        >
                          {o()}
                        </span>
                      )}
                    </Show>
                  </button>
                );
              }}
            </For>
          </div>
        </section>
      </main>
    </div>
  );
}
