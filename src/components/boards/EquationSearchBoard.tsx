import { createMemo, createSignal, For, Show } from "solid-js";
import type { EquationSearchPuzzle, EquationSearchState } from "../../lib/games";
import { formatEquationDisplay, formatMathSymbol } from "../../lib/games";

function lineCells(start: [number, number], end: [number, number]): [number, number][] | null {
  const [r0, c0] = start;
  const [r1, c1] = end;
  const dr = r1 - r0;
  const dc = c1 - c0;
  if (dr !== 0 && dc !== 0 && Math.abs(dr) !== Math.abs(dc)) return null;
  const steps = Math.max(Math.abs(dr), Math.abs(dc));
  const sr = Math.sign(dr);
  const sc = Math.sign(dc);
  const out: [number, number][] = [];
  for (let i = 0; i <= steps; i++) {
    out.push([r0 + sr * i, c0 + sc * i]);
  }
  return out;
}

export function EquationSearchBoard(props: {
  puzzle: EquationSearchPuzzle;
  state: EquationSearchState;
  disabled: boolean;
  submitting: boolean;
  onSelectLine: (start: [number, number], end: [number, number]) => Promise<boolean>;
}) {
  const [anchor, setAnchor] = createSignal<[number, number] | null>(null);
  const [hoverEnd, setHoverEnd] = createSignal<[number, number] | null>(null);
  let gridEl: HTMLDivElement | undefined;
  let capturedPointerId: number | null = null;
  let isDragging = false;

  function releaseCapture(e?: PointerEvent) {
    const pid = typeof e?.pointerId === "number" ? e.pointerId : capturedPointerId;
    capturedPointerId = null;
    if (pid !== null && gridEl?.hasPointerCapture?.(pid)) {
      try {
        gridEl.releasePointerCapture(pid);
      } catch {
        // Ignore already-released pointer captures.
      }
    }
  }

  const foundList = () => props.state.found ?? [];

  const foundCellSet = createMemo(() => {
    const set = new Set<string>();
    for (const eq of foundList()) {
      const cells = lineCells(eq.start as [number, number], eq.end as [number, number]);
      if (cells) {
        for (const [r, c] of cells) set.add(`${r},${c}`);
      }
    }
    return set;
  });

  const hintedStartSet = createMemo(() => {
    const set = new Set<string>();
    for (const [r, c] of props.state.hintedStarts ?? []) {
      set.add(`${r},${c}`);
    }
    return set;
  });

  const previewCells = createMemo(() => {
    const a = anchor();
    const b = hoverEnd();
    const set = new Set<string>();
    if (!a) return set;
    set.add(`${a[0]},${a[1]}`);
    if (b) {
      const cells = lineCells(a, b);
      if (cells) {
        for (const [r, c] of cells) set.add(`${r},${c}`);
      }
    }
    return set;
  });

  const targetPills = createMemo(() => {
    const foundRhs: number[] = [];
    for (const f of foundList()) {
      const rhs = Number(f.text.split("=")[1]);
      if (!Number.isNaN(rhs)) foundRhs.push(rhs);
    }
    const remainingFound = foundRhs.slice();
    return props.puzzle.targets.map((target) => {
      const idx = remainingFound.indexOf(target);
      if (idx >= 0) {
        remainingFound.splice(idx, 1);
        return { target, found: true };
      }
      return { target, found: false };
    });
  });

  async function commitSelection(start: [number, number], end: [number, number]) {
    if (props.disabled || props.submitting) return;
    setAnchor(null);
    setHoverEnd(null);
    isDragging = false;
    await props.onSelectLine(start, end);
  }

  function handleCellPointerDown(r: number, c: number, e?: PointerEvent) {
    if (props.disabled || props.submitting) return;
    const existing = anchor();
    // Two-tap mode: if an anchor is already picked (not actively dragging), tapping another cell submits the line!
    if (existing && !isDragging) {
      if (existing[0] === r && existing[1] === c) {
        setAnchor(null);
        setHoverEnd(null);
        return;
      }
      const cells = lineCells(existing, [r, c]);
      if (cells && cells.length >= 5) {
        void commitSelection(existing, [r, c]);
        return;
      }
    }
    setAnchor([r, c]);
    setHoverEnd([r, c]);
    isDragging = true;
    if (typeof e?.pointerId === "number" && gridEl?.setPointerCapture) {
      try {
        gridEl.setPointerCapture(e.pointerId);
        capturedPointerId = e.pointerId;
      } catch {
        // Ignore synthetic events without an active pointer.
      }
    }
  }

  function handleGridPointerMove(e: PointerEvent) {
    if (!isDragging || !anchor()) return;
    const el = document.elementFromPoint(e.clientX, e.clientY) as HTMLElement | null;
    const cellEl = el?.closest?.("[data-rc]") as HTMLElement | null;
    const rc = cellEl?.dataset?.rc;
    if (!rc) return;
    const [rStr, cStr] = rc.split(",");
    const r = Number(rStr);
    const c = Number(cStr);
    if (!Number.isNaN(r) && !Number.isNaN(c)) {
      setHoverEnd([r, c]);
    }
  }

  function handleGridPointerUp(e?: PointerEvent) {
    releaseCapture(e);
    if (!isDragging) return;
    isDragging = false;
    const a = anchor();
    const b = hoverEnd();
    if (!a || !b) return;
    // If user simply tapped one cell, keep it anchored for two-tap selection!
    if (a[0] === b[0] && a[1] === b[1]) {
      return;
    }
    const cells = lineCells(a, b);
    if (cells && cells.length >= 5) {
      void commitSelection(a, b);
    } else {
      setAnchor(null);
      setHoverEnd(null);
    }
  }

  function handleGridPointerCancel(e?: PointerEvent) {
    releaseCapture(e);
    isDragging = false;
    setAnchor(null);
    setHoverEnd(null);
  }

  function handleLostPointerCapture() {
    capturedPointerId = null;
    if (isDragging) {
      isDragging = false;
      setAnchor(null);
      setHoverEnd(null);
    }
  }

  const rowIndices = () => Array.from({ length: props.puzzle.rows }, (_, i) => i);
  const colIndices = () => Array.from({ length: props.puzzle.cols }, (_, i) => i);

  return (
    <div class="flex flex-col items-center gap-3 w-full">
      <div class="flex flex-wrap items-center justify-center gap-1.5" aria-label="Target results">
        <span class="text-xs font-medium text-muted mr-1">Find equations =</span>
        <For each={targetPills()}>
          {(pill) => (
            <span
              class={[
                "badge badge-sm font-mono font-bold",
                pill.found
                  ? "badge-success line-through opacity-80"
                  : "badge-outline border-base-content/40",
              ]}
            >
              = {pill.target}
            </span>
          )}
        </For>
      </div>

      <div
        ref={gridEl}
        class="grid gap-1 w-full max-w-sm touch-none select-none p-2 rounded-xl bg-base-100 border border-base-300 shadow-xs"
        style={{ "grid-template-columns": `repeat(${props.puzzle.cols}, minmax(0, 1fr))` }}
        role="grid"
        aria-label="Equation Search grid"
        onPointerMove={handleGridPointerMove}
        onPointerUp={handleGridPointerUp}
        onPointerCancel={handleGridPointerCancel}
        onLostPointerCapture={handleLostPointerCapture}
      >
        <For each={rowIndices()}>
          {(r) => (
            <For each={colIndices()}>
              {(c) => {
                const key = `${r},${c}`;
                const tok = () => props.puzzle.grid[r]?.[c] ?? "";
                const inPreview = () => previewCells().has(key);
                const isFound = () => foundCellSet().has(key);
                const isHintStart = () => hintedStartSet().has(key) && !isFound();

                return (
                  <button
                    type="button"
                    data-rc={key}
                    class={[
                      "relative aspect-square rounded-lg font-mono font-bold flex items-center justify-center transition-colors cursor-pointer border",
                      props.puzzle.cols >= 7 ? "text-base" : "text-lg",
                      inPreview()
                        ? "bg-primary text-primary-content border-primary"
                        : isFound()
                          ? "bg-success/20 text-success border-success/50"
                          : isHintStart()
                            ? "bg-warning/20 text-base-content border-warning"
                            : "bg-base-200/60 text-base-content border-base-300",
                    ]}
                    aria-label={`Row ${r + 1} col ${c + 1} symbol ${tok()}`}
                    onPointerDown={(e) => handleCellPointerDown(r, c, e)}
                    onClick={(e) => {
                      if (e.detail === 0) {
                        handleCellPointerDown(r, c);
                        handleGridPointerUp();
                      }
                    }}
                  >
                    {formatMathSymbol(tok())}
                  </button>
                );
              }}
            </For>
          )}
        </For>
      </div>

      <p class="text-xs text-muted text-center">
        Drag across a straight line, or tap the first cell then the last cell.
      </p>

      <Show when={foundList().length > 0}>
        <div class="flex flex-wrap justify-center gap-1.5 max-w-sm">
          <For each={foundList()}>
            {(item) => (
              <span class="badge badge-soft badge-success font-mono text-xs font-semibold">
                {formatEquationDisplay(item.text)}
              </span>
            )}
          </For>
        </div>
      </Show>
    </div>
  );
}
