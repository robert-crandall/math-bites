import { evaluateEquationStr } from "./expr.ts";
import {
  hasOnlyKeys,
  isPlainObject,
  isSafeInt,
  isSafeNonNegInt,
  PlayError,
  simpleOutcome,
  verifyError,
  type EquationPlacement,
  type EquationSearchPuzzle,
  type EquationSearchSolution,
  type EquationSearchState,
  type PlayAction,
  type PlayOutcome,
  type VerifyError,
} from "./types.ts";

function parseCoordPair(raw: unknown): [number, number] | null {
  if (
    !Array.isArray(raw) ||
    raw.length !== 2 ||
    !isSafeNonNegInt(raw[0]) ||
    !isSafeNonNegInt(raw[1])
  ) {
    return null;
  }
  return [raw[0], raw[1]];
}

export function parseEquationSearchPuzzle(raw: unknown): EquationSearchPuzzle | null {
  if (!isPlainObject(raw)) return null;
  if (hasOnlyKeys(raw, ["rows", "cols", "grid", "targets"]) !== null) return null;
  if (
    !isSafeNonNegInt(raw.rows) ||
    !isSafeNonNegInt(raw.cols) ||
    !Array.isArray(raw.grid) ||
    !Array.isArray(raw.targets)
  ) {
    return null;
  }
  const grid: string[][] = [];
  for (const row of raw.grid) {
    if (!Array.isArray(row)) return null;
    const outRow: string[] = [];
    for (const cell of row) {
      if (typeof cell !== "string") return null;
      outRow.push(cell);
    }
    grid.push(outRow);
  }
  const targets: number[] = [];
  for (const t of raw.targets) {
    if (!isSafeInt(t)) return null;
    targets.push(t);
  }
  return { rows: raw.rows, cols: raw.cols, grid, targets };
}

export function parseEquationSearchSolution(raw: unknown): EquationSearchSolution | null {
  if (!isPlainObject(raw)) return null;
  if (hasOnlyKeys(raw, ["equations"]) !== null) return null;
  if (!Array.isArray(raw.equations)) return null;
  const equations: EquationPlacement[] = [];
  for (const item of raw.equations) {
    if (!isPlainObject(item) || hasOnlyKeys(item, ["text", "start", "end"]) !== null) return null;
    if (typeof item.text !== "string") return null;
    const start = parseCoordPair(item.start);
    const end = parseCoordPair(item.end);
    if (!start || !end) return null;
    equations.push({ text: item.text, start, end });
  }
  return { equations };
}

export function parseEquationSearchState(
  raw: unknown,
  puzzle: EquationSearchPuzzle,
): EquationSearchState | null {
  if (!isPlainObject(raw)) return null;
  if (hasOnlyKeys(raw, ["found", "hintedStarts"]) !== null) return null;
  const found: EquationPlacement[] = [];
  if (raw.found !== undefined) {
    if (!Array.isArray(raw.found)) return null;
    for (const item of raw.found) {
      if (!isPlainObject(item) || hasOnlyKeys(item, ["text", "start", "end"]) !== null) return null;
      if (typeof item.text !== "string") return null;
      const start = parseCoordPair(item.start);
      const end = parseCoordPair(item.end);
      if (!start || !end) return null;
      if (
        start[0] >= puzzle.rows ||
        start[1] >= puzzle.cols ||
        end[0] >= puzzle.rows ||
        end[1] >= puzzle.cols
      ) {
        return null;
      }
      found.push({ text: item.text, start, end });
    }
  }
  const hintedStarts: Array<[number, number]> = [];
  if (raw.hintedStarts !== undefined) {
    if (!Array.isArray(raw.hintedStarts)) return null;
    for (const item of raw.hintedStarts) {
      const coord = parseCoordPair(item);
      if (!coord || coord[0] >= puzzle.rows || coord[1] >= puzzle.cols) return null;
      hintedStarts.push(coord);
    }
  }
  return { found, hintedStarts };
}

function canonicalPathKey(a: [number, number], b: [number, number]): string {
  const first = a[0] < b[0] || (a[0] === b[0] && a[1] <= b[1]) ? a : b;
  const second = first === a ? b : a;
  return `${first[0]},${first[1]}-${second[0]},${second[1]}`;
}

function extractLine(
  grid: ReadonlyArray<readonly string[]>,
  rows: number,
  cols: number,
  start: [number, number],
  end: [number, number],
): { ok: true; value: string } | { ok: false; error: string } {
  const [r0, c0] = start;
  const [r1, c1] = end;
  if (r0 < 0 || c0 < 0 || r1 < 0 || c1 < 0 || r0 >= rows || c0 >= cols || r1 >= rows || c1 >= cols) {
    return { ok: false, error: "selection coordinates out of bounds" };
  }
  const dr = r1 - r0;
  const dc = c1 - c0;
  const steps = Math.max(Math.abs(dr), Math.abs(dc));
  if (steps < 4) {
    return { ok: false, error: "selection must span at least 5 cells" };
  }
  if (dr !== 0 && dc !== 0 && Math.abs(dr) !== Math.abs(dc)) {
    return {
      ok: false,
      error: "selection must be a straight horizontal, vertical, or diagonal line",
    };
  }
  const stepR = Math.sign(dr);
  const stepC = Math.sign(dc);
  let out = "";
  for (let i = 0; i <= steps; i += 1) {
    out += grid[r0 + stepR * i][c0 + stepC * i];
  }
  return { ok: true, value: out };
}

export function verifyEquationSearch(
  puzzle: EquationSearchPuzzle,
  solution: EquationSearchSolution,
): VerifyError[] {
  const errors: VerifyError[] = [];
  const { rows, cols } = puzzle;
  if (rows < 5 || rows > 8 || cols < 5 || cols > 8) {
    errors.push(
      verifyError(
        "/puzzleData",
        "invalid_dimensions",
        `Equation Search grid must be 5..=8 on each side, got ${rows}x${cols}`,
      ),
    );
    return errors;
  }
  if (puzzle.grid.length !== rows || puzzle.grid.some((r) => r.length !== cols)) {
    errors.push(
      verifyError("/puzzleData/grid", "invalid_dimensions", `grid must be ${rows}x${cols}`),
    );
    return errors;
  }
  if (puzzle.targets.length < 2 || puzzle.targets.length > 8) {
    errors.push(
      verifyError(
        "/puzzleData/targets",
        "invalid_targets_count",
        `Equation Search must have 2..=8 targets, got ${puzzle.targets.length}`,
      ),
    );
  }

  for (let r = 0; r < rows; r += 1) {
    for (let c = 0; c < cols; c += 1) {
      const cell = puzzle.grid[r][c];
      const code = cell.length === 1 ? cell.charCodeAt(0) : -1;
      const valid =
        cell.length === 1 &&
        ((code >= 48 && code <= 57) ||
          code === 43 ||
          code === 45 ||
          code === 42 ||
          code === 47 ||
          code === 61);
      if (!valid) {
        errors.push(
          verifyError(
            `/puzzleData/grid/${r}/${c}`,
            "invalid_cell",
            `cell (${r},${c}) must be a single ASCII digit or operator, got '${cell}'`,
          ),
        );
      }
    }
  }

  if (solution.equations.length !== puzzle.targets.length) {
    errors.push(
      verifyError(
        "/solutionData/equations",
        "equations_count_mismatch",
        `solution has ${solution.equations.length} equations, expected ${puzzle.targets.length} to match targets`,
      ),
    );
  }
  if (errors.length > 0) return errors;

  const seenPaths = new Set<string>();
  const witnessRhs: number[] = [];
  for (let i = 0; i < solution.equations.length; i += 1) {
    const eq = solution.equations[i];
    const lineRes = extractLine(puzzle.grid, rows, cols, eq.start, eq.end);
    if (!lineRes.ok) {
      errors.push(verifyError(`/solutionData/equations/${i}`, "invalid_placement", lineRes.error));
      continue;
    }
    const extracted = lineRes.value;
    if (extracted !== eq.text) {
      errors.push(
        verifyError(
          `/solutionData/equations/${i}/text`,
          "grid_text_mismatch",
          `grid spells '${extracted}' along ${JSON.stringify(eq.start)}->${JSON.stringify(eq.end)}, not '${eq.text}'`,
        ),
      );
    }
    const evalRes = evaluateEquationStr(extracted);
    if (evalRes.ok) {
      witnessRhs.push(evalRes.value);
    } else {
      errors.push(
        verifyError(`/solutionData/equations/${i}/text`, "invalid_equation", evalRes.error),
      );
    }
    const pk = canonicalPathKey(eq.start, eq.end);
    if (seenPaths.has(pk)) {
      errors.push(
        verifyError(
          `/solutionData/equations/${i}`,
          "duplicate_path",
          `duplicate placement path ${JSON.stringify(eq.start)}->${JSON.stringify(eq.end)}`,
        ),
      );
    } else {
      seenPaths.add(pk);
    }
  }

  if (errors.length === 0) {
    const sortedTargets = [...puzzle.targets].sort((a, b) => a - b);
    const sortedWitness = [...witnessRhs].sort((a, b) => a - b);
    if (
      sortedTargets.length !== sortedWitness.length ||
      sortedTargets.some((t, i) => t !== sortedWitness[i])
    ) {
      errors.push(
        verifyError(
          "/puzzleData/targets",
          "targets_mismatch",
          `targets ${JSON.stringify(sortedTargets)} do not match witness equation results ${JSON.stringify(sortedWitness)}`,
        ),
      );
    }
  }

  return errors;
}

export function initialEquationSearchState(_puzzle: EquationSearchPuzzle): EquationSearchState {
  return { found: [], hintedStarts: [] };
}

export function applyEquationSearchAction(
  puzzle: EquationSearchPuzzle,
  solution: EquationSearchSolution,
  state: EquationSearchState,
  action: PlayAction,
): [EquationSearchState, PlayOutcome] {
  const next: EquationSearchState = {
    found: state.found.map((f) => ({
      text: f.text,
      start: [f.start[0], f.start[1]],
      end: [f.end[0], f.end[1]],
    })),
    hintedStarts: state.hintedStarts.map(([r, c]) => [r, c]),
  };

  switch (action.action) {
    case "select_line": {
      const lineRes = extractLine(puzzle.grid, puzzle.rows, puzzle.cols, action.start, action.end);
      if (!lineRes.ok) {
        throw PlayError.badRequest(lineRes.error);
      }
      const fwd = lineRes.value;
      const pk = canonicalPathKey(action.start, action.end);
      if (next.found.some((f) => canonicalPathKey(f.start, f.end) === pk)) {
        throw PlayError.badRequest("you already found that equation");
      }

      const remaining = [...puzzle.targets];
      for (const f of next.found) {
        const ev = evaluateEquationStr(f.text);
        if (ev.ok) {
          const pos = remaining.indexOf(ev.value);
          if (pos !== -1) remaining.splice(pos, 1);
        }
      }

      const rev = [...fwd].reverse().join("");
      const fwdEval = evaluateEquationStr(fwd);
      const revEval = evaluateEquationStr(rev);
      let chosen: { text: string; start: [number, number]; end: [number, number] } | null = null;

      if (fwdEval.ok) {
        if (remaining.includes(fwdEval.value)) {
          chosen = { text: fwd, start: action.start, end: action.end };
        } else if (revEval.ok && remaining.includes(revEval.value)) {
          chosen = { text: rev, start: action.end, end: action.start };
        } else {
          throw PlayError.badRequest(
            `'${fwd}' is valid (= ${fwdEval.value}), but ${fwdEval.value} is not a remaining target`,
          );
        }
      } else if (revEval.ok) {
        if (remaining.includes(revEval.value)) {
          chosen = { text: rev, start: action.end, end: action.start };
        } else {
          throw PlayError.badRequest(
            `'${rev}' is valid (= ${revEval.value}), but ${revEval.value} is not a remaining target`,
          );
        }
      }

      if (!chosen) {
        throw PlayError.badRequest(`'${fwd}' is not a valid equation`);
      }

      next.found.push(chosen);
      const solved = next.found.length >= puzzle.targets.length;
      return [next, simpleOutcome(solved ? "solved" : "in_progress")];
    }
    case "hint": {
      const foundPaths = new Set<string>(next.found.map((f) => canonicalPathKey(f.start, f.end)));
      const remaining = [...puzzle.targets];
      for (const f of next.found) {
        const ev = evaluateEquationStr(f.text);
        if (ev.ok) {
          const pos = remaining.indexOf(ev.value);
          if (pos !== -1) remaining.splice(pos, 1);
        }
      }
      const isRemaining = (w: EquationPlacement): boolean => {
        if (foundPaths.has(canonicalPathKey(w.start, w.end))) return false;
        const ev = evaluateEquationStr(w.text);
        return ev.ok && remaining.includes(ev.value);
      };
      const hasHintedStart = (coord: [number, number]): boolean =>
        next.hintedStarts.some(([r, c]) => r === coord[0] && c === coord[1]);

      const candidate =
        solution.equations.find((w) => isRemaining(w) && !hasHintedStart(w.start)) ??
        solution.equations.find(isRemaining);
      if (!candidate) {
        throw PlayError.badRequest("all equations have already been found");
      }
      if (!hasHintedStart(candidate.start)) {
        next.hintedStarts.push([candidate.start[0], candidate.start[1]]);
      }
      const ev = evaluateEquationStr(candidate.text);
      const rhs = ev.ok ? ev.value : 0;
      const out = simpleOutcome("in_progress");
      out.hintsDelta = 1;
      out.hintMessage = `Look for '= ${rhs}' starting at row ${candidate.start[0] + 1}, col ${candidate.start[1] + 1}`;
      return [next, out];
    }
    case "give_up":
      return [next, simpleOutcome("given_up")];
    default:
      throw PlayError.badRequest("action not supported for equation_search");
  }
}
