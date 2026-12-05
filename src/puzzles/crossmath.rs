//! Crossmath (Math Crossword): intersecting horizontal and vertical equations filled from a tile bank.

use std::collections::{BTreeMap, BTreeSet, VecDeque};

use schemars::JsonSchema;
use serde::{Deserialize, Serialize};
use utoipa::ToSchema;

use crate::puzzles::expr::{evaluate_equation_tokens, parse_canonical_nonneg_int};
use crate::puzzles::{
    BudgetExceeded, PlayAction, PlayError, PlayOutcome, ProgressStatus, SolverBudget, VerifyError,
};

#[derive(Debug, Clone, Serialize, Deserialize, ToSchema, JsonSchema, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CrossmathPuzzle {
    /// Grid height (`3..=9`).
    pub rows: usize,
    /// Grid width (`3..=9`).
    pub cols: usize,
    /// `rows x cols` grid: `null` = wall/block, `""` = fillable numeric blank, non-empty = fixed token (`"0".."999"`, `"+"`, `"-"`, `"*"`, `"/"`, `"="`).
    pub grid: Vec<Vec<Option<String>>>,
    /// Multiset of numeric tiles available to fill the blank cells.
    pub tiles: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, ToSchema, JsonSchema, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CrossmathSolution {
    /// Map of `"r,c"` blank coordinates to canonical non-negative integer strings.
    pub values: BTreeMap<String, String>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, ToSchema, JsonSchema, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CrossmathState {
    /// Map of `"r,c"` blank coordinates to currently placed tile strings.
    #[serde(default)]
    pub values: BTreeMap<String, String>,
}

fn coord_key(r: usize, c: usize) -> String {
    format!("{r},{c}")
}

fn is_valid_fixed_token(tok: &str) -> bool {
    matches!(tok, "+" | "-" | "*" | "/" | "=") || parse_canonical_nonneg_int(tok).is_ok()
}

fn extract_runs(
    grid: &[Vec<Option<String>>],
    rows: usize,
    cols: usize,
) -> Vec<Vec<(usize, usize)>> {
    let mut runs = Vec::new();
    // Horizontal maximal runs of length >= 2.
    for (r, row) in grid.iter().enumerate().take(rows) {
        let mut c = 0;
        while c < cols {
            if row[c].is_some() {
                let start = c;
                while c < cols && row[c].is_some() {
                    c += 1;
                }
                if c - start >= 2 {
                    runs.push((start..c).map(|cc| (r, cc)).collect());
                }
            } else {
                c += 1;
            }
        }
    }
    // Vertical maximal runs of length >= 2.
    #[allow(clippy::needless_range_loop)]
    for c in 0..cols {
        let mut r = 0;
        while r < rows {
            if grid[r][c].is_some() {
                let start = r;
                while r < rows && grid[r][c].is_some() {
                    r += 1;
                }
                if r - start >= 2 {
                    runs.push((start..r).map(|rr| (rr, c)).collect());
                }
            } else {
                r += 1;
            }
        }
    }
    runs
}

pub fn verify(puzzle: &CrossmathPuzzle, solution: &CrossmathSolution) -> Vec<VerifyError> {
    let mut errors = Vec::new();
    let rows = puzzle.rows;
    let cols = puzzle.cols;

    if !(3..=9).contains(&rows) || !(3..=9).contains(&cols) {
        errors.push(VerifyError::new(
            "/puzzleData",
            "invalid_dimensions",
            format!("Crossmath rows and cols must be in 3..=9, got {rows}x{cols}"),
        ));
        return errors;
    }
    if puzzle.grid.len() != rows || puzzle.grid.iter().any(|row| row.len() != cols) {
        errors.push(VerifyError::new(
            "/puzzleData/grid",
            "invalid_dimensions",
            format!("grid must have dimensions {rows}x{cols}"),
        ));
        return errors;
    }

    let mut blanks: Vec<(usize, usize)> = Vec::new();
    let mut playable: BTreeSet<(usize, usize)> = BTreeSet::new();

    for r in 0..rows {
        for c in 0..cols {
            if let Some(tok) = &puzzle.grid[r][c] {
                playable.insert((r, c));
                if tok.is_empty() {
                    blanks.push((r, c));
                } else if !is_valid_fixed_token(tok) {
                    errors.push(VerifyError::new(
                        format!("/puzzleData/grid/{r}/{c}"),
                        "invalid_token",
                        format!("invalid fixed token '{tok}' at ({r},{c})"),
                    ));
                }
            }
        }
    }

    if blanks.is_empty() {
        errors.push(VerifyError::new(
            "/puzzleData/grid",
            "no_blanks",
            "Crossmath puzzle must have at least one blank cell (\"\")".to_string(),
        ));
    }

    // Validate solution keys match blank coordinates 1-to-1.
    let blank_keys: BTreeSet<String> = blanks.iter().map(|&(r, c)| coord_key(r, c)).collect();
    let sol_keys: BTreeSet<String> = solution.values.keys().cloned().collect();
    for k in blank_keys.difference(&sol_keys) {
        errors.push(VerifyError::new(
            format!("/solutionData/values/{k}"),
            "missing_solution_value",
            format!("missing solution value for blank cell '{k}'"),
        ));
    }
    for k in sol_keys.difference(&blank_keys) {
        errors.push(VerifyError::new(
            format!("/solutionData/values/{k}"),
            "extra_solution_value",
            format!("solution value '{k}' does not correspond to a blank cell"),
        ));
    }
    for (k, v) in &solution.values {
        if let Err(msg) = parse_canonical_nonneg_int(v) {
            errors.push(VerifyError::new(
                format!("/solutionData/values/{k}"),
                "invalid_solution_number",
                format!("blank '{k}': {msg}"),
            ));
        }
    }
    for (ti, t) in puzzle.tiles.iter().enumerate() {
        if let Err(msg) = parse_canonical_nonneg_int(t) {
            errors.push(VerifyError::new(
                format!("/puzzleData/tiles/{ti}"),
                "invalid_tile",
                format!("tile[{ti}]: {msg}"),
            ));
        }
    }

    let mut sorted_tiles = puzzle.tiles.clone();
    sorted_tiles.sort();
    let mut sorted_sol: Vec<String> = solution.values.values().cloned().collect();
    sorted_sol.sort();
    if sorted_tiles != sorted_sol {
        errors.push(VerifyError::new(
            "/puzzleData/tiles",
            "tiles_mismatch",
            format!(
                "tiles {:?} do not match solution blank values {:?}",
                sorted_tiles, sorted_sol
            ),
        ));
    }

    // Check connectivity of playable cells.
    if let Some(&first) = playable.iter().next() {
        let mut visited = BTreeSet::new();
        let mut q = VecDeque::new();
        visited.insert(first);
        q.push_back(first);
        while let Some((r, c)) = q.pop_front() {
            let nbs = [
                r.checked_sub(1).map(|nr| (nr, c)),
                Some((r + 1, c)),
                c.checked_sub(1).map(|nc| (r, nc)),
                Some((r, c + 1)),
            ];
            for nb in nbs.into_iter().flatten() {
                if playable.contains(&nb) && visited.insert(nb) {
                    q.push_back(nb);
                }
            }
        }
        if visited.len() != playable.len() {
            errors.push(VerifyError::new(
                "/puzzleData/grid",
                "disconnected_grid",
                "all non-null cells in Crossmath must form one connected crossword".to_string(),
            ));
        }
    }

    if !errors.is_empty() {
        return errors;
    }

    // Extract all maximal runs of length >= 2 and verify every one is a valid equation.
    let runs = extract_runs(&puzzle.grid, rows, cols);
    if runs.len() < 2 {
        errors.push(VerifyError::new(
            "/puzzleData/grid",
            "too_few_equations",
            "Crossmath puzzle must have at least 2 intersecting equations".to_string(),
        ));
    }

    let mut in_run: BTreeSet<(usize, usize)> = BTreeSet::new();
    for (ri, run) in runs.iter().enumerate() {
        let mut resolved: Vec<String> = Vec::with_capacity(run.len());
        for &(r, c) in run {
            in_run.insert((r, c));
            let cell = puzzle.grid[r][c].as_deref().unwrap_or("");
            if cell.is_empty() {
                resolved.push(solution.values[&coord_key(r, c)].clone());
            } else {
                resolved.push(cell.to_string());
            }
        }
        let refs: Vec<&str> = resolved.iter().map(String::as_str).collect();
        if let Err(msg) = evaluate_equation_tokens(&refs) {
            errors.push(VerifyError::new(
                format!("/puzzleData/grid#run-{ri}"),
                "invalid_equation_run",
                format!("run {ri} {:?}: {msg}", run),
            ));
        }
    }

    let orphan: Vec<String> = playable
        .difference(&in_run)
        .map(|&(r, c)| format!("({r},{c})"))
        .collect();
    if !orphan.is_empty() {
        errors.push(VerifyError::new(
            "/puzzleData/grid",
            "orphan_cells",
            format!(
                "playable cells not part of any equation run: {}",
                orphan.join(", ")
            ),
        ));
    }

    if !errors.is_empty() {
        return errors;
    }

    // Verify uniqueness using backtracking over remaining tile multiset with incremental run pruning.
    let blank_index: BTreeMap<(usize, usize), usize> = blanks
        .iter()
        .enumerate()
        .map(|(i, &pos)| (pos, i))
        .collect();

    // Order blanks so runs complete early (blanks appearing in runs with fewer total blanks first).
    let mut blank_runs: Vec<Vec<usize>> = vec![Vec::new(); blanks.len()];
    let mut run_blank_counts: Vec<usize> = vec![0; runs.len()];
    for (ri, run) in runs.iter().enumerate() {
        for &pos in run {
            if let Some(&bi) = blank_index.get(&pos) {
                blank_runs[bi].push(ri);
                run_blank_counts[ri] += 1;
            }
        }
    }

    let mut order: Vec<usize> = (0..blanks.len()).collect();
    order.sort_by_key(|&bi| {
        let min_run_blanks = blank_runs[bi]
            .iter()
            .map(|&ri| run_blank_counts[ri])
            .min()
            .unwrap_or(99);
        (min_run_blanks, std::cmp::Reverse(blank_runs[bi].len()), bi)
    });

    // Unique tile values + multiplicity counts.
    let mut tile_counts: BTreeMap<String, usize> = BTreeMap::new();
    for t in &puzzle.tiles {
        *tile_counts.entry(t.clone()).or_insert(0) += 1;
    }
    let unique_tiles: Vec<String> = tile_counts.keys().cloned().collect();
    let mut counts: Vec<usize> = unique_tiles.iter().map(|k| tile_counts[k]).collect();

    let mut assigned: Vec<Option<usize>> = vec![None; blanks.len()];
    let mut remaining_in_run = run_blank_counts;
    let mut solutions: Vec<Vec<String>> = Vec::new();
    let mut budget = SolverBudget::new(150_000);

    let res = solve_crossmath(
        &puzzle.grid,
        &runs,
        &blank_index,
        &blank_runs,
        &order,
        &unique_tiles,
        0,
        &mut counts,
        &mut assigned,
        &mut remaining_in_run,
        &mut solutions,
        &mut budget,
    );

    if res.is_err() {
        errors.push(VerifyError::new(
            "/puzzleData/grid",
            "solver_budget_exceeded",
            "Crossmath uniqueness solver exceeded node budget (add a clue or reduce blanks)"
                .to_string(),
        ));
    } else if solutions.len() != 1 {
        let detail = if solutions.len() >= 2 {
            let expected: Vec<String> = blanks
                .iter()
                .map(|&(r, c)| solution.values[&coord_key(r, c)].clone())
                .collect();
            let alt = solutions
                .iter()
                .find(|cand| **cand != expected)
                .unwrap_or(&solutions[0]);
            let diffs: Vec<String> = blanks
                .iter()
                .enumerate()
                .filter(|&(i, _)| expected[i] != alt[i])
                .map(|(i, &(r, c))| format!("r{r}c{c}: {} vs {}", expected[i], alt[i]))
                .take(6)
                .collect();
            format!(
                "Crossmath puzzle has multiple valid tile placements (e.g. {})",
                diffs.join(", ")
            )
        } else {
            "Crossmath puzzle has no valid solution".to_string()
        };
        errors.push(VerifyError::new(
            "/puzzleData/grid",
            "non_unique_solution",
            detail,
        ));
    }

    errors
}

#[allow(clippy::too_many_arguments)]
fn solve_crossmath(
    grid: &[Vec<Option<String>>],
    runs: &[Vec<(usize, usize)>],
    blank_index: &BTreeMap<(usize, usize), usize>,
    blank_runs: &[Vec<usize>],
    order: &[usize],
    unique_tiles: &[String],
    depth: usize,
    counts: &mut [usize],
    assigned: &mut [Option<usize>],
    remaining_in_run: &mut [usize],
    solutions: &mut Vec<Vec<String>>,
    budget: &mut SolverBudget,
) -> Result<(), BudgetExceeded> {
    if solutions.len() >= 2 {
        return Ok(());
    }
    budget.tick()?;

    if depth == order.len() {
        let sol: Vec<String> = assigned
            .iter()
            .map(|opt| unique_tiles[opt.expect("assigned")].clone())
            .collect();
        solutions.push(sol);
        return Ok(());
    }

    let bi = order[depth];
    for ti in 0..unique_tiles.len() {
        if counts[ti] == 0 {
            continue;
        }
        counts[ti] -= 1;
        assigned[bi] = Some(ti);

        let mut ok = true;
        for &ri in &blank_runs[bi] {
            remaining_in_run[ri] -= 1;
            if remaining_in_run[ri] == 0 && ok {
                let run = &runs[ri];
                let tokens: Vec<&str> = run
                    .iter()
                    .map(|&(r, c)| {
                        if let Some(&b_idx) = blank_index.get(&(r, c)) {
                            unique_tiles[assigned[b_idx].expect("run complete")].as_str()
                        } else {
                            grid[r][c].as_deref().unwrap_or("")
                        }
                    })
                    .collect();
                if evaluate_equation_tokens(&tokens).is_err() {
                    ok = false;
                }
            }
        }

        if ok {
            solve_crossmath(
                grid,
                runs,
                blank_index,
                blank_runs,
                order,
                unique_tiles,
                depth + 1,
                counts,
                assigned,
                remaining_in_run,
                solutions,
                budget,
            )?;
        }

        for &ri in &blank_runs[bi] {
            remaining_in_run[ri] += 1;
        }
        assigned[bi] = None;
        counts[ti] += 1;

        if solutions.len() >= 2 {
            return Ok(());
        }
    }
    Ok(())
}

pub fn initial_state(_puzzle: &CrossmathPuzzle) -> CrossmathState {
    CrossmathState::default()
}

pub fn apply_action(
    puzzle: &CrossmathPuzzle,
    solution: &CrossmathSolution,
    mut state: CrossmathState,
    action: PlayAction,
) -> Result<(CrossmathState, PlayOutcome), PlayError> {
    let blank_keys: BTreeSet<String> = solution.values.keys().cloned().collect();
    let mut available_counts: BTreeMap<&str, usize> = BTreeMap::new();
    for t in &puzzle.tiles {
        *available_counts.entry(t.as_str()).or_insert(0) += 1;
    }

    match action {
        PlayAction::SaveState { state_data } => {
            let next: CrossmathState = serde_json::from_value(state_data)
                .map_err(|e| PlayError::BadRequest(format!("invalid crossmath state: {e}")))?;
            let mut used: BTreeMap<&str, usize> = BTreeMap::new();
            for (k, v) in &next.values {
                if !blank_keys.contains(k) {
                    return Err(PlayError::BadRequest(format!(
                        "cell '{k}' is not an editable blank"
                    )));
                }
                let count = used.entry(v.as_str()).or_insert(0);
                *count += 1;
                if *count > *available_counts.get(v.as_str()).unwrap_or(&0) {
                    return Err(PlayError::BadRequest(format!(
                        "tile '{v}' used more times than available in tile bank"
                    )));
                }
            }
            let solved = next.values.len() == solution.values.len()
                && solution
                    .values
                    .iter()
                    .all(|(k, v)| next.values.get(k) == Some(v));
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
            for (k, v) in &state.values {
                if solution.values.get(k) != Some(v) {
                    wrong.push(k.clone());
                }
            }
            let mut out = PlayOutcome::simple(ProgressStatus::InProgress);
            out.checks_delta = 1;
            out.wrong_cells = Some(wrong);
            Ok((state, out))
        }
        PlayAction::Hint => {
            let (target_key, target_val) = solution
                .values
                .iter()
                .find(|(k, v)| state.values.get(*k) != Some(*v))
                .map(|(k, v)| (k.clone(), v.clone()))
                .ok_or_else(|| PlayError::BadRequest("board is already complete".to_string()))?;

            // If placing target_val would exceed its count in the tile bank, evict one wrong placement of target_val.
            let current_uses = state
                .values
                .iter()
                .filter(|(k, v)| *k != &target_key && *v == &target_val)
                .count();
            let max_uses = *available_counts.get(target_val.as_str()).unwrap_or(&0);
            if current_uses >= max_uses
                && let Some(evict_key) = state
                    .values
                    .iter()
                    .find(|(k, v)| {
                        *k != &target_key
                            && *v == &target_val
                            && solution.values.get(*k) != Some(*v)
                    })
                    .map(|(k, _)| k.clone())
            {
                state.values.remove(&evict_key);
            }
            state.values.insert(target_key.clone(), target_val.clone());

            let solved = state.values.len() == solution.values.len()
                && solution
                    .values
                    .iter()
                    .all(|(k, v)| state.values.get(k) == Some(v));
            let mut out = PlayOutcome::simple(if solved {
                ProgressStatus::Solved
            } else {
                ProgressStatus::InProgress
            });
            out.hints_delta = 1;
            out.hint_message = Some(format!("Placed {target_val} at cell {target_key}"));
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
            PlayError::BadRequest("action not supported for crossmath".to_string()),
        ),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn verifies_unique_crossmath_and_rejects_adjacent_number_merge() {
        // Horizontal row 0: [3] + [5] = [8]
        // Vertical col 0:   [3] * [4] = [12]
        // Horizontal row 2: [4] + [2] = [6]  (wait: col 0 row 2 is 4, so row 2 is 4+2=6; col 2 is 5.. wait)
        // Let's make a clean 5x5 crossword:
        // Row 0: "" + "" = "10"   (3 + 7 = 10)
        // Col 0: "" * "2" = "6"   (3 * 2 = 6) -> row 0 col 0 = 3, row 1 col 0 = *, row 2 col 0 = 2, row 3 col 0 = =, row 4 col 0 = 6
        // Row 4: "6" + "" = "11"  (6 + 5 = 11) -> row 4 col 2 = 5
        // Col 2: "" - "2" = "5"   (7 - 2 = 5) -> row 0 col 2 = 7, row 1 col 2 = -, row 2 col 2 = 2, row 3 col 2 = =, row 4 col 2 = 5
        let grid = vec![
            vec![
                Some("".into()),
                Some("+".into()),
                Some("".into()),
                Some("=".into()),
                Some("10".into()),
            ],
            vec![Some("*".into()), None, Some("-".into()), None, None],
            vec![Some("2".into()), None, Some("2".into()), None, None],
            vec![Some("=".into()), None, Some("=".into()), None, None],
            vec![
                Some("6".into()),
                Some("+".into()),
                Some("".into()),
                Some("=".into()),
                Some("11".into()),
            ],
        ];
        let p = CrossmathPuzzle {
            rows: 5,
            cols: 5,
            grid,
            tiles: vec!["3".into(), "5".into(), "7".into()],
        };
        let s = CrossmathSolution {
            values: BTreeMap::from([
                ("0,0".into(), "3".into()),
                ("0,2".into(), "7".into()),
                ("4,2".into(), "5".into()),
            ]),
        };
        assert!(verify(&p, &s).is_empty(), "{:?}", verify(&p, &s));

        // Putting a stray fixed digit next to "2" forms a length-2 invalid run -> rejected.
        let mut bad = p.clone();
        bad.grid[2][1] = Some("9".into());
        let errs = verify(&bad, &s);
        assert!(errs.iter().any(|e| e.code == "invalid_equation_run"));

        // Exercise apply_action: tile-multiplicity check, Check, Hint eviction, Reset, and Solve.
        let st = initial_state(&p);
        let overused = apply_action(
            &p,
            &s,
            st.clone(),
            PlayAction::SaveState {
                state_data: serde_json::json!({ "values": { "0,0": "3", "0,2": "3" } }),
            },
        );
        assert!(matches!(overused, Err(PlayError::BadRequest(_))));

        // Put "3" in wrong cell "0,2"; Check flags it; Hint places "3" at "0,0" and evicts "0,2".
        let (st, _) = apply_action(
            &p,
            &s,
            st,
            PlayAction::SaveState {
                state_data: serde_json::json!({ "values": { "0,2": "3" } }),
            },
        )
        .unwrap();
        let (st, chk) = apply_action(&p, &s, st, PlayAction::Check).unwrap();
        assert_eq!(chk.wrong_cells, Some(vec!["0,2".to_string()]));

        let (st, hint) = apply_action(&p, &s, st, PlayAction::Hint).unwrap();
        assert_eq!(hint.hints_delta, 1);
        assert_eq!(st.values.get("0,0").map(String::as_str), Some("3"));
        assert!(!st.values.contains_key("0,2"));

        let (reset_st, reset_out) = apply_action(&p, &s, st, PlayAction::Reset).unwrap();
        assert!(reset_out.previous_state_data.is_some());
        assert!(reset_st.values.is_empty());

        let (_, win) = apply_action(
            &p,
            &s,
            reset_st,
            PlayAction::SaveState {
                state_data: serde_json::json!({ "values": { "0,0": "3", "0,2": "7", "4,2": "5" } }),
            },
        )
        .unwrap();
        assert_eq!(win.status, ProgressStatus::Solved);
    }
}
