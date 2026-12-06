//! No-Touch 1-9 (Non-Consecutive Graph): place digits 1..=9 on 9 connected nodes
//! such that no two edge-connected nodes have consecutive values (`|a - b| != 1`).

use std::collections::{BTreeMap, BTreeSet, VecDeque};

use schemars::JsonSchema;
use serde::{Deserialize, Serialize};
use utoipa::ToSchema;

use crate::puzzles::{
    BudgetExceeded, PlayAction, PlayError, PlayOutcome, ProgressStatus, SolverBudget, VerifyError,
    sanitize_notes,
};

#[derive(Debug, Clone, Serialize, Deserialize, ToSchema, JsonSchema, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct NoTouchNode {
    /// Node index `0..9`.
    pub id: usize,
    /// Layout X coordinate (`0..=10`).
    pub x: i32,
    /// Layout Y coordinate (`0..=10`).
    pub y: i32,
    /// Optional fixed clue digit (`1..=9`).
    pub given: Option<u8>,
}

#[derive(Debug, Clone, Serialize, Deserialize, ToSchema, JsonSchema, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct NoTouchPuzzle {
    /// Exactly 9 nodes with ids `0..9`.
    pub nodes: Vec<NoTouchNode>,
    /// Explicit undirected adjacency edges `[u, v]` (defining the no-touch constraints).
    pub edges: Vec<[usize; 2]>,
}

#[derive(Debug, Clone, Serialize, Deserialize, ToSchema, JsonSchema, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct NoTouchSolution {
    /// Permutation of `1..=9` indexed by node `id`.
    pub values: Vec<u8>,
}

#[derive(Debug, Clone, Serialize, Deserialize, ToSchema, JsonSchema, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct NoTouchState {
    /// Length-9 array of currently placed digits (`null` = empty).
    pub values: Vec<Option<u8>>,
    /// Optional sparse map of `"0".."8"` node keys to sorted unique candidate note digits (`1..=9`).
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub notes: BTreeMap<String, Vec<u8>>,
}

fn passes_through_node(a: &NoTouchNode, b: &NoTouchNode, c: &NoTouchNode) -> bool {
    let abx = i128::from(b.x) - i128::from(a.x);
    let aby = i128::from(b.y) - i128::from(a.y);
    let acx = i128::from(c.x) - i128::from(a.x);
    let acy = i128::from(c.y) - i128::from(a.y);
    if abx * acy - aby * acx != 0 {
        return false;
    }
    let dot = acx * (i128::from(c.x) - i128::from(b.x)) + acy * (i128::from(c.y) - i128::from(b.y));
    dot < 0
}

pub fn verify(puzzle: &NoTouchPuzzle, solution: &NoTouchSolution) -> Vec<VerifyError> {
    let mut errors = Vec::new();
    if puzzle.nodes.len() != 9 {
        errors.push(VerifyError::new(
            "/puzzleData/nodes",
            "invalid_node_count",
            format!(
                "No-Touch 1-9 requires exactly 9 nodes, got {}",
                puzzle.nodes.len()
            ),
        ));
        return errors;
    }
    if solution.values.len() != 9 {
        errors.push(VerifyError::new(
            "/solutionData/values",
            "invalid_solution_length",
            format!(
                "solution.values must have length 9, got {}",
                solution.values.len()
            ),
        ));
        return errors;
    }

    let mut coords = BTreeSet::new();
    let mut blank_count = 0usize;
    for (idx, node) in puzzle.nodes.iter().enumerate() {
        if node.id != idx {
            errors.push(VerifyError::new(
                format!("/puzzleData/nodes/{idx}/id"),
                "invalid_node_id",
                format!("node at index {idx} must have id {idx}, got {}", node.id),
            ));
        }
        if !(0..=10).contains(&node.x) || !(0..=10).contains(&node.y) {
            errors.push(VerifyError::new(
                format!("/puzzleData/nodes/{idx}"),
                "coord_out_of_range",
                format!(
                    "node {idx} coordinates ({},{}) must be in 0..=10",
                    node.x, node.y
                ),
            ));
        }
        if !coords.insert((node.x, node.y)) {
            errors.push(VerifyError::new(
                format!("/puzzleData/nodes/{idx}"),
                "duplicate_coord",
                format!("duplicate node coordinate ({},{})", node.x, node.y),
            ));
        }
        match node.given {
            Some(g) => {
                if !(1..=9).contains(&g) {
                    errors.push(VerifyError::new(
                        format!("/puzzleData/nodes/{idx}/given"),
                        "given_out_of_range",
                        format!("node {idx} given {g} must be in 1..=9"),
                    ));
                } else if g != solution.values[idx] {
                    errors.push(VerifyError::new(
                        format!("/solutionData/values/{idx}"),
                        "given_mismatch",
                        format!(
                            "node {idx} given {g} does not match solution {}",
                            solution.values[idx]
                        ),
                    ));
                }
            }
            None => blank_count += 1,
        }
    }
    if blank_count == 0 {
        errors.push(VerifyError::new(
            "/puzzleData/nodes",
            "no_blanks",
            "No-Touch 1-9 puzzle must have at least one non-given node".to_string(),
        ));
    }

    // Validate permutation of 1..=9.
    let mut seen_digits = 0u16;
    for (idx, &v) in solution.values.iter().enumerate() {
        if !(1..=9).contains(&v) {
            errors.push(VerifyError::new(
                format!("/solutionData/values/{idx}"),
                "value_out_of_range",
                format!("solution value {v} at node {idx} must be in 1..=9"),
            ));
        } else {
            seen_digits |= 1u16 << v;
        }
    }
    if seen_digits != 0b11_1111_1110 {
        errors.push(VerifyError::new(
            "/solutionData/values",
            "not_permutation",
            "solution.values must be a permutation of digits 1..=9".to_string(),
        ));
    }

    // Validate simple connected undirected graph + no collinear edge through another node.
    let mut edge_set = BTreeSet::new();
    let mut adj: [Vec<usize>; 9] = std::array::from_fn(|_| Vec::new());
    for (ei, &[u, v]) in puzzle.edges.iter().enumerate() {
        if u >= 9 || v >= 9 {
            errors.push(VerifyError::new(
                format!("/puzzleData/edges/{ei}"),
                "edge_out_of_bounds",
                format!("edge [{u}, {v}] references node >= 9"),
            ));
            continue;
        }
        if u == v {
            errors.push(VerifyError::new(
                format!("/puzzleData/edges/{ei}"),
                "self_loop",
                format!("edge [{u}, {v}] cannot connect a node to itself"),
            ));
            continue;
        }
        let canon = if u < v { (u, v) } else { (v, u) };
        if !edge_set.insert(canon) {
            errors.push(VerifyError::new(
                format!("/puzzleData/edges/{ei}"),
                "duplicate_edge",
                format!("duplicate undirected edge [{u}, {v}]"),
            ));
            continue;
        }
        adj[u].push(v);
        adj[v].push(u);

        for w in 0..9 {
            if w != u
                && w != v
                && passes_through_node(&puzzle.nodes[u], &puzzle.nodes[v], &puzzle.nodes[w])
            {
                errors.push(VerifyError::new(
                    format!("/puzzleData/edges/{ei}"),
                    "collinear_edge",
                    format!("edge [{u}, {v}] visually passes through node {w}"),
                ));
            }
        }
    }

    if edge_set.is_empty() {
        errors.push(VerifyError::new(
            "/puzzleData/edges",
            "no_edges",
            "No-Touch 1-9 puzzle must define edges".to_string(),
        ));
    } else {
        let mut visited = [false; 9];
        let mut q = VecDeque::new();
        visited[0] = true;
        q.push_back(0);
        while let Some(u) = q.pop_front() {
            for &nb in &adj[u] {
                if !visited[nb] {
                    visited[nb] = true;
                    q.push_back(nb);
                }
            }
        }
        if !visited.iter().all(|&v| v) {
            errors.push(VerifyError::new(
                "/puzzleData/edges",
                "disconnected_graph",
                "all 9 nodes must be connected by edges".to_string(),
            ));
        }
    }

    if !errors.is_empty() {
        return errors;
    }

    // Check non-consecutive constraint on every edge for the supplied solution.
    for &(u, v) in &edge_set {
        let a = solution.values[u];
        let b = solution.values[v];
        if a.abs_diff(b) == 1 {
            errors.push(VerifyError::new(
                "/solutionData/values",
                "consecutive_neighbors",
                format!("adjacent nodes {u} ({a}) and {v} ({b}) have consecutive values"),
            ));
        }
    }

    if !errors.is_empty() {
        return errors;
    }

    // Verify uniqueness using MRV backtracking over 1..=9 permutations.
    let mut board = [0u8; 9];
    let mut used_mask = 0u16;
    for node in &puzzle.nodes {
        if let Some(g) = node.given {
            board[node.id] = g;
            used_mask |= 1u16 << g;
        }
    }
    let mut solutions: Vec<[u8; 9]> = Vec::new();
    let mut budget = SolverBudget::new(400_000);
    let res = solve_notouch(&adj, &mut board, used_mask, &mut solutions, &mut budget);

    if res.is_err() {
        errors.push(VerifyError::new(
            "/puzzleData/nodes",
            "solver_budget_exceeded",
            "No-Touch 1-9 uniqueness solver exceeded node budget".to_string(),
        ));
    } else if solutions.len() != 1 {
        let detail = if solutions.len() >= 2 {
            let alt = solutions
                .iter()
                .find(|cand| cand.as_slice() != solution.values.as_slice())
                .unwrap_or(&solutions[0]);
            let diffs: Vec<String> = (0..9)
                .filter(|&i| solution.values[i] != alt[i])
                .map(|i| format!("node {i}: {} vs {}", solution.values[i], alt[i]))
                .take(6)
                .collect();
            format!(
                "No-Touch 1-9 puzzle has multiple solutions (add a given or edge; e.g. {})",
                diffs.join(", ")
            )
        } else {
            "No-Touch 1-9 puzzle has no valid solution".to_string()
        };
        errors.push(VerifyError::new(
            "/puzzleData/nodes",
            "non_unique_solution",
            detail,
        ));
    }

    errors
}

fn legal_digits_mask(adj: &[Vec<usize>; 9], board: &[u8; 9], used_mask: u16, u: usize) -> u16 {
    let mut forbidden = used_mask;
    for &nb in &adj[u] {
        let v = board[nb];
        if v != 0 {
            if v > 1 {
                forbidden |= 1u16 << (v - 1);
            }
            if v < 9 {
                forbidden |= 1u16 << (v + 1);
            }
        }
    }
    0b11_1111_1110 & !forbidden
}

fn solve_notouch(
    adj: &[Vec<usize>; 9],
    board: &mut [u8; 9],
    used_mask: u16,
    solutions: &mut Vec<[u8; 9]>,
    budget: &mut SolverBudget,
) -> Result<(), BudgetExceeded> {
    if solutions.len() >= 2 {
        return Ok(());
    }
    budget.tick()?;

    // Pick unassigned node with fewest legal digits (breaking ties by highest degree).
    let mut best: Option<(usize, u16, u32, usize)> = None;
    for u in 0..9 {
        if board[u] != 0 {
            continue;
        }
        let avail = legal_digits_mask(adj, board, used_mask, u);
        let cnt = avail.count_ones();
        if cnt == 0 {
            return Ok(());
        }
        let deg = adj[u].len();
        let better = match best {
            None => true,
            Some((_, _, best_cnt, best_deg)) => {
                cnt < best_cnt || (cnt == best_cnt && deg > best_deg)
            }
        };
        if better {
            best = Some((u, avail, cnt, deg));
        }
    }

    let Some((u, mut avail, _, _)) = best else {
        solutions.push(*board);
        return Ok(());
    };

    while avail != 0 {
        let d = avail.trailing_zeros() as u8;
        let bit = 1u16 << d;
        avail &= !bit;

        board[u] = d;
        solve_notouch(adj, board, used_mask | bit, solutions, budget)?;
        board[u] = 0;

        if solutions.len() >= 2 {
            return Ok(());
        }
    }
    Ok(())
}

pub fn initial_state(puzzle: &NoTouchPuzzle) -> NoTouchState {
    NoTouchState {
        values: puzzle.nodes.iter().map(|n| n.given).collect(),
        notes: BTreeMap::new(),
    }
}

pub fn apply_action(
    puzzle: &NoTouchPuzzle,
    solution: &NoTouchSolution,
    mut state: NoTouchState,
    action: PlayAction,
) -> Result<(NoTouchState, PlayOutcome), PlayError> {
    match action {
        PlayAction::SaveState { state_data } => {
            let mut next: NoTouchState = serde_json::from_value(state_data)
                .map_err(|e| PlayError::BadRequest(format!("invalid no_touch state: {e}")))?;
            if next.values.len() != 9 {
                return Err(PlayError::BadRequest(
                    "values must have length 9".to_string(),
                ));
            }
            let mut seen = 0u16;
            for (idx, node) in puzzle.nodes.iter().enumerate() {
                if let Some(g) = node.given
                    && next.values[idx] != Some(g)
                {
                    return Err(PlayError::BadRequest(format!(
                        "cannot overwrite given node {idx}"
                    )));
                }
                if let Some(v) = next.values[idx] {
                    if !(1..=9).contains(&v) {
                        return Err(PlayError::BadRequest(format!(
                            "node {idx} digit {v} out of range 1..=9"
                        )));
                    }
                    let bit = 1u16 << v;
                    if seen & bit != 0 {
                        return Err(PlayError::BadRequest(format!(
                            "digit {v} cannot be placed more than once"
                        )));
                    }
                    seen |= bit;
                }
            }
            next.notes = sanitize_notes(next.notes, 9, |key| {
                let idx: usize = key.parse().ok()?;
                (idx < 9 && idx.to_string() == key).then(|| next.values[idx].is_none())
            })?;
            let solved = (0..9).all(|i| next.values[i] == Some(solution.values[i]));
            Ok((
                next,
                PlayOutcome::simple(if solved {
                    ProgressStatus::Solved
                } else {
                    ProgressStatus::InProgress
                }),
            ))
        }
        PlayAction::Check => {
            let mut wrong = Vec::new();
            for (idx, node) in puzzle.nodes.iter().enumerate() {
                if node.given.is_none()
                    && let Some(v) = state.values[idx]
                    && v != solution.values[idx]
                {
                    wrong.push(idx.to_string());
                }
            }
            let mut out = PlayOutcome::simple(ProgressStatus::InProgress);
            out.checks_delta = 1;
            out.wrong_cells = Some(wrong);
            Ok((state, out))
        }
        PlayAction::Hint => {
            let idx = (0..9)
                .find(|&i| {
                    puzzle.nodes[i].given.is_none() && state.values[i] != Some(solution.values[i])
                })
                .ok_or_else(|| PlayError::BadRequest("board is already complete".to_string()))?;
            let val = solution.values[idx];
            // If `val` is currently placed on a wrong node, clear it first to preserve uniqueness.
            for (other, cell) in state.values.iter_mut().enumerate() {
                if other != idx && *cell == Some(val) {
                    *cell = None;
                }
            }
            state.values[idx] = Some(val);
            state.notes.remove(&idx.to_string());
            let solved = (0..9).all(|i| state.values[i] == Some(solution.values[i]));
            let mut out = PlayOutcome::simple(if solved {
                ProgressStatus::Solved
            } else {
                ProgressStatus::InProgress
            });
            out.hints_delta = 1;
            out.hint_message = Some(format!("Placed {val} on node {}", idx + 1));
            Ok((state, out))
        }
        PlayAction::Reset => {
            let prev = serde_json::to_value(&state).expect("serialize state");
            let mut out = PlayOutcome::simple(ProgressStatus::InProgress);
            out.previous_state_data = Some(prev);
            Ok((initial_state(puzzle), out))
        }
        PlayAction::GiveUp => Ok((state, PlayOutcome::simple(ProgressStatus::GivenUp))),
        PlayAction::SubmitGuess { .. } | PlayAction::SelectLine { .. } => Err(
            PlayError::BadRequest("action not supported for no_touch".to_string()),
        ),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rejects_collinear_edge_and_consecutive_neighbors() {
        let nodes = vec![
            NoTouchNode {
                id: 0,
                x: 0,
                y: 0,
                given: Some(1),
            },
            NoTouchNode {
                id: 1,
                x: 2,
                y: 0,
                given: None,
            },
            NoTouchNode {
                id: 2,
                x: 4,
                y: 0,
                given: Some(9),
            },
            NoTouchNode {
                id: 3,
                x: 0,
                y: 2,
                given: None,
            },
            NoTouchNode {
                id: 4,
                x: 2,
                y: 2,
                given: None,
            },
            NoTouchNode {
                id: 5,
                x: 4,
                y: 2,
                given: None,
            },
            NoTouchNode {
                id: 6,
                x: 0,
                y: 4,
                given: None,
            },
            NoTouchNode {
                id: 7,
                x: 2,
                y: 4,
                given: None,
            },
            NoTouchNode {
                id: 8,
                x: 4,
                y: 4,
                given: None,
            },
        ];
        // Edge [0, 2] passes strictly through node 1 at (2, 0).
        let bad_collinear = NoTouchPuzzle {
            nodes,
            edges: vec![
                [0, 2],
                [0, 3],
                [1, 4],
                [2, 5],
                [3, 4],
                [4, 5],
                [3, 6],
                [4, 7],
                [5, 8],
            ],
        };
        let sol = NoTouchSolution {
            values: vec![1, 5, 9, 4, 8, 2, 7, 3, 6],
        };
        let errs = verify(&bad_collinear, &sol);
        assert!(errs.iter().any(|e| e.code == "collinear_edge"));
    }

    #[test]
    fn apply_action_preserves_givens_relocates_hint_and_resets() {
        let nodes: Vec<NoTouchNode> = (0..9)
            .map(|i| NoTouchNode {
                id: i,
                x: (i % 3) as i32 * 3,
                y: (i / 3) as i32 * 3,
                given: if i == 0 { Some(1) } else { None },
            })
            .collect();
        let p = NoTouchPuzzle {
            nodes,
            edges: vec![
                [0, 1],
                [1, 2],
                [2, 3],
                [3, 4],
                [4, 5],
                [5, 6],
                [6, 7],
                [7, 8],
            ],
        };
        let s = NoTouchSolution {
            values: vec![1, 5, 9, 4, 8, 2, 7, 3, 6],
        };
        let st = initial_state(&p);

        let bad_given = apply_action(
            &p,
            &s,
            st.clone(),
            PlayAction::SaveState {
                state_data: serde_json::json!({ "values": [2, null, null, null, null, null, null, null, null] }),
            },
        );
        assert!(matches!(bad_given, Err(PlayError::BadRequest(_))));

        let dup = apply_action(
            &p,
            &s,
            st.clone(),
            PlayAction::SaveState {
                state_data: serde_json::json!({ "values": [1, 5, 5, null, null, null, null, null, null] }),
            },
        );
        assert!(matches!(dup, Err(PlayError::BadRequest(_))));

        let (st, _) = apply_action(
            &p,
            &s,
            st,
            PlayAction::SaveState {
                state_data: serde_json::json!({ "values": [1, null, 5, null, null, null, null, null, null] }),
            },
        )
        .unwrap();
        let (st, chk) = apply_action(&p, &s, st, PlayAction::Check).unwrap();
        assert_eq!(chk.wrong_cells, Some(vec!["2".to_string()]));

        let (st, hint) = apply_action(&p, &s, st, PlayAction::Hint).unwrap();
        assert_eq!(hint.hints_delta, 1);
        assert_eq!(st.values[1], Some(5));
        assert_eq!(st.values[2], None);

        let (reset_st, reset_out) = apply_action(&p, &s, st, PlayAction::Reset).unwrap();
        assert!(reset_out.previous_state_data.is_some());
        assert_eq!(reset_st.values[1], None);

        let (_, win) = apply_action(
            &p,
            &s,
            reset_st,
            PlayAction::SaveState {
                state_data: serde_json::json!({ "values": [1, 5, 9, 4, 8, 2, 7, 3, 6] }),
            },
        )
        .unwrap();
        assert_eq!(win.status, ProgressStatus::Solved);

        // Candidate notes may repeat across multiple nodes (and even mention already-placed digits)
        // without triggering value-uniqueness errors; Hint clears target node notes; invalid keys fail.
        let (st_notes, _) = apply_action(
            &p,
            &s,
            initial_state(&p),
            PlayAction::SaveState {
                state_data: serde_json::json!({
                    "values": [1, null, 5, null, null, null, null, null, null],
                    "notes": {
                        "0": [2],
                        "1": [9, 5],
                        "2": [9],
                        "3": [5, 4]
                    }
                }),
            },
        )
        .unwrap();
        assert!(!st_notes.notes.contains_key("0"));
        assert!(!st_notes.notes.contains_key("2"));
        assert_eq!(st_notes.notes.get("1"), Some(&vec![5, 9]));
        assert_eq!(st_notes.notes.get("3"), Some(&vec![4, 5]));

        let (st_notes, _) = apply_action(&p, &s, st_notes, PlayAction::Hint).unwrap();
        assert_eq!(st_notes.values[1], Some(5));
        assert_eq!(st_notes.values[2], None);
        assert!(!st_notes.notes.contains_key("1"));
        assert_eq!(st_notes.notes.get("3"), Some(&vec![4, 5]));

        let bad_node_key = apply_action(
            &p,
            &s,
            st_notes,
            PlayAction::SaveState {
                state_data: serde_json::json!({
                    "values": [1, null, null, null, null, null, null, null, null],
                    "notes": { "01": [2] }
                }),
            },
        );
        assert!(matches!(bad_node_key, Err(PlayError::BadRequest(_))));
    }
}
