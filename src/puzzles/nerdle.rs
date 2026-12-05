//! Nerdle (equation Wordle): guess a hidden valid math equation with green/yellow/gray feedback.

use std::collections::BTreeMap;

use schemars::JsonSchema;
use serde::{Deserialize, Serialize};
use utoipa::ToSchema;

use crate::puzzles::expr::evaluate_equation_str;
use crate::puzzles::{PlayAction, PlayError, PlayOutcome, ProgressStatus, VerifyError};

#[derive(Debug, Clone, Serialize, Deserialize, ToSchema, JsonSchema, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct NerdlePuzzle {
    /// Character length of the target equation (6..=8).
    pub length: usize,
    /// Maximum number of guesses allowed (4..=8).
    pub max_guesses: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize, ToSchema, JsonSchema, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct NerdleSolution {
    /// Canonical ASCII equation of exact length `puzzle.length`, e.g. `"12+35=47"`.
    pub equation: String,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, ToSchema, JsonSchema, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum NerdleMark {
    Correct,
    Present,
    Absent,
}

#[derive(Debug, Clone, Serialize, Deserialize, ToSchema, JsonSchema, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct NerdleGuessRow {
    pub guess: String,
    pub marks: Vec<NerdleMark>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, ToSchema, JsonSchema, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct NerdleState {
    #[serde(default)]
    pub guesses: Vec<NerdleGuessRow>,
    #[serde(default)]
    pub revealed_hints: BTreeMap<usize, String>,
}

pub fn verify(puzzle: &NerdlePuzzle, solution: &NerdleSolution) -> Vec<VerifyError> {
    let mut errors = Vec::new();
    if !(6..=8).contains(&puzzle.length) {
        errors.push(VerifyError::new(
            "/puzzleData/length",
            "invalid_length",
            format!("length must be between 6 and 8, got {}", puzzle.length),
        ));
    }
    if !(4..=8).contains(&puzzle.max_guesses) {
        errors.push(VerifyError::new(
            "/puzzleData/maxGuesses",
            "invalid_max_guesses",
            format!(
                "maxGuesses must be between 4 and 8, got {}",
                puzzle.max_guesses
            ),
        ));
    }
    if solution.equation.len() != puzzle.length {
        errors.push(VerifyError::new(
            "/solutionData/equation",
            "equation_length_mismatch",
            format!(
                "equation '{}' has length {}, expected {}",
                solution.equation,
                solution.equation.len(),
                puzzle.length
            ),
        ));
    }
    if let Err(msg) = evaluate_equation_str(&solution.equation) {
        errors.push(VerifyError::new(
            "/solutionData/equation",
            "invalid_equation",
            msg,
        ));
    }
    errors
}

pub fn initial_state(_puzzle: &NerdlePuzzle) -> NerdleState {
    NerdleState::default()
}

/// Two-pass green-then-yellow scoring so duplicate characters are counted accurately.
pub fn score_guess(guess: &str, target: &str) -> Vec<NerdleMark> {
    let g = guess.as_bytes();
    let t = target.as_bytes();
    let mut marks = vec![NerdleMark::Absent; g.len()];
    let mut remaining: BTreeMap<u8, usize> = BTreeMap::new();

    for i in 0..g.len() {
        if i < t.len() && g[i] == t[i] {
            marks[i] = NerdleMark::Correct;
        } else if i < t.len() {
            *remaining.entry(t[i]).or_insert(0) += 1;
        }
    }

    for i in 0..g.len() {
        if marks[i] == NerdleMark::Correct {
            continue;
        }
        if let Some(count) = remaining.get_mut(&g[i])
            && *count > 0
        {
            marks[i] = NerdleMark::Present;
            *count -= 1;
        }
    }
    marks
}

pub fn apply_action(
    puzzle: &NerdlePuzzle,
    solution: &NerdleSolution,
    mut state: NerdleState,
    action: PlayAction,
) -> Result<(NerdleState, PlayOutcome), PlayError> {
    match action {
        PlayAction::SubmitGuess { guess, guess_index } => {
            if guess_index != state.guesses.len() {
                return Err(PlayError::Conflict(format!(
                    "stale guessIndex {guess_index}; expected {}",
                    state.guesses.len()
                )));
            }
            if state.guesses.len() >= puzzle.max_guesses {
                return Err(PlayError::Conflict("no guesses remaining".to_string()));
            }
            if guess.len() != puzzle.length {
                return Err(PlayError::BadRequest(format!(
                    "guess must be {} characters long",
                    puzzle.length
                )));
            }
            if let Err(msg) = evaluate_equation_str(&guess) {
                return Err(PlayError::BadRequest(msg));
            }

            let marks = score_guess(&guess, &solution.equation);
            let is_win = guess == solution.equation;
            state.guesses.push(NerdleGuessRow { guess, marks });

            let status = if is_win {
                ProgressStatus::Solved
            } else if state.guesses.len() >= puzzle.max_guesses {
                ProgressStatus::GivenUp
            } else {
                ProgressStatus::InProgress
            };

            let outcome = PlayOutcome::simple(status);
            Ok((state, outcome))
        }
        PlayAction::Hint => {
            let mut known_green = vec![false; puzzle.length];
            for row in &state.guesses {
                for (i, mark) in row.marks.iter().enumerate() {
                    if *mark == NerdleMark::Correct && i < known_green.len() {
                        known_green[i] = true;
                    }
                }
            }
            let target_chars: Vec<char> = solution.equation.chars().collect();
            let pos = (0..puzzle.length)
                .find(|i| !known_green[*i] && !state.revealed_hints.contains_key(i))
                .ok_or_else(|| {
                    PlayError::BadRequest("all slots are already revealed".to_string())
                })?;
            let ch = target_chars[pos].to_string();
            state.revealed_hints.insert(pos, ch.clone());
            let mut outcome = PlayOutcome::simple(ProgressStatus::InProgress);
            outcome.hints_delta = 1;
            outcome.hint_message = Some(format!("Slot {} is '{}'", pos + 1, ch));
            Ok((state, outcome))
        }
        PlayAction::GiveUp => Ok((state, PlayOutcome::simple(ProgressStatus::GivenUp))),
        PlayAction::SaveState { .. }
        | PlayAction::SelectLine { .. }
        | PlayAction::Check
        | PlayAction::Reset => Err(PlayError::BadRequest(
            "action not supported for nerdle".to_string(),
        )),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn duplicate_character_scoring_respects_target_counts() {
        // Target has two '1's (positions 0 and 6), guess has three '1's (positions 0, 1, 6).
        let marks = score_guess("11+2=13", "10+3=13");
        assert_eq!(
            marks,
            vec![
                NerdleMark::Correct, // '1'
                NerdleMark::Absent,  // extra '1' not present elsewhere
                NerdleMark::Correct, // '+'
                NerdleMark::Absent,  // '2'
                NerdleMark::Correct, // '='
                NerdleMark::Correct, // '1'
                NerdleMark::Correct, // '3'
            ]
        );

        let marks2 = score_guess("12+31=43", "31+12=43");
        assert_eq!(marks2[0], NerdleMark::Present);
        assert_eq!(marks2[1], NerdleMark::Present);
        assert_eq!(marks2[3], NerdleMark::Present);
        assert_eq!(marks2[4], NerdleMark::Present);
    }

    #[test]
    fn invalid_guess_rejected_and_loss_becomes_given_up() {
        let p = NerdlePuzzle {
            length: 6,
            max_guesses: 4,
        };
        let s = NerdleSolution {
            equation: "9+8=17".to_string(),
        };
        assert!(verify(&p, &s).is_empty());

        let st = initial_state(&p);
        let bad = apply_action(
            &p,
            &s,
            st.clone(),
            PlayAction::SubmitGuess {
                guess: "1+1=99".to_string(),
                guess_index: 0,
            },
        );
        assert!(matches!(bad, Err(PlayError::BadRequest(_))));

        let mut cur = st;
        for idx in 0..4 {
            let (next, out) = apply_action(
                &p,
                &s,
                cur,
                PlayAction::SubmitGuess {
                    guess: "1+2=3".to_string().replace("1+2=3", "5+6=11"),
                    guess_index: idx,
                },
            )
            .unwrap();
            cur = next;
            if idx < 3 {
                assert_eq!(out.status, ProgressStatus::InProgress);
            } else {
                assert_eq!(out.status, ProgressStatus::GivenUp);
            }
        }
    }
}
