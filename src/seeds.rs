//! Curated, verified initial seed pack and game schema documentation.

use schemars::JsonSchema;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use sqlx::PgPool;
use utoipa::ToSchema;

use crate::puzzles::{Difficulty, GameType, verify_puzzle};

const SEEDS_JSON: &str = include_str!("../seeds/puzzles.json");

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SeedPuzzle {
    pub seed_key: String,
    pub game_type: GameType,
    pub difficulty: Difficulty,
    pub title: String,
    #[serde(default)]
    pub author_note: Option<String>,
    #[serde(default)]
    pub tags: Vec<String>,
    pub puzzle_data: Value,
    pub solution_data: Value,
}

#[derive(Debug, Clone, Serialize, Deserialize, ToSchema, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct GameSchemaExample {
    pub difficulty: Difficulty,
    pub title: String,
    pub puzzle_data: Value,
    pub solution_data: Value,
}

#[derive(Debug, Clone, Serialize, Deserialize, ToSchema, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct GameSchemaDoc {
    pub game_type: GameType,
    pub display_name: String,
    pub summary: String,
    pub verifier_rules: Vec<String>,
    pub allowed_actions: Vec<String>,
    pub examples: Vec<GameSchemaExample>,
}

pub fn load_seeds() -> Vec<SeedPuzzle> {
    serde_json::from_str(SEEDS_JSON).expect("embedded seeds/puzzles.json must be valid JSON")
}

/// Documentation-only verified examples (never seeded into the playable puzzle bank)
/// so `/api/puzzles/schemas` cannot leak answers to playable puzzles.
fn doc_example(gt: GameType) -> GameSchemaExample {
    use serde_json::json;
    match gt {
        GameType::Nerdle => GameSchemaExample {
            difficulty: Difficulty::Easy,
            title: "Example Nerdle".to_string(),
            puzzle_data: json!({ "length": 6, "maxGuesses": 6 }),
            solution_data: json!({ "equation": "6+7=13" }),
        },
        GameType::Crossmath => GameSchemaExample {
            difficulty: Difficulty::Easy,
            title: "Example Crossmath".to_string(),
            puzzle_data: json!({
                "rows": 5,
                "cols": 5,
                "grid": [
                    ["", "+", "", "=", "9"],
                    ["*", null, "-", null, null],
                    ["2", null, "1", null, null],
                    ["=", null, "=", null, null],
                    ["8", "+", "", "=", "12"]
                ],
                "tiles": ["4", "4", "5"]
            }),
            solution_data: json!({
                "values": { "0,0": "4", "0,2": "5", "4,2": "4" }
            }),
        },
        GameType::NoTouch => GameSchemaExample {
            difficulty: Difficulty::Easy,
            title: "Example No-Touch 1-9".to_string(),
            puzzle_data: json!({
                "nodes": [
                    { "id": 0, "x": 1, "y": 1, "given": 2 },
                    { "id": 1, "x": 4, "y": 1, "given": 6 },
                    { "id": 2, "x": 7, "y": 1, "given": 4 },
                    { "id": 3, "x": 1, "y": 4, "given": null },
                    { "id": 4, "x": 4, "y": 4, "given": 1 },
                    { "id": 5, "x": 7, "y": 4, "given": null },
                    { "id": 6, "x": 1, "y": 7, "given": 3 },
                    { "id": 7, "x": 4, "y": 7, "given": null },
                    { "id": 8, "x": 7, "y": 7, "given": 7 }
                ],
                "edges": [
                    [0,1],[1,2],[3,4],[4,5],[6,7],[7,8],
                    [0,3],[3,6],[1,4],[4,7],[2,5],[5,8],
                    [1,3],[1,5],[3,7],[5,7]
                ]
            }),
            solution_data: json!({ "values": [2, 6, 4, 8, 1, 9, 3, 5, 7] }),
        },
        GameType::EquationSearch => GameSchemaExample {
            difficulty: Difficulty::Easy,
            title: "Example Equation Search".to_string(),
            puzzle_data: json!({
                "rows": 5,
                "cols": 5,
                "grid": [
                    ["8", "-", "4", "9", "6"],
                    ["3", "7", "1", "=", "6"],
                    ["2", "+", "5", "=", "7"],
                    ["2", "+", "5", "8", "3"],
                    ["1", "9", "4", "=", "7"]
                ],
                "targets": [7, 6]
            }),
            solution_data: json!({
                "equations": [
                    { "text": "2+5=7", "start": [2, 0], "end": [2, 4] },
                    { "text": "1+5=6", "start": [4, 0], "end": [0, 4] }
                ]
            }),
        },
        GameType::Kenken => GameSchemaExample {
            difficulty: Difficulty::Easy,
            title: "Example KenKen".to_string(),
            puzzle_data: json!({
                "size": 3,
                "cages": [
                    { "target": 5, "op": "+", "cells": [[0, 0], [0, 1]] },
                    { "target": 1, "op": "=", "cells": [[0, 2]] },
                    { "target": 2, "op": "*", "cells": [[1, 0], [2, 0]] },
                    { "target": 1, "op": "-", "cells": [[1, 1], [1, 2]] },
                    { "target": 4, "op": "+", "cells": [[2, 1], [2, 2]] }
                ]
            }),
            solution_data: json!({
                "grid": [[3, 2, 1], [1, 3, 2], [2, 1, 3]]
            }),
        },
        GameType::MiniSudoku => GameSchemaExample {
            difficulty: Difficulty::Easy,
            title: "Example Mini Sudoku".to_string(),
            puzzle_data: json!({
                "size": 4,
                "givens": [
                    [2, null, null, 1],
                    [null, 1, 2, null],
                    [null, 2, null, 4],
                    [1, null, 3, null]
                ]
            }),
            solution_data: json!({
                "grid": [
                    [2, 3, 4, 1],
                    [4, 1, 2, 3],
                    [3, 2, 1, 4],
                    [1, 4, 3, 2]
                ]
            }),
        },
        GameType::Digits => GameSchemaExample {
            difficulty: Difficulty::Easy,
            title: "Example Digits".to_string(),
            puzzle_data: json!({
                "numbers": [2, 3, 5, 7, 10, 25],
                "target": 85
            }),
            solution_data: json!({
                "steps": [
                    { "left": 5, "op": "*", "right": 1 },
                    { "left": 6, "op": "+", "right": 4 }
                ]
            }),
        },
        GameType::Make1 => GameSchemaExample {
            difficulty: Difficulty::Easy,
            title: "Example Make 1".to_string(),
            puzzle_data: json!({
                "numbers": [3, 5, 7, 9]
            }),
            solution_data: json!({
                "expression": "(9 - 7) / (5 - 3)"
            }),
        },
    }
}

/// Build schema documentation for all games (or one specific game) using dedicated doc-only examples.
pub fn game_schema_docs(filter: Option<GameType>) -> Vec<GameSchemaDoc> {
    GameType::ALL
        .into_iter()
        .filter(|gt| filter.is_none_or(|f| f == *gt))
        .map(|gt| {
            let examples = vec![doc_example(gt)];

            let (summary, rules) = match gt {
                GameType::Nerdle => (
                    "Guess a hidden canonical ASCII math equation with Wordle-style green/yellow/gray feedback.",
                    vec![
                        "puzzleData: { length: 6..=8, maxGuesses: 4..=8 }.",
                        "solutionData: { equation: string } of exact length puzzleData.length.",
                        "ASCII only (0-9, +, -, *, /, =). Standard precedence (* and / bind tighter than + and -, e.g. 2+3*4=14, NOT 20).",
                        "No leading zeros (e.g. 05), no unary signs, no zero divisors, exactly one '=' with a plain non-negative integer RHS, and at least one operator on LHS.",
                    ],
                ),
                GameType::Crossmath => (
                    "Intersecting horizontal and vertical equations on a crossword grid filled from a numeric tile bank.",
                    vec![
                        "puzzleData: { rows: 3..=9, cols: 3..=9, grid: (string|null)[][], tiles: string[] }. null = wall, \"\" = blank slot, non-empty = fixed token.",
                        "solutionData: { values: { \"r,c\": \"number\" } } matching every blank slot 1-to-1; sorted values must match puzzleData.tiles.",
                        "Every maximal horizontal or vertical run of length >= 2 must be a valid token equation (standard precedence: * and / before + and -, e.g. 2+3*4=14).",
                        "All playable cells must form one 4-connected component, and the tile placement must have a unique solution.",
                    ],
                ),
                GameType::NoTouch => (
                    "Place digits 1-9 into 9 connected nodes so no two edge-connected nodes have consecutive values (|a - b| != 1).",
                    vec![
                        "puzzleData: { nodes: [{ id: 0..9, x: 0..=10, y: 0..=10, given: 1..=9 | null }], edges: [[u, v]] }.",
                        "solutionData: { values: number[9] } (permutation of 1..=9 matching all givens).",
                        "Graph must be simple, undirected, connected, with distinct node coordinates and no edge passing through a third node's center.",
                        "Every edge [u, v] must satisfy |values[u] - values[v]| != 1, and the puzzle must have a unique solution.",
                    ],
                ),
                GameType::EquationSearch => (
                    "Find hidden valid equations along straight 8-directional lines in a grid of digits and operators.",
                    vec![
                        "puzzleData: { rows: 5..=8, cols: 5..=8, grid: string[][], targets: number[] } (single ASCII char per cell, 2..=8 targets).",
                        "solutionData: { equations: [{ text, start: [r, c], end: [r, c] }] }.",
                        "Each witness must follow a straight 8-way line of length >= 5, spell a valid standard-precedence equation matching grid cells, and use distinct paths.",
                        "Sorted witness RHS results must match sorted puzzleData.targets.",
                        "Vary equation placement across interior rows, columns, diagonals, and directions instead of always anchoring on row 0 or [0, 0].",
                    ],
                ),
                GameType::Kenken => (
                    "Fill an N×N Latin square (1..N once per row and column) satisfying outlined operation cages.",
                    vec![
                        "puzzleData: { size: 3..=6, cages: [{ target: number, op: \"=\"|\"+\"|\"-\"|\"*\"|\"/\", cells: [[r, c]] }] }.",
                        "solutionData: { grid: number[][] } (N×N Latin square of 1..=N).",
                        "Cages must partition the entire grid with 4-connected cells ('=' len 1; '-' and '/' len 2; '+' and '*' len 2..=6).",
                        "Every cage must evaluate to its target and the puzzle must have a unique solution.",
                    ],
                ),
                GameType::MiniSudoku => (
                    "Fast 4×4 (2×2 boxes) or 6×6 (2×3 boxes) Sudoku rounds.",
                    vec![
                        "puzzleData: { size: 4 | 6, givens: (number|null)[][] }.",
                        "solutionData: { grid: number[][] }.",
                        "Every row, column, and box (2×2 for 4×4, 2×3 for 6×6) must contain 1..=size once, givens must match solution, and the puzzle must have a unique solution.",
                    ],
                ),
                GameType::Digits => (
                    "NYTimes-style number combiner: merge any subset of 6 numbers with +, -, *, / to reach the exact target.",
                    vec![
                        "puzzleData: { numbers: number[6] (each 1..=999), target: 1..=99999 (not already in numbers) }.",
                        "solutionData: { steps: [{ left, op, right }] } (1..=5 steps; op in '+', '-', '*', '/').",
                        "Tile IDs 0..5 are the initial numbers; step i creates tile ID 6+i and consumes both left and right tiles (no tile reuse).",
                        "Every intermediate result must be a positive whole number (exact division only, <= 10^12), and the first step reaching target must be the last step.",
                    ],
                ),
                GameType::Make1 => (
                    "Family game: combine every starting number (1..=10) once into a valid expression that equals 1.",
                    vec![
                        "puzzleData: { numbers: number[] } with each number in 1..=10 (4 numbers for easy/medium, 5 numbers for hard).",
                        "solutionData: { expression: string } (canonical ASCII <= 128 bytes, <= 40 tokens, using every starting number once).",
                        "Allowed operators: +, -, *, /, ^ (integer exponent |e| <= 32, right-associative, no 0^0), sqrt (exact rational square roots only), ! (integer 0..=20), and parentheses ( ). Intermediate rational numerators and denominators must fit in signed 128-bit integers.",
                        "No unary minus, no digit concatenation, and no implicit multiplication. Any valid expression equal to 1 solves the puzzle in gameplay.",
                    ],
                ),
            };

            GameSchemaDoc {
                game_type: gt,
                display_name: gt.display_name().to_string(),
                summary: summary.to_string(),
                verifier_rules: rules.into_iter().map(String::from).collect(),
                allowed_actions: gt
                    .allowed_actions()
                    .iter()
                    .map(|s| (*s).to_string())
                    .collect(),
                examples,
            }
        })
        .collect()
}

/// Idempotently insert all embedded seed puzzles and refresh any unplayed active seed whose
/// embedded definition changed. Returns the number of newly inserted seed rows.
/// Uses `ON CONFLICT DO NOTHING` (no target) and guards updates against existing `puzzle_progress`
/// rows and active fingerprint collisions so neither repeated startup nor user progress or
/// MCP-created puzzles can fail startup or resurrect archived/deleted seeds.
pub async fn ensure_seeded(pool: &PgPool) -> Result<usize, sqlx::Error> {
    let seeds = load_seeds();
    let mut inserted = 0usize;
    for seed in seeds {
        let verified = verify_puzzle(
            seed.game_type,
            seed.difficulty,
            &seed.puzzle_data,
            &seed.solution_data,
        )
        .expect("embedded seed puzzle failed verification");
        let res = sqlx::query(
            r#"
            INSERT INTO puzzles (
                seed_key,
                game_type,
                difficulty,
                title,
                author_note,
                tags,
                puzzle_data,
                solution_data,
                fingerprint,
                status
            )
            VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'active')
            ON CONFLICT DO NOTHING
            "#,
        )
        .bind(&seed.seed_key)
        .bind(seed.game_type.as_str())
        .bind(seed.difficulty.as_str())
        .bind(&seed.title)
        .bind(&seed.author_note)
        .bind(&seed.tags)
        .bind(&verified.puzzle_data)
        .bind(&verified.solution_data)
        .bind(&verified.fingerprint)
        .execute(pool)
        .await?;
        if res.rows_affected() > 0 {
            inserted += res.rows_affected() as usize;
            continue;
        }

        // Refresh existing active, unplayed seed rows when an embedded seed definition changes.
        // Acquire FOR UPDATE on the puzzle row first (matching play_puzzle's FOR SHARE lock) so a
        // concurrent first move cannot read the old grid before refresh commits, then recheck
        // puzzle_progress in a separate statement after the lock is held.
        let mut tx = pool.begin().await?;
        let candidate_id: Option<uuid::Uuid> = sqlx::query_scalar(
            r#"
            SELECT id
            FROM puzzles
            WHERE seed_key = $1
              AND deleted_at IS NULL
              AND status = 'active'
              AND (
                  puzzle_data IS DISTINCT FROM $2
                  OR solution_data IS DISTINCT FROM $3
                  OR fingerprint IS DISTINCT FROM $4
              )
            FOR UPDATE
            "#,
        )
        .bind(&seed.seed_key)
        .bind(&verified.puzzle_data)
        .bind(&verified.solution_data)
        .bind(&verified.fingerprint)
        .fetch_optional(&mut *tx)
        .await?;

        let Some(puzzle_id) = candidate_id else {
            tx.rollback().await?;
            continue;
        };

        let update_res = sqlx::query(
            r#"
            UPDATE puzzles
            SET puzzle_data = $2,
                solution_data = $3,
                fingerprint = $4,
                author_note = $5,
                updated_at = now()
            WHERE id = $1
              AND NOT EXISTS (
                  SELECT 1 FROM puzzle_progress pp WHERE pp.puzzle_id = puzzles.id
              )
              AND NOT EXISTS (
                  SELECT 1 FROM puzzles other
                  WHERE other.fingerprint = $4
                    AND other.deleted_at IS NULL
                    AND other.id <> puzzles.id
              )
            "#,
        )
        .bind(puzzle_id)
        .bind(&verified.puzzle_data)
        .bind(&verified.solution_data)
        .bind(&verified.fingerprint)
        .bind(&seed.author_note)
        .execute(&mut *tx)
        .await;

        match update_res {
            Ok(_) => tx.commit().await?,
            Err(sqlx::Error::Database(db_err))
                if db_err.code().as_deref() == Some("23505")
                    && db_err.constraint() == Some("puzzles_active_fingerprint_uidx") =>
            {
                tx.rollback().await?;
            }
            Err(err) => return Err(err),
        }
    }
    Ok(inserted)
}

#[cfg(test)]
mod tests {
    use std::collections::BTreeSet;

    use super::*;

    #[test]
    fn all_embedded_seeds_verify_and_cover_every_game_and_difficulty() {
        let seeds = load_seeds();
        assert_eq!(
            seeds.len(),
            48,
            "expected 8 games x 3 difficulties x 2 seeds"
        );

        let mut seen_keys = BTreeSet::new();
        let mut seen_fps = BTreeSet::new();

        for seed in &seeds {
            assert!(
                seen_keys.insert(seed.seed_key.clone()),
                "duplicate seed_key {}",
                seed.seed_key
            );
            let verified = verify_puzzle(
                seed.game_type,
                seed.difficulty,
                &seed.puzzle_data,
                &seed.solution_data,
            )
            .unwrap_or_else(|errs| {
                panic!(
                    "seed '{}' ({:?}/{:?}) failed verification: {:#?}",
                    seed.seed_key, seed.game_type, seed.difficulty, errs
                )
            });
            assert!(
                seen_fps.insert(verified.fingerprint),
                "duplicate fingerprint for seed {}",
                seed.seed_key
            );
        }

        for gt in GameType::ALL {
            for diff in Difficulty::ALL {
                let count = seeds
                    .iter()
                    .filter(|s| s.game_type == gt && s.difficulty == diff)
                    .count();
                assert_eq!(
                    count, 2,
                    "expected 2 seeds for {:?}/{:?}, found {count}",
                    gt, diff
                );
            }
        }
    }

    #[test]
    fn schema_docs_verify_and_never_overlap_playable_seeds() {
        let seeds = load_seeds();
        let seed_fps: BTreeSet<String> = seeds
            .iter()
            .map(|s| {
                verify_puzzle(s.game_type, s.difficulty, &s.puzzle_data, &s.solution_data)
                    .unwrap()
                    .fingerprint
            })
            .collect();

        let docs = game_schema_docs(None);
        assert_eq!(docs.len(), 8);
        for doc in docs {
            assert!(
                !doc.examples.is_empty(),
                "{:?} missing example",
                doc.game_type
            );
            for ex in &doc.examples {
                let verified = verify_puzzle(
                    doc.game_type,
                    ex.difficulty,
                    &ex.puzzle_data,
                    &ex.solution_data,
                )
                .unwrap_or_else(|errs| {
                    panic!(
                        "doc example for {:?} failed verification: {errs:#?}",
                        doc.game_type
                    )
                });
                assert!(
                    !seed_fps.contains(&verified.fingerprint),
                    "doc example for {:?} must not duplicate a playable seed",
                    doc.game_type
                );
            }
        }
    }

    #[test]
    fn equation_search_seeds_and_schema_vary_placement() {
        let eq_seeds: Vec<_> = load_seeds()
            .into_iter()
            .filter(|s| s.game_type == GameType::EquationSearch)
            .collect();
        assert_eq!(eq_seeds.len(), 6);

        let mut has_interior_row = false;
        let mut has_interior_col = false;
        let mut has_diagonal = false;
        let mut has_reversed = false;
        let mut boards_without_top_row = 0usize;

        for seed in &eq_seeds {
            let puzzle: crate::puzzles::eqsearch::EquationSearchPuzzle =
                serde_json::from_value(seed.puzzle_data.clone()).unwrap();
            let solution: crate::puzzles::eqsearch::EquationSearchSolution =
                serde_json::from_value(seed.solution_data.clone()).unwrap();

            let mut seed_has_top_row_witness = false;
            let mut seed_has_interior_or_diag = false;

            for eq in &solution.equations {
                let [r0, c0] = eq.start;
                let [r1, c1] = eq.end;
                assert!(
                    !(r0 == 0 && r1 == 0 && c0 == 0),
                    "seed '{}' must not anchor a top-row equation at [0, 0]",
                    seed.seed_key
                );
                if r0 == 0 && r1 == 0 {
                    seed_has_top_row_witness = true;
                }
                if r0 == r1 && r0 > 0 && r0 + 1 < puzzle.rows {
                    has_interior_row = true;
                    seed_has_interior_or_diag = true;
                }
                if c0 == c1 && c0 > 0 && c0 + 1 < puzzle.cols {
                    has_interior_col = true;
                    seed_has_interior_or_diag = true;
                }
                if r0 != r1 && c0 != c1 {
                    has_diagonal = true;
                    seed_has_interior_or_diag = true;
                }
                if r1 < r0 || c1 < c0 {
                    has_reversed = true;
                }
            }

            assert!(
                seed_has_interior_or_diag,
                "seed '{}' should include at least one interior row/column or diagonal equation",
                seed.seed_key
            );
            let top_row_has_target_eq = (0..puzzle.cols).any(|start_c| {
                ((start_c + 4)..puzzle.cols).any(|end_c| {
                    let fwd: String = puzzle.grid[0][start_c..=end_c]
                        .iter()
                        .map(String::as_str)
                        .collect();
                    let rev: String = fwd.chars().rev().collect();
                    [fwd, rev].into_iter().any(|candidate| {
                        crate::puzzles::expr::evaluate_equation_str(&candidate)
                            .is_ok_and(|rhs| puzzle.targets.contains(&rhs))
                    })
                })
            });
            if !seed_has_top_row_witness && !top_row_has_target_eq {
                boards_without_top_row += 1;
            }
        }

        assert!(
            boards_without_top_row >= 5,
            "most Equation Search seeds should have no top-row equation (got {boards_without_top_row}/6)"
        );
        assert!(
            has_interior_row,
            "seeds must include interior row equations"
        );
        assert!(
            has_interior_col,
            "seeds must include interior column equations"
        );
        assert!(has_diagonal, "seeds must include diagonal equations");
        assert!(
            has_reversed,
            "seeds must include reversed-direction equations"
        );

        let docs = game_schema_docs(Some(GameType::EquationSearch));
        assert_eq!(docs.len(), 1);
        let doc = &docs[0];
        let ex = &doc.examples[0];
        let ex_puzzle: crate::puzzles::eqsearch::EquationSearchPuzzle =
            serde_json::from_value(ex.puzzle_data.clone()).unwrap();
        let ex_solution: crate::puzzles::eqsearch::EquationSearchSolution =
            serde_json::from_value(ex.solution_data.clone()).unwrap();
        assert!(
            ex_solution
                .equations
                .iter()
                .all(|eq| !(eq.start[0] == 0 && eq.end[0] == 0)),
            "Equation Search schema example must not place an equation along row 0"
        );
        assert!(
            ex_solution.equations.iter().any(|eq| {
                let [r0, c0] = eq.start;
                let [r1, c1] = eq.end;
                (r0 == r1 && r0 > 0 && r0 + 1 < ex_puzzle.rows)
                    || (c0 == c1 && c0 > 0 && c0 + 1 < ex_puzzle.cols)
                    || (r0 != r1 && c0 != c1)
            }),
            "Equation Search schema example should demonstrate interior or diagonal placement"
        );
        assert!(
            doc.verifier_rules
                .iter()
                .any(|r| r.contains("interior") && r.contains("diagonal")),
            "Equation Search schema rules should guide varying placement across interior rows, columns, and diagonals"
        );
    }
}
