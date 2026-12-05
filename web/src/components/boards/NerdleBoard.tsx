import { createMemo, createSignal, For, onSettled } from "solid-js";
import type { NerdleMark, NerdlePuzzle, NerdleState } from "../../lib/games";
import { formatMathSymbol } from "../../lib/games";
import { EquationKeypad } from "../MathKeypad";

const MARK_RANK: Record<NerdleMark, number> = {
  absent: 1,
  present: 2,
  correct: 3,
};

export function NerdleBoard(props: {
  puzzle: NerdlePuzzle;
  state: NerdleState;
  disabled: boolean;
  submitting: boolean;
  onSubmitGuess: (guess: string, guessIndex: number) => Promise<boolean>;
}) {
  const [draft, setDraft] = createSignal("");

  const guesses = () => props.state.guesses ?? [];

  const keyMarks = createMemo(() => {
    const out: Record<string, NerdleMark> = {};
    for (const row of guesses()) {
      for (let i = 0; i < row.guess.length; i++) {
        const ch = row.guess[i];
        const mark = row.marks[i];
        if (!ch || !mark) continue;
        const prev = out[ch];
        if (!prev || MARK_RANK[mark] > MARK_RANK[prev]) {
          out[ch] = mark;
        }
      }
    }
    return out;
  });

  function appendChar(ch: string) {
    if (props.disabled || props.submitting) return;
    setDraft((cur) => (cur.length < props.puzzle.length ? cur + ch : cur));
  }

  function backspace() {
    if (props.disabled || props.submitting) return;
    setDraft((cur) => cur.slice(0, -1));
  }

  async function submit() {
    if (props.disabled || props.submitting) return;
    const guess = draft();
    if (guess.length !== props.puzzle.length) return;
    const ok = await props.onSubmitGuess(guess, guesses().length);
    if (ok) {
      setDraft("");
    }
  }

  // Support physical keyboard input on desktop without rendering an <input>.
  onSettled(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (props.disabled || props.submitting) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (/^[0-9+\-*/=]$/.test(e.key)) {
        e.preventDefault();
        appendChar(e.key);
      } else if (e.key === "Backspace") {
        e.preventDefault();
        backspace();
      } else if (
        e.key === "Enter" &&
        !(
          e.target instanceof Element &&
          e.target.closest("button, a, input, textarea, select, [contenteditable]")
        )
      ) {
        e.preventDefault();
        void submit();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  });

  const rows = () => Array.from({ length: props.puzzle.maxGuesses }, (_, i) => i);
  const cols = () => Array.from({ length: props.puzzle.length }, (_, i) => i);

  function tileClass(mark: NerdleMark | undefined, isCurrent: boolean, filled: boolean): string {
    if (mark === "correct") return "bg-success text-success-content border-success";
    if (mark === "present") return "bg-warning text-warning-content border-warning";
    if (mark === "absent") return "bg-base-300 text-muted border-base-300";
    if (isCurrent && filled) return "bg-base-100 text-base-content border-primary border-2";
    if (isCurrent) return "bg-base-100 text-muted border-base-content/35";
    return "bg-base-200/50 text-muted border-base-300";
  }

  return (
    <div class="flex flex-col items-center gap-4 w-full">
      <div
        class="flex flex-col gap-1.5 w-full max-w-sm"
        role="grid"
        aria-label="Nerdle guess grid"
      >
        <For each={rows()}>
          {(ri) => {
            const submitted = () => guesses()[ri];
            const isCurrent = () => !props.disabled && ri === guesses().length;
            return (
              <div
                class="grid gap-1.5"
                style={{ "grid-template-columns": `repeat(${props.puzzle.length}, minmax(0, 1fr))` }}
                role="row"
              >
                <For each={cols()}>
                  {(ci) => {
                    const ch = () => {
                      const sub = submitted();
                      if (sub) return sub.guess[ci] ?? "";
                      if (isCurrent()) return draft()[ci] ?? "";
                      return "";
                    };
                    const hintGhost = () =>
                      isCurrent() && !ch() ? props.state.revealedHints?.[String(ci)] ?? "" : "";
                    const mark = () => submitted()?.marks[ci];

                    return (
                      <div
                        class={[
                          "aspect-square rounded-lg border flex items-center justify-center font-mono font-bold text-lg sm:text-xl select-none transition-colors",
                          tileClass(mark(), isCurrent(), ch().length > 0),
                        ]}
                        role="gridcell"
                        aria-label={`Row ${ri + 1} slot ${ci + 1}: ${ch() || hintGhost() || "empty"}${mark() === "correct" ? ", correct position" : mark() === "present" ? ", present elsewhere" : mark() === "absent" ? ", absent" : hintGhost() ? ", hint" : ""}`}
                      >
                        {ch()
                          ? formatMathSymbol(ch())
                          : hintGhost()
                            ? (
                              <span class="opacity-45">{formatMathSymbol(hintGhost())}</span>
                            )
                            : ""}
                      </div>
                    );
                  }}
                </For>
              </div>
            );
          }}
        </For>
      </div>

      <EquationKeypad
        disabled={props.disabled || props.submitting}
        canSubmit={draft().length === props.puzzle.length}
        keyMarks={keyMarks()}
        onKey={appendChar}
        onBackspace={backspace}
        onSubmit={() => void submit()}
      />
    </div>
  );
}
