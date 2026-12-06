import { createMemo, createSignal, For } from "solid-js";
import type { CrossmathPuzzle, CrossmathState } from "../../lib/games";
import { formatMathSymbol } from "../../lib/games";
import { TileBankKeypad, type TileBankEntry } from "../MathKeypad";

export function CrossmathBoard(props: {
  puzzle: CrossmathPuzzle;
  state: CrossmathState;
  wrongCells: Set<string>;
  disabled: boolean;
  onChangeState: (next: CrossmathState) => void;
}) {
  const [selected, setSelected] = createSignal<string | null>(null);

  const placedValues = () => props.state.values ?? {};

  const bankEntries = createMemo<TileBankEntry[]>(() => {
    const counts = new Map<string, number>();
    for (const tile of props.puzzle.tiles) {
      counts.set(tile, (counts.get(tile) ?? 0) + 1);
    }
    for (const placed of Object.values(placedValues())) {
      counts.set(placed, (counts.get(placed) ?? 0) - 1);
    }
    const unique = Array.from(new Set(props.puzzle.tiles)).sort((a, b) => Number(a) - Number(b));
    return unique.map((value) => ({
      value,
      remaining: Math.max(0, counts.get(value) ?? 0),
    }));
  });

  function placeTile(tileValue: string) {
    if (props.disabled) return;
    const key = selected();
    if (!key) return;
    const nextValues = { ...placedValues(), [key]: tileValue };
    props.onChangeState({ values: nextValues });
  }

  function clearSelected() {
    if (props.disabled) return;
    const key = selected();
    const cur = placedValues();
    if (!key || !(key in cur)) return;
    const nextValues = { ...cur };
    delete nextValues[key];
    props.onChangeState({ values: nextValues });
  }

  const rowIndices = () => Array.from({ length: props.puzzle.rows }, (_, i) => i);
  const colIndices = () => Array.from({ length: props.puzzle.cols }, (_, i) => i);

  return (
    <div class="flex flex-col items-center gap-4 w-full">
      <div
        class="grid gap-1.5 w-full max-w-md"
        style={{ "grid-template-columns": `repeat(${props.puzzle.cols}, minmax(0, 1fr))` }}
        role="grid"
        aria-label="Crossmath board"
      >
        <For each={rowIndices()}>
          {(r) => (
            <For each={colIndices()}>
              {(c) => {
                const rawCell = () => props.puzzle.grid[r]?.[c] ?? null;
                const key = `${r},${c}`;
                const isBlank = () => rawCell() === "";
                const placed = () => placedValues()[key];
                const isSelected = () => selected() === key;
                const isWrong = () => props.wrongCells.has(key);

                if (rawCell() === null) {
                  return <div class="aspect-square" aria-hidden="true" />;
                }

                if (!isBlank()) {
                  const tok = () => rawCell() ?? "";
                  const isOp = () => ["+", "-", "*", "/", "="].includes(tok());
                  return (
                    <div
                      class={[
                        "aspect-square rounded-lg flex items-center justify-center font-bold select-none",
                        props.puzzle.cols >= 7 ? "text-sm sm:text-base" : "text-lg",
                        isOp()
                          ? "bg-transparent text-muted font-extrabold"
                          : "bg-base-200 border border-base-300 text-base-content",
                      ]}
                      role="gridcell"
                    >
                      {formatMathSymbol(tok())}
                    </div>
                  );
                }

                return (
                  <button
                    type="button"
                    class={[
                      "aspect-square rounded-lg border-2 flex items-center justify-center font-bold transition-colors touch-manipulation cursor-pointer",
                      props.puzzle.cols >= 7 ? "text-sm sm:text-base" : "text-lg",
                      isSelected()
                        ? "bg-primary/20 border-primary text-base-content ring-2 ring-primary/40"
                        : isWrong()
                          ? "bg-error/20 border-error text-error"
                          : placed()
                            ? "bg-base-100 border-primary/50 text-primary"
                            : "bg-base-100 border-dashed border-base-content/40 text-muted",
                    ]}
                    aria-label={`Blank row ${r + 1} col ${c + 1}${placed() ? ` filled with ${placed()}` : ""}`}
                    onClick={() => setSelected(key)}
                  >
                    {placed() ?? "?"}
                  </button>
                );
              }}
            </For>
          )}
        </For>
      </div>

      <TileBankKeypad
        entries={bankEntries()}
        disabled={props.disabled}
        canClear={selected() !== null && (selected() ?? "") in placedValues()}
        onSelectTile={placeTile}
        onClear={clearSelected}
      />
    </div>
  );
}
