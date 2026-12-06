//! KenKen / Calcudoku: N×N Latin square with 4-connected operation cages.

use std::collections::{BTreeMap, BTreeSet, VecDeque};

use schemars::JsonSchema;
use serde::{Deserialize, Serialize};
use utoipa::ToSchema;

use crate::puzzles::{
    BudgetExceeded, PlayAction, PlayError, PlayOutcome, ProgressStatus, SolverBudget, VerifyError,
    parse_grid_key, sanitize_notes,
};

#[derive(Debug, Clone, Serialize, Deserialize, ToSchema, JsonSchema, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct KenKenCage {
    pub target: i64,
    /// One of `"="`, `"+"`, `"-"`, `"*"`, `"/"`.
    pub op: String,
    /// List of `[row, col]` 0-based coordinates forming a 4-connected cage.
    pub cells: Vec<[usize; 2]>,
}

#[derive(Debug, Clone, Serialize, Deserialize, ToSchema, JsonSchema, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct KenKenPuzzle {
    /// Grid size (`3..=6`).
    pub size: usize,
    pub cages: Vec<KenKenCage>,
}

#[derive(Debug, Clone, Serialize, Deserialize, ToSchema, JsonSchema, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct KenKenSolution {
    pub grid: Vec<Vec<u8>>,
}

#[derive(Debug, Clone, Serialize, Deserialize, ToSchema, JsonSchema, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct KenKenState {
    pub grid: Vec<Vec<Option<u8>>>,
    /// Optional sparse map of `"r,c"` cell keys to sorted unique candidate note digits (`1..=size`).
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub notes: BTreeMap<String, Vec<u8>>,
}

fn is_four_connected(cells: &[[usize; 2]]) -> bool {
    if cells.is_empty() {
        return false;
    }
    let set: BTreeSet<[usize; 2]> = cells.iter().copied().collect();
    let mut visited = BTreeSet::new();
    let mut queue = VecDeque::new();
    visited.insert(cells[0]);
    queue.push_back(cells[0]);
    while let Some([r, c]) = queue.pop_front() {
        let neighbors = [
            r.checked_sub(1).map(|nr| [nr, c]),
            r.checked_add(1).map(|nr| [nr, c]),
            c.checked_sub(1).map(|nc| [r, nc]),
            c.checked_add(1).map(|nc| [r, nc]),
        ];
        for nb in neighbors.into_iter().flatten() {
            if set.contains(&nb) && visited.insert(nb) {
                queue.push_back(nb);
            }
        }
    }
    visited.len() == set.len()
}

fn cage_satisfied(op: &str, target: i64, vals: &[u8]) -> bool {
    match op {
        "=" => vals.len() == 1 && i64::from(vals[0]) == target,
        "+" => vals.iter().map(|&v| i64::from(v)).sum::<i64>() == target,
        "*" => {
            let mut prod = 1i64;
            for &v in vals {
                prod = match prod.checked_mul(i64::from(v)) {
                    Some(p) => p,
                    None => return false,
                };
            }
            prod == target
        }
        "-" => {
            if vals.len() != 2 {
                return false;
            }
            let a = i64::from(vals[0]);
            let b = i64::from(vals[1]);
            (a - b).abs() == target
        }
        "/" => {
            if vals.len() != 2 {
                return false;
            }
            let a = i64::from(vals[0]);
            let b = i64::from(vals[1]);
            if a == 0 || b == 0 {
                return false;
            }
            let (hi, lo) = if a >= b { (a, b) } else { (b, a) };
            hi % lo == 0 && hi / lo == target
        }
        _ => false,
    }
}

fn cage_partial_feasible(
    op: &str,
    target: i64,
    assigned: &[u8],
    remaining: usize,
    n: usize,
) -> bool {
    if remaining == 0 {
        return cage_satisfied(op, target, assigned);
    }
    let n_i64 = n as i64;
    match op {
        "=" => true,
        "+" => {
            let sum: i64 = assigned.iter().map(|&v| i64::from(v)).sum();
            let min_total = sum + remaining as i64;
            let max_total = sum + (remaining as i64) * n_i64;
            target >= min_total && target <= max_total
        }
        "*" => {
            let mut prod = 1i64;
            for &v in assigned {
                prod = match prod.checked_mul(i64::from(v)) {
                    Some(p) => p,
                    None => return false,
                };
            }
            if prod == 0 || target % prod != 0 {
                return false;
            }
            let need = target / prod;
            // Maximum achievable product with `remaining` digits each <= n.
            let mut max_p = 1i64;
            for _ in 0..remaining {
                max_p = max_p.saturating_mul(n_i64);
            }
            need >= 1 && need <= max_p
        }
        "-" => {
            if assigned.len() == 1 {
                let a = i64::from(assigned[0]);
                (a + target <= n_i64) || (a - target >= 1)
            } else {
                true
            }
        }
        "/" => {
            if assigned.len() == 1 {
                let a = i64::from(assigned[0]);
                (a * target <= n_i64) || (target > 0 && a % target == 0 && a / target >= 1)
            } else {
                true
            }
        }
        _ => false,
    }
}

pub fn verify(puzzle: &KenKenPuzzle, solution: &KenKenSolution) -> Vec<VerifyError> {
    let mut errors = Vec::new();
    let n = puzzle.size;
    if !(3..=6).contains(&n) {
        errors.push(VerifyError::new(
            "/puzzleData/size",
            "invalid_size",
            format!("KenKen size must be 3..=6, got {n}"),
        ));
        return errors;
    }
    if solution.grid.len() != n || solution.grid.iter().any(|r| r.len() != n) {
        errors.push(VerifyError::new(
            "/solutionData/grid",
            "invalid_dimensions",
            format!("solution grid must be {n}x{n}"),
        ));
        return errors;
    }

    let mut covered = vec![None; n * n];
    for (ci, cage) in puzzle.cages.iter().enumerate() {
        if cage.cells.is_empty() {
            errors.push(VerifyError::new(
                format!("/puzzleData/cages/{ci}/cells"),
                "empty_cage",
                format!("cage {ci} has no cells"),
            ));
            continue;
        }
        let mut local_seen = BTreeSet::new();
        for &[r, c] in &cage.cells {
            if r >= n || c >= n {
                errors.push(VerifyError::new(
                    format!("/puzzleData/cages/{ci}/cells"),
                    "cell_out_of_bounds",
                    format!("cage {ci} references out-of-bounds cell ({r},{c})"),
                ));
                continue;
            }
            if !local_seen.insert([r, c]) {
                errors.push(VerifyError::new(
                    format!("/puzzleData/cages/{ci}/cells"),
                    "duplicate_cage_cell",
                    format!("cage {ci} lists cell ({r},{c}) more than once"),
                ));
                continue;
            }
            let idx = r * n + c;
            if let Some(prev) = covered[idx] {
                errors.push(VerifyError::new(
                    format!("/puzzleData/cages/{ci}/cells"),
                    "overlapping_cages",
                    format!("cell ({r},{c}) appears in both cage {prev} and cage {ci}"),
                ));
            } else {
                covered[idx] = Some(ci);
            }
        }
        if !is_four_connected(&cage.cells) {
            errors.push(VerifyError::new(
                format!("/puzzleData/cages/{ci}/cells"),
                "disconnected_cage",
                format!("cage {ci} cells are not orthogonally connected"),
            ));
        }

        match cage.op.as_str() {
            "=" => {
                if cage.cells.len() != 1 || !(1..=n as i64).contains(&cage.target) {
                    errors.push(VerifyError::new(
                        format!("/puzzleData/cages/{ci}"),
                        "invalid_fixed_cage",
                        format!("cage {ci} with '=' must have 1 cell and target in 1..={n}"),
                    ));
                }
            }
            "-" => {
                if cage.cells.len() != 2 || !(1..n as i64).contains(&cage.target) {
                    errors.push(VerifyError::new(
                        format!("/puzzleData/cages/{ci}"),
                        "invalid_sub_cage",
                        format!(
                            "cage {ci} with '-' must have 2 cells and target in 1..{}",
                            n
                        ),
                    ));
                }
            }
            "/" => {
                if cage.cells.len() != 2 || !(2..=n as i64).contains(&cage.target) {
                    errors.push(VerifyError::new(
                        format!("/puzzleData/cages/{ci}"),
                        "invalid_div_cage",
                        format!("cage {ci} with '/' must have 2 cells and target in 2..={n}"),
                    ));
                }
            }
            "+" | "*" => {
                if !(2..=6).contains(&cage.cells.len()) || cage.target < 1 {
                    errors.push(VerifyError::new(
                        format!("/puzzleData/cages/{ci}"),
                        "invalid_arith_cage",
                        format!(
                            "cage {ci} with '{}' must have 2..=6 cells and positive target",
                            cage.op
                        ),
                    ));
                }
            }
            other => {
                errors.push(VerifyError::new(
                    format!("/puzzleData/cages/{ci}/op"),
                    "invalid_op",
                    format!("cage {ci} has invalid op '{other}' (use =, +, -, *, /)"),
                ));
            }
        }
    }

    let uncovered: Vec<String> = (0..n * n)
        .filter(|&i| covered[i].is_none())
        .map(|i| format!("({},{})", i / n, i % n))
        .collect();
    if !uncovered.is_empty() {
        errors.push(VerifyError::new(
            "/puzzleData/cages",
            "uncovered_cells",
            format!("cages do not cover cells: {}", uncovered.join(", ")),
        ));
    }

    // Validate Latin square solution.
    let full_mask = ((1u32 << n) - 1) << 1;
    for r in 0..n {
        let mut mask = 0u32;
        for c in 0..n {
            let v = solution.grid[r][c];
            if !(1..=n as u8).contains(&v) {
                errors.push(VerifyError::new(
                    format!("/solutionData/grid/{r}/{c}"),
                    "value_out_of_range",
                    format!("value {v} at ({r},{c}) must be in 1..={n}"),
                ));
            } else {
                mask |= 1u32 << v;
            }
        }
        if mask != full_mask {
            errors.push(VerifyError::new(
                format!("/solutionData/grid/{r}"),
                "row_invalid",
                format!("row {r} must contain each digit 1..={n} once"),
            ));
        }
    }
    for c in 0..n {
        let mut mask = 0u32;
        for r in 0..n {
            let v = solution.grid[r][c];
            if (1..=n as u8).contains(&v) {
                mask |= 1u32 << v;
            }
        }
        if mask != full_mask {
            errors.push(VerifyError::new(
                "/solutionData/grid",
                "col_invalid",
                format!("column {c} must contain each digit 1..={n} once"),
            ));
        }
    }

    if !errors.is_empty() {
        return errors;
    }

    // Check every cage target against solution.
    for (ci, cage) in puzzle.cages.iter().enumerate() {
        let vals: Vec<u8> = cage
            .cells
            .iter()
            .map(|&[r, c]| solution.grid[r][c])
            .collect();
        if !cage_satisfied(&cage.op, cage.target, &vals) {
            errors.push(VerifyError::new(
                format!("/puzzleData/cages/{ci}"),
                "cage_target_mismatch",
                format!(
                    "cage {ci} ({}{}) is not satisfied by solution values {:?}",
                    cage.target, cage.op, vals
                ),
            ));
        }
    }

    if !errors.is_empty() {
        return errors;
    }

    // Solve with Latin-square bitmasks + incremental cage pruning to ensure unique solution.
    let mut cell_to_cage = vec![0usize; n * n];
    for (ci, cage) in puzzle.cages.iter().enumerate() {
        for &[r, c] in &cage.cells {
            cell_to_cage[r * n + c] = ci;
        }
    }

    // Order cells by smallest cage first (fixed cells first, then 2-cell cages, etc.).
    let mut order: Vec<usize> = (0..n * n).collect();
    order.sort_by_key(|&idx| {
        let ci = cell_to_cage[idx];
        (puzzle.cages[ci].cells.len(), ci, idx)
    });

    let mut board = vec![0u8; n * n];
    let mut row_mask = vec![0u32; n];
    let mut col_mask = vec![0u32; n];
    let mut cage_vals: Vec<Vec<u8>> = puzzle.cages.iter().map(|_| Vec::new()).collect();
    let mut solutions: Vec<Vec<u8>> = Vec::new();
    let mut budget = SolverBudget::new(150_000);

    let res = solve_kenken(
        n,
        &puzzle.cages,
        &cell_to_cage,
        &order,
        0,
        &mut board,
        &mut row_mask,
        &mut col_mask,
        &mut cage_vals,
        &mut solutions,
        &mut budget,
    );

    if res.is_err() {
        errors.push(VerifyError::new(
            "/puzzleData/cages",
            "solver_budget_exceeded",
            "KenKen uniqueness solver exceeded node budget".to_string(),
        ));
    } else if solutions.len() != 1 {
        let detail = if solutions.len() >= 2 {
            let alt = solutions
                .iter()
                .find(|cand| (0..n).any(|r| (0..n).any(|c| cand[r * n + c] != solution.grid[r][c])))
                .unwrap_or(&solutions[0]);
            let diffs: Vec<String> = (0..n)
                .flat_map(|r| {
                    (0..n).filter_map(move |c| {
                        let a = solution.grid[r][c];
                        let b = alt[r * n + c];
                        (a != b).then(|| format!("r{r}c{c}: {a} vs {b}"))
                    })
                })
                .take(6)
                .collect();
            format!(
                "KenKen puzzle has multiple solutions (e.g. {})",
                diffs.join(", ")
            )
        } else {
            "KenKen puzzle has no valid solution".to_string()
        };
        errors.push(VerifyError::new(
            "/puzzleData/cages",
            "non_unique_solution",
            detail,
        ));
    }

    errors
}

#[allow(clippy::too_many_arguments)]
fn solve_kenken(
    n: usize,
    cages: &[KenKenCage],
    cell_to_cage: &[usize],
    order: &[usize],
    depth: usize,
    board: &mut [u8],
    row_mask: &mut [u32],
    col_mask: &mut [u32],
    cage_vals: &mut [Vec<u8>],
    solutions: &mut Vec<Vec<u8>>,
    budget: &mut SolverBudget,
) -> Result<(), BudgetExceeded> {
    if solutions.len() >= 2 {
        return Ok(());
    }
    budget.tick()?;

    if depth == order.len() {
        solutions.push(board.to_vec());
        return Ok(());
    }

    let idx = order[depth];
    let r = idx / n;
    let c = idx % n;
    let ci = cell_to_cage[idx];
    let cage = &cages[ci];
    let full_mask = ((1u32 << n) - 1) << 1;
    let mut avail = full_mask & !(row_mask[r] | col_mask[c]);
    let remaining_after = cage.cells.len() - cage_vals[ci].len() - 1;

    while avail != 0 {
        let v = avail.trailing_zeros() as u8;
        let bit = 1u32 << v;
        avail &= !bit;

        if cage.op == "=" && i64::from(v) != cage.target {
            continue;
        }

        cage_vals[ci].push(v);
        if cage_partial_feasible(&cage.op, cage.target, &cage_vals[ci], remaining_after, n) {
            board[idx] = v;
            row_mask[r] |= bit;
            col_mask[c] |= bit;

            solve_kenken(
                n,
                cages,
                cell_to_cage,
                order,
                depth + 1,
                board,
                row_mask,
                col_mask,
                cage_vals,
                solutions,
                budget,
            )?;

            board[idx] = 0;
            row_mask[r] &= !bit;
            col_mask[c] &= !bit;
        }
        cage_vals[ci].pop();

        if solutions.len() >= 2 {
            return Ok(());
        }
    }
    Ok(())
}

pub fn initial_state(puzzle: &KenKenPuzzle) -> KenKenState {
    let mut grid = vec![vec![None; puzzle.size]; puzzle.size];
    for cage in &puzzle.cages {
        if cage.op == "="
            && let Some(&[r, c]) = cage.cells.first()
            && r < puzzle.size
            && c < puzzle.size
        {
            grid[r][c] = Some(cage.target as u8);
        }
    }
    KenKenState {
        grid,
        notes: BTreeMap::new(),
    }
}

pub fn apply_action(
    puzzle: &KenKenPuzzle,
    solution: &KenKenSolution,
    mut state: KenKenState,
    action: PlayAction,
) -> Result<(KenKenState, PlayOutcome), PlayError> {
    let n = puzzle.size;
    match action {
        PlayAction::SaveState { state_data } => {
            let mut next: KenKenState = serde_json::from_value(state_data)
                .map_err(|e| PlayError::BadRequest(format!("invalid kenken state: {e}")))?;
            if next.grid.len() != n || next.grid.iter().any(|r| r.len() != n) {
                return Err(PlayError::BadRequest(format!("state grid must be {n}x{n}")));
            }
            for r in 0..n {
                for c in 0..n {
                    if let Some(v) = next.grid[r][c]
                        && !(1..=n as u8).contains(&v)
                    {
                        return Err(PlayError::BadRequest(format!(
                            "cell ({r},{c}) value {v} out of range 1..={n}"
                        )));
                    }
                }
            }
            for cage in &puzzle.cages {
                if cage.op == "="
                    && let Some(&[r, c]) = cage.cells.first()
                    && next.grid[r][c] != Some(cage.target as u8)
                {
                    return Err(PlayError::BadRequest(format!(
                        "cannot overwrite fixed cage cell ({r},{c})"
                    )));
                }
            }
            next.notes = sanitize_notes(next.notes, n as u8, |key| {
                let (r, c) = parse_grid_key(key, n)?;
                Some(next.grid[r][c].is_none())
            })?;
            let solved =
                (0..n).all(|r| (0..n).all(|c| next.grid[r][c] == Some(solution.grid[r][c])));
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
            for r in 0..n {
                for c in 0..n {
                    if let Some(v) = state.grid[r][c]
                        && v != solution.grid[r][c]
                    {
                        wrong.push(format!("{r},{c}"));
                    }
                }
            }
            let mut out = PlayOutcome::simple(ProgressStatus::InProgress);
            out.checks_delta = 1;
            out.wrong_cells = Some(wrong);
            Ok((state, out))
        }
        PlayAction::Hint => {
            let target = (0..n)
                .flat_map(|r| (0..n).map(move |c| (r, c)))
                .find(|&(r, c)| state.grid[r][c] != Some(solution.grid[r][c]))
                .ok_or_else(|| PlayError::BadRequest("board is already complete".to_string()))?;
            let (r, c) = target;
            state.grid[r][c] = Some(solution.grid[r][c]);
            state.notes.remove(&format!("{r},{c}"));
            let solved =
                (0..n).all(|rr| (0..n).all(|cc| state.grid[rr][cc] == Some(solution.grid[rr][cc])));
            let mut out = PlayOutcome::simple(if solved {
                ProgressStatus::Solved
            } else {
                ProgressStatus::InProgress
            });
            out.hints_delta = 1;
            out.hint_message = Some(format!(
                "Placed {} at row {}, col {}",
                solution.grid[r][c],
                r + 1,
                c + 1
            ));
            Ok((state, out))
        }
        PlayAction::Reset => {
            let prev = serde_json::to_value(&state).expect("serialize state");
            let fresh = initial_state(puzzle);
            let mut out = PlayOutcome::simple(ProgressStatus::InProgress);
            out.previous_state_data = Some(prev);
            Ok((fresh, out))
        }
        PlayAction::GiveUp => Ok((state, PlayOutcome::simple(ProgressStatus::GivenUp))),
        PlayAction::SubmitGuess { .. } | PlayAction::SelectLine { .. } => Err(
            PlayError::BadRequest("action not supported for kenken".to_string()),
        ),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn verifies_unique_3x3_kenken_and_rejects_disconnected_cage() {
        let p = KenKenPuzzle {
            size: 3,
            cages: vec![
                KenKenCage {
                    target: 3,
                    op: "+".into(),
                    cells: vec![[0, 0], [0, 1]],
                },
                KenKenCage {
                    target: 3,
                    op: "=".into(),
                    cells: vec![[0, 2]],
                },
                KenKenCage {
                    target: 6,
                    op: "*".into(),
                    cells: vec![[1, 0], [2, 0]],
                },
                KenKenCage {
                    target: 2,
                    op: "-".into(),
                    cells: vec![[1, 1], [1, 2]],
                },
                KenKenCage {
                    target: 3,
                    op: "+".into(),
                    cells: vec![[2, 1], [2, 2]],
                },
            ],
        };
        let s = KenKenSolution {
            grid: vec![vec![1, 2, 3], vec![2, 3, 1], vec![3, 1, 2]],
        };
        assert!(verify(&p, &s).is_empty());

        let mut bad = p.clone();
        bad.cages[0].cells = vec![[0, 0], [1, 1]];
        let errs = verify(&bad, &s);
        assert!(errs.iter().any(|e| e.code == "disconnected_cage"));

        // Exercise apply_action: fixed '=' cell cannot be overwritten; Check, Hint, Reset, and Solve work.
        let st = initial_state(&p);
        assert_eq!(st.grid[0][2], Some(3));
        let bad_fixed = apply_action(
            &p,
            &s,
            st.clone(),
            PlayAction::SaveState {
                state_data: serde_json::json!({ "grid": [[null, null, 1], [null, null, null], [null, null, null]] }),
            },
        );
        assert!(matches!(bad_fixed, Err(PlayError::BadRequest(_))));

        let (st, _) = apply_action(
            &p,
            &s,
            st,
            PlayAction::SaveState {
                state_data: serde_json::json!({ "grid": [[2, null, 3], [null, null, null], [null, null, null]] }),
            },
        )
        .unwrap();
        let (st, chk) = apply_action(&p, &s, st, PlayAction::Check).unwrap();
        assert_eq!(chk.wrong_cells, Some(vec!["0,0".to_string()]));

        let (st, hint) = apply_action(&p, &s, st, PlayAction::Hint).unwrap();
        assert_eq!(hint.hints_delta, 1);
        assert_eq!(st.grid[0][0], Some(1));

        let (reset_st, reset_out) = apply_action(&p, &s, st, PlayAction::Reset).unwrap();
        assert!(reset_out.previous_state_data.is_some());
        assert_eq!(reset_st.grid[0][0], None);
        assert_eq!(reset_st.grid[0][2], Some(3));

        let (_, win) = apply_action(
            &p,
            &s,
            reset_st,
            PlayAction::SaveState {
                state_data: serde_json::json!({ "grid": [[1, 2, 3], [2, 3, 1], [3, 1, 2]] }),
            },
        )
        .unwrap();
        assert_eq!(win.status, ProgressStatus::Solved);

        // Candidate notes: canonicalized, stripped on fixed '=' and filled cells, cleared by Hint,
        // ignored by Check, preserved in Reset snapshot, and rejected when invalid.
        let (st_notes, _) = apply_action(
            &p,
            &s,
            initial_state(&p),
            PlayAction::SaveState {
                state_data: serde_json::json!({
                    "grid": [[null, null, 3], [null, null, null], [null, null, null]],
                    "notes": { "0,0": [2, 1], "0,2": [1], "1,1": [3, 1] }
                }),
            },
        )
        .unwrap();
        assert_eq!(st_notes.notes.get("0,0"), Some(&vec![1, 2]));
        assert!(!st_notes.notes.contains_key("0,2"));
        assert_eq!(st_notes.notes.get("1,1"), Some(&vec![1, 3]));

        let (st_notes, chk) = apply_action(&p, &s, st_notes, PlayAction::Check).unwrap();
        assert_eq!(chk.wrong_cells, Some(vec![]));

        let (st_notes, _) = apply_action(&p, &s, st_notes, PlayAction::Hint).unwrap();
        assert_eq!(st_notes.grid[0][0], Some(1));
        assert!(!st_notes.notes.contains_key("0,0"));
        assert_eq!(st_notes.notes.get("1,1"), Some(&vec![1, 3]));

        let (reset_notes, reset_out) = apply_action(&p, &s, st_notes, PlayAction::Reset).unwrap();
        assert!(reset_notes.notes.is_empty());
        assert_eq!(
            reset_out.previous_state_data.unwrap()["notes"]["1,1"],
            serde_json::json!([1, 3])
        );

        let bad_note = apply_action(
            &p,
            &s,
            reset_notes,
            PlayAction::SaveState {
                state_data: serde_json::json!({
                    "grid": [[null, null, 3], [null, null, null], [null, null, null]],
                    "notes": { "0,0": [4] }
                }),
            },
        );
        assert!(matches!(bad_note, Err(PlayError::BadRequest(_))));
    }
}
