//! Equation Search (Math Word Search): find hidden valid equations in an 8-directional grid.

use std::collections::BTreeSet;

use schemars::JsonSchema;
use serde::{Deserialize, Serialize};
use utoipa::ToSchema;

use crate::puzzles::expr::evaluate_equation_str;
use crate::puzzles::{PlayAction, PlayError, PlayOutcome, ProgressStatus, VerifyError};

#[derive(Debug, Clone, Serialize, Deserialize, ToSchema, JsonSchema, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct EquationPlacement {
    pub text: String,
    pub start: [usize; 2],
    pub end: [usize; 2],
}

#[derive(Debug, Clone, Serialize, Deserialize, ToSchema, JsonSchema, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct EquationSearchPuzzle {
    /// Grid height (`5..=8`).
    pub rows: usize,
    /// Grid width (`5..=8`).
    pub cols: usize,
    /// `rows x cols` grid of single ASCII tokens (`0`-`9`, `+`, `-`, `*`, `/`, `=`).
    pub grid: Vec<Vec<String>>,
    /// Target equation right-hand-side answers to find (2..=8).
    pub targets: Vec<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize, ToSchema, JsonSchema, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct EquationSearchSolution {
    /// Canonical witness placements (one per target RHS value).
    pub equations: Vec<EquationPlacement>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, ToSchema, JsonSchema, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct EquationSearchState {
    #[serde(default)]
    pub found: Vec<EquationPlacement>,
    #[serde(default)]
    pub hinted_starts: Vec<[usize; 2]>,
}

fn canonical_path(a: [usize; 2], b: [usize; 2]) -> ([usize; 2], [usize; 2]) {
    if a <= b { (a, b) } else { (b, a) }
}

fn extract_line(
    grid: &[Vec<String>],
    rows: usize,
    cols: usize,
    start: [usize; 2],
    end: [usize; 2],
) -> Result<String, String> {
    let [r0, c0] = start;
    let [r1, c1] = end;
    if r0 >= rows || c0 >= cols || r1 >= rows || c1 >= cols {
        return Err("selection coordinates out of bounds".to_string());
    }
    let dr = r1 as isize - r0 as isize;
    let dc = c1 as isize - c0 as isize;
    let steps = dr.abs().max(dc.abs());
    if steps < 4 {
        return Err("selection must span at least 5 cells".to_string());
    }
    if dr != 0 && dc != 0 && dr.abs() != dc.abs() {
        return Err(
            "selection must be a straight horizontal, vertical, or diagonal line".to_string(),
        );
    }
    let step_r = dr.signum();
    let step_c = dc.signum();
    let mut out = String::with_capacity((steps + 1) as usize);
    for i in 0..=steps {
        let r = (r0 as isize + step_r * i) as usize;
        let c = (c0 as isize + step_c * i) as usize;
        out.push_str(&grid[r][c]);
    }
    Ok(out)
}

pub fn verify(
    puzzle: &EquationSearchPuzzle,
    solution: &EquationSearchSolution,
) -> Vec<VerifyError> {
    let mut errors = Vec::new();
    let rows = puzzle.rows;
    let cols = puzzle.cols;
    if !(5..=8).contains(&rows) || !(5..=8).contains(&cols) {
        errors.push(VerifyError::new(
            "/puzzleData",
            "invalid_dimensions",
            format!("Equation Search grid must be 5..=8 on each side, got {rows}x{cols}"),
        ));
        return errors;
    }
    if puzzle.grid.len() != rows || puzzle.grid.iter().any(|r| r.len() != cols) {
        errors.push(VerifyError::new(
            "/puzzleData/grid",
            "invalid_dimensions",
            format!("grid must be {rows}x{cols}"),
        ));
        return errors;
    }
    if !(2..=8).contains(&puzzle.targets.len()) {
        errors.push(VerifyError::new(
            "/puzzleData/targets",
            "invalid_targets_count",
            format!(
                "Equation Search must have 2..=8 targets, got {}",
                puzzle.targets.len()
            ),
        ));
    }

    for r in 0..rows {
        for c in 0..cols {
            let cell = &puzzle.grid[r][c];
            let valid = cell.len() == 1
                && cell
                    .bytes()
                    .all(|b| b.is_ascii_digit() || matches!(b, b'+' | b'-' | b'*' | b'/' | b'='));
            if !valid {
                errors.push(VerifyError::new(
                    format!("/puzzleData/grid/{r}/{c}"),
                    "invalid_cell",
                    format!(
                        "cell ({r},{c}) must be a single ASCII digit or operator, got '{cell}'"
                    ),
                ));
            }
        }
    }

    if solution.equations.len() != puzzle.targets.len() {
        errors.push(VerifyError::new(
            "/solutionData/equations",
            "equations_count_mismatch",
            format!(
                "solution has {} equations, expected {} to match targets",
                solution.equations.len(),
                puzzle.targets.len()
            ),
        ));
    }

    if !errors.is_empty() {
        return errors;
    }

    let mut seen_paths = BTreeSet::new();
    let mut witness_rhs = Vec::with_capacity(solution.equations.len());
    for (i, eq) in solution.equations.iter().enumerate() {
        match extract_line(&puzzle.grid, rows, cols, eq.start, eq.end) {
            Err(msg) => {
                errors.push(VerifyError::new(
                    format!("/solutionData/equations/{i}"),
                    "invalid_placement",
                    msg,
                ));
            }
            Ok(extracted) => {
                if extracted != eq.text {
                    errors.push(VerifyError::new(
                        format!("/solutionData/equations/{i}/text"),
                        "grid_text_mismatch",
                        format!(
                            "grid spells '{extracted}' along {:?}->{:?}, not '{}'",
                            eq.start, eq.end, eq.text
                        ),
                    ));
                }
                match evaluate_equation_str(&extracted) {
                    Ok(rhs) => witness_rhs.push(rhs),
                    Err(msg) => {
                        errors.push(VerifyError::new(
                            format!("/solutionData/equations/{i}/text"),
                            "invalid_equation",
                            msg,
                        ));
                    }
                }
                if !seen_paths.insert(canonical_path(eq.start, eq.end)) {
                    errors.push(VerifyError::new(
                        format!("/solutionData/equations/{i}"),
                        "duplicate_path",
                        format!("duplicate placement path {:?}->{:?}", eq.start, eq.end),
                    ));
                }
            }
        }
    }

    if errors.is_empty() {
        let mut sorted_targets = puzzle.targets.clone();
        sorted_targets.sort();
        witness_rhs.sort();
        if sorted_targets != witness_rhs {
            errors.push(VerifyError::new(
                "/puzzleData/targets",
                "targets_mismatch",
                format!(
                    "targets {:?} do not match witness equation results {:?}",
                    sorted_targets, witness_rhs
                ),
            ));
        }
    }

    errors
}

pub fn initial_state(_puzzle: &EquationSearchPuzzle) -> EquationSearchState {
    EquationSearchState::default()
}

pub fn apply_action(
    puzzle: &EquationSearchPuzzle,
    solution: &EquationSearchSolution,
    mut state: EquationSearchState,
    action: PlayAction,
) -> Result<(EquationSearchState, PlayOutcome), PlayError> {
    match action {
        PlayAction::SelectLine { start, end } => {
            let fwd = extract_line(&puzzle.grid, puzzle.rows, puzzle.cols, start, end)
                .map_err(PlayError::BadRequest)?;
            let path = canonical_path(start, end);
            if state
                .found
                .iter()
                .any(|f| canonical_path(f.start, f.end) == path)
            {
                return Err(PlayError::BadRequest(
                    "you already found that equation".to_string(),
                ));
            }

            // Compute remaining target RHS multiset.
            let mut remaining = puzzle.targets.clone();
            for f in &state.found {
                if let Ok(r) = evaluate_equation_str(&f.text)
                    && let Some(pos) = remaining.iter().position(|&t| t == r)
                {
                    remaining.remove(pos);
                }
            }

            // Try start -> end first; if not a valid remaining target, try end -> start.
            let rev: String = fwd.chars().rev().collect();
            let chosen = if let Ok(r) = evaluate_equation_str(&fwd) {
                if remaining.contains(&r) {
                    Some((fwd.clone(), start, end))
                } else {
                    match evaluate_equation_str(&rev) {
                        Ok(r2) if remaining.contains(&r2) => Some((rev, end, start)),
                        _ => {
                            return Err(PlayError::BadRequest(format!(
                                "'{fwd}' is valid (= {r}), but {r} is not a remaining target"
                            )));
                        }
                    }
                }
            } else if let Ok(r2) = evaluate_equation_str(&rev) {
                if remaining.contains(&r2) {
                    Some((rev, end, start))
                } else {
                    return Err(PlayError::BadRequest(format!(
                        "'{rev}' is valid (= {r2}), but {r2} is not a remaining target"
                    )));
                }
            } else {
                None
            };

            let Some((text, s, e)) = chosen else {
                return Err(PlayError::BadRequest(format!(
                    "'{fwd}' is not a valid equation"
                )));
            };

            state.found.push(EquationPlacement {
                text,
                start: s,
                end: e,
            });
            let solved = state.found.len() >= puzzle.targets.len();
            Ok((
                state,
                PlayOutcome::simple(if solved {
                    ProgressStatus::Solved
                } else {
                    ProgressStatus::InProgress
                }),
            ))
        }
        PlayAction::Hint => {
            let found_paths: BTreeSet<([usize; 2], [usize; 2])> = state
                .found
                .iter()
                .map(|f| canonical_path(f.start, f.end))
                .collect();
            let mut remaining = puzzle.targets.clone();
            for f in &state.found {
                if let Ok(r) = evaluate_equation_str(&f.text)
                    && let Some(pos) = remaining.iter().position(|&t| t == r)
                {
                    remaining.remove(pos);
                }
            }
            let is_remaining = |w: &&EquationPlacement| {
                !found_paths.contains(&canonical_path(w.start, w.end))
                    && evaluate_equation_str(&w.text).is_ok_and(|rhs| remaining.contains(&rhs))
            };
            let candidate = solution
                .equations
                .iter()
                .find(|w| is_remaining(w) && !state.hinted_starts.contains(&w.start))
                .or_else(|| solution.equations.iter().find(is_remaining))
                .ok_or_else(|| {
                    PlayError::BadRequest("all equations have already been found".to_string())
                })?;

            if !state.hinted_starts.contains(&candidate.start) {
                state.hinted_starts.push(candidate.start);
            }
            let rhs = evaluate_equation_str(&candidate.text).unwrap_or(0);
            let mut out = PlayOutcome::simple(ProgressStatus::InProgress);
            out.hints_delta = 1;
            out.hint_message = Some(format!(
                "Look for '= {rhs}' starting at row {}, col {}",
                candidate.start[0] + 1,
                candidate.start[1] + 1
            ));
            Ok((state, out))
        }
        PlayAction::GiveUp => Ok((state, PlayOutcome::simple(ProgressStatus::GivenUp))),
        PlayAction::SaveState { .. }
        | PlayAction::SubmitGuess { .. }
        | PlayAction::Check
        | PlayAction::Reset => Err(PlayError::BadRequest(
            "action not supported for equation_search".to_string(),
        )),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn verifies_and_accepts_reverse_drag_selection() {
        let grid: Vec<Vec<String>> = ["3+4=7", "*921-", "2568+", "=1034", "6+2=8"]
            .iter()
            .map(|row| row.chars().map(|c| c.to_string()).collect())
            .collect();
        let p = EquationSearchPuzzle {
            rows: 5,
            cols: 5,
            grid,
            targets: vec![7, 6, 8],
        };
        let s = EquationSearchSolution {
            equations: vec![
                EquationPlacement {
                    text: "3+4=7".into(),
                    start: [0, 0],
                    end: [0, 4],
                },
                EquationPlacement {
                    text: "3*2=6".into(),
                    start: [0, 0],
                    end: [4, 0],
                },
                EquationPlacement {
                    text: "6+2=8".into(),
                    start: [4, 0],
                    end: [4, 4],
                },
            ],
        };
        assert!(verify(&p, &s).is_empty(), "{:?}", verify(&p, &s));

        let st = initial_state(&p);
        // Selecting right-to-left on row 0 ("7=4+3") reverses to "3+4=7" and succeeds.
        let (st, out) = apply_action(
            &p,
            &s,
            st,
            PlayAction::SelectLine {
                start: [0, 4],
                end: [0, 0],
            },
        )
        .unwrap();
        assert_eq!(out.status, ProgressStatus::InProgress);
        assert_eq!(st.found[0].text, "3+4=7");

        // Hint skips exhausted target 7 and hints one of the remaining targets (6 or 8).
        let (st2, hint_out) = apply_action(&p, &s, st, PlayAction::Hint).unwrap();
        assert_eq!(hint_out.hints_delta, 1);
        let msg = hint_out.hint_message.unwrap();
        assert!(
            msg.contains("= 6") || msg.contains("= 8"),
            "unexpected hint: {msg}"
        );
        assert!(!st2.hinted_starts.is_empty());
    }
}
