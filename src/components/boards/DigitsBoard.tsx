import { createEffect, createMemo, createSignal, For, Show } from "solid-js";
import { evalDigitsStep, replayDigits } from "../../lib/digits";
import type { DigitsOp, DigitsPuzzle, DigitsState } from "../../lib/games";
import { formatMathSymbol } from "../../lib/games";

const DIGITS_OPS: DigitsOp[] = ["+", "-", "*", "/"];

export function DigitsBoard(props: {
  puzzle: DigitsPuzzle;
  state: DigitsState;
  disabled: boolean;
  onChangeState: (next: DigitsState) => void;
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

  return (
    <div class="w-full max-w-sm flex flex-col items-center gap-3">
      <div class="w-full rounded-2xl border border-base-300 bg-base-100 px-4 py-3 text-center">
        <div class="text-[11px] font-semibold uppercase tracking-wider text-muted">Target</div>
        <div class="text-4xl font-black tabular-nums tracking-tight text-base-content">
          {props.puzzle.target}
        </div>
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
                return (
                  <button
                    type="button"
                    disabled={mergeLocked()}
                    aria-pressed={isSelected() ? "true" : "false"}
                    aria-label={`Tile ${tile().value}`}
                    class={[
                      "btn min-h-16 rounded-2xl text-2xl font-extrabold tabular-nums touch-manipulation transition-all",
                      isTargetHit()
                        ? "btn-success"
                        : isSelected()
                          ? "btn-primary ring-2 ring-primary/40"
                          : tile().isDerived
                            ? "btn-outline border-primary/50 bg-primary/10 text-base-content"
                            : "btn-outline border-base-300 bg-base-100 text-base-content",
                    ]}
                    onClick={() => handleTileTap(tile().id, tile().value)}
                  >
                    {tile().value}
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

      <Show when={replay().history.length > 0}>
        <div
          class="w-full rounded-xl border border-base-300 bg-base-100/80 px-3 py-2 flex flex-col gap-1"
          aria-label="Steps taken"
        >
          <For each={replay().history}>
            {(item) => (
              <div class="flex items-center justify-between text-xs font-mono tabular-nums text-base-content/85">
                <span>
                  {item.leftVal} {formatMathSymbol(item.op)} {item.rightVal}
                </span>
                <span class="font-bold text-base-content">= {item.result}</span>
              </div>
            )}
          </For>
        </div>
      </Show>
    </div>
  );
}
