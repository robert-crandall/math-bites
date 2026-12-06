import {
  BudgetExceededError,
  hasOnlyKeys,
  isPlainObject,
  isSafeInt,
  isSafeNonNegInt,
  parseGridKey,
  PlayError,
  sanitizeNotes,
  simpleOutcome,
  SolverBudget,
  verifyError,
  type KenKenCage,
  type KenKenPuzzle,
  type KenKenSolution,
  type KenKenState,
  type PlayAction,
  type PlayOutcome,
  type VerifyError,
} from "./types.ts";

export function parseKenKenPuzzle(raw: unknown): KenKenPuzzle | null {
  if (!isPlainObject(raw)) return null;
  if (hasOnlyKeys(raw, ["size", "cages"]) !== null) return null;
  if (!isSafeNonNegInt(raw.size) || !Array.isArray(raw.cages)) return null;
  const cages: KenKenCage[] = [];
  for (const item of raw.cages) {
    if (!isPlainObject(item) || hasOnlyKeys(item, ["target", "op", "cells"]) !== null) return null;
    if (!isSafeInt(item.target) || typeof item.op !== "string" || !Array.isArray(item.cells)) {
      return null;
    }
    const cells: Array<[number, number]> = [];
    for (const pair of item.cells) {
      if (
        !Array.isArray(pair) ||
        pair.length !== 2 ||
        !isSafeNonNegInt(pair[0]) ||
        !isSafeNonNegInt(pair[1])
      ) {
        return null;
      }
      cells.push([pair[0], pair[1]]);
    }
    cages.push({ target: item.target, op: item.op, cells });
  }
  return { size: raw.size, cages };
}

export function parseKenKenSolution(raw: unknown): KenKenSolution | null {
  if (!isPlainObject(raw)) return null;
  if (hasOnlyKeys(raw, ["grid"]) !== null) return null;
  if (!Array.isArray(raw.grid)) return null;
  const grid: number[][] = [];
  for (const row of raw.grid) {
    if (!Array.isArray(row)) return null;
    const r: number[] = [];
    for (const cell of row) {
      if (!isSafeNonNegInt(cell) || cell > 255) return null;
      r.push(cell);
    }
    grid.push(r);
  }
  return { grid };
}

export function parseKenKenState(raw: unknown, puzzle: KenKenPuzzle): KenKenState | null {
  if (!isPlainObject(raw)) return null;
  if (hasOnlyKeys(raw, ["grid", "notes"]) !== null) return null;
  const n = puzzle.size;
  if (!Array.isArray(raw.grid) || raw.grid.length !== n) return null;
  const grid: Array<Array<number | null>> = [];
  for (let r = 0; r < n; r += 1) {
    const row = raw.grid[r];
    if (!Array.isArray(row) || row.length !== n) return null;
    const nextRow: Array<number | null> = [];
    for (let c = 0; c < n; c += 1) {
      const cell = row[c];
      if (cell === null) {
        nextRow.push(null);
      } else if (isSafeNonNegInt(cell) && cell >= 1 && cell <= n) {
        nextRow.push(cell);
      } else {
        return null;
      }
    }
    grid.push(nextRow);
  }
  for (const cage of puzzle.cages) {
    if (cage.op === "=" && cage.cells.length > 0) {
      const [r, c] = cage.cells[0];
      if (grid[r][c] !== cage.target) return null;
    }
  }
  try {
    const notes = sanitizeNotes(raw.notes, n, (key) => {
      const coords = parseGridKey(key, n);
      if (!coords) return null;
      return grid[coords[0]][coords[1]] === null;
    });
    return notes ? { grid, notes } : { grid };
  } catch {
    return null;
  }
}

function isFourConnected(cells: ReadonlyArray<[number, number]>): boolean {
  if (cells.length === 0) return false;
  const set = new Set<string>(cells.map(([r, c]) => `${r},${c}`));
  const visited = new Set<string>();
  const queue: Array<[number, number]> = [cells[0]];
  visited.add(`${cells[0][0]},${cells[0][1]}`);
  while (queue.length > 0) {
    const [r, c] = queue.shift()!;
    const neighbors: Array<[number, number]> = [
      [r - 1, c],
      [r + 1, c],
      [r, c - 1],
      [r, c + 1],
    ];
    for (const [nr, nc] of neighbors) {
      if (nr < 0 || nc < 0) continue;
      const k = `${nr},${nc}`;
      if (set.has(k) && !visited.has(k)) {
        visited.add(k);
        queue.push([nr, nc]);
      }
    }
  }
  return visited.size === set.size;
}

function cageSatisfied(op: string, target: number, vals: readonly number[]): boolean {
  switch (op) {
    case "=":
      return vals.length === 1 && vals[0] === target;
    case "+": {
      let sum = 0;
      for (const v of vals) sum += v;
      return sum === target;
    }
    case "*": {
      let prod = 1;
      for (const v of vals) {
        prod *= v;
        if (!Number.isSafeInteger(prod)) return false;
      }
      return prod === target;
    }
    case "-":
      return vals.length === 2 && Math.abs(vals[0] - vals[1]) === target;
    case "/": {
      if (vals.length !== 2) return false;
      const [a, b] = vals;
      if (a === 0 || b === 0) return false;
      const hi = a >= b ? a : b;
      const lo = a >= b ? b : a;
      return hi % lo === 0 && hi / lo === target;
    }
    default:
      return false;
  }
}

function cagePartialFeasible(
  op: string,
  target: number,
  assigned: readonly number[],
  remaining: number,
  n: number,
): boolean {
  if (remaining === 0) {
    return cageSatisfied(op, target, assigned);
  }
  switch (op) {
    case "=":
      return true;
    case "+": {
      let sum = 0;
      for (const v of assigned) sum += v;
      const minTotal = sum + remaining;
      const maxTotal = sum + remaining * n;
      return target >= minTotal && target <= maxTotal;
    }
    case "*": {
      let prod = 1;
      for (const v of assigned) {
        prod *= v;
        if (!Number.isSafeInteger(prod)) return false;
      }
      if (prod === 0 || target % prod !== 0) return false;
      const need = target / prod;
      const maxP = n ** remaining;
      return need >= 1 && need <= maxP;
    }
    case "-":
      if (assigned.length === 1) {
        const a = assigned[0];
        return a + target <= n || a - target >= 1;
      }
      return true;
    case "/":
      if (assigned.length === 1) {
        const a = assigned[0];
        return a * target <= n || (target > 0 && a % target === 0 && a / target >= 1);
      }
      return true;
    default:
      return false;
  }
}

function trailingZeros(x: number): number {
  return 31 - Math.clz32(x & -x);
}

export function verifyKenKen(puzzle: KenKenPuzzle, solution: KenKenSolution): VerifyError[] {
  const errors: VerifyError[] = [];
  const n = puzzle.size;
  if (n < 3 || n > 6) {
    errors.push(
      verifyError("/puzzleData/size", "invalid_size", `KenKen size must be 3..=6, got ${n}`),
    );
    return errors;
  }
  if (solution.grid.length !== n || solution.grid.some((r) => r.length !== n)) {
    errors.push(
      verifyError(
        "/solutionData/grid",
        "invalid_dimensions",
        `solution grid must be ${n}x${n}`,
      ),
    );
    return errors;
  }

  const covered: Array<number | null> = Array(n * n).fill(null);
  for (let ci = 0; ci < puzzle.cages.length; ci += 1) {
    const cage = puzzle.cages[ci];
    if (cage.cells.length === 0) {
      errors.push(
        verifyError(`/puzzleData/cages/${ci}/cells`, "empty_cage", `cage ${ci} has no cells`),
      );
      continue;
    }
    const localSeen = new Set<string>();
    for (const [r, c] of cage.cells) {
      if (r >= n || c >= n) {
        errors.push(
          verifyError(
            `/puzzleData/cages/${ci}/cells`,
            "cell_out_of_bounds",
            `cage ${ci} references out-of-bounds cell (${r},${c})`,
          ),
        );
        continue;
      }
      const key = `${r},${c}`;
      if (localSeen.has(key)) {
        errors.push(
          verifyError(
            `/puzzleData/cages/${ci}/cells`,
            "duplicate_cage_cell",
            `cage ${ci} lists cell (${r},${c}) more than once`,
          ),
        );
        continue;
      }
      localSeen.add(key);
      const idx = r * n + c;
      if (covered[idx] !== null) {
        errors.push(
          verifyError(
            `/puzzleData/cages/${ci}/cells`,
            "overlapping_cages",
            `cell (${r},${c}) appears in both cage ${covered[idx]} and cage ${ci}`,
          ),
        );
      } else {
        covered[idx] = ci;
      }
    }
    if (!isFourConnected(cage.cells)) {
      errors.push(
        verifyError(
          `/puzzleData/cages/${ci}/cells`,
          "disconnected_cage",
          `cage ${ci} cells are not orthogonally connected`,
        ),
      );
    }

    switch (cage.op) {
      case "=":
        if (cage.cells.length !== 1 || cage.target < 1 || cage.target > n) {
          errors.push(
            verifyError(
              `/puzzleData/cages/${ci}`,
              "invalid_fixed_cage",
              `cage ${ci} with '=' must have 1 cell and target in 1..=${n}`,
            ),
          );
        }
        break;
      case "-":
        if (cage.cells.length !== 2 || cage.target < 1 || cage.target >= n) {
          errors.push(
            verifyError(
              `/puzzleData/cages/${ci}`,
              "invalid_sub_cage",
              `cage ${ci} with '-' must have 2 cells and target in 1..${n}`,
            ),
          );
        }
        break;
      case "/":
        if (cage.cells.length !== 2 || cage.target < 2 || cage.target > n) {
          errors.push(
            verifyError(
              `/puzzleData/cages/${ci}`,
              "invalid_div_cage",
              `cage ${ci} with '/' must have 2 cells and target in 2..=${n}`,
            ),
          );
        }
        break;
      case "+":
      case "*":
        if (cage.cells.length < 2 || cage.cells.length > 6 || cage.target < 1) {
          errors.push(
            verifyError(
              `/puzzleData/cages/${ci}`,
              "invalid_arith_cage",
              `cage ${ci} with '${cage.op}' must have 2..=6 cells and positive target`,
            ),
          );
        }
        break;
      default:
        errors.push(
          verifyError(
            `/puzzleData/cages/${ci}/op`,
            "invalid_op",
            `cage ${ci} has invalid op '${cage.op}' (use =, +, -, *, /)`,
          ),
        );
    }
  }

  const uncovered: string[] = [];
  for (let i = 0; i < n * n; i += 1) {
    if (covered[i] === null) {
      uncovered.push(`(${Math.floor(i / n)},${i % n})`);
    }
  }
  if (uncovered.length > 0) {
    errors.push(
      verifyError(
        "/puzzleData/cages",
        "uncovered_cells",
        `cages do not cover cells: ${uncovered.join(", ")}`,
      ),
    );
  }
  if (puzzle.cages.every((cage) => cage.op === "=")) {
    errors.push(
      verifyError(
        "/puzzleData/cages",
        "no_blanks",
        "KenKen puzzle must have at least one editable cell",
      ),
    );
  }

  const fullMask = ((1 << n) - 1) << 1;
  for (let r = 0; r < n; r += 1) {
    let mask = 0;
    for (let c = 0; c < n; c += 1) {
      const v = solution.grid[r][c];
      if (v < 1 || v > n) {
        errors.push(
          verifyError(
            `/solutionData/grid/${r}/${c}`,
            "value_out_of_range",
            `value ${v} at (${r},${c}) must be in 1..=${n}`,
          ),
        );
      } else {
        mask |= 1 << v;
      }
    }
    if (mask !== fullMask) {
      errors.push(
        verifyError(
          `/solutionData/grid/${r}`,
          "row_invalid",
          `row ${r} must contain each digit 1..=${n} once`,
        ),
      );
    }
  }
  for (let c = 0; c < n; c += 1) {
    let mask = 0;
    for (let r = 0; r < n; r += 1) {
      const v = solution.grid[r][c];
      if (v >= 1 && v <= n) mask |= 1 << v;
    }
    if (mask !== fullMask) {
      errors.push(
        verifyError(
          "/solutionData/grid",
          "col_invalid",
          `column ${c} must contain each digit 1..=${n} once`,
        ),
      );
    }
  }
  if (errors.length > 0) return errors;

  for (let ci = 0; ci < puzzle.cages.length; ci += 1) {
    const cage = puzzle.cages[ci];
    const vals = cage.cells.map(([r, c]) => solution.grid[r][c]);
    if (!cageSatisfied(cage.op, cage.target, vals)) {
      errors.push(
        verifyError(
          `/puzzleData/cages/${ci}`,
          "cage_target_mismatch",
          `cage ${ci} (${cage.target}${cage.op}) is not satisfied by solution values ${JSON.stringify(vals)}`,
        ),
      );
    }
  }
  if (errors.length > 0) return errors;

  // Uniqueness solver
  const cellToCage = new Int32Array(n * n);
  for (let ci = 0; ci < puzzle.cages.length; ci += 1) {
    for (const [r, c] of puzzle.cages[ci].cells) {
      cellToCage[r * n + c] = ci;
    }
  }

  const order: number[] = Array.from({ length: n * n }, (_, i) => i);
  order.sort((a, b) => {
    const ca = cellToCage[a];
    const cb = cellToCage[b];
    const lenDiff = puzzle.cages[ca].cells.length - puzzle.cages[cb].cells.length;
    if (lenDiff !== 0) return lenDiff;
    if (ca !== cb) return ca - cb;
    return a - b;
  });

  const board = new Uint8Array(n * n);
  const rowMask = new Int32Array(n);
  const colMask = new Int32Array(n);
  const cageVals: number[][] = puzzle.cages.map(() => []);
  const solutions: number[][] = [];
  const budget = new SolverBudget(150_000);

  function solve(depth: number): void {
    if (solutions.length >= 2) return;
    budget.tick();

    if (depth === order.length) {
      solutions.push(Array.from(board));
      return;
    }

    const idx = order[depth];
    const r = Math.floor(idx / n);
    const c = idx % n;
    const ci = cellToCage[idx];
    const cage = puzzle.cages[ci];
    let avail = fullMask & ~(rowMask[r] | colMask[c]);
    const remainingAfter = cage.cells.length - cageVals[ci].length - 1;

    while (avail !== 0) {
      const v = trailingZeros(avail);
      const bit = 1 << v;
      avail &= ~bit;

      if (cage.op === "=" && v !== cage.target) continue;

      cageVals[ci].push(v);
      if (cagePartialFeasible(cage.op, cage.target, cageVals[ci], remainingAfter, n)) {
        board[idx] = v;
        rowMask[r] |= bit;
        colMask[c] |= bit;

        solve(depth + 1);

        board[idx] = 0;
        rowMask[r] &= ~bit;
        colMask[c] &= ~bit;
      }
      cageVals[ci].pop();

      if (solutions.length >= 2) return;
    }
  }

  try {
    solve(0);
  } catch (e) {
    if (e instanceof BudgetExceededError) {
      errors.push(
        verifyError(
          "/puzzleData/cages",
          "solver_budget_exceeded",
          "KenKen uniqueness solver exceeded node budget",
        ),
      );
      return errors;
    }
    throw e;
  }

  if (solutions.length !== 1) {
    if (solutions.length >= 2) {
      const alt =
        solutions.find((cand) => {
          for (let r = 0; r < n; r += 1) {
            for (let c = 0; c < n; c += 1) {
              if (cand[r * n + c] !== solution.grid[r][c]) return true;
            }
          }
          return false;
        }) ?? solutions[0];
      const diffs: string[] = [];
      for (let r = 0; r < n && diffs.length < 6; r += 1) {
        for (let c = 0; c < n && diffs.length < 6; c += 1) {
          const a = solution.grid[r][c];
          const b = alt[r * n + c];
          if (a !== b) diffs.push(`r${r}c${c}: ${a} vs ${b}`);
        }
      }
      errors.push(
        verifyError(
          "/puzzleData/cages",
          "non_unique_solution",
          `KenKen puzzle has multiple solutions (e.g. ${diffs.join(", ")})`,
        ),
      );
    } else {
      errors.push(
        verifyError("/puzzleData/cages", "non_unique_solution", "KenKen puzzle has no valid solution"),
      );
    }
  }

  return errors;
}

export function initialKenKenState(puzzle: KenKenPuzzle): KenKenState {
  const grid: Array<Array<number | null>> = Array.from({ length: puzzle.size }, () =>
    Array<number | null>(puzzle.size).fill(null),
  );
  for (const cage of puzzle.cages) {
    if (cage.op === "=" && cage.cells.length > 0) {
      const [r, c] = cage.cells[0];
      if (r < puzzle.size && c < puzzle.size) {
        grid[r][c] = cage.target;
      }
    }
  }
  return { grid };
}

export function applyKenKenAction(
  puzzle: KenKenPuzzle,
  solution: KenKenSolution,
  state: KenKenState,
  action: PlayAction,
): [KenKenState, PlayOutcome] {
  const n = puzzle.size;
  const cloneState = (): KenKenState => {
    const grid = state.grid.map((row) => [...row]);
    if (state.notes && Object.keys(state.notes).length > 0) {
      const notes: Record<string, number[]> = {};
      for (const [k, v] of Object.entries(state.notes)) {
        notes[k] = [...v];
      }
      return { grid, notes };
    }
    return { grid };
  };

  switch (action.action) {
    case "save_state": {
      const raw = action.stateData;
      if (!isPlainObject(raw) || hasOnlyKeys(raw, ["grid", "notes"]) !== null) {
        throw PlayError.badRequest("invalid kenken state");
      }
      if (!Array.isArray(raw.grid) || raw.grid.length !== n) {
        throw PlayError.badRequest(`state grid must be ${n}x${n}`);
      }
      const grid: Array<Array<number | null>> = [];
      for (let r = 0; r < n; r += 1) {
        const row = raw.grid[r];
        if (!Array.isArray(row) || row.length !== n) {
          throw PlayError.badRequest(`state grid must be ${n}x${n}`);
        }
        const nextRow: Array<number | null> = [];
        for (let c = 0; c < n; c += 1) {
          const cell = row[c];
          if (cell !== null && (!isSafeNonNegInt(cell) || cell < 1 || cell > n)) {
            throw PlayError.badRequest(`cell (${r},${c}) value ${String(cell)} out of range 1..=${n}`);
          }
          nextRow.push(cell);
        }
        grid.push(nextRow);
      }
      for (const cage of puzzle.cages) {
        if (cage.op === "=" && cage.cells.length > 0) {
          const [r, c] = cage.cells[0];
          if (grid[r][c] !== cage.target) {
            throw PlayError.badRequest(`cannot overwrite fixed cage cell (${r},${c})`);
          }
        }
      }
      const notes = sanitizeNotes(raw.notes, n, (key) => {
        const coords = parseGridKey(key, n);
        if (!coords) return null;
        return grid[coords[0]][coords[1]] === null;
      });
      const next: KenKenState = notes ? { grid, notes } : { grid };
      let solved = true;
      for (let r = 0; r < n && solved; r += 1) {
        for (let c = 0; c < n; c += 1) {
          if (grid[r][c] !== solution.grid[r][c]) {
            solved = false;
            break;
          }
        }
      }
      return [next, simpleOutcome(solved ? "solved" : "in_progress")];
    }
    case "check": {
      const next = cloneState();
      const wrong: string[] = [];
      for (let r = 0; r < n; r += 1) {
        for (let c = 0; c < n; c += 1) {
          const v = next.grid[r][c];
          if (v !== null && v !== solution.grid[r][c]) {
            wrong.push(`${r},${c}`);
          }
        }
      }
      const out = simpleOutcome("in_progress");
      out.checksDelta = 1;
      out.wrongCells = wrong;
      return [next, out];
    }
    case "hint": {
      const next = cloneState();
      let target: [number, number] | null = null;
      for (let r = 0; r < n && !target; r += 1) {
        for (let c = 0; c < n; c += 1) {
          if (next.grid[r][c] !== solution.grid[r][c]) {
            target = [r, c];
            break;
          }
        }
      }
      if (!target) {
        throw PlayError.badRequest("board is already complete");
      }
      const [r, c] = target;
      next.grid[r][c] = solution.grid[r][c];
      if (next.notes) {
        delete next.notes[`${r},${c}`];
        if (Object.keys(next.notes).length === 0) {
          delete next.notes;
        }
      }
      let solved = true;
      for (let rr = 0; rr < n && solved; rr += 1) {
        for (let cc = 0; cc < n; cc += 1) {
          if (next.grid[rr][cc] !== solution.grid[rr][cc]) {
            solved = false;
            break;
          }
        }
      }
      const out = simpleOutcome(solved ? "solved" : "in_progress");
      out.hintsDelta = 1;
      out.hintMessage = `Placed ${solution.grid[r][c]} at row ${r + 1}, col ${c + 1}`;
      return [next, out];
    }
    case "reset": {
      const prev = cloneState();
      const out = simpleOutcome("in_progress");
      out.previousStateData = prev;
      return [initialKenKenState(puzzle), out];
    }
    case "give_up":
      return [cloneState(), simpleOutcome("given_up")];
    default:
      throw PlayError.badRequest("action not supported for kenken");
  }
}
