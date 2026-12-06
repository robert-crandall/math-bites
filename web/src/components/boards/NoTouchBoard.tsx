import { createMemo, createSignal, For, Show } from "solid-js";
import type { NoTouchPuzzle, NoTouchState } from "../../lib/games";
import { clearCellNotes, toggleCellNote } from "../../lib/games";
import { CellNotes, DigitKeypad } from "../MathKeypad";

export function NoTouchBoard(props: {
  puzzle: NoTouchPuzzle;
  state: NoTouchState;
  wrongCells: Set<string>;
  disabled: boolean;
  onChangeState: (next: NoTouchState, opts?: { preserveFeedback?: boolean }) => void;
}) {
  const [selectedNode, setSelectedNode] = createSignal<number | null>(null);
  const [pencilMode, setPencilMode] = createSignal(false);
  const notesMap = () => props.state.notes ?? {};

  const bounds = createMemo(() => {
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const node of props.puzzle.nodes) {
      if (node.x < minX) minX = node.x;
      if (node.x > maxX) maxX = node.x;
      if (node.y < minY) minY = node.y;
      if (node.y > maxY) maxY = node.y;
    }
    const spanX = Math.max(1, maxX - minX);
    const spanY = Math.max(1, maxY - minY);
    const span = Math.max(spanX, spanY);
    const padX = (span - spanX) / 2;
    const padY = (span - spanY) / 2;
    return { minX, minY, span, padX, padY };
  });

  function nodePct(x: number, y: number): { left: number; top: number } {
    const b = bounds();
    // Map into 12%..88% so circular node buttons never clip at edges.
    const nx = (x - b.minX + b.padX) / b.span;
    const ny = (y - b.minY + b.padY) / b.span;
    return {
      left: 12 + nx * 76,
      top: 12 + ny * 76,
    };
  }

  const usedDigits = createMemo(() => {
    const set = new Set<number>();
    for (const v of props.state.values) {
      if (v != null) set.add(v);
    }
    return set;
  });

  const selectedNotes = createMemo(() => {
    const id = selectedNode();
    if (id === null) return new Set<number>();
    if (props.state.values[id] != null) return new Set<number>();
    return new Set(notesMap()[String(id)] ?? []);
  });

  function handleDigit(digit: number) {
    if (props.disabled) return;
    const id = selectedNode();
    if (id === null) return;
    if (props.puzzle.nodes[id]?.given != null) return;
    const key = String(id);
    if (pencilMode()) {
      if (props.state.values[id] != null) return;
      const nextNotes = toggleCellNote(props.state.notes, key, digit);
      props.onChangeState(
        nextNotes ? { values: props.state.values, notes: nextNotes } : { values: props.state.values },
        { preserveFeedback: true },
      );
      return;
    }
    const nextValues = props.state.values.slice();
    // If digit is already on another editable node, swap/move it cleanly so 1-9 stays unique.
    for (let i = 0; i < nextValues.length; i++) {
      if (i !== id && nextValues[i] === digit) {
        if (props.puzzle.nodes[i]?.given != null) return;
        nextValues[i] = null;
      }
    }
    nextValues[id] = digit;
    const nextNotes = clearCellNotes(props.state.notes, key);
    props.onChangeState(nextNotes ? { values: nextValues, notes: nextNotes } : { values: nextValues });
  }

  function clearSelected() {
    if (props.disabled) return;
    const id = selectedNode();
    if (id === null) return;
    if (props.puzzle.nodes[id]?.given != null) return;
    const key = String(id);
    const hasVal = props.state.values[id] != null;
    const hasNotes = (notesMap()[key]?.length ?? 0) > 0;
    if (!hasVal && !hasNotes) return;
    const nextValues = hasVal ? props.state.values.slice() : props.state.values;
    if (hasVal) nextValues[id] = null;
    const nextNotes = clearCellNotes(props.state.notes, key);
    props.onChangeState(
      nextNotes ? { values: nextValues, notes: nextNotes } : { values: nextValues },
      hasVal ? undefined : { preserveFeedback: true },
    );
  }

  function edgeIsConflict(u: number, v: number): boolean {
    const a = props.state.values[u];
    const b = props.state.values[v];
    return a != null && b != null && Math.abs(a - b) === 1;
  }

  return (
    <div class="flex flex-col items-center gap-4 w-full">
      <div
        class="relative w-full max-w-sm aspect-square rounded-2xl bg-base-100 border border-base-300 shadow-xs"
        role="group"
        aria-label="No-Touch 1-9 graph board"
      >
        <svg
          class="absolute inset-0 w-full h-full pointer-events-none"
          viewBox="0 0 100 100"
          preserveAspectRatio="none"
          aria-hidden="true"
        >
          <For each={props.puzzle.edges}>
            {([u, v]) => {
              const a = () => {
                const n = props.puzzle.nodes[u];
                return n ? nodePct(n.x, n.y) : { left: 50, top: 50 };
              };
              const b = () => {
                const n = props.puzzle.nodes[v];
                return n ? nodePct(n.x, n.y) : { left: 50, top: 50 };
              };
              const conflict = () => edgeIsConflict(u, v);
              return (
                <line
                  x1={a().left}
                  y1={a().top}
                  x2={b().left}
                  y2={b().top}
                  stroke="currentColor"
                  stroke-width={conflict() ? "1.6" : "0.9"}
                  class={conflict() ? "text-error" : "text-base-content/30"}
                />
              );
            }}
          </For>
        </svg>

        <For each={props.puzzle.nodes}>
          {(node) => {
            const pos = () => nodePct(node.x, node.y);
            const val = () => props.state.values[node.id] ?? null;
            const cellNotes = () => (val() == null ? notesMap()[String(node.id)] ?? [] : []);
            const isGiven = () => node.given != null;
            const isSelected = () => selectedNode() === node.id;
            const isWrong = () => props.wrongCells.has(String(node.id));

            return (
              <button
                type="button"
                style={{
                  left: `${pos().left}%`,
                  top: `${pos().top}%`,
                  transform: "translate(-50%, -50%)",
                }}
                class={[
                  "absolute size-12 sm:size-13 rounded-full border-2 flex items-center justify-center text-xl font-bold shadow-xs transition-colors touch-manipulation cursor-pointer",
                  isSelected()
                    ? "bg-primary text-primary-content border-primary ring-4 ring-primary/25"
                    : isWrong()
                      ? "bg-error/20 border-error text-error"
                      : isGiven()
                        ? "bg-base-200 border-base-content/60 text-base-content"
                        : val() != null
                          ? "bg-base-100 border-primary text-primary"
                          : "bg-base-100 border-base-300 text-muted",
                ]}
                aria-label={`Node ${node.id + 1}${val() != null ? ` value ${val()}` : ` empty${cellNotes().length > 0 ? `, notes ${cellNotes().join(" ")}` : ""}`}${isGiven() ? " given" : ""}; connected to nodes ${props.puzzle.edges.flatMap(([u, v]) => (u === node.id ? [v + 1] : v === node.id ? [u + 1] : [])).join(", ")}`}
                onClick={(e) => {
                  e.currentTarget.focus({ preventScroll: true });
                  setSelectedNode(node.id);
                }}
              >
                <Show
                  when={val() != null}
                  fallback={
                    <Show when={cellNotes().length > 0}>
                      <CellNotes max={9} notes={cellNotes()} compact inverted={isSelected()} />
                    </Show>
                  }
                >
                  {val()}
                </Show>
              </button>
            );
          }}
        </For>
      </div>

      <p class="text-xs text-muted text-center">
        Place 1–9 once each so connected circles never differ by 1.
      </p>

      <DigitKeypad
        max={9}
        disabled={props.disabled}
        usedDigits={usedDigits()}
        pencilMode={pencilMode()}
        activeNotes={selectedNotes()}
        onTogglePencil={() => setPencilMode((v) => !v)}
        onDigit={handleDigit}
        onClear={clearSelected}
      />
    </div>
  );
}
