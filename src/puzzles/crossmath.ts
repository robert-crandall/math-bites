import { evaluateEquationTokens, parseCanonicalNonnegInt } from "./expr.ts";
import {
  BudgetExceededError,
  hasOnlyKeys,
  isPlainObject,
  isSafeNonNegInt,
  PlayError,
  simpleOutcome,
  SolverBudget,
  verifyError,
  type CrossmathPuzzle,
  type CrossmathSolution,
  type CrossmathState,
  type PlayAction,
  type PlayOutcome,
  type VerifyError,
} from "./types.ts";

function coordKey(r: number, c: number): string {
  return `${r},${c}`;
}

function isValidFixedToken(tok: string): boolean {
  if (tok === "+" || tok === "-" || tok === "*" || tok === "/" || tok === "=") {
    return true;
  }
  return parseCanonicalNonnegInt(tok).ok;
}

export function parseCrossmathPuzzle(raw: unknown): CrossmathPuzzle | null {
  if (!isPlainObject(raw)) return null;
  if (hasOnlyKeys(raw, ["rows", "cols", "grid", "tiles"]) !== null) return null;
  if (
    !isSafeNonNegInt(raw.rows) ||
    !isSafeNonNegInt(raw.cols) ||
    !Array.isArray(raw.grid) ||
    !Array.isArray(raw.tiles)
  ) {
    return null;
  }
  const grid: Array<Array<string | null>> = [];
  for (const row of raw.grid) {
    if (!Array.isArray(row)) return null;
    const outRow: Array<string | null> = [];
    for (const cell of row) {
      if (cell === null || typeof cell === "string") {
        outRow.push(cell);
      } else {
        return null;
      }
    }
    grid.push(outRow);
  }
  const tiles: string[] = [];
  for (const t of raw.tiles) {
    if (typeof t !== "string") return null;
    tiles.push(t);
  }
  return { rows: raw.rows, cols: raw.cols, grid, tiles };
}

export function parseCrossmathSolution(raw: unknown): CrossmathSolution | null {
  if (!isPlainObject(raw)) return null;
  if (hasOnlyKeys(raw, ["values"]) !== null) return null;
  if (!isPlainObject(raw.values)) return null;
  const values: Record<string, string> = Object.create(null);
  for (const [k, v] of Object.entries(raw.values)) {
    if (typeof v !== "string") return null;
    values[k] = v;
  }
  return { values };
}

export function parseCrossmathState(raw: unknown, puzzle: CrossmathPuzzle): CrossmathState | null {
  if (!isPlainObject(raw)) return null;
  if (hasOnlyKeys(raw, ["values"]) !== null) return null;
  if (raw.values === undefined) return { values: {} };
  if (!isPlainObject(raw.values)) return null;

  const blankKeys = new Set<string>();
  for (let r = 0; r < puzzle.rows; r += 1) {
    for (let c = 0; c < puzzle.cols; c += 1) {
      if (puzzle.grid[r]?.[c] === "") {
        blankKeys.add(coordKey(r, c));
      }
    }
  }
  const available = new Map<string, number>();
  for (const t of puzzle.tiles) {
    available.set(t, (available.get(t) ?? 0) + 1);
  }
  const used = new Map<string, number>();
  const values: Record<string, string> = {};
  for (const [k, v] of Object.entries(raw.values)) {
    if (typeof v !== "string" || !blankKeys.has(k)) return null;
    const nextCount = (used.get(v) ?? 0) + 1;
    if (nextCount > (available.get(v) ?? 0)) return null;
    used.set(v, nextCount);
    values[k] = v;
  }
  return { values };
}

function extractRuns(
  grid: ReadonlyArray<ReadonlyArray<string | null>>,
  rows: number,
  cols: number,
): Array<Array<[number, number]>> {
  const runs: Array<Array<[number, number]>> = [];
  for (let r = 0; r < rows; r += 1) {
    const row = grid[r];
    let c = 0;
    while (c < cols) {
      if (row[c] !== null) {
        const start = c;
        while (c < cols && row[c] !== null) c += 1;
        if (c - start >= 2) {
          const run: Array<[number, number]> = [];
          for (let cc = start; cc < c; cc += 1) run.push([r, cc]);
          runs.push(run);
        }
      } else {
        c += 1;
      }
    }
  }
  for (let c = 0; c < cols; c += 1) {
    let r = 0;
    while (r < rows) {
      if (grid[r][c] !== null) {
        const start = r;
        while (r < rows && grid[r][c] !== null) r += 1;
        if (r - start >= 2) {
          const run: Array<[number, number]> = [];
          for (let rr = start; rr < r; rr += 1) run.push([rr, c]);
          runs.push(run);
        }
      } else {
        r += 1;
      }
    }
  }
  return runs;
}

function compareStrings(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

export function verifyCrossmath(
  puzzle: CrossmathPuzzle,
  solution: CrossmathSolution,
): VerifyError[] {
  const errors: VerifyError[] = [];
  const { rows, cols } = puzzle;

  if (rows < 3 || rows > 9 || cols < 3 || cols > 9) {
    errors.push(
      verifyError(
        "/puzzleData",
        "invalid_dimensions",
        `Crossmath rows and cols must be in 3..=9, got ${rows}x${cols}`,
      ),
    );
    return errors;
  }
  if (puzzle.grid.length !== rows || puzzle.grid.some((row) => row.length !== cols)) {
    errors.push(
      verifyError(
        "/puzzleData/grid",
        "invalid_dimensions",
        `grid must have dimensions ${rows}x${cols}`,
      ),
    );
    return errors;
  }

  const blanks: Array<[number, number]> = [];
  const playable = new Set<string>();

  for (let r = 0; r < rows; r += 1) {
    for (let c = 0; c < cols; c += 1) {
      const tok = puzzle.grid[r][c];
      if (tok !== null) {
        playable.add(coordKey(r, c));
        if (tok === "") {
          blanks.push([r, c]);
        } else if (!isValidFixedToken(tok)) {
          errors.push(
            verifyError(
              `/puzzleData/grid/${r}/${c}`,
              "invalid_token",
              `invalid fixed token '${tok}' at (${r},${c})`,
            ),
          );
        }
      }
    }
  }

  if (blanks.length === 0) {
    errors.push(
      verifyError(
        "/puzzleData/grid",
        "no_blanks",
        'Crossmath puzzle must have at least one blank cell ("")',
      ),
    );
  }

  const blankKeys = new Set<string>(blanks.map(([r, c]) => coordKey(r, c)));
  const solKeys = new Set<string>(Object.keys(solution.values));
  for (const k of blankKeys) {
    if (!solKeys.has(k)) {
      errors.push(
        verifyError(
          `/solutionData/values/${k}`,
          "missing_solution_value",
          `missing solution value for blank cell '${k}'`,
        ),
      );
    }
  }
  for (const k of solKeys) {
    if (!blankKeys.has(k)) {
      errors.push(
        verifyError(
          `/solutionData/values/${k}`,
          "extra_solution_value",
          `solution value '${k}' does not correspond to a blank cell`,
        ),
      );
    }
  }
  for (const [k, v] of Object.entries(solution.values)) {
    const res = parseCanonicalNonnegInt(v);
    if (!res.ok) {
      errors.push(
        verifyError(`/solutionData/values/${k}`, "invalid_solution_number", `blank '${k}': ${res.error}`),
      );
    }
  }
  for (let ti = 0; ti < puzzle.tiles.length; ti += 1) {
    const res = parseCanonicalNonnegInt(puzzle.tiles[ti]);
    if (!res.ok) {
      errors.push(
        verifyError(`/puzzleData/tiles/${ti}`, "invalid_tile", `tile[${ti}]: ${res.error}`),
      );
    }
  }

  const sortedTiles = [...puzzle.tiles].sort(compareStrings);
  const sortedSol = Object.values(solution.values).sort(compareStrings);
  if (
    sortedTiles.length !== sortedSol.length ||
    sortedTiles.some((t, i) => t !== sortedSol[i])
  ) {
    errors.push(
      verifyError(
        "/puzzleData/tiles",
        "tiles_mismatch",
        `tiles ${JSON.stringify(sortedTiles)} do not match solution blank values ${JSON.stringify(sortedSol)}`,
      ),
    );
  }

  if (playable.size > 0) {
    const firstKey = playable.values().next().value!;
    const [fr, fc] = firstKey.split(",").map(Number);
    const visited = new Set<string>([firstKey]);
    const queue: Array<[number, number]> = [[fr, fc]];
    while (queue.length > 0) {
      const [r, c] = queue.shift()!;
      const nbs: Array<[number, number]> = [
        [r - 1, c],
        [r + 1, c],
        [r, c - 1],
        [r, c + 1],
      ];
      for (const [nr, nc] of nbs) {
        if (nr < 0 || nc < 0) continue;
        const nk = coordKey(nr, nc);
        if (playable.has(nk) && !visited.has(nk)) {
          visited.add(nk);
          queue.push([nr, nc]);
        }
      }
    }
    if (visited.size !== playable.size) {
      errors.push(
        verifyError(
          "/puzzleData/grid",
          "disconnected_grid",
          "all non-null cells in Crossmath must form one connected crossword",
        ),
      );
    }
  }

  if (errors.length > 0) return errors;

  const runs = extractRuns(puzzle.grid, rows, cols);
  if (runs.length < 2) {
    errors.push(
      verifyError(
        "/puzzleData/grid",
        "too_few_equations",
        "Crossmath puzzle must have at least 2 intersecting equations",
      ),
    );
  }

  const inRun = new Set<string>();
  for (let ri = 0; ri < runs.length; ri += 1) {
    const run = runs[ri];
    const resolved: string[] = [];
    for (const [r, c] of run) {
      const k = coordKey(r, c);
      inRun.add(k);
      const cell = puzzle.grid[r][c] ?? "";
      resolved.push(cell === "" ? solution.values[k] : cell);
    }
    const evalRes = evaluateEquationTokens(resolved);
    if (!evalRes.ok) {
      errors.push(
        verifyError(
          `/puzzleData/grid#run-${ri}`,
          "invalid_equation_run",
          `run ${ri} ${JSON.stringify(run)}: ${evalRes.error}`,
        ),
      );
    }
  }

  const orphans: string[] = [];
  for (const k of playable) {
    if (!inRun.has(k)) {
      orphans.push(`(${k})`);
    }
  }
  if (orphans.length > 0) {
    errors.push(
      verifyError(
        "/puzzleData/grid",
        "orphan_cells",
        `playable cells not part of any equation run: ${orphans.join(", ")}`,
      ),
    );
  }
  if (errors.length > 0) return errors;

  // Backtracking uniqueness solver over tile multiset with incremental run pruning.
  const blankIndex = new Map<string, number>();
  blanks.forEach(([r, c], i) => blankIndex.set(coordKey(r, c), i));

  const blankRuns: number[][] = blanks.map(() => []);
  const runBlankCounts = new Int32Array(runs.length);
  for (let ri = 0; ri < runs.length; ri += 1) {
    for (const [r, c] of runs[ri]) {
      const bi = blankIndex.get(coordKey(r, c));
      if (bi !== undefined) {
        blankRuns[bi].push(ri);
        runBlankCounts[ri] += 1;
      }
    }
  }

  const order: number[] = blanks.map((_, i) => i);
  order.sort((a, b) => {
    const minA =
      blankRuns[a].length > 0 ? Math.min(...blankRuns[a].map((ri) => runBlankCounts[ri])) : 99;
    const minB =
      blankRuns[b].length > 0 ? Math.min(...blankRuns[b].map((ri) => runBlankCounts[ri])) : 99;
    if (minA !== minB) return minA - minB;
    if (blankRuns[a].length !== blankRuns[b].length) {
      return blankRuns[b].length - blankRuns[a].length;
    }
    return a - b;
  });

  const tileMap = new Map<string, number>();
  for (const t of puzzle.tiles) {
    tileMap.set(t, (tileMap.get(t) ?? 0) + 1);
  }
  const uniqueTiles = Array.from(tileMap.keys()).sort(compareStrings);
  const counts = uniqueTiles.map((k) => tileMap.get(k)!);

  const assigned = new Int32Array(blanks.length).fill(-1);
  const remainingInRun = Int32Array.from(runBlankCounts);
  const solutions: string[][] = [];
  const budget = new SolverBudget(150_000);

  // Precompute run cell references for zero-allocation evaluation in hot loop.
  const runRefs: Array<Array<{ blankIdx: number; fixed: string }>> = runs.map((run) =>
    run.map(([r, c]) => {
      const bi = blankIndex.get(coordKey(r, c));
      return bi !== undefined
        ? { blankIdx: bi, fixed: "" }
        : { blankIdx: -1, fixed: puzzle.grid[r][c] ?? "" };
    }),
  );

  function solve(depth: number): void {
    if (solutions.length >= 2) return;
    budget.tick();

    if (depth === order.length) {
      const sol: string[] = [];
      for (let i = 0; i < blanks.length; i += 1) {
        sol.push(uniqueTiles[assigned[i]]);
      }
      solutions.push(sol);
      return;
    }

    const bi = order[depth];
    const bRuns = blankRuns[bi];
    for (let ti = 0; ti < uniqueTiles.length; ti += 1) {
      if (counts[ti] === 0) continue;
      counts[ti] -= 1;
      assigned[bi] = ti;

      let ok = true;
      for (let k = 0; k < bRuns.length; k += 1) {
        const ri = bRuns[k];
        remainingInRun[ri] -= 1;
        if (remainingInRun[ri] === 0 && ok) {
          const cells = runRefs[ri];
          const tokens: string[] = new Array(cells.length);
          for (let j = 0; j < cells.length; j += 1) {
            const cell = cells[j];
            tokens[j] = cell.blankIdx >= 0 ? uniqueTiles[assigned[cell.blankIdx]] : cell.fixed;
          }
          if (!evaluateEquationTokens(tokens).ok) {
            ok = false;
          }
        }
      }

      if (ok) {
        solve(depth + 1);
      }

      for (let k = 0; k < bRuns.length; k += 1) {
        remainingInRun[bRuns[k]] += 1;
      }
      assigned[bi] = -1;
      counts[ti] += 1;

      if (solutions.length >= 2) return;
    }
  }

  try {
    solve(0);
  } catch (e) {
    if (e instanceof BudgetExceededError) {
      errors.push(
        verifyError(
          "/puzzleData/grid",
          "solver_budget_exceeded",
          "Crossmath uniqueness solver exceeded node budget (add a clue or reduce blanks)",
        ),
      );
      return errors;
    }
    throw e;
  }

  if (solutions.length !== 1) {
    if (solutions.length >= 2) {
      const expected = blanks.map(([r, c]) => solution.values[coordKey(r, c)]);
      const alt =
        solutions.find((cand) => cand.some((v, i) => v !== expected[i])) ?? solutions[0];
      const diffs: string[] = [];
      for (let i = 0; i < blanks.length && diffs.length < 6; i += 1) {
        if (expected[i] !== alt[i]) {
          const [r, c] = blanks[i];
          diffs.push(`r${r}c${c}: ${expected[i]} vs ${alt[i]}`);
        }
      }
      errors.push(
        verifyError(
          "/puzzleData/grid",
          "non_unique_solution",
          `Crossmath puzzle has multiple valid tile placements (e.g. ${diffs.join(", ")})`,
        ),
      );
    } else {
      errors.push(
        verifyError(
          "/puzzleData/grid",
          "non_unique_solution",
          "Crossmath puzzle has no valid solution",
        ),
      );
    }
  }

  return errors;
}

export function initialCrossmathState(_puzzle: CrossmathPuzzle): CrossmathState {
  return { values: {} };
}

export function applyCrossmathAction(
  puzzle: CrossmathPuzzle,
  solution: CrossmathSolution,
  state: CrossmathState,
  action: PlayAction,
): [CrossmathState, PlayOutcome] {
  const blankKeys = new Set<string>(Object.keys(solution.values));
  const availableCounts = new Map<string, number>();
  for (const t of puzzle.tiles) {
    availableCounts.set(t, (availableCounts.get(t) ?? 0) + 1);
  }

  switch (action.action) {
    case "save_state": {
      const raw = action.stateData;
      if (!isPlainObject(raw) || hasOnlyKeys(raw, ["values"]) !== null) {
        throw PlayError.badRequest("invalid crossmath state");
      }
      const nextValues: Record<string, string> = {};
      if (raw.values !== undefined) {
        if (!isPlainObject(raw.values)) {
          throw PlayError.badRequest("invalid crossmath state");
        }
        const used = new Map<string, number>();
        for (const [k, v] of Object.entries(raw.values)) {
          if (typeof v !== "string") {
            throw PlayError.badRequest("invalid crossmath state");
          }
          if (!blankKeys.has(k)) {
            throw PlayError.badRequest(`cell '${k}' is not an editable blank`);
          }
          const count = (used.get(v) ?? 0) + 1;
          used.set(v, count);
          if (count > (availableCounts.get(v) ?? 0)) {
            throw PlayError.badRequest(`tile '${v}' used more times than available in tile bank`);
          }
          nextValues[k] = v;
        }
      }
      const solEntries = Object.entries(solution.values);
      const solved =
        Object.keys(nextValues).length === solEntries.length &&
        solEntries.every(([k, v]) => nextValues[k] === v);
      return [{ values: nextValues }, simpleOutcome(solved ? "solved" : "in_progress")];
    }
    case "check": {
      const next: CrossmathState = { values: { ...state.values } };
      const wrong: string[] = [];
      for (const [k, v] of Object.entries(next.values)) {
        if (solution.values[k] !== v) {
          wrong.push(k);
        }
      }
      const out = simpleOutcome("in_progress");
      out.checksDelta = 1;
      out.wrongCells = wrong;
      return [next, out];
    }
    case "hint": {
      const next: CrossmathState = { values: { ...state.values } };
      const sortedKeys = Object.keys(solution.values).sort(compareStrings);
      let targetKey: string | null = null;
      let targetVal = "";
      for (const k of sortedKeys) {
        if (next.values[k] !== solution.values[k]) {
          targetKey = k;
          targetVal = solution.values[k];
          break;
        }
      }
      if (targetKey === null) {
        throw PlayError.badRequest("board is already complete");
      }

      let currentUses = 0;
      for (const [k, v] of Object.entries(next.values)) {
        if (k !== targetKey && v === targetVal) currentUses += 1;
      }
      const maxUses = availableCounts.get(targetVal) ?? 0;
      if (currentUses >= maxUses) {
        const evictKey = Object.keys(next.values)
          .sort(compareStrings)
          .find(
            (k) => k !== targetKey && next.values[k] === targetVal && solution.values[k] !== targetVal,
          );
        if (evictKey !== undefined) {
          delete next.values[evictKey];
        }
      }
      next.values[targetKey] = targetVal;

      const solEntries = Object.entries(solution.values);
      const solved =
        Object.keys(next.values).length === solEntries.length &&
        solEntries.every(([k, v]) => next.values[k] === v);
      const out = simpleOutcome(solved ? "solved" : "in_progress");
      out.hintsDelta = 1;
      out.hintMessage = `Placed ${targetVal} at cell ${targetKey}`;
      return [next, out];
    }
    case "reset": {
      const prev: CrossmathState = { values: { ...state.values } };
      const out = simpleOutcome("in_progress");
      out.previousStateData = prev;
      return [initialCrossmathState(puzzle), out];
    }
    case "give_up":
      return [{ values: { ...state.values } }, simpleOutcome("given_up")];
    default:
      throw PlayError.badRequest("action not supported for crossmath");
  }
}
