import { createMemo, For, onSettled, Show } from "solid-js";
import type { NerdleMark } from "../lib/games";
import { formatMathSymbol } from "../lib/games";

export function CellNotes(props: {
  max: number;
  notes: number[];
  compact?: boolean;
  inverted?: boolean;
  insetClass?: string;
}) {
  const slots = () => Array.from({ length: props.max }, (_, i) => i + 1);
  const noteSet = createMemo(() => new Set(props.notes));
  const gridTrackClass = () =>
    props.max <= 4
      ? "grid-cols-2 grid-rows-2"
      : props.max <= 6
        ? "grid-cols-3 grid-rows-2"
        : "grid-cols-3 grid-rows-3";

  return (
    <span
      aria-hidden="true"
      class={[
        "grid place-items-center font-semibold tabular-nums leading-none select-none pointer-events-none",
        gridTrackClass(),
        props.compact
          ? "size-7 sm:size-8 text-[8px] sm:text-[9px]"
          : "absolute",
        !props.compact ? (props.insetClass ?? "inset-0") : "",
        !props.compact
          ? props.max <= 4
            ? "p-1 text-[11px] sm:text-xs"
            : "px-1 py-0.5 text-[9px] sm:text-[10px]"
          : "",
        props.inverted ? "text-primary-content/90" : "text-muted",
      ]}
    >
      <For each={slots()}>{(d) => <span>{noteSet().has(d) ? d : ""}</span>}</For>
    </span>
  );
}

export function DigitKeypad(props: {
  max: number;
  disabled?: boolean;
  usedDigits?: Set<number>;
  pencilMode?: boolean;
  activeNotes?: ReadonlySet<number>;
  onTogglePencil?: () => void;
  onDigit: (digit: number) => void;
  onClear: () => void;
}) {
  const digits = () => Array.from({ length: props.max }, (_, i) => i + 1);
  let rootEl: HTMLDivElement | undefined;

  onSettled(() => {
    const scopeEl = rootEl?.parentElement ?? rootEl;
    if (!scopeEl) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (props.disabled) return;
      if (e.metaKey || e.ctrlKey || e.altKey || e.isComposing) return;
      if (
        e.target instanceof Element &&
        e.target.closest("input, textarea, select, [contenteditable]")
      ) {
        return;
      }
      if (e.key >= "1" && e.key <= "9") {
        const digit = Number(e.key);
        if (digit <= props.max) {
          if (props.pencilMode && e.repeat) return;
          e.preventDefault();
          props.onDigit(digit);
        }
      } else if (e.key === "Backspace" || e.key === "Delete" || e.key === "0") {
        e.preventDefault();
        props.onClear();
      } else if (
        props.onTogglePencil &&
        (e.key === "p" || e.key === "P" || e.key === "n" || e.key === "N")
      ) {
        if (e.repeat) return;
        e.preventDefault();
        props.onTogglePencil();
      }
    };
    scopeEl.addEventListener("keydown", onKeyDown);
    return () => scopeEl.removeEventListener("keydown", onKeyDown);
  });

  return (
    <div
      ref={(el) => {
        rootEl = el;
      }}
      class="w-full max-w-md mx-auto pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))]"
      role="group"
      aria-label="Number keypad"
    >
      <Show when={props.onTogglePencil}>
        <div class="flex items-center justify-between gap-2 pb-2">
          <button
            type="button"
            disabled={props.disabled}
            aria-pressed={props.pencilMode ? "true" : "false"}
            class={[
              "btn btn-sm min-h-10 gap-1.5 font-semibold touch-manipulation",
              props.pencilMode
                ? "btn-primary"
                : "btn-outline bg-base-100 border-base-300 text-base-content",
            ]}
            onClick={() => props.onTogglePencil?.()}
          >
            <span aria-hidden="true">✎</span>
            <span>{props.pencilMode ? "Notes: On" : "Notes"}</span>
          </button>
          <span class="text-xs text-muted">
            {props.pencilMode ? "Tap digits to toggle notes" : "Tap digits to place"}
          </span>
        </div>
      </Show>

      <div
        class={[
          "grid gap-2",
          props.max <= 4
            ? "grid-cols-5"
            : props.max <= 6
              ? "grid-cols-4"
              : "grid-cols-5",
        ]}
      >
        <For each={digits()}>
          {(digit) => {
            const isUsed = () => props.usedDigits?.has(digit) ?? false;
            const isActiveNote = () =>
              Boolean(props.pencilMode && props.activeNotes?.has(digit));
            return (
              <button
                type="button"
                disabled={props.disabled}
                class={[
                  "btn min-h-12 text-lg font-bold touch-manipulation",
                  isActiveNote()
                    ? "btn-primary btn-soft border-primary"
                    : props.pencilMode
                      ? isUsed()
                        ? "btn-outline border-dashed bg-base-200/70 text-muted border-base-300"
                        : "btn-outline border-dashed bg-base-100"
                      : isUsed()
                        ? "btn-ghost bg-base-200/80 text-muted"
                        : "btn-outline bg-base-100",
                ]}
                aria-label={`Enter ${digit}`}
                aria-pressed={props.pencilMode ? (isActiveNote() ? "true" : "false") : undefined}
                onClick={() => props.onDigit(digit)}
              >
                {digit}
              </button>
            );
          }}
        </For>
        <button
          type="button"
          disabled={props.disabled}
          class="btn btn-outline min-h-12 text-sm font-semibold touch-manipulation bg-base-100"
          aria-label="Clear cell"
          onClick={() => props.onClear()}
        >
          Clear
        </button>
      </div>
    </div>
  );
}

const EQ_DIGITS = ["0", "1", "2", "3", "4", "5", "6", "7", "8", "9"];
const EQ_OPS = ["+", "-", "*", "/", "="];

export function EquationKeypad(props: {
  disabled?: boolean;
  canSubmit: boolean;
  keyMarks: Record<string, NerdleMark>;
  onKey: (ch: string) => void;
  onBackspace: () => void;
  onSubmit: () => void;
}) {
  function keyStyle(ch: string): string {
    const mark = props.keyMarks[ch];
    if (mark === "correct") return "bg-success text-success-content border-success";
    if (mark === "present") return "bg-warning text-warning-content border-warning";
    if (mark === "absent") return "bg-base-300 text-muted border-base-300 opacity-65";
    return "bg-base-100 text-base-content border-base-300 hover:bg-base-200";
  }

  return (
    <div
      class="w-full max-w-md mx-auto flex flex-col gap-2 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))]"
      role="group"
      aria-label="Equation keypad"
    >
      <div class="grid grid-cols-5 gap-1.5">
        <For each={EQ_DIGITS}>
          {(ch) => (
            <button
              type="button"
              disabled={props.disabled}
              class={[
                "btn btn-sm min-h-12 text-lg font-bold border touch-manipulation",
                keyStyle(ch),
              ]}
              onClick={() => props.onKey(ch)}
            >
              {ch}
            </button>
          )}
        </For>
      </div>
      <div class="grid grid-cols-7 gap-1.5">
        <For each={EQ_OPS}>
          {(op) => (
            <button
              type="button"
              disabled={props.disabled}
              class={[
                "btn btn-sm min-h-12 text-lg font-bold border touch-manipulation",
                keyStyle(op),
              ]}
              aria-label={`Operator ${op}`}
              onClick={() => props.onKey(op)}
            >
              {formatMathSymbol(op)}
            </button>
          )}
        </For>
        <button
          type="button"
          disabled={props.disabled}
          class="btn btn-sm btn-outline min-h-12 text-base font-bold touch-manipulation bg-base-100"
          aria-label="Backspace"
          onClick={() => props.onBackspace()}
        >
          ⌫
        </button>
        <button
          type="button"
          disabled={props.disabled || !props.canSubmit}
          class="btn btn-sm btn-primary min-h-12 text-sm font-bold touch-manipulation"
          aria-label="Submit guess"
          onClick={() => props.onSubmit()}
        >
          Go
        </button>
      </div>
    </div>
  );
}

export interface TileBankEntry {
  value: string;
  remaining: number;
}

export function TileBankKeypad(props: {
  entries: TileBankEntry[];
  disabled?: boolean;
  canClear: boolean;
  onSelectTile: (value: string) => void;
  onClear: () => void;
}) {
  return (
    <div
      class="w-full max-w-md mx-auto pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] flex flex-col gap-2"
      role="group"
      aria-label="Tile bank"
    >
      <div class="flex flex-wrap items-center justify-center gap-2">
        <For each={props.entries}>
          {(entry) => (
            <button
              type="button"
              disabled={props.disabled || entry.remaining <= 0}
              class={[
                "btn min-h-12 min-w-14 px-3 text-lg font-bold touch-manipulation gap-1.5",
                entry.remaining > 0
                  ? "btn-outline bg-base-100 border-base-300"
                  : "btn-ghost opacity-40",
              ]}
              onClick={() => props.onSelectTile(entry.value)}
            >
              <span>{entry.value}</span>
              <Show when={entry.remaining > 1}>
                <span class="badge badge-xs badge-primary">{entry.remaining}</span>
              </Show>
            </button>
          )}
        </For>
        <button
          type="button"
          disabled={props.disabled || !props.canClear}
          class="btn btn-outline min-h-12 px-3 text-sm font-semibold touch-manipulation bg-base-100"
          onClick={() => props.onClear()}
        >
          Clear
        </button>
      </div>
    </div>
  );
}

const MAKE1_OPS_ROW_1 = ["+", "-", "*", "/", "("];
const MAKE1_OPS_ROW_2 = ["^", "sqrt", "!", ")"];
const BASIC_OPS_ROW_1 = ["+", "-", "*", "/"];
const BASIC_OPS_ROW_2 = ["(", ")"];

export function Make1Keypad(props: {
  numbers: number[];
  tokens: string[];
  basicOpsOnly?: boolean;
  disabled?: boolean;
  onAddToken: (token: string) => void;
  onBackspace: () => void;
}) {
  const numberSlots = createMemo(() => {
    const usedCounts = new Map<number, number>();
    for (const tok of props.tokens) {
      const n = Number(tok);
      if (Number.isInteger(n) && String(n) === tok) {
        usedCounts.set(n, (usedCounts.get(n) ?? 0) + 1);
      }
    }
    const seenIndex = new Map<number, number>();
    return props.numbers.map((value, idx) => {
      const occurrence = seenIndex.get(value) ?? 0;
      seenIndex.set(value, occurrence + 1);
      const used = occurrence < (usedCounts.get(value) ?? 0);
      return { idx, value, used };
    });
  });

  return (
    <div
      class="w-full max-w-md mx-auto flex flex-col gap-2 pt-1 pb-[max(0.5rem,env(safe-area-inset-bottom))]"
      role="group"
      aria-label="Make 1 keypad"
    >
      <div
        class={[
          "grid gap-2",
          props.numbers.length >= 5 ? "grid-cols-5" : "grid-cols-4",
        ]}
        role="group"
        aria-label="Starting numbers"
      >
        <For each={numberSlots()}>
          {(slot) => (
            <button
              type="button"
              disabled={props.disabled || slot.used}
              aria-label={`Number ${slot.value}`}
              class={[
                "btn min-h-14 text-xl font-extrabold tabular-nums touch-manipulation",
                slot.used
                  ? "btn-ghost bg-base-200/70 text-muted opacity-45"
                  : "btn-primary btn-outline bg-base-100",
              ]}
              onClick={() => props.onAddToken(String(slot.value))}
            >
              {slot.value}
            </button>
          )}
        </For>
      </div>

      <div
        class={[
          "grid gap-1.5",
          props.basicOpsOnly ? "grid-cols-4" : "grid-cols-5",
        ]}
      >
        <For each={props.basicOpsOnly ? BASIC_OPS_ROW_1 : MAKE1_OPS_ROW_1}>
          {(op) => (
            <button
              type="button"
              disabled={props.disabled}
              aria-label={`Operator ${op}`}
              class="btn btn-sm btn-outline min-h-12 text-lg font-bold border-base-300 bg-base-100 text-base-content touch-manipulation"
              onClick={() => props.onAddToken(op)}
            >
              {formatMathSymbol(op)}
            </button>
          )}
        </For>
      </div>

      <div
        class={[
          "grid gap-1.5",
          props.basicOpsOnly ? "grid-cols-3" : "grid-cols-5",
        ]}
      >
        <For each={props.basicOpsOnly ? BASIC_OPS_ROW_2 : MAKE1_OPS_ROW_2}>
          {(op) => (
            <button
              type="button"
              disabled={props.disabled}
              aria-label={`Operator ${op}`}
              class="btn btn-sm btn-outline min-h-12 text-lg font-bold border-base-300 bg-base-100 text-base-content touch-manipulation"
              onClick={() => props.onAddToken(op)}
            >
              {formatMathSymbol(op)}
            </button>
          )}
        </For>
        <button
          type="button"
          disabled={props.disabled || props.tokens.length === 0}
          aria-label="Backspace"
          class="btn btn-sm btn-outline min-h-12 text-base font-bold border-base-300 bg-base-100 text-base-content touch-manipulation"
          onClick={() => props.onBackspace()}
        >
          ⌫
        </button>
      </div>
    </div>
  );
}
