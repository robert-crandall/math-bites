import { createMemo, createSignal, For, Show } from "solid-js";
import type { KenKenPuzzle, KenKenState } from "../../lib/games";
import { formatMathSymbol } from "../../lib/games";
import { DigitKeypad } from "../MathKeypad";

export function KenKenBoard(props: {
  puzzle: KenKenPuzzle;
  state: KenKenState;
  wrongCells: Set<string>;
  disabled: boolean;
  onChangeState: (next: KenKenState) => void;
}) {
  const [selected, setSelected] = createSignal<[number, number] | null>(null);
  const size = () => props.puzzle.size;

  const cageInfo = createMemo(() => {
    const n = props.puzzle.size;
    const owner: number[][] = Array.from({ length: n }, () => Array(n).fill(-1));
    const labels = new Map<string, string>();
    const fixedCells = new Set<string>();
    props.puzzle.cages.forEach((cage, ci) => {
      let topR = n;
      let topC = n;
      for (const [r, c] of cage.cells) {
        if (r < n && c < n) {
          owner[r][c] = ci;
          if (cage.op === "=") {
            fixedCells.add(`${r},${c}`);
          }
          if (r < topR || (r === topR && c < topC)) {
            topR = r;
            topC = c;
          }
        }
      }
      const label = cage.op === "=" ? `${cage.target}` : `${cage.target}${formatMathSymbol(cage.op)}`;
      labels.set(`${topR},${topC}`, label);
    });
    return { owner, labels, fixedCells };
  });

  function placeDigit(digit: number | null) {
    if (props.disabled) return;
    const sel = selected();
    if (!sel) return;
    const [r, c] = sel;
    if (cageInfo().fixedCells.has(`${r},${c}`)) return;
    const nextGrid = props.state.grid.map((row, ri) =>
      ri === r ? row.map((val, ci) => (ci === c ? digit : val)) : row.slice(),
    );
    props.onChangeState({ grid: nextGrid });
  }

  const indices = () => Array.from({ length: size() }, (_, i) => i);

  return (
    <div class="flex flex-col items-center gap-4 w-full">
      <div
        class={[
          "grid w-full max-w-sm border-2 border-base-content/80 rounded-lg overflow-hidden bg-base-100 shadow-xs",
          size() === 3
            ? "grid-cols-3"
            : size() === 4
              ? "grid-cols-4"
              : size() === 5
                ? "grid-cols-5"
                : "grid-cols-6",
        ]}
        role="grid"
        aria-label={`${size()} by ${size()} KenKen board`}
      >
        <For each={indices()}>
          {(r) => (
            <For each={indices()}>
              {(c) => {
                const info = () => cageInfo();
                const cageId = () => info().owner[r]?.[c] ?? -1;
                const label = () => info().labels.get(`${r},${c}`);
                const val = () => props.state.grid[r]?.[c] ?? null;
                const isSelected = () => {
                  const s = selected();
                  return s !== null && s[0] === r && s[1] === c;
                };
                const isWrong = () => props.wrongCells.has(`${r},${c}`);
                const isFixed = () => info().fixedCells.has(`${r},${c}`);
                const cageObj = () => props.puzzle.cages[cageId()];
                const borderRight = () =>
                  c + 1 < size() && info().owner[r]?.[c + 1] !== cageId();
                const borderBottom = () =>
                  r + 1 < size() && info().owner[r + 1]?.[c] !== cageId();

                return (
                  <button
                    type="button"
                    class={[
                      "relative aspect-square flex items-center justify-center font-bold border border-base-300/60 transition-colors touch-manipulation cursor-pointer",
                      size() >= 5 ? "text-xl pt-3" : "text-2xl pt-2",
                      borderRight() ? "border-r-2 border-r-base-content/80" : "",
                      borderBottom() ? "border-b-2 border-b-base-content/80" : "",
                      isSelected()
                        ? "bg-primary/20 text-base-content ring-2 ring-inset ring-primary"
                        : isWrong()
                          ? "bg-error/20 text-error"
                          : isFixed()
                            ? "bg-base-200/70 text-base-content"
                            : "bg-base-100 text-base-content",
                    ]}
                    aria-label={`Row ${r + 1} column ${c + 1}${cageObj() ? `, cage ${cageId() + 1} target ${cageObj()?.target}${cageObj()?.op === "=" ? "" : ` ${formatMathSymbol(cageObj()?.op ?? "")}`}` : ""}${val() != null ? `, value ${val()}` : ", empty"}${isFixed() ? ", fixed" : ""}`}
                    onClick={() => setSelected([r, c])}
                  >
                    <Show when={label()}>
                      {(lbl) => (
                        <span class="absolute top-0.5 left-1 text-[10px] sm:text-xs font-semibold leading-tight text-muted select-none">
                          {lbl()}
                        </span>
                      )}
                    </Show>
                    <span>{val() ?? ""}</span>
                  </button>
                );
              }}
            </For>
          )}
        </For>
      </div>

      <DigitKeypad
        max={size()}
        disabled={props.disabled}
        onDigit={(d) => placeDigit(d)}
        onClear={() => placeDigit(null)}
      />
    </div>
  );
}
