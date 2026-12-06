import {
  BudgetExceededError,
  hasOnlyKeys,
  isPlainObject,
  isSafeInt,
  isSafeNonNegInt,
  PlayError,
  sanitizeNotes,
  simpleOutcome,
  SolverBudget,
  verifyError,
  type NoTouchNode,
  type NoTouchPuzzle,
  type NoTouchSolution,
  type NoTouchState,
  type PlayAction,
  type PlayOutcome,
  type VerifyError,
} from "./types.ts";

const FULL_MASK_9 = 0b11_1111_1110;

export function parseNoTouchPuzzle(raw: unknown): NoTouchPuzzle | null {
  if (!isPlainObject(raw)) return null;
  if (hasOnlyKeys(raw, ["nodes", "edges"]) !== null) return null;
  if (!Array.isArray(raw.nodes) || !Array.isArray(raw.edges)) return null;
  const nodes: NoTouchNode[] = [];
  for (const item of raw.nodes) {
    if (!isPlainObject(item) || hasOnlyKeys(item, ["id", "x", "y", "given"]) !== null) return null;
    if (!isSafeNonNegInt(item.id) || !isSafeInt(item.x) || !isSafeInt(item.y)) return null;
    let given: number | null;
    if (item.given === null) {
      given = null;
    } else if (isSafeNonNegInt(item.given) && item.given <= 255) {
      given = item.given;
    } else {
      return null;
    }
    nodes.push({ id: item.id, x: item.x, y: item.y, given });
  }
  const edges: Array<[number, number]> = [];
  for (const edge of raw.edges) {
    if (
      !Array.isArray(edge) ||
      edge.length !== 2 ||
      !isSafeNonNegInt(edge[0]) ||
      !isSafeNonNegInt(edge[1])
    ) {
      return null;
    }
    edges.push([edge[0], edge[1]]);
  }
  return { nodes, edges };
}

export function parseNoTouchSolution(raw: unknown): NoTouchSolution | null {
  if (!isPlainObject(raw)) return null;
  if (hasOnlyKeys(raw, ["values"]) !== null) return null;
  if (!Array.isArray(raw.values)) return null;
  const values: number[] = [];
  for (const v of raw.values) {
    if (!isSafeNonNegInt(v) || v > 255) return null;
    values.push(v);
  }
  return { values };
}

export function parseNoTouchState(raw: unknown, puzzle: NoTouchPuzzle): NoTouchState | null {
  if (!isPlainObject(raw)) return null;
  if (hasOnlyKeys(raw, ["values", "notes"]) !== null) return null;
  if (!Array.isArray(raw.values) || raw.values.length !== 9) return null;
  const values: Array<number | null> = [];
  let seen = 0;
  for (let idx = 0; idx < 9; idx += 1) {
    const cell = raw.values[idx];
    const given = puzzle.nodes[idx]?.given ?? null;
    if (given !== null && cell !== given) return null;
    if (cell === null) {
      values.push(null);
    } else if (isSafeNonNegInt(cell) && cell >= 1 && cell <= 9) {
      const bit = 1 << cell;
      if ((seen & bit) !== 0) return null;
      seen |= bit;
      values.push(cell);
    } else {
      return null;
    }
  }
  try {
    const notes = sanitizeNotes(raw.notes, 9, (key) => {
      const idx = Number(key);
      if (!Number.isInteger(idx) || idx < 0 || idx >= 9 || String(idx) !== key) return null;
      return values[idx] === null;
    });
    return notes ? { values, notes } : { values };
  } catch {
    return null;
  }
}

function passesThroughNode(a: NoTouchNode, b: NoTouchNode, c: NoTouchNode): boolean {
  const abx = b.x - a.x;
  const aby = b.y - a.y;
  const acx = c.x - a.x;
  const acy = c.y - a.y;
  if (abx * acy - aby * acx !== 0) return false;
  const dot = acx * (c.x - b.x) + acy * (c.y - b.y);
  return dot < 0;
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

function legalDigitsMask(
  adj: ReadonlyArray<readonly number[]>,
  board: Uint8Array,
  usedMask: number,
  u: number,
): number {
  let forbidden = usedMask;
  const nbs = adj[u];
  for (let i = 0; i < nbs.length; i += 1) {
    const v = board[nbs[i]];
    if (v !== 0) {
      if (v > 1) forbidden |= 1 << (v - 1);
      if (v < 9) forbidden |= 1 << (v + 1);
    }
  }
  return FULL_MASK_9 & ~forbidden;
}

export function verifyNoTouch(puzzle: NoTouchPuzzle, solution: NoTouchSolution): VerifyError[] {
  const errors: VerifyError[] = [];
  if (puzzle.nodes.length !== 9) {
    errors.push(
      verifyError(
        "/puzzleData/nodes",
        "invalid_node_count",
        `No-Touch 1-9 requires exactly 9 nodes, got ${puzzle.nodes.length}`,
      ),
    );
    return errors;
  }
  if (solution.values.length !== 9) {
    errors.push(
      verifyError(
        "/solutionData/values",
        "invalid_solution_length",
        `solution.values must have length 9, got ${solution.values.length}`,
      ),
    );
    return errors;
  }

  const coords = new Set<string>();
  let blankCount = 0;
  for (let idx = 0; idx < puzzle.nodes.length; idx += 1) {
    const node = puzzle.nodes[idx];
    if (node.id !== idx) {
      errors.push(
        verifyError(
          `/puzzleData/nodes/${idx}/id`,
          "invalid_node_id",
          `node at index ${idx} must have id ${idx}, got ${node.id}`,
        ),
      );
    }
    if (node.x < 0 || node.x > 10 || node.y < 0 || node.y > 10) {
      errors.push(
        verifyError(
          `/puzzleData/nodes/${idx}`,
          "coord_out_of_range",
          `node ${idx} coordinates (${node.x},${node.y}) must be in 0..=10`,
        ),
      );
    }
    const ck = `${node.x},${node.y}`;
    if (coords.has(ck)) {
      errors.push(
        verifyError(
          `/puzzleData/nodes/${idx}`,
          "duplicate_coord",
          `duplicate node coordinate (${node.x},${node.y})`,
        ),
      );
    } else {
      coords.add(ck);
    }
    if (node.given !== null) {
      if (node.given < 1 || node.given > 9) {
        errors.push(
          verifyError(
            `/puzzleData/nodes/${idx}/given`,
            "given_out_of_range",
            `node ${idx} given ${node.given} must be in 1..=9`,
          ),
        );
      } else if (node.given !== solution.values[idx]) {
        errors.push(
          verifyError(
            `/solutionData/values/${idx}`,
            "given_mismatch",
            `node ${idx} given ${node.given} does not match solution ${solution.values[idx]}`,
          ),
        );
      }
    } else {
      blankCount += 1;
    }
  }
  if (blankCount === 0) {
    errors.push(
      verifyError(
        "/puzzleData/nodes",
        "no_blanks",
        "No-Touch 1-9 puzzle must have at least one non-given node",
      ),
    );
  }

  let seenDigits = 0;
  for (let idx = 0; idx < solution.values.length; idx += 1) {
    const v = solution.values[idx];
    if (v < 1 || v > 9) {
      errors.push(
        verifyError(
          `/solutionData/values/${idx}`,
          "value_out_of_range",
          `solution value ${v} at node ${idx} must be in 1..=9`,
        ),
      );
    } else {
      seenDigits |= 1 << v;
    }
  }
  if (seenDigits !== FULL_MASK_9) {
    errors.push(
      verifyError(
        "/solutionData/values",
        "not_permutation",
        "solution.values must be a permutation of digits 1..=9",
      ),
    );
  }

  const edgeSet = new Set<string>();
  const canonEdges: Array<[number, number]> = [];
  const adj: number[][] = Array.from({ length: 9 }, () => []);
  for (let ei = 0; ei < puzzle.edges.length; ei += 1) {
    const [u, v] = puzzle.edges[ei];
    if (u >= 9 || v >= 9) {
      errors.push(
        verifyError(
          `/puzzleData/edges/${ei}`,
          "edge_out_of_bounds",
          `edge [${u}, ${v}] references node >= 9`,
        ),
      );
      continue;
    }
    if (u === v) {
      errors.push(
        verifyError(
          `/puzzleData/edges/${ei}`,
          "self_loop",
          `edge [${u}, ${v}] cannot connect a node to itself`,
        ),
      );
      continue;
    }
    const lo = u < v ? u : v;
    const hi = u < v ? v : u;
    const ek = `${lo},${hi}`;
    if (edgeSet.has(ek)) {
      errors.push(
        verifyError(
          `/puzzleData/edges/${ei}`,
          "duplicate_edge",
          `duplicate undirected edge [${u}, ${v}]`,
        ),
      );
      continue;
    }
    edgeSet.add(ek);
    canonEdges.push([lo, hi]);
    adj[u].push(v);
    adj[v].push(u);

    for (let w = 0; w < 9; w += 1) {
      if (w !== u && w !== v && passesThroughNode(puzzle.nodes[u], puzzle.nodes[v], puzzle.nodes[w])) {
        errors.push(
          verifyError(
            `/puzzleData/edges/${ei}`,
            "collinear_edge",
            `edge [${u}, ${v}] visually passes through node ${w}`,
          ),
        );
      }
    }
  }

  if (edgeSet.size === 0) {
    errors.push(
      verifyError("/puzzleData/edges", "no_edges", "No-Touch 1-9 puzzle must define edges"),
    );
  } else {
    const visited = Array(9).fill(false);
    const queue: number[] = [0];
    visited[0] = true;
    while (queue.length > 0) {
      const u = queue.shift()!;
      for (const nb of adj[u]) {
        if (!visited[nb]) {
          visited[nb] = true;
          queue.push(nb);
        }
      }
    }
    if (!visited.every(Boolean)) {
      errors.push(
        verifyError(
          "/puzzleData/edges",
          "disconnected_graph",
          "all 9 nodes must be connected by edges",
        ),
      );
    }
  }
  if (errors.length > 0) return errors;

  for (const [u, v] of canonEdges) {
    const a = solution.values[u];
    const b = solution.values[v];
    if (Math.abs(a - b) === 1) {
      errors.push(
        verifyError(
          "/solutionData/values",
          "consecutive_neighbors",
          `adjacent nodes ${u} (${a}) and ${v} (${b}) have consecutive values`,
        ),
      );
    }
  }
  if (errors.length > 0) return errors;

  // Uniqueness solver
  const board = new Uint8Array(9);
  let usedMask = 0;
  for (const node of puzzle.nodes) {
    if (node.given !== null) {
      board[node.id] = node.given;
      usedMask |= 1 << node.given;
    }
  }
  const solutions: number[][] = [];
  const budget = new SolverBudget(400_000);

  function solve(curUsed: number): void {
    if (solutions.length >= 2) return;
    budget.tick();

    let bestU = -1;
    let bestAvail = 0;
    let bestCnt = 999;
    let bestDeg = -1;

    for (let u = 0; u < 9; u += 1) {
      if (board[u] !== 0) continue;
      const avail = legalDigitsMask(adj, board, curUsed, u);
      const cnt = countBits(avail);
      if (cnt === 0) return;
      const deg = adj[u].length;
      if (bestU === -1 || cnt < bestCnt || (cnt === bestCnt && deg > bestDeg)) {
        bestU = u;
        bestAvail = avail;
        bestCnt = cnt;
        bestDeg = deg;
      }
    }

    if (bestU === -1) {
      solutions.push(Array.from(board));
      return;
    }

    let avail = bestAvail;
    while (avail !== 0) {
      const d = trailingZeros(avail);
      const bit = 1 << d;
      avail &= ~bit;

      board[bestU] = d;
      solve(curUsed | bit);
      board[bestU] = 0;

      if (solutions.length >= 2) return;
    }
  }

  try {
    solve(usedMask);
  } catch (e) {
    if (e instanceof BudgetExceededError) {
      errors.push(
        verifyError(
          "/puzzleData/nodes",
          "solver_budget_exceeded",
          "No-Touch 1-9 uniqueness solver exceeded node budget",
        ),
      );
      return errors;
    }
    throw e;
  }

  if (solutions.length !== 1) {
    if (solutions.length >= 2) {
      const alt =
        solutions.find((cand) => cand.some((v, i) => v !== solution.values[i])) ?? solutions[0];
      const diffs: string[] = [];
      for (let i = 0; i < 9 && diffs.length < 6; i += 1) {
        if (solution.values[i] !== alt[i]) {
          diffs.push(`node ${i}: ${solution.values[i]} vs ${alt[i]}`);
        }
      }
      errors.push(
        verifyError(
          "/puzzleData/nodes",
          "non_unique_solution",
          `No-Touch 1-9 puzzle has multiple solutions (add a given or edge; e.g. ${diffs.join(", ")})`,
        ),
      );
    } else {
      errors.push(
        verifyError(
          "/puzzleData/nodes",
          "non_unique_solution",
          "No-Touch 1-9 puzzle has no valid solution",
        ),
      );
    }
  }

  return errors;
}

export function initialNoTouchState(puzzle: NoTouchPuzzle): NoTouchState {
  return {
    values: puzzle.nodes.map((n) => n.given),
  };
}

export function applyNoTouchAction(
  puzzle: NoTouchPuzzle,
  solution: NoTouchSolution,
  state: NoTouchState,
  action: PlayAction,
): [NoTouchState, PlayOutcome] {
  const cloneState = (): NoTouchState => {
    const values = [...state.values];
    if (state.notes && Object.keys(state.notes).length > 0) {
      const notes: Record<string, number[]> = {};
      for (const [k, v] of Object.entries(state.notes)) {
        notes[k] = [...v];
      }
      return { values, notes };
    }
    return { values };
  };

  switch (action.action) {
    case "save_state": {
      const raw = action.stateData;
      if (!isPlainObject(raw) || hasOnlyKeys(raw, ["values", "notes"]) !== null) {
        throw PlayError.badRequest("invalid no_touch state");
      }
      if (!Array.isArray(raw.values) || raw.values.length !== 9) {
        throw PlayError.badRequest("values must have length 9");
      }
      const values: Array<number | null> = [];
      let seen = 0;
      for (let idx = 0; idx < 9; idx += 1) {
        const node = puzzle.nodes[idx];
        const cell = raw.values[idx];
        if (node.given !== null && cell !== node.given) {
          throw PlayError.badRequest(`cannot overwrite given node ${idx}`);
        }
        if (cell !== null) {
          if (!isSafeNonNegInt(cell) || cell < 1 || cell > 9) {
            throw PlayError.badRequest(`node ${idx} digit ${String(cell)} out of range 1..=9`);
          }
          const bit = 1 << cell;
          if ((seen & bit) !== 0) {
            throw PlayError.badRequest(`digit ${cell} cannot be placed more than once`);
          }
          seen |= bit;
        }
        values.push(cell);
      }
      const notes = sanitizeNotes(raw.notes, 9, (key) => {
        const idx = Number(key);
        if (!Number.isInteger(idx) || idx < 0 || idx >= 9 || String(idx) !== key) return null;
        return values[idx] === null;
      });
      const next: NoTouchState = notes ? { values, notes } : { values };
      const solved = values.every((v, i) => v === solution.values[i]);
      return [next, simpleOutcome(solved ? "solved" : "in_progress")];
    }
    case "check": {
      const next = cloneState();
      const wrong: string[] = [];
      for (let idx = 0; idx < 9; idx += 1) {
        if (puzzle.nodes[idx].given === null) {
          const v = next.values[idx];
          if (v !== null && v !== solution.values[idx]) {
            wrong.push(String(idx));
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
      const idx = puzzle.nodes.findIndex(
        (node, i) => node.given === null && next.values[i] !== solution.values[i],
      );
      if (idx === -1) {
        throw PlayError.badRequest("board is already complete");
      }
      const val = solution.values[idx];
      for (let other = 0; other < 9; other += 1) {
        if (other !== idx && next.values[other] === val) {
          next.values[other] = null;
        }
      }
      next.values[idx] = val;
      if (next.notes) {
        delete next.notes[String(idx)];
        if (Object.keys(next.notes).length === 0) {
          delete next.notes;
        }
      }
      const solved = next.values.every((v, i) => v === solution.values[i]);
      const out = simpleOutcome(solved ? "solved" : "in_progress");
      out.hintsDelta = 1;
      out.hintMessage = `Placed ${val} on node ${idx + 1}`;
      return [next, out];
    }
    case "reset": {
      const prev = cloneState();
      const out = simpleOutcome("in_progress");
      out.previousStateData = prev;
      return [initialNoTouchState(puzzle), out];
    }
    case "give_up":
      return [cloneState(), simpleOutcome("given_up")];
    default:
      throw PlayError.badRequest("action not supported for no_touch");
  }
}
