import { createEffect, createMemo, createSignal, For, Show } from "solid-js";
import { evalDigitsStep, replayDigits } from "../../lib/digits";
import type { DigitsOp, DigitsPuzzle, DigitsState } from "../../lib/games";
import { formatMathSymbol } from "../../lib/games";
import {
  closestDerivedTile,
  DIGITS_CLOSE_ONE_STAR,
  digitsStarsForDistance,
  formatDigitsDiff,
  formatDigitsStars,
  type DigitsStars,
} from "../../puzzles";

const DIGITS_OPS: DigitsOp[] = ["+", "-", "*", "/"];

function starToneClass(stars: DigitsStars): string {
  if (stars >= 2) return "text-success font-medium";
  if (stars === 1) return "text-warning font-medium";
  return "text-muted";
}

export function DigitsBoard(props: {
  puzzle: DigitsPuzzle;
  state: DigitsState;
  disabled: boolean;
  isRevealed?: boolean;
  onChangeState: (next: DigitsState) => void;
  onSubmitClose?: () => void;
}) {
  const [selectedLeftId, setSelectedLeftId] = createSignal<number | null>(null);
  const [selectedOp, setSelectedOp] = createSignal<DigitsOp | null>(null);
  const [localError, setLocalError] = createSignal<string | null>(null);

  const steps = createMemo(() => props.state.steps ?? []);
  const stepsKey = createMemo(() =>
    steps()
      .map((s) => `${s.left}${s.op}${s.right}`)
      .join(";"),
  );
  const replay = createMemo(() => replayDigits(props.puzzle, steps()));
  const mergeLocked = createMemo(() => props.disabled || replay().reachedTarget);
  const selectedTile = createMemo(() => {
    const id = selectedLeftId();
    if (id === null) return null;
    return replay().slots.find((slot) => slot?.id === id) ?? null;
  });
  const closestDerived = createMemo(() => closestDerivedTile(replay().slots, props.puzzle.target));
  const bankedDistance = createMemo(() =>
    props.state.bankedValue !== undefined
      ? Math.abs(props.state.bankedValue - props.puzzle.target)
      : null,
  );
  const submitCandidate = createMemo(() => {
    if (mergeLocked() || !props.onSubmitClose) return null;
    const best = closestDerived();
    if (!best || best.distance === 0 || best.distance > DIGITS_CLOSE_ONE_STAR) return null;
    const prevDist = bankedDistance();
    if (prevDist !== null && best.distance >= prevDist) return null;
    return best;
  });

  // Clear local selection only when the step sequence actually changes (Undo, Reset, Hint, or 409 sync),
  // not when an identical server acknowledgment replaces the state object reference.
  createEffect(
    () => stepsKey(),
    () => {
      setSelectedLeftId(null);
      setSelectedOp(null);
      setLocalError(null);
    },
  );

  function handleTileTap(tileId: number, tileVal: number) {
    if (mergeLocked()) return;
    setLocalError(null);

    const leftId = selectedLeftId();
    const op = selectedOp();

    if (leftId === null) {
      setSelectedLeftId(tileId);
      return;
    }

    if (leftId === tileId) {
      setSelectedLeftId(null);
      setSelectedOp(null);
      return;
    }

    if (op === null) {
      setSelectedLeftId(tileId);
      return;
    }

    const leftTile = replay().slots.find((slot) => slot?.id === leftId);
    if (!leftTile) {
      setSelectedLeftId(tileId);
      setSelectedOp(null);
      return;
    }

    const evalRes = evalDigitsStep(leftTile.value, op, tileVal);
    if (!evalRes.ok) {
      setLocalError(evalRes.error);
      setSelectedOp(null);
      return;
    }

    const nextSteps = [...steps(), { left: leftId, op, right: tileId }];
    setSelectedLeftId(null);
    setSelectedOp(null);
    props.onChangeState({ steps: nextSteps });
  }

  function handleOpTap(op: DigitsOp) {
    if (mergeLocked() || selectedLeftId() === null) return;
    setLocalError(null);
    setSelectedOp((prev) => (prev === op ? null : op));
  }

  function handleUndoStep() {
    if (props.disabled || steps().length === 0) return;
    setLocalError(null);
    setSelectedLeftId(null);
    setSelectedOp(null);
    props.onChangeState({ steps: steps().slice(0, -1) });
  }

  const targetDeltaLine = createMemo(() => {
    if (props.isRevealed) {
      return { text: "Exact solution", tone: "text-muted font-medium" };
    }
    if (replay().reachedTarget) {
      return { text: "★★★ Exact match", tone: "text-success font-semibold" };
    }
    const sel = selectedTile();
    if (sel) {
      const diffText = formatDigitsDiff(sel.value, props.puzzle.target);
      const stars: DigitsStars = sel.isDerived
        ? digitsStarsForDistance(Math.abs(sel.value - props.puzzle.target))
        : 0;
      const starSuffix = stars > 0 ? ` · ${formatDigitsStars(stars)}` : "";
      return {
        text: `Selected ${sel.value} · ${diffText}${starSuffix}`,
        tone: starToneClass(stars),
      };
    }
    const best = closestDerived();
    if (best) {
      const diffText = formatDigitsDiff(best.tile.value, props.puzzle.target);
      const starSuffix = best.stars > 0 ? ` · ${formatDigitsStars(best.stars)}` : "";
      return {
        text: `Closest: ${best.tile.value} · ${diffText}${starSuffix}`,
        tone: starToneClass(best.stars),
      };
    }
    return null;
  });

  return (
    <div class="w-full max-w-sm flex flex-col items-center gap-3">
      <div class="w-full rounded-2xl border border-base-300 bg-base-100 px-4 py-3 text-center">
        <div class="text-[11px] font-semibold uppercase tracking-wider text-muted">Target</div>
        <div class="text-4xl font-black tabular-nums tracking-tight text-base-content">
          {props.puzzle.target}
        </div>
        <Show when={targetDeltaLine()}>
          {(line) => (
            <div class={["mt-1 text-xs tabular-nums", line().tone]} data-target-delta>
              {line().text}
            </div>
          )}
        </Show>
      </div>

      <Show when={localError()}>
        {(msg) => (
          <div class="alert alert-warning alert-soft py-1.5 px-3 text-xs w-full" role="alert">
            {msg()}
          </div>
        )}
      </Show>

      <div class="grid grid-cols-3 gap-2.5 w-full" role="group" aria-label="Number tiles">
        <For each={replay().slots}>
          {(slot) => (
            <Show
              when={slot}
              fallback={
                <div
                  class="min-h-16 rounded-2xl border border-dashed border-base-300/60 bg-base-200/30"
                  aria-hidden="true"
                />
              }
            >
              {(tile) => {
                const isSelected = () => selectedLeftId() === tile().id;
                const isTargetHit = () => tile().value === props.puzzle.target;
                const diffLabel = () => formatDigitsDiff(tile().value, props.puzzle.target);
                const tileStars = () =>
                  tile().isDerived
                    ? digitsStarsForDistance(Math.abs(tile().value - props.puzzle.target))
                    : 0;
                return (
                  <button
                    type="button"
                    disabled={mergeLocked()}
                    aria-pressed={isSelected() ? "true" : "false"}
                    aria-label={
                      tile().isDerived
                        ? `Tile ${tile().value}, ${diffLabel()}`
                        : `Tile ${tile().value}`
                    }
                    class={[
                      "btn min-h-16 h-auto py-2 rounded-2xl flex-col gap-0.5 leading-none font-extrabold tabular-nums touch-manipulation transition-colors",
                      isTargetHit()
                        ? "btn-success"
                        : isSelected()
                          ? "btn-primary ring-2 ring-primary/40"
                          : tile().isDerived && tileStars() === 2
                            ? "btn-outline border-success/60 bg-success/10 text-base-content"
                            : tile().isDerived && tileStars() === 1
                              ? "btn-outline border-warning/60 bg-warning/10 text-base-content"
                              : tile().isDerived
                                ? "btn-outline border-primary/50 bg-primary/10 text-base-content"
                                : "btn-outline border-base-300 bg-base-100 text-base-content",
                    ]}
                    onClick={() => handleTileTap(tile().id, tile().value)}
                  >
                    <span class="text-2xl">{tile().value}</span>
                    <Show when={tile().isDerived}>
                      <span
                        class={[
                          "text-[11px] font-medium leading-tight",
                          isTargetHit() || isSelected() ? "opacity-90" : "text-muted",
                        ]}
                      >
                        {diffLabel()}
                      </span>
                    </Show>
                  </button>
                );
              }}
            </Show>
          )}
        </For>
      </div>

      <div
        class="grid grid-cols-5 gap-2 w-full pt-1"
        role="group"
        aria-label="Digits operators and undo"
      >
        <For each={DIGITS_OPS}>
          {(op) => {
            const active = () => selectedOp() === op;
            return (
              <button
                type="button"
                disabled={mergeLocked() || selectedLeftId() === null}
                aria-pressed={active() ? "true" : "false"}
                aria-label={`Operator ${op}`}
                class={[
                  "btn min-h-12 text-xl font-bold touch-manipulation",
                  active()
                    ? "btn-primary"
                    : "btn-outline border-base-300 bg-base-100 text-base-content",
                ]}
                onClick={() => handleOpTap(op)}
              >
                {formatMathSymbol(op)}
              </button>
            );
          }}
        </For>
        <button
          type="button"
          disabled={props.disabled || steps().length === 0}
          aria-label="Undo step"
          class="btn btn-outline min-h-12 text-sm font-semibold touch-manipulation bg-base-100"
          onClick={handleUndoStep}
        >
          Undo
        </button>
      </div>

      <Show when={submitCandidate()}>
        {(candidate) => {
          const verb = () => (props.state.bankedValue !== undefined ? "Update best:" : "Bank");
          const diff = () => formatDigitsDiff(candidate().tile.value, props.puzzle.target);
          const stars = () => formatDigitsStars(candidate().stars);
          return (
            <button
              type="button"
              class="btn btn-primary w-full min-h-11 font-semibold tabular-nums touch-manipulation"
              onClick={() => props.onSubmitClose?.()}
            >
              {verb()} {candidate().tile.value} ({diff()} · {stars()})
            </button>
          );
        }}
      </Show>

      <Show when={replay().history.length > 0}>
        <div
          class="w-full rounded-xl border border-base-300 bg-base-100/80 px-3 py-2 flex flex-col gap-1"
          aria-label="Steps taken"
        >
          <For each={replay().history}>
            {(item) => (
              <div class="flex items-center justify-between gap-2 text-xs font-mono tabular-nums text-base-content/85">
                <span>
                  {item.leftVal} {formatMathSymbol(item.op)} {item.rightVal}
                </span>
                <span class="flex items-center gap-1.5">
                  <span class="font-bold text-base-content">= {item.result}</span>
                  <span class="text-muted">
                    ({formatDigitsDiff(item.result, props.puzzle.target)})
                  </span>
                </span>
              </div>
            )}
          </For>
        </div>
      </Show>
    </div>
  );
}
