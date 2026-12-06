import {
  BudgetExceededError,
  hasOnlyKeys,
  isPlainObject,
  isSafeNonNegInt,
  parseGridKey,
  PlayError,
  sanitizeNotes,
  simpleOutcome,
  SolverBudget,
  verifyError,
  type MiniSudokuPuzzle,
  type MiniSudokuSolution,
  type MiniSudokuState,
  type PlayAction,
  type PlayOutcome,
  type VerifyError,
} from "./types.ts";

export function boxDims(size: number): [number, number] | null {
  if (size === 4) return [2, 2];
  if (size === 6) return [2, 3];
  return null;
}

export function parseMiniSudokuPuzzle(raw: unknown): MiniSudokuPuzzle | null {
  if (!isPlainObject(raw)) return null;
  if (hasOnlyKeys(raw, ["size", "givens"]) !== null) return null;
  if (!isSafeNonNegInt(raw.size) || !Array.isArray(raw.givens)) return null;
  const givens: Array<Array<number | null>> = [];
  for (const row of raw.givens) {
    if (!Array.isArray(row)) return null;
    const r: Array<number | null> = [];
    for (const cell of row) {
      if (cell === null) {
        r.push(null);
      } else if (isSafeNonNegInt(cell) && cell <= 255) {
        r.push(cell);
      } else {
        return null;
      }
    }
    givens.push(r);
  }
  return { size: raw.size, givens };
}

export function parseMiniSudokuSolution(raw: unknown): MiniSudokuSolution | null {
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

export function parseMiniSudokuState(raw: unknown, puzzle: MiniSudokuPuzzle): MiniSudokuState | null {
  if (!isPlainObject(raw)) return null;
  if (hasOnlyKeys(raw, ["grid", "notes"]) !== null) return null;
  const n = puzzle.size;
  if (!Array.isArray(raw.grid) || raw.grid.length !== n) return null;
  const grid: Array<Array<number | null>> = [];
  for (let r = 0; r < n; r += 1) {
    const row = raw.grid[r];
    if (!Array.isArray(row) || row.length !== n) return null;
    const outRow: Array<number | null> = [];
    for (let c = 0; c < n; c += 1) {
      const cell = row[c];
      if (cell === null) {
        if (puzzle.givens[r][c] !== null) return null;
        outRow.push(null);
      } else if (isSafeNonNegInt(cell) && cell >= 1 && cell <= n) {
        if (puzzle.givens[r][c] !== null && puzzle.givens[r][c] !== cell) return null;
        outRow.push(cell);
      } else {
        return null;
      }
    }
    grid.push(outRow);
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

function countBits(x: number): number {
  let c = 0;
  let v = x;
  while (v !== 0) {
    v &= v - 1;
    c += 1;
  }
  return c;
}

function trailingZeros(x: number): number {
  return 31 - Math.clz32(x & -x);
}

export function verifyMiniSudoku(
  puzzle: MiniSudokuPuzzle,
  solution: MiniSudokuSolution,
): VerifyError[] {
  const errors: VerifyError[] = [];
  const dims = boxDims(puzzle.size);
  if (!dims) {
    errors.push(
      verifyError(
        "/puzzleData/size",
        "invalid_size",
        `Mini Sudoku size must be 4 or 6, got ${puzzle.size}`,
      ),
    );
    return errors;
  }
  const [boxR, boxC] = dims;
  const n = puzzle.size;

  if (puzzle.givens.length !== n || puzzle.givens.some((row) => row.length !== n)) {
    errors.push(
      verifyError(
        "/puzzleData/givens",
        "invalid_dimensions",
        `givens must be a ${n}x${n} grid`,
      ),
    );
  }
  if (solution.grid.length !== n || solution.grid.some((row) => row.length !== n)) {
    errors.push(
      verifyError(
        "/solutionData/grid",
        "invalid_dimensions",
        `solution grid must be a ${n}x${n} grid`,
      ),
    );
  }
  if (errors.length > 0) return errors;

  let blankCount = 0;
  for (let r = 0; r < n; r += 1) {
    for (let c = 0; c < n; c += 1) {
      const solV = solution.grid[r][c];
      if (solV < 1 || solV > n) {
        errors.push(
          verifyError(
            `/solutionData/grid/${r}/${c}`,
            "value_out_of_range",
            `value ${solV} at (${r},${c}) must be in 1..=${n}`,
          ),
        );
      }
      const g = puzzle.givens[r][c];
      if (g !== null) {
        if (g < 1 || g > n) {
          errors.push(
            verifyError(
              `/puzzleData/givens/${r}/${c}`,
              "value_out_of_range",
              `given ${g} at (${r},${c}) must be in 1..=${n}`,
            ),
          );
        } else if (g !== solV) {
          errors.push(
            verifyError(
              `/solutionData/grid/${r}/${c}`,
              "given_mismatch",
              `given ${g} at (${r},${c}) does not match solution ${solV}`,
            ),
          );
        }
      } else {
        blankCount += 1;
      }
    }
  }
  if (blankCount === 0) {
    errors.push(
      verifyError("/puzzleData/givens", "no_blanks", "puzzle must have at least one empty cell"),
    );
  }

  const fullMask = ((1 << n) - 1) << 1;
  for (let r = 0; r < n; r += 1) {
    let mask = 0;
    for (let c = 0; c < n; c += 1) {
      const v = solution.grid[r][c];
      if (v >= 1 && v <= n) mask |= 1 << v;
    }
    if (mask !== fullMask) {
      errors.push(
        verifyError(
          `/solutionData/grid/${r}`,
          "row_invalid",
          `row ${r} must contain each digit 1..=${n} exactly once`,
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
          `column ${c} must contain each digit 1..=${n} exactly once`,
        ),
      );
    }
  }
  for (let br = 0; br < n; br += boxR) {
    for (let bc = 0; bc < n; bc += boxC) {
      let mask = 0;
      for (let r = br; r < br + boxR; r += 1) {
        for (let c = bc; c < bc + boxC; c += 1) {
          const v = solution.grid[r][c];
          if (v >= 1 && v <= n) mask |= 1 << v;
        }
      }
      if (mask !== fullMask) {
        errors.push(
          verifyError(
            "/solutionData/grid",
            "box_invalid",
            `box starting at (${br},${bc}) must contain each digit 1..=${n} once`,
          ),
        );
      }
    }
  }
  if (errors.length > 0) return errors;

  // Uniqueness solver with MRV bitmask backtracking.
  const board = new Uint8Array(n * n);
  const rowMask = new Int32Array(n);
  const colMask = new Int32Array(n);
  const boxMask = new Int32Array(n);
  const boxesPerRow = n / boxC;

  for (let r = 0; r < n; r += 1) {
    for (let c = 0; c < n; c += 1) {
      const v = puzzle.givens[r][c];
      if (v !== null) {
        const b = Math.floor(r / boxR) * boxesPerRow + Math.floor(c / boxC);
        const bit = 1 << v;
        board[r * n + c] = v;
        rowMask[r] |= bit;
        colMask[c] |= bit;
        boxMask[b] |= bit;
      }
    }
  }

  const solutions: number[][] = [];
  const budget = new SolverBudget(100_000);

  function solve(): void {
    if (solutions.length >= 2) return;
    budget.tick();

    let bestIdx = -1;
    let bestAvail = 0;
    let bestCount = 999;

    for (let idx = 0; idx < n * n; idx += 1) {
      if (board[idx] !== 0) continue;
      const r = Math.floor(idx / n);
      const c = idx % n;
      const b = Math.floor(r / boxR) * boxesPerRow + Math.floor(c / boxC);
      const avail = fullMask & ~(rowMask[r] | colMask[c] | boxMask[b]);
      const cnt = countBits(avail);
      if (cnt === 0) return;
      if (cnt < bestCount) {
        bestCount = cnt;
        bestIdx = idx;
        bestAvail = avail;
        if (cnt === 1) break;
      }
    }

    if (bestIdx === -1) {
      solutions.push(Array.from(board));
      return;
    }

    const r = Math.floor(bestIdx / n);
    const c = bestIdx % n;
    const b = Math.floor(r / boxR) * boxesPerRow + Math.floor(c / boxC);
    let avail = bestAvail;
    while (avail !== 0) {
      const v = trailingZeros(avail);
      const bit = 1 << v;
      avail &= ~bit;

      board[bestIdx] = v;
      rowMask[r] |= bit;
      colMask[c] |= bit;
      boxMask[b] |= bit;

      solve();

      board[bestIdx] = 0;
      rowMask[r] &= ~bit;
      colMask[c] &= ~bit;
      boxMask[b] &= ~bit;

      if (solutions.length >= 2) return;
    }
  }

  try {
    solve();
  } catch (e) {
    if (e instanceof BudgetExceededError) {
      errors.push(
        verifyError(
          "/puzzleData/givens",
          "solver_budget_exceeded",
          "puzzle has too few clues; uniqueness solver exceeded node budget",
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
          "/puzzleData/givens",
          "non_unique_solution",
          `puzzle has multiple solutions (add a clue; e.g. ${diffs.join(", ")})`,
        ),
      );
    } else {
      errors.push(
        verifyError("/puzzleData/givens", "non_unique_solution", "puzzle has no valid solution"),
      );
    }
  }

  return errors;
}

export function initialMiniSudokuState(puzzle: MiniSudokuPuzzle): MiniSudokuState {
  return {
    grid: puzzle.givens.map((row) => [...row]),
  };
}

export function applyMiniSudokuAction(
  puzzle: MiniSudokuPuzzle,
  solution: MiniSudokuSolution,
  state: MiniSudokuState,
  action: PlayAction,
): [MiniSudokuState, PlayOutcome] {
  const n = puzzle.size;
  const cloneState = (): MiniSudokuState => {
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
        throw PlayError.badRequest("invalid mini_sudoku state");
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
          if (cell !== null) {
            if (!isSafeNonNegInt(cell) || cell < 1 || cell > n) {
              throw PlayError.badRequest(`cell (${r},${c}) value ${String(cell)} out of range 1..=${n}`);
            }
          }
          const g = puzzle.givens[r][c];
          if (g !== null && cell !== g) {
            throw PlayError.badRequest(`cannot overwrite given cell (${r},${c})`);
          }
          nextRow.push(cell);
        }
        grid.push(nextRow);
      }
      const notes = sanitizeNotes(raw.notes, n, (key) => {
        const coords = parseGridKey(key, n);
        if (!coords) return null;
        return grid[coords[0]][coords[1]] === null;
      });
      const next: MiniSudokuState = notes ? { grid, notes } : { grid };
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
          if (puzzle.givens[r][c] === null) {
            const v = next.grid[r][c];
            if (v !== null && v !== solution.grid[r][c]) {
              wrong.push(`${r},${c}`);
            }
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
          if (puzzle.givens[r][c] === null && next.grid[r][c] !== solution.grid[r][c]) {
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
      return [initialMiniSudokuState(puzzle), out];
    }
    case "give_up":
      return [cloneState(), simpleOutcome("given_up")];
    default:
      throw PlayError.badRequest("action not supported for mini_sudoku");
  }
}
