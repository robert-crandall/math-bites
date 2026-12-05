import { createSignal, For } from "solid-js";
import type { MiniSudokuPuzzle, MiniSudokuState } from "../../lib/games";
import { DigitKeypad } from "../MathKeypad";

export function MiniSudokuBoard(props: {
  puzzle: MiniSudokuPuzzle;
  state: MiniSudokuState;
  wrongCells: Set<string>;
  disabled: boolean;
  onChangeState: (next: MiniSudokuState) => void;
}) {
  const [selected, setSelected] = createSignal<[number, number] | null>(null);

  const size = () => props.puzzle.size;
  const boxRows = () => 2;
  const boxCols = () => (props.puzzle.size === 4 ? 2 : 3);

  const selectedValue = () => {
    const sel = selected();
    if (!sel) return null;
    return props.state.grid[sel[0]]?.[sel[1]] ?? null;
  };

  function selectCell(r: number, c: number) {
    setSelected([r, c]);
  }

  function placeDigit(digit: number | null) {
    if (props.disabled) return;
    const sel = selected();
    if (!sel) return;
    const [r, c] = sel;
    if (props.puzzle.givens[r]?.[c] != null) return;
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
          "grid w-full max-w-sm border-2 border-base-content/70 rounded-lg overflow-hidden bg-base-100 shadow-xs",
          size() === 4 ? "grid-cols-4" : "grid-cols-6",
        ]}
        role="grid"
        aria-label={`${size()} by ${size()} Mini Sudoku board`}
      >
        <For each={indices()}>
          {(r) => (
            <For each={indices()}>
              {(c) => {
                const isGiven = () => props.puzzle.givens[r]?.[c] != null;
                const val = () => props.state.grid[r]?.[c] ?? null;
                const isSelected = () => {
                  const s = selected();
                  return s !== null && s[0] === r && s[1] === c;
                };
                const isWrong = () => props.wrongCells.has(`${r},${c}`);
                const isSameNum = () => {
                  const sv = selectedValue();
                  return sv !== null && val() === sv && !isSelected();
                };
                const thickRight = () => (c + 1) % boxCols() === 0 && c + 1 < size();
                const thickBottom = () => (r + 1) % boxRows() === 0 && r + 1 < size();

                return (
                  <button
                    type="button"
                    class={[
                      "aspect-square flex items-center justify-center text-xl font-bold border border-base-300 transition-colors touch-manipulation cursor-pointer",
                      size() === 6 ? "text-lg" : "text-2xl",
                      thickRight() ? "border-r-2 border-r-base-content/70" : "",
                      thickBottom() ? "border-b-2 border-b-base-content/70" : "",
                      isSelected()
                        ? "bg-primary/20 text-base-content ring-2 ring-inset ring-primary"
                        : isWrong()
                          ? "bg-error/20 text-error"
                          : isSameNum()
                            ? "bg-primary/10"
                            : isGiven()
                              ? "bg-base-200/70 text-base-content"
                              : "bg-base-100 text-primary",
                    ]}
                    aria-label={`Row ${r + 1} column ${c + 1}${val() != null ? ` value ${val()}` : " empty"}${isGiven() ? " given" : ""}`}
                    onClick={() => selectCell(r, c)}
                  >
                    {val() ?? ""}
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
