import { createMemo, Show } from "solid-js";
import type { Make1Puzzle, Make1State } from "../../lib/games";
import { formatMathSymbol } from "../../lib/games";
import { Make1Keypad } from "../MathKeypad";

const MAX_TOKENS = 40;

function formatTokenSequence(tokens: string[]): string {
  let out = "";
  for (let i = 0; i < tokens.length; i += 1) {
    const tok = tokens[i];
    const prev = i > 0 ? tokens[i - 1] : null;
    const sym = formatMathSymbol(tok);

    if (out.length === 0) {
      out += sym;
      continue;
    }

    const noSpaceBefore = tok === ")" || tok === "!";
    const noSpaceAfterPrev = prev === "(" || prev === "sqrt";
    const tightCaret = tok === "^" || prev === "^";

    if (noSpaceBefore || noSpaceAfterPrev || tightCaret) {
      out += sym;
    } else {
      out += ` ${sym}`;
    }
  }
  return out;
}

export function Make1Board(props: {
  puzzle: Make1Puzzle;
  state: Make1State;
  disabled: boolean;
  onChangeState: (next: Make1State) => void;
}) {
  const tokens = createMemo(() => props.state.tokens ?? []);

  const remainingNumbers = createMemo(() => {
    const usedCounts = new Map<number, number>();
    for (const tok of tokens()) {
      const n = Number(tok);
      if (Number.isInteger(n) && String(n) === tok) {
        usedCounts.set(n, (usedCounts.get(n) ?? 0) + 1);
      }
    }
    let usedTotal = 0;
    const availCounts = new Map<number, number>();
    for (const n of props.puzzle.numbers) {
      availCounts.set(n, (availCounts.get(n) ?? 0) + 1);
    }
    for (const [n, avail] of availCounts.entries()) {
      usedTotal += Math.min(avail, usedCounts.get(n) ?? 0);
    }
    return props.puzzle.numbers.length - usedTotal;
  });

  function handleAddToken(token: string) {
    if (props.disabled) return;
    if (tokens().length >= MAX_TOKENS) return;
    props.onChangeState({ tokens: [...tokens(), token] });
  }

  function handleBackspace() {
    if (props.disabled || tokens().length === 0) return;
    props.onChangeState({ tokens: tokens().slice(0, -1) });
  }

  function handleClear() {
    if (props.disabled || tokens().length === 0) return;
    props.onChangeState({ tokens: [] });
  }

  return (
    <div class="w-full max-w-sm flex flex-col items-center gap-3">
      <div class="w-full rounded-2xl border border-base-300 bg-base-100 p-3.5 flex flex-col gap-2">
        <div class="flex items-center justify-between gap-2">
          <span class="text-[11px] font-semibold uppercase tracking-wider text-muted">
            Target = 1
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
          class="min-h-14 rounded-xl bg-base-200/70 border border-base-300/80 px-3 py-2.5 flex items-center justify-between gap-2"
          role="region"
          aria-label="Current expression"
        >
          <Show
            when={tokens().length > 0}
            fallback={
              <span class="text-sm text-muted">Tap numbers and operators below...</span>
            }
          >
            <span class="font-mono text-xl font-bold tracking-tight break-all text-base-content">
              {formatTokenSequence(tokens())}
            </span>
          </Show>
          <Show when={tokens().length > 0 && !props.disabled}>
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
      </div>

      <Make1Keypad
        numbers={props.puzzle.numbers}
        tokens={tokens()}
        disabled={props.disabled}
        onAddToken={handleAddToken}
        onBackspace={handleBackspace}
      />
    </div>
  );
}
