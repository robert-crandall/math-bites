//! Pure puzzle domain types, deterministic verifiers, and server-side gameplay engine.

pub mod crossmath;
pub mod digits;
pub mod eqsearch;
pub mod expr;
pub mod kenken;
pub mod make1;
pub mod nerdle;
pub mod notouch;
pub mod sudoku;

use std::collections::BTreeMap;

use schemars::JsonSchema;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use sha2::{Digest, Sha256};
use utoipa::ToSchema;

use crate::puzzles::crossmath::{CrossmathPuzzle, CrossmathSolution, CrossmathState};
use crate::puzzles::digits::{DigitsPuzzle, DigitsSolution, DigitsState};
use crate::puzzles::eqsearch::{EquationSearchPuzzle, EquationSearchSolution, EquationSearchState};
use crate::puzzles::kenken::{KenKenPuzzle, KenKenSolution, KenKenState};
use crate::puzzles::make1::{Make1Puzzle, Make1Solution, Make1State};
use crate::puzzles::nerdle::{NerdlePuzzle, NerdleSolution, NerdleState};
use crate::puzzles::notouch::{NoTouchPuzzle, NoTouchSolution, NoTouchState};
use crate::puzzles::sudoku::{MiniSudokuPuzzle, MiniSudokuSolution, MiniSudokuState};

#[derive(
    Debug,
    Clone,
    Copy,
    Serialize,
    Deserialize,
    ToSchema,
    JsonSchema,
    PartialEq,
    Eq,
    Hash,
    PartialOrd,
    Ord,
)]
#[serde(rename_all = "snake_case")]
pub enum GameType {
    Nerdle,
    Crossmath,
    NoTouch,
    EquationSearch,
    Kenken,
    MiniSudoku,
    Digits,
    #[serde(rename = "make_1")]
    Make1,
}

impl GameType {
    pub const ALL: [GameType; 8] = [
        GameType::Nerdle,
        GameType::Crossmath,
        GameType::NoTouch,
        GameType::EquationSearch,
        GameType::Kenken,
        GameType::MiniSudoku,
        GameType::Digits,
        GameType::Make1,
    ];

    pub fn as_str(self) -> &'static str {
        match self {
            GameType::Nerdle => "nerdle",
            GameType::Crossmath => "crossmath",
            GameType::NoTouch => "no_touch",
            GameType::EquationSearch => "equation_search",
            GameType::Kenken => "kenken",
            GameType::MiniSudoku => "mini_sudoku",
            GameType::Digits => "digits",
            GameType::Make1 => "make_1",
        }
    }

    pub fn parse(s: &str) -> Option<Self> {
        match s {
            "nerdle" => Some(GameType::Nerdle),
            "crossmath" => Some(GameType::Crossmath),
            "no_touch" => Some(GameType::NoTouch),
            "equation_search" => Some(GameType::EquationSearch),
            "kenken" => Some(GameType::Kenken),
            "mini_sudoku" => Some(GameType::MiniSudoku),
            "digits" => Some(GameType::Digits),
            "make_1" => Some(GameType::Make1),
            _ => None,
        }
    }

    pub fn display_name(self) -> &'static str {
        match self {
            GameType::Nerdle => "Nerdle",
            GameType::Crossmath => "Crossmath",
            GameType::NoTouch => "No-Touch 1-9",
            GameType::EquationSearch => "Equation Search",
            GameType::Kenken => "KenKen",
            GameType::MiniSudoku => "Mini Sudoku",
            GameType::Digits => "Digits",
            GameType::Make1 => "Make 1",
        }
    }

    pub fn allowed_actions(self) -> &'static [&'static str] {
        match self {
            GameType::Nerdle => &["submit_guess", "hint", "give_up"],
            GameType::EquationSearch => &["select_line", "hint", "give_up"],
            GameType::Digits => &["save_state", "hint", "reset", "give_up"],
            GameType::Crossmath
            | GameType::NoTouch
            | GameType::Kenken
            | GameType::MiniSudoku
            | GameType::Make1 => &["save_state", "check", "hint", "reset", "give_up"],
        }
    }
}

#[derive(
    Debug,
    Clone,
    Copy,
    Serialize,
    Deserialize,
    ToSchema,
    JsonSchema,
    PartialEq,
    Eq,
    Hash,
    PartialOrd,
    Ord,
)]
#[serde(rename_all = "snake_case")]
pub enum Difficulty {
    Easy,
    Medium,
    Hard,
}

impl Difficulty {
    pub const ALL: [Difficulty; 3] = [Difficulty::Easy, Difficulty::Medium, Difficulty::Hard];

    pub fn as_str(self) -> &'static str {
        match self {
            Difficulty::Easy => "easy",
            Difficulty::Medium => "medium",
            Difficulty::Hard => "hard",
        }
    }

    pub fn parse(s: &str) -> Option<Self> {
        match s {
            "easy" => Some(Difficulty::Easy),
            "medium" => Some(Difficulty::Medium),
            "hard" => Some(Difficulty::Hard),
            _ => None,
        }
    }
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, ToSchema, JsonSchema, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum PuzzleStatus {
    Active,
    Archived,
}

impl PuzzleStatus {
    pub fn as_str(self) -> &'static str {
        match self {
            PuzzleStatus::Active => "active",
            PuzzleStatus::Archived => "archived",
        }
    }

    pub fn parse(s: &str) -> Option<Self> {
        match s {
            "active" => Some(PuzzleStatus::Active),
            "archived" => Some(PuzzleStatus::Archived),
            _ => None,
        }
    }
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, ToSchema, JsonSchema, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum ProgressStatus {
    InProgress,
    Solved,
    GivenUp,
}

impl ProgressStatus {
    pub fn as_str(self) -> &'static str {
        match self {
            ProgressStatus::InProgress => "in_progress",
            ProgressStatus::Solved => "solved",
            ProgressStatus::GivenUp => "given_up",
        }
    }

    pub fn parse(s: &str) -> Option<Self> {
        match s {
            "in_progress" => Some(ProgressStatus::InProgress),
            "solved" => Some(ProgressStatus::Solved),
            "given_up" => Some(ProgressStatus::GivenUp),
            _ => None,
        }
    }

    pub fn is_terminal(self) -> bool {
        matches!(self, ProgressStatus::Solved | ProgressStatus::GivenUp)
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, ToSchema, JsonSchema, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct VerifyError {
    pub path: String,
    pub code: String,
    pub message: String,
}

impl VerifyError {
    pub fn new(
        path: impl Into<String>,
        code: impl Into<String>,
        message: impl Into<String>,
    ) -> Self {
        Self {
            path: path.into(),
            code: code.into(),
            message: message.into(),
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct BudgetExceeded;

#[derive(Debug, Clone)]
pub struct SolverBudget {
    remaining: usize,
}

impl SolverBudget {
    pub fn new(limit: usize) -> Self {
        Self { remaining: limit }
    }

    pub fn tick(&mut self) -> Result<(), BudgetExceeded> {
        if self.remaining == 0 {
            return Err(BudgetExceeded);
        }
        self.remaining -= 1;
        Ok(())
    }
}

#[derive(Debug, Clone)]
pub struct VerifiedPuzzle {
    pub puzzle_data: Value,
    pub solution_data: Value,
    pub fingerprint: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, ToSchema)]
#[serde(tag = "action", rename_all = "snake_case")]
pub enum PlayAction {
    SaveState {
        #[serde(rename = "stateData")]
        state_data: Value,
    },
    SubmitGuess {
        guess: String,
        #[serde(rename = "guessIndex")]
        guess_index: usize,
    },
    SelectLine {
        start: [usize; 2],
        end: [usize; 2],
    },
    Check,
    Hint,
    Reset,
    GiveUp,
}

#[derive(Debug, Clone)]
pub struct PlayOutcome {
    pub status: ProgressStatus,
    pub hints_delta: i32,
    pub checks_delta: i32,
    pub wrong_cells: Option<Vec<String>>,
    pub hint_message: Option<String>,
    pub previous_state_data: Option<Value>,
}

impl PlayOutcome {
    pub fn simple(status: ProgressStatus) -> Self {
        Self {
            status,
            hints_delta: 0,
            checks_delta: 0,
            wrong_cells: None,
            hint_message: None,
            previous_state_data: None,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum PlayError {
    BadRequest(String),
    Conflict(String),
}

pub(crate) fn parse_grid_key(key: &str, size: usize) -> Option<(usize, usize)> {
    let (rs, cs) = key.split_once(',')?;
    let r: usize = rs.parse().ok()?;
    let c: usize = cs.parse().ok()?;
    (r < size && c < size && format!("{r},{c}") == key).then_some((r, c))
}

/// Validate and canonicalize sparse candidate notes (`cell_key -> sorted unique digits`).
///
/// `cell_status(key)` returns `None` for malformed/out-of-bounds keys, `Some(true)` for empty cells
/// (notes allowed), and `Some(false)` for occupied/fixed cells (notes are stripped).
pub(crate) fn sanitize_notes(
    notes: BTreeMap<String, Vec<u8>>,
    max_digit: u8,
    cell_status: impl Fn(&str) -> Option<bool>,
) -> Result<BTreeMap<String, Vec<u8>>, PlayError> {
    let mut clean = BTreeMap::new();
    for (key, mut digits) in notes {
        let Some(is_empty) = cell_status(&key) else {
            return Err(PlayError::BadRequest(format!(
                "invalid note cell key '{key}'"
            )));
        };
        let mut seen = 0u16;
        for &d in &digits {
            if !(1..=max_digit).contains(&d) {
                return Err(PlayError::BadRequest(format!(
                    "note digit {d} at cell '{key}' out of range 1..={max_digit}"
                )));
            }
            let bit = 1u16 << d;
            if seen & bit != 0 {
                return Err(PlayError::BadRequest(format!(
                    "duplicate note digit {d} at cell '{key}'"
                )));
            }
            seen |= bit;
        }
        if !is_empty || digits.is_empty() {
            continue;
        }
        digits.sort_unstable();
        clean.insert(key, digits);
    }
    Ok(clean)
}

fn canonicalize_for_fingerprint(
    game_type: GameType,
    puzzle_data: &Value,
    solution_data: &Value,
) -> (Value, Value) {
    match game_type {
        GameType::NoTouch => {
            if let Ok(mut p) = serde_json::from_value::<NoTouchPuzzle>(puzzle_data.clone()) {
                for edge in &mut p.edges {
                    if edge[0] > edge[1] {
                        edge.swap(0, 1);
                    }
                }
                p.edges.sort();
                return (
                    serde_json::to_value(p).expect("serialize canonical no_touch"),
                    solution_data.clone(),
                );
            }
        }
        GameType::Kenken => {
            if let Ok(mut p) = serde_json::from_value::<KenKenPuzzle>(puzzle_data.clone()) {
                for cage in &mut p.cages {
                    cage.cells.sort();
                }
                p.cages.sort_by(|a, b| a.cells.cmp(&b.cells));
                return (
                    serde_json::to_value(p).expect("serialize canonical kenken"),
                    solution_data.clone(),
                );
            }
        }
        GameType::Crossmath => {
            if let Ok(mut p) = serde_json::from_value::<CrossmathPuzzle>(puzzle_data.clone()) {
                p.tiles.sort();
                return (
                    serde_json::to_value(p).expect("serialize canonical crossmath"),
                    solution_data.clone(),
                );
            }
        }
        GameType::EquationSearch => {
            if let (Ok(mut p), Ok(mut s)) = (
                serde_json::from_value::<EquationSearchPuzzle>(puzzle_data.clone()),
                serde_json::from_value::<EquationSearchSolution>(solution_data.clone()),
            ) {
                p.targets.sort();
                s.equations
                    .sort_by(|a, b| (a.start, a.end, &a.text).cmp(&(b.start, b.end, &b.text)));
                return (
                    serde_json::to_value(p).expect("serialize canonical eqsearch"),
                    serde_json::to_value(s).expect("serialize canonical eqsearch sol"),
                );
            }
        }
        GameType::Digits => {
            if let Ok(mut p) = serde_json::from_value::<DigitsPuzzle>(puzzle_data.clone()) {
                p.numbers.sort();
                return (
                    serde_json::to_value(p).expect("serialize canonical digits"),
                    Value::Null,
                );
            }
        }
        GameType::Make1 => {
            if let Ok(mut p) = serde_json::from_value::<Make1Puzzle>(puzzle_data.clone()) {
                p.numbers.sort();
                return (
                    serde_json::to_value(p).expect("serialize canonical make_1"),
                    Value::Null,
                );
            }
        }
        GameType::Nerdle | GameType::MiniSudoku => {}
    }
    (puzzle_data.clone(), solution_data.clone())
}

pub fn compute_fingerprint(
    game_type: GameType,
    puzzle_data: &Value,
    solution_data: &Value,
) -> String {
    let (norm_p, norm_s) = canonicalize_for_fingerprint(game_type, puzzle_data, solution_data);
    let mut hasher = Sha256::new();
    hasher.update(game_type.as_str().as_bytes());
    hasher.update(b"\0");
    hasher.update(serde_json::to_vec(&norm_p).unwrap_or_default());
    hasher.update(b"\0");
    hasher.update(serde_json::to_vec(&norm_s).unwrap_or_default());
    hex::encode(hasher.finalize())
}

pub fn verify_puzzle(
    game_type: GameType,
    difficulty: Difficulty,
    puzzle_data: &Value,
    solution_data: &Value,
) -> Result<VerifiedPuzzle, Vec<VerifyError>> {
    match game_type {
        GameType::Nerdle => verify_typed::<NerdlePuzzle, NerdleSolution>(
            game_type,
            puzzle_data,
            solution_data,
            nerdle::verify,
        ),
        GameType::Crossmath => verify_typed::<CrossmathPuzzle, CrossmathSolution>(
            game_type,
            puzzle_data,
            solution_data,
            crossmath::verify,
        ),
        GameType::NoTouch => verify_typed::<NoTouchPuzzle, NoTouchSolution>(
            game_type,
            puzzle_data,
            solution_data,
            notouch::verify,
        ),
        GameType::EquationSearch => verify_typed::<EquationSearchPuzzle, EquationSearchSolution>(
            game_type,
            puzzle_data,
            solution_data,
            eqsearch::verify,
        ),
        GameType::Kenken => verify_typed::<KenKenPuzzle, KenKenSolution>(
            game_type,
            puzzle_data,
            solution_data,
            kenken::verify,
        ),
        GameType::MiniSudoku => verify_typed::<MiniSudokuPuzzle, MiniSudokuSolution>(
            game_type,
            puzzle_data,
            solution_data,
            sudoku::verify,
        ),
        GameType::Digits => verify_typed::<DigitsPuzzle, DigitsSolution>(
            game_type,
            puzzle_data,
            solution_data,
            digits::verify,
        ),
        GameType::Make1 => verify_typed::<Make1Puzzle, Make1Solution>(
            game_type,
            puzzle_data,
            solution_data,
            |p, s| make1::verify(p, s, difficulty),
        ),
    }
}

fn verify_typed<P, S>(
    game_type: GameType,
    puzzle_raw: &Value,
    solution_raw: &Value,
    verifier: impl FnOnce(&P, &S) -> Vec<VerifyError>,
) -> Result<VerifiedPuzzle, Vec<VerifyError>>
where
    P: Serialize + for<'de> Deserialize<'de>,
    S: Serialize + for<'de> Deserialize<'de>,
{
    let mut errors = Vec::new();
    let puzzle = match serde_json::from_value::<P>(puzzle_raw.clone()) {
        Ok(p) => Some(p),
        Err(e) => {
            errors.push(VerifyError::new(
                "/puzzleData",
                "schema_error",
                format!("invalid puzzleData for {}: {e}", game_type.as_str()),
            ));
            None
        }
    };
    let solution = match serde_json::from_value::<S>(solution_raw.clone()) {
        Ok(s) => Some(s),
        Err(e) => {
            errors.push(VerifyError::new(
                "/solutionData",
                "schema_error",
                format!("invalid solutionData for {}: {e}", game_type.as_str()),
            ));
            None
        }
    };

    if !errors.is_empty() {
        return Err(errors);
    }

    let p = puzzle.expect("parsed");
    let s = solution.expect("parsed");
    let v_errors = verifier(&p, &s);
    if !v_errors.is_empty() {
        return Err(v_errors);
    }

    let canon_p = serde_json::to_value(&p).expect("serialize canonical puzzle");
    let canon_s = serde_json::to_value(&s).expect("serialize canonical solution");
    let fingerprint = compute_fingerprint(game_type, &canon_p, &canon_s);
    Ok(VerifiedPuzzle {
        puzzle_data: canon_p,
        solution_data: canon_s,
        fingerprint,
    })
}

pub fn initial_state(game_type: GameType, puzzle_data: &Value) -> Result<Value, String> {
    match game_type {
        GameType::Nerdle => {
            let p: NerdlePuzzle =
                serde_json::from_value(puzzle_data.clone()).map_err(|e| e.to_string())?;
            Ok(serde_json::to_value(nerdle::initial_state(&p)).expect("serialize"))
        }
        GameType::Crossmath => {
            let p: CrossmathPuzzle =
                serde_json::from_value(puzzle_data.clone()).map_err(|e| e.to_string())?;
            Ok(serde_json::to_value(crossmath::initial_state(&p)).expect("serialize"))
        }
        GameType::NoTouch => {
            let p: NoTouchPuzzle =
                serde_json::from_value(puzzle_data.clone()).map_err(|e| e.to_string())?;
            Ok(serde_json::to_value(notouch::initial_state(&p)).expect("serialize"))
        }
        GameType::EquationSearch => {
            let p: EquationSearchPuzzle =
                serde_json::from_value(puzzle_data.clone()).map_err(|e| e.to_string())?;
            Ok(serde_json::to_value(eqsearch::initial_state(&p)).expect("serialize"))
        }
        GameType::Kenken => {
            let p: KenKenPuzzle =
                serde_json::from_value(puzzle_data.clone()).map_err(|e| e.to_string())?;
            Ok(serde_json::to_value(kenken::initial_state(&p)).expect("serialize"))
        }
        GameType::MiniSudoku => {
            let p: MiniSudokuPuzzle =
                serde_json::from_value(puzzle_data.clone()).map_err(|e| e.to_string())?;
            Ok(serde_json::to_value(sudoku::initial_state(&p)).expect("serialize"))
        }
        GameType::Digits => {
            let p: DigitsPuzzle =
                serde_json::from_value(puzzle_data.clone()).map_err(|e| e.to_string())?;
            Ok(serde_json::to_value(digits::initial_state(&p)).expect("serialize"))
        }
        GameType::Make1 => {
            let p: Make1Puzzle =
                serde_json::from_value(puzzle_data.clone()).map_err(|e| e.to_string())?;
            Ok(serde_json::to_value(make1::initial_state(&p)).expect("serialize"))
        }
    }
}

pub fn apply_play_action(
    game_type: GameType,
    puzzle_data: &Value,
    solution_data: &Value,
    current_state: &Value,
    action: PlayAction,
) -> Result<(Value, PlayOutcome), PlayError> {
    match game_type {
        GameType::Nerdle => {
            let p: NerdlePuzzle = serde_json::from_value(puzzle_data.clone())
                .map_err(|e| PlayError::BadRequest(e.to_string()))?;
            let s: NerdleSolution = serde_json::from_value(solution_data.clone())
                .map_err(|e| PlayError::BadRequest(e.to_string()))?;
            let st: NerdleState = serde_json::from_value(current_state.clone())
                .map_err(|e| PlayError::BadRequest(e.to_string()))?;
            let (next, out) = nerdle::apply_action(&p, &s, st, action)?;
            Ok((serde_json::to_value(next).expect("serialize"), out))
        }
        GameType::Crossmath => {
            let p: CrossmathPuzzle = serde_json::from_value(puzzle_data.clone())
                .map_err(|e| PlayError::BadRequest(e.to_string()))?;
            let s: CrossmathSolution = serde_json::from_value(solution_data.clone())
                .map_err(|e| PlayError::BadRequest(e.to_string()))?;
            let st: CrossmathState = serde_json::from_value(current_state.clone())
                .map_err(|e| PlayError::BadRequest(e.to_string()))?;
            let (next, out) = crossmath::apply_action(&p, &s, st, action)?;
            Ok((serde_json::to_value(next).expect("serialize"), out))
        }
        GameType::NoTouch => {
            let p: NoTouchPuzzle = serde_json::from_value(puzzle_data.clone())
                .map_err(|e| PlayError::BadRequest(e.to_string()))?;
            let s: NoTouchSolution = serde_json::from_value(solution_data.clone())
                .map_err(|e| PlayError::BadRequest(e.to_string()))?;
            let st: NoTouchState = serde_json::from_value(current_state.clone())
                .map_err(|e| PlayError::BadRequest(e.to_string()))?;
            let (next, out) = notouch::apply_action(&p, &s, st, action)?;
            Ok((serde_json::to_value(next).expect("serialize"), out))
        }
        GameType::EquationSearch => {
            let p: EquationSearchPuzzle = serde_json::from_value(puzzle_data.clone())
                .map_err(|e| PlayError::BadRequest(e.to_string()))?;
            let s: EquationSearchSolution = serde_json::from_value(solution_data.clone())
                .map_err(|e| PlayError::BadRequest(e.to_string()))?;
            let st: EquationSearchState = serde_json::from_value(current_state.clone())
                .map_err(|e| PlayError::BadRequest(e.to_string()))?;
            let (next, out) = eqsearch::apply_action(&p, &s, st, action)?;
            Ok((serde_json::to_value(next).expect("serialize"), out))
        }
        GameType::Kenken => {
            let p: KenKenPuzzle = serde_json::from_value(puzzle_data.clone())
                .map_err(|e| PlayError::BadRequest(e.to_string()))?;
            let s: KenKenSolution = serde_json::from_value(solution_data.clone())
                .map_err(|e| PlayError::BadRequest(e.to_string()))?;
            let st: KenKenState = serde_json::from_value(current_state.clone())
                .map_err(|e| PlayError::BadRequest(e.to_string()))?;
            let (next, out) = kenken::apply_action(&p, &s, st, action)?;
            Ok((serde_json::to_value(next).expect("serialize"), out))
        }
        GameType::MiniSudoku => {
            let p: MiniSudokuPuzzle = serde_json::from_value(puzzle_data.clone())
                .map_err(|e| PlayError::BadRequest(e.to_string()))?;
            let s: MiniSudokuSolution = serde_json::from_value(solution_data.clone())
                .map_err(|e| PlayError::BadRequest(e.to_string()))?;
            let st: MiniSudokuState = serde_json::from_value(current_state.clone())
                .map_err(|e| PlayError::BadRequest(e.to_string()))?;
            let (next, out) = sudoku::apply_action(&p, &s, st, action)?;
            Ok((serde_json::to_value(next).expect("serialize"), out))
        }
        GameType::Digits => {
            let p: DigitsPuzzle = serde_json::from_value(puzzle_data.clone())
                .map_err(|e| PlayError::BadRequest(e.to_string()))?;
            let s: DigitsSolution = serde_json::from_value(solution_data.clone())
                .map_err(|e| PlayError::BadRequest(e.to_string()))?;
            let st: DigitsState = serde_json::from_value(current_state.clone())
                .map_err(|e| PlayError::BadRequest(e.to_string()))?;
            let (next, out) = digits::apply_action(&p, &s, st, action)?;
            Ok((serde_json::to_value(next).expect("serialize"), out))
        }
        GameType::Make1 => {
            let p: Make1Puzzle = serde_json::from_value(puzzle_data.clone())
                .map_err(|e| PlayError::BadRequest(e.to_string()))?;
            let s: Make1Solution = serde_json::from_value(solution_data.clone())
                .map_err(|e| PlayError::BadRequest(e.to_string()))?;
            let st: Make1State = serde_json::from_value(current_state.clone())
                .map_err(|e| PlayError::BadRequest(e.to_string()))?;
            let (next, out) = make1::apply_action(&p, &s, st, action)?;
            Ok((serde_json::to_value(next).expect("serialize"), out))
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn game_type_serde_matches_as_str() {
        for gt in GameType::ALL {
            let serialized = serde_json::to_value(gt).unwrap();
            assert_eq!(serialized, json!(gt.as_str()));
            let parsed: GameType = serde_json::from_value(serialized).unwrap();
            assert_eq!(parsed, gt);
            assert_eq!(GameType::parse(gt.as_str()), Some(gt));
        }
        assert_eq!(
            serde_json::to_value(GameType::Make1).unwrap(),
            json!("make_1")
        );
    }

    #[test]
    fn fingerprint_canonicalizes_order_insensitive_collections() {
        let nt_a = json!({
            "nodes": (0..9).map(|i| json!({"id": i, "x": i % 3, "y": i / 3, "given": null})).collect::<Vec<_>>(),
            "edges": [[0, 1], [2, 3]]
        });
        let nt_b = json!({
            "nodes": (0..9).map(|i| json!({"id": i, "x": i % 3, "y": i / 3, "given": null})).collect::<Vec<_>>(),
            "edges": [[3, 2], [1, 0]]
        });
        let sol = json!({ "values": [1, 5, 9, 4, 8, 2, 7, 3, 6] });
        assert_eq!(
            compute_fingerprint(GameType::NoTouch, &nt_a, &sol),
            compute_fingerprint(GameType::NoTouch, &nt_b, &sol)
        );

        let cm_a = json!({ "rows": 3, "cols": 3, "grid": [], "tiles": ["7", "3", "5"] });
        let cm_b = json!({ "rows": 3, "cols": 3, "grid": [], "tiles": ["3", "5", "7"] });
        let cm_sol = json!({ "values": {} });
        assert_eq!(
            compute_fingerprint(GameType::Crossmath, &cm_a, &cm_sol),
            compute_fingerprint(GameType::Crossmath, &cm_b, &cm_sol)
        );

        // Digits deduplicates reordered numbers and alternative witnesses while keeping distinct targets distinct.
        let dig_a = json!({ "numbers": [25, 11, 7, 5, 3, 2], "target": 230 });
        let dig_b = json!({ "numbers": [2, 3, 5, 7, 11, 25], "target": 230 });
        let dig_c = json!({ "numbers": [2, 3, 5, 7, 11, 25], "target": 231 });
        let dig_sol_1 = json!({ "steps": [{"left": 0, "op": "-", "right": 5}] });
        let dig_sol_2 = json!({ "steps": [{"left": 5, "op": "*", "right": 3}] });
        assert_eq!(
            compute_fingerprint(GameType::Digits, &dig_a, &dig_sol_1),
            compute_fingerprint(GameType::Digits, &dig_b, &dig_sol_2)
        );
        assert_ne!(
            compute_fingerprint(GameType::Digits, &dig_b, &dig_sol_1),
            compute_fingerprint(GameType::Digits, &dig_c, &dig_sol_1)
        );

        // Make 1 deduplicates reordered numbers and alternative expressions.
        let m1_a = json!({ "numbers": [10, 8, 6, 4] });
        let m1_b = json!({ "numbers": [4, 6, 8, 10] });
        assert_eq!(
            compute_fingerprint(
                GameType::Make1,
                &m1_a,
                &json!({ "expression": "(10 - 8) / (6 - 4)" })
            ),
            compute_fingerprint(
                GameType::Make1,
                &m1_b,
                &json!({ "expression": "(10 - 6) / (8 - 4)" })
            )
        );
    }
}
