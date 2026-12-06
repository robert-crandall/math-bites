//! Mini Sudoku (4x4 with 2x2 boxes, or 6x6 with 2x3 boxes).

use std::collections::BTreeMap;

use schemars::JsonSchema;
use serde::{Deserialize, Serialize};
use utoipa::ToSchema;

use crate::puzzles::{
    BudgetExceeded, PlayAction, PlayError, PlayOutcome, ProgressStatus, SolverBudget, VerifyError,
    parse_grid_key, sanitize_notes,
};

#[derive(Debug, Clone, Serialize, Deserialize, ToSchema, JsonSchema, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct MiniSudokuPuzzle {
    /// Grid dimension: 4 (2x2 boxes) or 6 (2x3 boxes).
    pub size: usize,
    /// `size x size` grid of optional given digits (`1..=size`, `null` for blanks).
    pub givens: Vec<Vec<Option<u8>>>,
}

#[derive(Debug, Clone, Serialize, Deserialize, ToSchema, JsonSchema, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct MiniSudokuSolution {
    pub grid: Vec<Vec<u8>>,
}

#[derive(Debug, Clone, Serialize, Deserialize, ToSchema, JsonSchema, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct MiniSudokuState {
    pub grid: Vec<Vec<Option<u8>>>,
    /// Optional sparse map of `"r,c"` cell keys to sorted unique candidate note digits (`1..=size`).
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub notes: BTreeMap<String, Vec<u8>>,
}

pub fn box_dims(size: usize) -> Option<(usize, usize)> {
    match size {
        4 => Some((2, 2)),
        6 => Some((2, 3)),
        _ => None,
    }
}

pub fn verify(puzzle: &MiniSudokuPuzzle, solution: &MiniSudokuSolution) -> Vec<VerifyError> {
    let mut errors = Vec::new();
    let Some((box_r, box_c)) = box_dims(puzzle.size) else {
        errors.push(VerifyError::new(
            "/puzzleData/size",
            "invalid_size",
            format!("Mini Sudoku size must be 4 or 6, got {}", puzzle.size),
        ));
        return errors;
    };
    let n = puzzle.size;

    if puzzle.givens.len() != n || puzzle.givens.iter().any(|row| row.len() != n) {
        errors.push(VerifyError::new(
            "/puzzleData/givens",
            "invalid_dimensions",
            format!("givens must be a {n}x{n} grid"),
        ));
    }
    if solution.grid.len() != n || solution.grid.iter().any(|row| row.len() != n) {
        errors.push(VerifyError::new(
            "/solutionData/grid",
            "invalid_dimensions",
            format!("solution grid must be a {n}x{n} grid"),
        ));
    }
    if !errors.is_empty() {
        return errors;
    }

    let mut blank_count = 0usize;
    for r in 0..n {
        for c in 0..n {
            let sol_v = solution.grid[r][c];
            if !(1..=n as u8).contains(&sol_v) {
                errors.push(VerifyError::new(
                    format!("/solutionData/grid/{r}/{c}"),
                    "value_out_of_range",
                    format!("value {sol_v} at ({r},{c}) must be in 1..={n}"),
                ));
            }
            match puzzle.givens[r][c] {
                Some(g) => {
                    if !(1..=n as u8).contains(&g) {
                        errors.push(VerifyError::new(
                            format!("/puzzleData/givens/{r}/{c}"),
                            "value_out_of_range",
                            format!("given {g} at ({r},{c}) must be in 1..={n}"),
                        ));
                    } else if g != sol_v {
                        errors.push(VerifyError::new(
                            format!("/solutionData/grid/{r}/{c}"),
                            "given_mismatch",
                            format!("given {g} at ({r},{c}) does not match solution {sol_v}"),
                        ));
                    }
                }
                None => blank_count += 1,
            }
        }
    }
    if blank_count == 0 {
        errors.push(VerifyError::new(
            "/puzzleData/givens",
            "no_blanks",
            "puzzle must have at least one empty cell".to_string(),
        ));
    }

    // Validate rows, columns, and boxes in solution.
    let full_mask = ((1u32 << n) - 1) << 1;
    for r in 0..n {
        let mut mask = 0u32;
        for c in 0..n {
            let v = solution.grid[r][c];
            if (1..=n as u8).contains(&v) {
                mask |= 1u32 << v;
            }
        }
        if mask != full_mask {
            errors.push(VerifyError::new(
                format!("/solutionData/grid/{r}"),
                "row_invalid",
                format!("row {r} must contain each digit 1..={n} exactly once"),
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
                format!("column {c} must contain each digit 1..={n} exactly once"),
            ));
        }
    }
    for br in (0..n).step_by(box_r) {
        for bc in (0..n).step_by(box_c) {
            let mut mask = 0u32;
            for r in br..br + box_r {
                for c in bc..bc + box_c {
                    let v = solution.grid[r][c];
                    if (1..=n as u8).contains(&v) {
                        mask |= 1u32 << v;
                    }
                }
            }
            if mask != full_mask {
                errors.push(VerifyError::new(
                    "/solutionData/grid",
                    "box_invalid",
                    format!("box starting at ({br},{bc}) must contain each digit 1..={n} once"),
                ));
            }
        }
    }

    if !errors.is_empty() {
        return errors;
    }

    // Verify uniqueness with bounded solver.
    let mut board = vec![0u8; n * n];
    let mut row_mask = vec![0u32; n];
    let mut col_mask = vec![0u32; n];
    let mut box_mask = vec![0u32; n];
    let boxes_per_row = n / box_c;
    for r in 0..n {
        for c in 0..n {
            if let Some(v) = puzzle.givens[r][c] {
                let b = (r / box_r) * boxes_per_row + (c / box_c);
                let bit = 1u32 << v;
                board[r * n + c] = v;
                row_mask[r] |= bit;
                col_mask[c] |= bit;
                box_mask[b] |= bit;
            }
        }
    }

    let mut solutions: Vec<Vec<u8>> = Vec::new();
    let mut budget = SolverBudget::new(100_000);
    let res = solve_sudoku(
        n,
        box_r,
        box_c,
        &mut board,
        &mut row_mask,
        &mut col_mask,
        &mut box_mask,
        &mut solutions,
        &mut budget,
    );
    if res.is_err() {
        errors.push(VerifyError::new(
            "/puzzleData/givens",
            "solver_budget_exceeded",
            "puzzle has too few clues; uniqueness solver exceeded node budget".to_string(),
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
                "puzzle has multiple solutions (add a clue; e.g. {})",
                diffs.join(", ")
            )
        } else {
            "puzzle has no valid solution".to_string()
        };
        errors.push(VerifyError::new(
            "/puzzleData/givens",
            "non_unique_solution",
            detail,
        ));
    }

    errors
}

#[allow(clippy::too_many_arguments)]
fn solve_sudoku(
    n: usize,
    box_r: usize,
    box_c: usize,
    board: &mut [u8],
    row_mask: &mut [u32],
    col_mask: &mut [u32],
    box_mask: &mut [u32],
    solutions: &mut Vec<Vec<u8>>,
    budget: &mut SolverBudget,
) -> Result<(), BudgetExceeded> {
    if solutions.len() >= 2 {
        return Ok(());
    }
    budget.tick()?;

    let full_mask = ((1u32 << n) - 1) << 1;
    let boxes_per_row = n / box_c;
    // Choose unassigned cell with fewest legal digits (MRV).
    let mut best_cell: Option<(usize, u32)> = None;
    let mut best_count = u32::MAX;
    for (idx, &val) in board.iter().enumerate().take(n * n) {
        if val != 0 {
            continue;
        }
        let r = idx / n;
        let c = idx % n;
        let b = (r / box_r) * boxes_per_row + (c / box_c);
        let avail = full_mask & !(row_mask[r] | col_mask[c] | box_mask[b]);
        let cnt = avail.count_ones();
        if cnt == 0 {
            return Ok(());
        }
        if cnt < best_count {
            best_count = cnt;
            best_cell = Some((idx, avail));
            if cnt == 1 {
                break;
            }
        }
    }

    let Some((idx, mut avail)) = best_cell else {
        solutions.push(board.to_vec());
        return Ok(());
    };

    let r = idx / n;
    let c = idx % n;
    let b = (r / box_r) * boxes_per_row + (c / box_c);
    while avail != 0 {
        let v = avail.trailing_zeros() as u8;
        let bit = 1u32 << v;
        avail &= !bit;

        board[idx] = v;
        row_mask[r] |= bit;
        col_mask[c] |= bit;
        box_mask[b] |= bit;

        solve_sudoku(
            n, box_r, box_c, board, row_mask, col_mask, box_mask, solutions, budget,
        )?;

        board[idx] = 0;
        row_mask[r] &= !bit;
        col_mask[c] &= !bit;
        box_mask[b] &= !bit;

        if solutions.len() >= 2 {
            return Ok(());
        }
    }
    Ok(())
}

pub fn initial_state(puzzle: &MiniSudokuPuzzle) -> MiniSudokuState {
    MiniSudokuState {
        grid: puzzle.givens.clone(),
        notes: BTreeMap::new(),
    }
}

pub fn apply_action(
    puzzle: &MiniSudokuPuzzle,
    solution: &MiniSudokuSolution,
    mut state: MiniSudokuState,
    action: PlayAction,
) -> Result<(MiniSudokuState, PlayOutcome), PlayError> {
    let n = puzzle.size;
    match action {
        PlayAction::SaveState { state_data } => {
            let mut next: MiniSudokuState = serde_json::from_value(state_data)
                .map_err(|e| PlayError::BadRequest(format!("invalid mini_sudoku state: {e}")))?;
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
                    if let Some(g) = puzzle.givens[r][c]
                        && next.grid[r][c] != Some(g)
                    {
                        return Err(PlayError::BadRequest(format!(
                            "cannot overwrite given cell ({r},{c})"
                        )));
                    }
                }
            }
            next.notes = sanitize_notes(next.notes, n as u8, |key| {
                let (r, c) = parse_grid_key(key, n)?;
                Some(next.grid[r][c].is_none())
            })?;
            let solved =
                (0..n).all(|r| (0..n).all(|c| next.grid[r][c] == Some(solution.grid[r][c])));
            let status = if solved {
                ProgressStatus::Solved
            } else {
                ProgressStatus::InProgress
            };
            Ok((next, PlayOutcome::simple(status)))
        }
        PlayAction::Check => {
            let mut wrong = Vec::new();
            for r in 0..n {
                for c in 0..n {
                    if puzzle.givens[r][c].is_none()
                        && let Some(v) = state.grid[r][c]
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
                .find(|&(r, c)| {
                    puzzle.givens[r][c].is_none() && state.grid[r][c] != Some(solution.grid[r][c])
                })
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
            PlayError::BadRequest("action not supported for mini_sudoku".to_string()),
        ),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn verifies_unique_4x4_and_rejects_ambiguous() {
        let sol = MiniSudokuSolution {
            grid: vec![
                vec![1, 2, 3, 4],
                vec![3, 4, 1, 2],
                vec![2, 1, 4, 3],
                vec![4, 3, 2, 1],
            ],
        };
        let unique = MiniSudokuPuzzle {
            size: 4,
            givens: vec![
                vec![Some(1), None, None, Some(4)],
                vec![None, Some(4), Some(1), None],
                vec![None, Some(1), None, Some(3)],
                vec![Some(4), None, Some(2), None],
            ],
        };
        assert!(verify(&unique, &sol).is_empty());

        // Dropping most givens yields multiple solutions with a diff message.
        let ambig = MiniSudokuPuzzle {
            size: 4,
            givens: vec![
                vec![Some(1), None, None, None],
                vec![None, None, None, None],
                vec![None, None, None, None],
                vec![None, None, None, Some(1)],
            ],
        };
        let errs = verify(&ambig, &sol);
        assert!(errs.iter().any(|e| e.code == "non_unique_solution"));
    }

    #[test]
    fn notes_validate_persist_and_stay_out_of_check_hint_and_solve() {
        let sol = MiniSudokuSolution {
            grid: vec![
                vec![1, 2, 3, 4],
                vec![3, 4, 1, 2],
                vec![2, 1, 4, 3],
                vec![4, 3, 2, 1],
            ],
        };
        let puzzle = MiniSudokuPuzzle {
            size: 4,
            givens: vec![
                vec![Some(1), None, None, Some(4)],
                vec![None, Some(4), Some(1), None],
                vec![None, Some(1), None, Some(3)],
                vec![Some(4), None, Some(2), None],
            ],
        };

        // Legacy state JSON without `notes` deserializes cleanly, and empty notes omit `notes` on serialize.
        let legacy: MiniSudokuState = serde_json::from_value(serde_json::json!({
            "grid": [
                [1, null, null, 4],
                [null, 4, 1, null],
                [null, 1, null, 3],
                [4, null, 2, null]
            ]
        }))
        .unwrap();
        assert!(legacy.notes.is_empty());
        assert!(
            serde_json::to_value(&legacy)
                .unwrap()
                .get("notes")
                .is_none()
        );

        // Save notes (unsorted, plus notes on given & filled cells and an empty list): canonicalized & stripped.
        let (st, out) = apply_action(
            &puzzle,
            &sol,
            legacy,
            PlayAction::SaveState {
                state_data: serde_json::json!({
                    "grid": [
                        [1, null, 2, 4],
                        [null, 4, 1, null],
                        [null, 1, null, 3],
                        [4, null, 2, null]
                    ],
                    "notes": {
                        "0,0": [2],
                        "0,1": [3, 2],
                        "0,2": [3],
                        "1,0": [3, 2],
                        "1,3": []
                    }
                }),
            },
        )
        .unwrap();
        assert_eq!(out.status, ProgressStatus::InProgress);
        assert_eq!(st.notes.len(), 2);
        assert_eq!(st.notes.get("0,1"), Some(&vec![2, 3]));
        assert_eq!(st.notes.get("1,0"), Some(&vec![2, 3]));

        // Check inspects only placed grid values (0,2 is wrong; 0,1 has notes only and is not flagged).
        let (st, chk) = apply_action(&puzzle, &sol, st, PlayAction::Check).unwrap();
        assert_eq!(chk.wrong_cells, Some(vec!["0,2".to_string()]));
        assert_eq!(st.notes.get("0,1"), Some(&vec![2, 3]));

        // Hint fills (0,1) and clears its notes while keeping unrelated notes on (1,0).
        let (st, hint) = apply_action(&puzzle, &sol, st, PlayAction::Hint).unwrap();
        assert_eq!(hint.hints_delta, 1);
        assert_eq!(st.grid[0][1], Some(2));
        assert!(!st.notes.contains_key("0,1"));
        assert_eq!(st.notes.get("1,0"), Some(&vec![2, 3]));

        // Reset clears notes and captures them in previous_state_data for Undo.
        let (reset_st, reset_out) = apply_action(&puzzle, &sol, st, PlayAction::Reset).unwrap();
        assert!(reset_st.notes.is_empty());
        assert_eq!(
            reset_out.previous_state_data.unwrap()["notes"]["1,0"],
            serde_json::json!([2, 3])
        );

        // Invalid keys, out-of-range digits, duplicates, and unknown fields are rejected.
        for bad in [
            serde_json::json!({ "grid": puzzle.givens, "notes": { "00,1": [2] } }),
            serde_json::json!({ "grid": puzzle.givens, "notes": { "4,0": [2] } }),
            serde_json::json!({ "grid": puzzle.givens, "notes": { "0,1": [0] } }),
            serde_json::json!({ "grid": puzzle.givens, "notes": { "0,1": [5] } }),
            serde_json::json!({ "grid": puzzle.givens, "notes": { "0,1": [2, 2] } }),
            serde_json::json!({ "grid": puzzle.givens, "extraField": true }),
        ] {
            assert!(
                matches!(
                    apply_action(
                        &puzzle,
                        &sol,
                        reset_st.clone(),
                        PlayAction::SaveState { state_data: bad },
                    ),
                    Err(PlayError::BadRequest(_))
                ),
                "expected BadRequest for invalid notes payload"
            );
        }

        // Solving clears any remaining notes since all cells are filled.
        let (solved_st, win) = apply_action(
            &puzzle,
            &sol,
            reset_st,
            PlayAction::SaveState {
                state_data: serde_json::json!({
                    "grid": sol.grid,
                    "notes": { "0,1": [2] }
                }),
            },
        )
        .unwrap();
        assert_eq!(win.status, ProgressStatus::Solved);
        assert!(solved_st.notes.is_empty());
    }
}
