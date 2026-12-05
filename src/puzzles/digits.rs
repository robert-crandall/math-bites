//! Digits (NYTimes style): combine any subset of 6 numbers step by step with +, -, *, / to reach a target.

use schemars::JsonSchema;
use serde::{Deserialize, Serialize};
use utoipa::ToSchema;

use crate::puzzles::{PlayAction, PlayError, PlayOutcome, ProgressStatus, VerifyError};

pub const NUMBERS_COUNT: usize = 6;
pub const MAX_STEPS: usize = 5;
pub const MAX_START_NUMBER: i64 = 999;
pub const MAX_TARGET: i64 = 99_999;
/// Ceiling kept well inside both `i64` and JS `Number.MAX_SAFE_INTEGER`.
pub const MAX_INTERMEDIATE: i64 = 1_000_000_000_000;

#[derive(Debug, Clone, Copy, Serialize, Deserialize, ToSchema, JsonSchema, PartialEq, Eq)]
pub enum DigitsOp {
    #[serde(rename = "+")]
    Add,
    #[serde(rename = "-")]
    Sub,
    #[serde(rename = "*")]
    Mul,
    #[serde(rename = "/")]
    Div,
}

impl DigitsOp {
    pub fn is_commutative(self) -> bool {
        matches!(self, DigitsOp::Add | DigitsOp::Mul)
    }

    pub fn display_symbol(self) -> &'static str {
        match self {
            DigitsOp::Add => "+",
            DigitsOp::Sub => "−",
            DigitsOp::Mul => "×",
            DigitsOp::Div => "÷",
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, ToSchema, JsonSchema, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct DigitsStep {
    /// Tile ID of the left operand (`0..6` are starting numbers; step `i` produces tile `6 + i`).
    pub left: usize,
    /// Binary operator (`"+"`, `"-"`, `"*"`, `"/"`).
    pub op: DigitsOp,
    /// Tile ID of the right operand (must be distinct from `left` and currently live).
    pub right: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize, ToSchema, JsonSchema, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct DigitsPuzzle {
    /// Six positive starting integers (`1..=999`).
    pub numbers: Vec<i64>,
    /// Target positive integer (`1..=99_999`), not already present in `numbers`.
    pub target: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize, ToSchema, JsonSchema, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct DigitsSolution {
    /// Valid step sequence (`1..=5` steps) whose final step produces `target`.
    pub steps: Vec<DigitsStep>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, ToSchema, JsonSchema, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct DigitsState {
    /// Ordered merge steps performed so far (`0..=5` steps).
    #[serde(default)]
    pub steps: Vec<DigitsStep>,
}

#[derive(Debug, Clone)]
pub struct ReplayedStep {
    pub left_val: i64,
    pub op: DigitsOp,
    pub right_val: i64,
    pub result: i64,
}

#[derive(Debug, Clone)]
pub struct ReplayOutcome {
    pub tiles: Vec<Option<i64>>,
    pub replayed: Vec<ReplayedStep>,
    pub reached_target: bool,
}

pub fn eval_step(a: i64, op: DigitsOp, b: i64) -> Result<i64, String> {
    let result = match op {
        DigitsOp::Add => a
            .checked_add(b)
            .ok_or_else(|| "addition overflow".to_string())?,
        DigitsOp::Sub => {
            let diff = a
                .checked_sub(b)
                .ok_or_else(|| "subtraction overflow".to_string())?;
            if diff <= 0 {
                return Err(format!(
                    "subtraction {a} - {b} must produce a positive whole number"
                ));
            }
            diff
        }
        DigitsOp::Mul => a
            .checked_mul(b)
            .ok_or_else(|| "multiplication overflow".to_string())?,
        DigitsOp::Div => {
            if b <= 0 || a % b != 0 {
                return Err(format!("division {a} / {b} must be an exact whole number"));
            }
            a / b
        }
    };
    if result <= 0 {
        return Err("intermediate result must be a positive whole number".to_string());
    }
    if result > MAX_INTERMEDIATE {
        return Err(format!(
            "intermediate result {result} exceeds limit ({MAX_INTERMEDIATE})"
        ));
    }
    Ok(result)
}

pub fn replay_steps(
    puzzle: &DigitsPuzzle,
    steps: &[DigitsStep],
) -> Result<ReplayOutcome, (usize, String)> {
    if steps.len() > MAX_STEPS {
        return Err((
            MAX_STEPS,
            format!(
                "Digits allows at most {MAX_STEPS} steps, got {}",
                steps.len()
            ),
        ));
    }

    let mut tiles: Vec<Option<i64>> = puzzle.numbers.iter().copied().map(Some).collect();
    let mut replayed = Vec::with_capacity(steps.len());
    let mut reached_target = false;

    for (idx, step) in steps.iter().enumerate() {
        if reached_target {
            return Err((
                idx,
                "target was already reached on an earlier step; trailing steps are not allowed"
                    .to_string(),
            ));
        }
        if step.left == step.right {
            return Err((
                idx,
                format!("step cannot combine tile {} with itself", step.left),
            ));
        }
        let left_val = tiles
            .get(step.left)
            .copied()
            .flatten()
            .ok_or_else(|| (idx, format!("left tile {} is not available", step.left)))?;
        let right_val = tiles
            .get(step.right)
            .copied()
            .flatten()
            .ok_or_else(|| (idx, format!("right tile {} is not available", step.right)))?;

        let result = eval_step(left_val, step.op, right_val).map_err(|msg| (idx, msg))?;

        tiles[step.left] = None;
        tiles[step.right] = None;
        tiles.push(Some(result));

        if result == puzzle.target {
            reached_target = true;
        }
        replayed.push(ReplayedStep {
            left_val,
            op: step.op,
            right_val,
            result,
        });
    }

    Ok(ReplayOutcome {
        tiles,
        replayed,
        reached_target,
    })
}

pub fn verify(puzzle: &DigitsPuzzle, solution: &DigitsSolution) -> Vec<VerifyError> {
    let mut errors = Vec::new();

    if puzzle.numbers.len() != NUMBERS_COUNT {
        errors.push(VerifyError::new(
            "/puzzleData/numbers",
            "invalid_numbers_count",
            format!(
                "Digits requires exactly {NUMBERS_COUNT} starting numbers, got {}",
                puzzle.numbers.len()
            ),
        ));
    }
    for (idx, &n) in puzzle.numbers.iter().enumerate() {
        if !(1..=MAX_START_NUMBER).contains(&n) {
            errors.push(VerifyError::new(
                format!("/puzzleData/numbers/{idx}"),
                "number_out_of_range",
                format!("starting number must be in 1..={MAX_START_NUMBER}, got {n}"),
            ));
        }
    }
    if !(1..=MAX_TARGET).contains(&puzzle.target) {
        errors.push(VerifyError::new(
            "/puzzleData/target",
            "target_out_of_range",
            format!("target must be in 1..={MAX_TARGET}, got {}", puzzle.target),
        ));
    }
    if puzzle.numbers.contains(&puzzle.target) {
        errors.push(VerifyError::new(
            "/puzzleData/target",
            "trivial_target",
            format!(
                "target {} is already present in starting numbers",
                puzzle.target
            ),
        ));
    }

    if solution.steps.is_empty() || solution.steps.len() > MAX_STEPS {
        errors.push(VerifyError::new(
            "/solutionData/steps",
            "invalid_step_count",
            format!(
                "Digits solution must have 1..={MAX_STEPS} steps, got {}",
                solution.steps.len()
            ),
        ));
    }

    if !errors.is_empty() {
        return errors;
    }

    match replay_steps(puzzle, &solution.steps) {
        Ok(outcome) => {
            if !outcome.reached_target {
                errors.push(VerifyError::new(
                    "/solutionData/steps",
                    "target_not_reached",
                    format!("solution steps did not produce target {}", puzzle.target),
                ));
            }
        }
        Err((idx, msg)) => {
            errors.push(VerifyError::new(
                format!("/solutionData/steps/{idx}"),
                "invalid_step",
                msg,
            ));
        }
    }

    errors
}

pub fn initial_state(_puzzle: &DigitsPuzzle) -> DigitsState {
    DigitsState::default()
}

fn step_matches(a: &DigitsStep, b: &DigitsStep) -> bool {
    if a.op != b.op {
        return false;
    }
    (a.left == b.left && a.right == b.right)
        || (a.op.is_commutative() && a.left == b.right && a.right == b.left)
}

pub fn apply_action(
    puzzle: &DigitsPuzzle,
    solution: &DigitsSolution,
    mut state: DigitsState,
    action: PlayAction,
) -> Result<(DigitsState, PlayOutcome), PlayError> {
    match action {
        PlayAction::SaveState { state_data } => {
            let next: DigitsState = serde_json::from_value(state_data)
                .map_err(|e| PlayError::BadRequest(format!("invalid digits state: {e}")))?;
            let outcome =
                replay_steps(puzzle, &next.steps).map_err(|(_, msg)| PlayError::BadRequest(msg))?;
            let status = if outcome.reached_target {
                ProgressStatus::Solved
            } else {
                ProgressStatus::InProgress
            };
            Ok((next, PlayOutcome::simple(status)))
        }
        PlayAction::Hint => {
            let on_witness_path = state.steps.len() < solution.steps.len()
                && state
                    .steps
                    .iter()
                    .zip(&solution.steps)
                    .all(|(a, b)| step_matches(a, b));

            if on_witness_path {
                let next_step = solution.steps[state.steps.len()].clone();
                state.steps.push(next_step);
                let outcome = replay_steps(puzzle, &state.steps)
                    .map_err(|(_, msg)| PlayError::BadRequest(msg))?;
                let last = outcome
                    .replayed
                    .last()
                    .expect("non-empty steps produce replayed step");
                let status = if outcome.reached_target {
                    ProgressStatus::Solved
                } else {
                    ProgressStatus::InProgress
                };
                let mut out = PlayOutcome::simple(status);
                out.hints_delta = 1;
                out.hint_message = Some(format!(
                    "Combined {} {} {} = {}",
                    last.left_val,
                    last.op.display_symbol(),
                    last.right_val,
                    last.result
                ));
                return Ok((state, out));
            }

            let witness_replay = replay_steps(puzzle, &solution.steps)
                .map_err(|(_, msg)| PlayError::BadRequest(msg))?;
            let first = &witness_replay.replayed[0];
            let mut out = PlayOutcome::simple(ProgressStatus::InProgress);
            out.hints_delta = 1;
            out.hint_message = Some(format!(
                "Restart clue: try {} {} {} = {}",
                first.left_val,
                first.op.display_symbol(),
                first.right_val,
                first.result
            ));
            Ok((state, out))
        }
        PlayAction::Reset => {
            let prev = serde_json::to_value(&state)
                .map_err(|e| PlayError::BadRequest(format!("failed to snapshot state: {e}")))?;
            let mut out = PlayOutcome::simple(ProgressStatus::InProgress);
            out.previous_state_data = Some(prev);
            Ok((initial_state(puzzle), out))
        }
        PlayAction::GiveUp => Ok((state, PlayOutcome::simple(ProgressStatus::GivenUp))),
        PlayAction::Check | PlayAction::SubmitGuess { .. } | PlayAction::SelectLine { .. } => Err(
            PlayError::BadRequest("unsupported action for digits".to_string()),
        ),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn sample_puzzle() -> DigitsPuzzle {
        DigitsPuzzle {
            numbers: vec![2, 3, 5, 7, 11, 25],
            target: 230,
        }
    }

    fn sample_solution() -> DigitsSolution {
        // 25 * 11 = 275 (tile 6); 7 * 5 = 35 (tile 7); 275 - 35 = 240 (tile 8); ...
        // Simpler: 25 * 11 = 275 (6), 7 * 5 = 35 (7), 275 - 35 = 240 (8) -> wait 230:
        // (25 - 2) = 23 (tile 6); 7 + 3 = 10 (tile 7); 23 * 10 = 230 (tile 8).
        DigitsSolution {
            steps: vec![
                DigitsStep {
                    left: 5,
                    op: DigitsOp::Sub,
                    right: 0,
                },
                DigitsStep {
                    left: 3,
                    op: DigitsOp::Add,
                    right: 1,
                },
                DigitsStep {
                    left: 6,
                    op: DigitsOp::Mul,
                    right: 7,
                },
            ],
        }
    }

    #[test]
    fn verifies_valid_witness_and_solves_via_alternate_path() {
        let p = sample_puzzle();
        let s = sample_solution();
        assert!(verify(&p, &s).is_empty());

        // Alternate path: 25 * 7 = 175 (6); 11 * 5 = 55 (7); 175 + 55 = 230 (8).
        let alt = DigitsState {
            steps: vec![
                DigitsStep {
                    left: 5,
                    op: DigitsOp::Mul,
                    right: 3,
                },
                DigitsStep {
                    left: 4,
                    op: DigitsOp::Mul,
                    right: 2,
                },
                DigitsStep {
                    left: 6,
                    op: DigitsOp::Add,
                    right: 7,
                },
            ],
        };
        let (_, out) = apply_action(
            &p,
            &s,
            initial_state(&p),
            PlayAction::SaveState {
                state_data: serde_json::to_value(&alt).unwrap(),
            },
        )
        .unwrap();
        assert_eq!(out.status, ProgressStatus::Solved);
    }

    #[test]
    fn rejects_reused_tile_non_positive_inexact_div_and_trailing_steps() {
        let p = sample_puzzle();

        // Reuse tile 0
        let reused = DigitsSolution {
            steps: vec![
                DigitsStep {
                    left: 0,
                    op: DigitsOp::Add,
                    right: 1,
                },
                DigitsStep {
                    left: 0,
                    op: DigitsOp::Add,
                    right: 2,
                },
            ],
        };
        assert!(!verify(&p, &reused).is_empty());

        // Non-positive subtraction (2 - 5 = -3) and zero (2 - 2 = 0)
        let dup_p = DigitsPuzzle {
            numbers: vec![2, 2, 5, 7, 11, 25],
            target: 230,
        };
        assert!(
            replay_steps(
                &dup_p,
                &[DigitsStep {
                    left: 0,
                    op: DigitsOp::Sub,
                    right: 1
                }]
            )
            .is_err()
        );
        assert!(
            replay_steps(
                &p,
                &[DigitsStep {
                    left: 0,
                    op: DigitsOp::Sub,
                    right: 2
                }]
            )
            .is_err()
        );

        // Inexact division (7 / 2)
        assert!(
            replay_steps(
                &p,
                &[DigitsStep {
                    left: 3,
                    op: DigitsOp::Div,
                    right: 0
                }]
            )
            .is_err()
        );

        // Trailing step after hitting target
        let mut trailing = sample_solution();
        trailing.steps.push(DigitsStep {
            left: 2,
            op: DigitsOp::Add,
            right: 4,
        });
        assert!(!verify(&p, &trailing).is_empty());
        assert!(
            apply_action(
                &p,
                &sample_solution(),
                initial_state(&p),
                PlayAction::SaveState {
                    state_data: json!({ "steps": trailing.steps }),
                }
            )
            .is_err()
        );

        // Trivial target already in numbers
        let trivial_p = DigitsPuzzle {
            numbers: vec![2, 3, 5, 7, 11, 25],
            target: 25,
        };
        assert!(!verify(&trivial_p, &sample_solution()).is_empty());
    }

    #[test]
    fn duplicate_values_with_distinct_ids_work_and_hint_completes_on_last_step() {
        let p = DigitsPuzzle {
            numbers: vec![5, 5, 2, 3, 4, 10],
            target: 100,
        };
        let s = DigitsSolution {
            steps: vec![
                DigitsStep {
                    left: 0,
                    op: DigitsOp::Add,
                    right: 1,
                }, // 5 + 5 = 10 (tile 6)
                DigitsStep {
                    left: 6,
                    op: DigitsOp::Mul,
                    right: 5,
                }, // 10 * 10 = 100 (tile 7)
            ],
        };
        assert!(verify(&p, &s).is_empty());

        // Player enters step 0 with commutative order swapped (1 + 0); hint appends winning step 1.
        let st = DigitsState {
            steps: vec![DigitsStep {
                left: 1,
                op: DigitsOp::Add,
                right: 0,
            }],
        };
        let (next, out) = apply_action(&p, &s, st, PlayAction::Hint).unwrap();
        assert_eq!(out.status, ProgressStatus::Solved);
        assert_eq!(out.hints_delta, 1);
        assert_eq!(next.steps.len(), 2);

        // Off-path hint returns restart clue without clobbering state.
        let off = DigitsState {
            steps: vec![DigitsStep {
                left: 2,
                op: DigitsOp::Add,
                right: 3,
            }],
        };
        let (after_off, off_out) = apply_action(&p, &s, off.clone(), PlayAction::Hint).unwrap();
        assert_eq!(after_off, off);
        assert_eq!(off_out.status, ProgressStatus::InProgress);
        assert!(
            off_out
                .hint_message
                .as_deref()
                .unwrap()
                .contains("Restart clue")
        );
    }
}
