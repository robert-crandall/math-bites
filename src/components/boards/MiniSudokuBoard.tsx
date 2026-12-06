import { createMemo, createSignal, For, Show } from "solid-js";
import type { MiniSudokuPuzzle, MiniSudokuState } from "../../lib/games";
import { clearCellNotes, toggleCellNote } from "../../lib/games";
import { CellNotes, DigitKeypad } from "../MathKeypad";

export function MiniSudokuBoard(props: {
  puzzle: MiniSudokuPuzzle;
  state: MiniSudokuState;
  wrongCells: Set<string>;
  disabled: boolean;
  onChangeState: (next: MiniSudokuState, opts?: { preserveFeedback?: boolean }) => void;
}) {
  const [selected, setSelected] = createSignal<[number, number] | null>(null);
  const [pencilMode, setPencilMode] = createSignal(false);

  const size = () => props.puzzle.size;
  const boxRows = () => 2;
  const boxCols = () => (props.puzzle.size === 4 ? 2 : 3);
  const notesMap = () => props.state.notes ?? {};

  const selectedValue = () => {
    const sel = selected();
    if (!sel) return null;
    return props.state.grid[sel[0]]?.[sel[1]] ?? null;
  };

  const selectedNotes = createMemo(() => {
    const sel = selected();
    if (!sel) return new Set<number>();
    if (props.state.grid[sel[0]]?.[sel[1]] != null) return new Set<number>();
    return new Set(notesMap()[`${sel[0]},${sel[1]}`] ?? []);
  });

  function selectCell(r: number, c: number) {
    setSelected([r, c]);
  }

  function handleDigit(digit: number) {
    if (props.disabled) return;
    const sel = selected();
    if (!sel) return;
    const [r, c] = sel;
    if (props.puzzle.givens[r]?.[c] != null) return;
    const key = `${r},${c}`;
    if (pencilMode()) {
      if (props.state.grid[r]?.[c] != null) return;
      const nextNotes = toggleCellNote(props.state.notes, key, digit);
      props.onChangeState(
        nextNotes ? { grid: props.state.grid, notes: nextNotes } : { grid: props.state.grid },
        { preserveFeedback: true },
      );
      return;
    }
    const nextGrid = props.state.grid.map((row, ri) =>
      ri === r ? row.map((val, ci) => (ci === c ? digit : val)) : row.slice(),
    );
    const nextNotes = clearCellNotes(props.state.notes, key);
    props.onChangeState(nextNotes ? { grid: nextGrid, notes: nextNotes } : { grid: nextGrid });
  }

  function clearSelected() {
    if (props.disabled) return;
    const sel = selected();
    if (!sel) return;
    const [r, c] = sel;
    if (props.puzzle.givens[r]?.[c] != null) return;
    const key = `${r},${c}`;
    const hasVal = props.state.grid[r]?.[c] != null;
    const hasNotes = (notesMap()[key]?.length ?? 0) > 0;
    if (!hasVal && !hasNotes) return;
    const nextGrid = hasVal
      ? props.state.grid.map((row, ri) =>
          ri === r ? row.map((val, ci) => (ci === c ? null : val)) : row.slice(),
        )
      : props.state.grid;
    const nextNotes = clearCellNotes(props.state.notes, key);
    props.onChangeState(
      nextNotes ? { grid: nextGrid, notes: nextNotes } : { grid: nextGrid },
      hasVal ? undefined : { preserveFeedback: true },
    );
  }

  const indices = () => Array.from({ length: size() }, (_, i) => i);

  return (
    <div class="flex flex-col items-center gap-4 w-full">
      <div class="relative w-full max-w-sm aspect-square border-2 border-base-content/70 rounded-lg overflow-hidden bg-base-100 shadow-xs">
        <div
          class={[
            "absolute inset-0 grid",
            size() === 4 ? "grid-cols-4 grid-rows-4" : "grid-cols-6 grid-rows-6",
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
                  const cellNotes = () => (val() == null ? notesMap()[`${r},${c}`] ?? [] : []);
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
                        "relative w-full h-full min-w-0 min-h-0 overflow-hidden flex items-center justify-center text-xl font-bold border border-base-300 transition-colors touch-manipulation cursor-pointer focus-visible:z-10",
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
                      aria-label={`Row ${r + 1} column ${c + 1}${val() != null ? ` value ${val()}` : ` empty${cellNotes().length > 0 ? `, notes ${cellNotes().join(" ")}` : ""}`}${isGiven() ? " given" : ""}`}
                      onClick={(e) => {
                        e.currentTarget.focus({ preventScroll: true });
                        selectCell(r, c);
                      }}
                    >
                      <Show
                        when={val() != null}
                        fallback={
                          <Show when={cellNotes().length > 0}>
                            <CellNotes max={size()} notes={cellNotes()} />
                          </Show>
                        }
                      >
                        {val()}
                      </Show>
                    </button>
                  );
                }}
              </For>
            )}
          </For>
        </div>
      </div>

      <DigitKeypad
        max={size()}
        disabled={props.disabled}
        pencilMode={pencilMode()}
        activeNotes={selectedNotes()}
        onTogglePencil={() => setPencilMode((v) => !v)}
        onDigit={handleDigit}
        onClear={clearSelected}
      />
    </div>
  );
}
