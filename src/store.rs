//! PostgreSQL persistence for puzzles, per-user progress, inventory, and streak stats.

use chrono::{DateTime, Duration, NaiveDate, Utc};
use schemars::JsonSchema;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use sqlx::{FromRow, PgPool};
use utoipa::ToSchema;
use uuid::Uuid;

use crate::puzzles::{
    Difficulty, GameType, PlayAction, PlayError, ProgressStatus, PuzzleStatus, VerifyError,
    apply_play_action, initial_state, verify_puzzle,
};
use rust_home_server::routes::ApiError;

pub const MAX_BATCH_SIZE: usize = 50;

#[derive(Debug, Clone, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct PuzzleSummary {
    pub id: Uuid,
    pub game_type: GameType,
    pub difficulty: Difficulty,
    pub title: Option<String>,
    pub author_note: Option<String>,
    pub tags: Vec<String>,
    pub status: PuzzleStatus,
    pub progress_status: Option<ProgressStatus>,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
}

#[derive(Debug, Clone, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct InventoryBucket {
    pub game_type: GameType,
    pub difficulty: Difficulty,
    pub total: i64,
    pub unsolved: i64,
    pub in_progress: i64,
    pub solved: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct StreakStats {
    pub current_streak: i64,
    pub best_streak: i64,
    pub solved_today: i64,
    pub total_solved: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct OverviewResponse {
    pub stats: StreakStats,
    pub inventory: Vec<InventoryBucket>,
    pub resume_puzzle: Option<PuzzleSummary>,
}

#[derive(Debug, Clone, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct PuzzleListResponse {
    pub puzzles: Vec<PuzzleSummary>,
    pub total: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct PlayProgressView {
    pub status: ProgressStatus,
    pub has_started: bool,
    pub state_data: Value,
    pub hints_used: i32,
    pub checks_used: i32,
    pub solved_on: Option<NaiveDate>,
    pub completed_at: Option<DateTime<Utc>>,
    pub updated_at: Option<DateTime<Utc>>,
}

#[derive(Debug, Clone, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct PlaySessionResponse {
    pub puzzle: PuzzleSummary,
    pub puzzle_data: Value,
    pub allowed_actions: Vec<String>,
    pub progress: PlayProgressView,
    /// Populated ONLY once `progress.status` is `solved` or `given_up`.
    pub solution: Option<Value>,
    pub wrong_cells: Option<Vec<String>>,
    pub hint_message: Option<String>,
    pub previous_state_data: Option<Value>,
}

#[derive(Debug, Clone, Serialize, Deserialize, ToSchema, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct CreatePuzzleInput {
    pub game_type: GameType,
    pub difficulty: Difficulty,
    #[serde(default)]
    pub title: Option<String>,
    #[serde(default)]
    pub author_note: Option<String>,
    #[serde(default)]
    pub tags: Vec<String>,
    pub puzzle_data: Value,
    pub solution_data: Value,
}

#[derive(Debug, Clone, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct BatchCreateRequest {
    pub puzzles: Vec<CreatePuzzleInput>,
    #[serde(default)]
    pub dry_run: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct BatchCreateItemResult {
    pub index: usize,
    pub ok: bool,
    pub id: Option<Uuid>,
    pub errors: Vec<VerifyError>,
}

#[derive(Debug, Clone, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct BatchCreateResponse {
    pub dry_run: bool,
    pub created_count: usize,
    pub failed_count: usize,
    pub results: Vec<BatchCreateItemResult>,
}

#[derive(Debug, Clone, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct UpdatePuzzleRequest {
    #[serde(default)]
    pub status: Option<PuzzleStatus>,
    #[serde(default)]
    pub title: Option<String>,
    #[serde(default)]
    pub author_note: Option<String>,
    #[serde(default)]
    pub tags: Option<Vec<String>>,
    #[serde(default)]
    pub expected_updated_at: Option<DateTime<Utc>>,
}

#[derive(Debug, Clone, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct LifecycleRequest {
    #[serde(default)]
    pub expected_updated_at: Option<DateTime<Utc>>,
}

#[derive(Debug, FromRow)]
struct PuzzleRow {
    id: Uuid,
    game_type: String,
    difficulty: String,
    title: Option<String>,
    author_note: Option<String>,
    tags: Vec<String>,
    puzzle_data: Value,
    solution_data: Value,
    status: String,
    created_at: DateTime<Utc>,
    updated_at: DateTime<Utc>,
}

#[derive(Debug, FromRow)]
struct PuzzleSummaryRow {
    id: Uuid,
    game_type: String,
    difficulty: String,
    title: Option<String>,
    author_note: Option<String>,
    tags: Vec<String>,
    status: String,
    progress_status: Option<String>,
    created_at: DateTime<Utc>,
    updated_at: DateTime<Utc>,
}

#[derive(Debug, FromRow)]
struct ProgressRow {
    status: String,
    state_data: Value,
    hints_used: i32,
    checks_used: i32,
    solved_on: Option<NaiveDate>,
    completed_at: Option<DateTime<Utc>>,
    updated_at: DateTime<Utc>,
}

#[derive(Debug, FromRow)]
struct InventoryRow {
    game_type: String,
    difficulty: String,
    total: i64,
    in_progress: i64,
    solved: i64,
    unsolved: i64,
}

fn row_to_summary(row: PuzzleSummaryRow) -> Result<PuzzleSummary, ApiError> {
    let game_type = GameType::parse(&row.game_type)
        .ok_or_else(|| ApiError::internal("corrupt game_type in db"))?;
    let difficulty = Difficulty::parse(&row.difficulty)
        .ok_or_else(|| ApiError::internal("corrupt difficulty in db"))?;
    let status = PuzzleStatus::parse(&row.status)
        .ok_or_else(|| ApiError::internal("corrupt status in db"))?;
    let progress_status = match row.progress_status.as_deref() {
        Some(s) => Some(
            ProgressStatus::parse(s)
                .ok_or_else(|| ApiError::internal("corrupt progress_status in db"))?,
        ),
        None => None,
    };
    Ok(PuzzleSummary {
        id: row.id,
        game_type,
        difficulty,
        title: row.title,
        author_note: row.author_note,
        tags: row.tags,
        status,
        progress_status,
        created_at: row.created_at,
        updated_at: row.updated_at,
    })
}

fn puzzle_row_to_summary(
    row: &PuzzleRow,
    progress_status: Option<ProgressStatus>,
) -> Result<PuzzleSummary, ApiError> {
    let game_type = GameType::parse(&row.game_type)
        .ok_or_else(|| ApiError::internal("corrupt game_type in db"))?;
    let difficulty = Difficulty::parse(&row.difficulty)
        .ok_or_else(|| ApiError::internal("corrupt difficulty in db"))?;
    let status = PuzzleStatus::parse(&row.status)
        .ok_or_else(|| ApiError::internal("corrupt status in db"))?;
    Ok(PuzzleSummary {
        id: row.id,
        game_type,
        difficulty,
        title: row.title.clone(),
        author_note: row.author_note.clone(),
        tags: row.tags.clone(),
        status,
        progress_status,
        created_at: row.created_at,
        updated_at: row.updated_at,
    })
}

/// Clamp optional client `localDate` to `UTC today ± 1 day` so local-time streaks are accurate
/// without allowing arbitrary date spoofing.
pub fn resolve_local_date(local_date: Option<NaiveDate>) -> NaiveDate {
    let utc_today = Utc::now().date_naive();
    match local_date {
        Some(d) if (d - utc_today).num_days().abs() <= 1 => d,
        _ => utc_today,
    }
}

fn compute_streaks(dates_desc: &[NaiveDate], today: NaiveDate) -> (i64, i64) {
    if dates_desc.is_empty() {
        return (0, 0);
    }

    // Current streak: ignore any dates after caller's `today` (possible across UTC +/- 1 day).
    // Active if solved today or yesterday (so a morning check doesn't show 0).
    let mut current = 0i64;
    let anchor = dates_desc
        .iter()
        .copied()
        .find(|&date| date <= today)
        .filter(|&date| date == today || date == today - Duration::days(1));

    if let Some(mut expected) = anchor {
        for &d in dates_desc {
            if d > expected {
                continue;
            }
            if d == expected {
                current += 1;
                expected -= Duration::days(1);
            } else {
                break;
            }
        }
    }

    // Best streak across all distinct solved dates.
    let mut best = 1i64;
    let mut run = 1i64;
    for pair in dates_desc.windows(2) {
        if (pair[0] - pair[1]).num_days() == 1 {
            run += 1;
            if run > best {
                best = run;
            }
        } else {
            run = 1;
        }
    }

    (current, best)
}

pub async fn get_overview(
    pool: &PgPool,
    user_id: Uuid,
    local_date: Option<NaiveDate>,
) -> Result<OverviewResponse, ApiError> {
    let today = resolve_local_date(local_date);

    // Distinct solved dates for streaks (intentionally does NOT filter on puzzles.deleted_at
    // so deleting a puzzle never erases a user's historical streak or solve totals).
    let solved_dates: Vec<NaiveDate> = sqlx::query_scalar(
        r#"
        SELECT DISTINCT solved_on
        FROM puzzle_progress
        WHERE user_id = $1 AND status = 'solved' AND solved_on IS NOT NULL
        ORDER BY solved_on DESC
        "#,
    )
    .bind(user_id)
    .fetch_all(pool)
    .await
    .map_err(|_| ApiError::internal("failed to load streak dates"))?;

    let (current_streak, best_streak) = compute_streaks(&solved_dates, today);

    let (total_solved, solved_today): (i64, i64) = sqlx::query_as(
        r#"
        SELECT
            COUNT(*)::BIGINT AS total_solved,
            COUNT(*) FILTER (WHERE solved_on = $2)::BIGINT AS solved_today
        FROM puzzle_progress
        WHERE user_id = $1 AND status = 'solved'
        "#,
    )
    .bind(user_id)
    .bind(today)
    .fetch_one(pool)
    .await
    .map_err(|_| ApiError::internal("failed to load solve counts"))?;

    let raw_inv: Vec<InventoryRow> = sqlx::query_as(
        r#"
        SELECT
            p.game_type,
            p.difficulty,
            COUNT(*)::BIGINT AS total,
            COUNT(*) FILTER (WHERE pp.status = 'in_progress')::BIGINT AS in_progress,
            COUNT(*) FILTER (WHERE pp.status = 'solved')::BIGINT AS solved,
            COUNT(*) FILTER (WHERE pp.puzzle_id IS NULL)::BIGINT AS unsolved
        FROM puzzles p
        LEFT JOIN puzzle_progress pp
            ON pp.puzzle_id = p.id AND pp.user_id = $1
        WHERE p.deleted_at IS NULL AND p.status = 'active'
        GROUP BY p.game_type, p.difficulty
        "#,
    )
    .bind(user_id)
    .fetch_all(pool)
    .await
    .map_err(|_| ApiError::internal("failed to load puzzle inventory"))?;

    // Emit all 24 (game_type, difficulty) buckets in deterministic order.
    let mut inventory = Vec::with_capacity(GameType::ALL.len() * Difficulty::ALL.len());
    for gt in GameType::ALL {
        for diff in Difficulty::ALL {
            let found = raw_inv
                .iter()
                .find(|r| r.game_type == gt.as_str() && r.difficulty == diff.as_str());
            inventory.push(InventoryBucket {
                game_type: gt,
                difficulty: diff,
                total: found.map_or(0, |r| r.total),
                unsolved: found.map_or(0, |r| r.unsolved),
                in_progress: found.map_or(0, |r| r.in_progress),
                solved: found.map_or(0, |r| r.solved),
            });
        }
    }

    let resume_row: Option<PuzzleSummaryRow> = sqlx::query_as(
        r#"
        SELECT
            p.id,
            p.game_type,
            p.difficulty,
            p.title,
            p.author_note,
            p.tags,
            p.status,
            pp.status AS progress_status,
            p.created_at,
            p.updated_at
        FROM puzzle_progress pp
        JOIN puzzles p ON p.id = pp.puzzle_id
        WHERE pp.user_id = $1
          AND pp.status = 'in_progress'
          AND p.deleted_at IS NULL
          AND p.status = 'active'
        ORDER BY pp.updated_at DESC
        LIMIT 1
        "#,
    )
    .bind(user_id)
    .fetch_optional(pool)
    .await
    .map_err(|_| ApiError::internal("failed to load resume puzzle"))?;

    let resume_puzzle = match resume_row {
        Some(r) => Some(row_to_summary(r)?),
        None => None,
    };

    Ok(OverviewResponse {
        stats: StreakStats {
            current_streak,
            best_streak,
            solved_today,
            total_solved,
        },
        inventory,
        resume_puzzle,
    })
}

#[derive(Debug, Default)]
pub struct ListPuzzlesFilter {
    pub game_type: Option<GameType>,
    pub difficulty: Option<Difficulty>,
    pub status: Option<PuzzleStatus>,
    pub unsolved_only: bool,
    pub limit: i64,
    pub offset: i64,
}

pub async fn list_puzzles(
    pool: &PgPool,
    user_id: Uuid,
    filter: ListPuzzlesFilter,
) -> Result<PuzzleListResponse, ApiError> {
    let limit = filter.limit.clamp(1, 100);
    let offset = filter.offset.max(0);
    let gt = filter.game_type.map(GameType::as_str);
    let diff = filter.difficulty.map(Difficulty::as_str);
    let st = filter.status.map(PuzzleStatus::as_str);

    let total: i64 = sqlx::query_scalar(
        r#"
        SELECT COUNT(*)::BIGINT
        FROM puzzles p
        LEFT JOIN puzzle_progress pp
            ON pp.puzzle_id = p.id AND pp.user_id = $1
        WHERE p.deleted_at IS NULL
          AND ($2::TEXT IS NULL OR p.game_type = $2)
          AND ($3::TEXT IS NULL OR p.difficulty = $3)
          AND ($4::TEXT IS NULL OR p.status = $4)
          AND (NOT $5::BOOL OR pp.status IS NULL OR pp.status = 'in_progress')
        "#,
    )
    .bind(user_id)
    .bind(gt)
    .bind(diff)
    .bind(st)
    .bind(filter.unsolved_only)
    .fetch_one(pool)
    .await
    .map_err(|_| ApiError::internal("failed to count puzzles"))?;

    let rows: Vec<PuzzleSummaryRow> = sqlx::query_as(
        r#"
        SELECT
            p.id,
            p.game_type,
            p.difficulty,
            p.title,
            p.author_note,
            p.tags,
            p.status,
            pp.status AS progress_status,
            p.created_at,
            p.updated_at
        FROM puzzles p
        LEFT JOIN puzzle_progress pp
            ON pp.puzzle_id = p.id AND pp.user_id = $1
        WHERE p.deleted_at IS NULL
          AND ($2::TEXT IS NULL OR p.game_type = $2)
          AND ($3::TEXT IS NULL OR p.difficulty = $3)
          AND ($4::TEXT IS NULL OR p.status = $4)
          AND (NOT $5::BOOL OR pp.status IS NULL OR pp.status = 'in_progress')
        ORDER BY p.created_at DESC, p.id ASC
        LIMIT $6 OFFSET $7
        "#,
    )
    .bind(user_id)
    .bind(gt)
    .bind(diff)
    .bind(st)
    .bind(filter.unsolved_only)
    .bind(limit)
    .bind(offset)
    .fetch_all(pool)
    .await
    .map_err(|_| ApiError::internal("failed to list puzzles"))?;

    let puzzles = rows
        .into_iter()
        .map(row_to_summary)
        .collect::<Result<Vec<_>, _>>()?;

    Ok(PuzzleListResponse { puzzles, total })
}

fn build_session_response(
    puzzle: &PuzzleRow,
    progress: Option<&ProgressRow>,
    wrong_cells: Option<Vec<String>>,
    hint_message: Option<String>,
    previous_state_data: Option<Value>,
) -> Result<PlaySessionResponse, ApiError> {
    let game_type = GameType::parse(&puzzle.game_type)
        .ok_or_else(|| ApiError::internal("corrupt game_type in db"))?;

    let (prog_view, prog_status) = match progress {
        Some(pp) => {
            let st = ProgressStatus::parse(&pp.status)
                .ok_or_else(|| ApiError::internal("corrupt progress status"))?;
            (
                PlayProgressView {
                    status: st,
                    has_started: true,
                    state_data: pp.state_data.clone(),
                    hints_used: pp.hints_used,
                    checks_used: pp.checks_used,
                    solved_on: pp.solved_on,
                    completed_at: pp.completed_at,
                    updated_at: Some(pp.updated_at),
                },
                Some(st),
            )
        }
        None => {
            let fresh = initial_state(game_type, &puzzle.puzzle_data)
                .map_err(|e| ApiError::internal(format!("failed to initialize state: {e}")))?;
            (
                PlayProgressView {
                    status: ProgressStatus::InProgress,
                    has_started: false,
                    state_data: fresh,
                    hints_used: 0,
                    checks_used: 0,
                    solved_on: None,
                    completed_at: None,
                    updated_at: None,
                },
                None,
            )
        }
    };

    let solution = if prog_view.status.is_terminal() {
        Some(puzzle.solution_data.clone())
    } else {
        None
    };

    let summary = puzzle_row_to_summary(puzzle, prog_status)?;
    Ok(PlaySessionResponse {
        puzzle: summary,
        puzzle_data: puzzle.puzzle_data.clone(),
        allowed_actions: game_type
            .allowed_actions()
            .iter()
            .map(|s| (*s).to_string())
            .collect(),
        progress: prog_view,
        solution,
        wrong_cells,
        hint_message,
        previous_state_data,
    })
}

/// Strictly read-only fetch of the next open active puzzle (does not create a progress row).
/// Prefers unseen puzzles first (falling back to `in_progress` only when no unseen puzzles
/// remain for the filter), prefers `medium -> hard -> easy` when no difficulty filter is set,
/// prefers a different game than `exclude_id` when drawing across games, and picks randomly
/// within the resulting priority bucket.
pub async fn get_next_puzzle(
    pool: &PgPool,
    user_id: Uuid,
    game_type: Option<GameType>,
    difficulty: Option<Difficulty>,
    exclude_id: Option<Uuid>,
) -> Result<PlaySessionResponse, ApiError> {
    let row: Option<PuzzleRow> = sqlx::query_as(
        r#"
        SELECT
            p.id,
            p.game_type,
            p.difficulty,
            p.title,
            p.author_note,
            p.tags,
            p.puzzle_data,
            p.solution_data,
            p.status,
            p.created_at,
            p.updated_at
        FROM puzzles p
        LEFT JOIN puzzle_progress pp
            ON pp.puzzle_id = p.id AND pp.user_id = $1
        WHERE p.deleted_at IS NULL
          AND p.status = 'active'
          AND (pp.puzzle_id IS NULL OR pp.status = 'in_progress')
          AND ($2::TEXT IS NULL OR p.game_type = $2)
          AND ($3::TEXT IS NULL OR p.difficulty = $3)
          AND ($4::UUID IS NULL OR p.id <> $4)
        ORDER BY
            CASE WHEN pp.puzzle_id IS NULL THEN 0 ELSE 1 END ASC,
            CASE
                WHEN $3::TEXT IS NULL THEN
                    CASE p.difficulty
                        WHEN 'medium' THEN 1
                        WHEN 'hard' THEN 2
                        ELSE 3
                    END
                ELSE 1
            END ASC,
            CASE
                WHEN p.game_type = (SELECT game_type FROM puzzles WHERE id = $4::UUID) THEN 1
                ELSE 0
            END ASC,
            random()
        LIMIT 1
        "#,
    )
    .bind(user_id)
    .bind(game_type.map(GameType::as_str))
    .bind(difficulty.map(Difficulty::as_str))
    .bind(exclude_id)
    .fetch_optional(pool)
    .await
    .map_err(|_| ApiError::internal("failed to find next puzzle"))?;

    let puzzle = row.ok_or_else(|| {
        ApiError::not_found("no unsolved puzzles match that filter — time to top up via MCP!")
    })?;

    let progress: Option<ProgressRow> = sqlx::query_as(
        r#"
        SELECT status, state_data, hints_used, checks_used, solved_on, completed_at, updated_at
        FROM puzzle_progress
        WHERE user_id = $1 AND puzzle_id = $2
        "#,
    )
    .bind(user_id)
    .bind(puzzle.id)
    .fetch_optional(pool)
    .await
    .map_err(|_| ApiError::internal("failed to load progress"))?;

    build_session_response(&puzzle, progress.as_ref(), None, None, None)
}

/// Strictly read-only fetch of a specific puzzle + the caller's progress (if any).
pub async fn get_play_session(
    pool: &PgPool,
    user_id: Uuid,
    puzzle_id: Uuid,
) -> Result<PlaySessionResponse, ApiError> {
    let puzzle: PuzzleRow = sqlx::query_as(
        r#"
        SELECT
            id, game_type, difficulty, title, author_note, tags,
            puzzle_data, solution_data, status, created_at, updated_at
        FROM puzzles
        WHERE id = $1 AND deleted_at IS NULL
        "#,
    )
    .bind(puzzle_id)
    .fetch_optional(pool)
    .await
    .map_err(|_| ApiError::internal("failed to load puzzle"))?
    .ok_or_else(|| ApiError::not_found("puzzle not found"))?;

    let progress: Option<ProgressRow> = sqlx::query_as(
        r#"
        SELECT status, state_data, hints_used, checks_used, solved_on, completed_at, updated_at
        FROM puzzle_progress
        WHERE user_id = $1 AND puzzle_id = $2
        "#,
    )
    .bind(user_id)
    .bind(puzzle_id)
    .fetch_optional(pool)
    .await
    .map_err(|_| ApiError::internal("failed to load progress"))?;

    build_session_response(&puzzle, progress.as_ref(), None, None, None)
}

pub async fn play_puzzle(
    pool: &PgPool,
    user_id: Uuid,
    puzzle_id: Uuid,
    action: PlayAction,
    local_date: Option<NaiveDate>,
    expected_updated_at: Option<DateTime<Utc>>,
    expect_unstarted: bool,
) -> Result<PlaySessionResponse, ApiError> {
    if expect_unstarted && expected_updated_at.is_some() {
        return Err(ApiError::bad_request(
            "expectUnstarted and expectedUpdatedAt cannot both be set",
        ));
    }

    let mut tx = pool
        .begin()
        .await
        .map_err(|_| ApiError::internal("failed to start transaction"))?;

    let puzzle: PuzzleRow = sqlx::query_as(
        r#"
        SELECT
            id, game_type, difficulty, title, author_note, tags,
            puzzle_data, solution_data, status, created_at, updated_at
        FROM puzzles
        WHERE id = $1 AND deleted_at IS NULL
        FOR SHARE
        "#,
    )
    .bind(puzzle_id)
    .fetch_optional(&mut *tx)
    .await
    .map_err(|_| ApiError::internal("failed to load puzzle"))?
    .ok_or_else(|| ApiError::not_found("puzzle not found"))?;

    let game_type = GameType::parse(&puzzle.game_type)
        .ok_or_else(|| ApiError::internal("corrupt game_type in db"))?;

    // Lazily create progress row on first play mutation, then lock it with FOR UPDATE.
    let fresh_state = initial_state(game_type, &puzzle.puzzle_data)
        .map_err(|e| ApiError::internal(format!("failed to initialize state: {e}")))?;

    let insert_res = sqlx::query(
        r#"
        INSERT INTO puzzle_progress (user_id, puzzle_id, status, state_data)
        VALUES ($1, $2, 'in_progress', $3)
        ON CONFLICT (user_id, puzzle_id) DO NOTHING
        "#,
    )
    .bind(user_id)
    .bind(puzzle_id)
    .bind(&fresh_state)
    .execute(&mut *tx)
    .await
    .map_err(|_| ApiError::internal("failed to initialize puzzle progress"))?;

    let inserted = insert_res.rows_affected() == 1;

    let current: ProgressRow = sqlx::query_as(
        r#"
        SELECT status, state_data, hints_used, checks_used, solved_on, completed_at, updated_at
        FROM puzzle_progress
        WHERE user_id = $1 AND puzzle_id = $2
        FOR UPDATE
        "#,
    )
    .bind(user_id)
    .bind(puzzle_id)
    .fetch_one(&mut *tx)
    .await
    .map_err(|_| ApiError::internal("failed to lock puzzle progress"))?;

    let current_status = ProgressStatus::parse(&current.status)
        .ok_or_else(|| ApiError::internal("corrupt progress status"))?;

    if current_status.is_terminal() {
        return Err(ApiError::conflict(
            "puzzle is already completed and cannot be modified",
        ));
    }

    if (expect_unstarted && !inserted) || (expected_updated_at.is_some() && inserted) {
        return Err(ApiError::conflict(
            "puzzle progress changed in another tab or device",
        ));
    }

    if let Some(expected) = expected_updated_at
        && current.updated_at != expected
    {
        return Err(ApiError::conflict(
            "puzzle progress changed in another tab or device",
        ));
    }

    let (next_state, outcome) = apply_play_action(
        game_type,
        &puzzle.puzzle_data,
        &puzzle.solution_data,
        &current.state_data,
        action,
    )
    .map_err(|e| match e {
        PlayError::BadRequest(msg) => ApiError::bad_request(msg),
        PlayError::Conflict(msg) => ApiError::conflict(msg),
    })?;

    let (solved_on, completed_at) = match outcome.status {
        ProgressStatus::Solved => (Some(resolve_local_date(local_date)), Some(Utc::now())),
        ProgressStatus::GivenUp => (None, Some(Utc::now())),
        ProgressStatus::InProgress => (None, None),
    };

    let updated: ProgressRow = sqlx::query_as(
        r#"
        UPDATE puzzle_progress
        SET status = $3,
            state_data = $4,
            hints_used = hints_used + $5,
            checks_used = checks_used + $6,
            solved_on = COALESCE(solved_on, $7),
            completed_at = COALESCE(completed_at, $8),
            updated_at = NOW()
        WHERE user_id = $1 AND puzzle_id = $2
        RETURNING status, state_data, hints_used, checks_used, solved_on, completed_at, updated_at
        "#,
    )
    .bind(user_id)
    .bind(puzzle_id)
    .bind(outcome.status.as_str())
    .bind(&next_state)
    .bind(outcome.hints_delta)
    .bind(outcome.checks_delta)
    .bind(solved_on)
    .bind(completed_at)
    .fetch_one(&mut *tx)
    .await
    .map_err(|_| ApiError::internal("failed to persist puzzle progress"))?;

    tx.commit()
        .await
        .map_err(|_| ApiError::internal("failed to commit play transaction"))?;

    build_session_response(
        &puzzle,
        Some(&updated),
        outcome.wrong_cells,
        outcome.hint_message,
        outcome.previous_state_data,
    )
}

fn validate_metadata(input: &CreatePuzzleInput) -> Vec<VerifyError> {
    let mut errs = Vec::new();
    if let Some(t) = &input.title
        && t.chars().count() > 120
    {
        errs.push(VerifyError::new(
            "/title",
            "title_too_long",
            "title must be at most 120 characters",
        ));
    }
    if let Some(n) = &input.author_note
        && n.chars().count() > 500
    {
        errs.push(VerifyError::new(
            "/authorNote",
            "author_note_too_long",
            "authorNote must be at most 500 characters",
        ));
    }
    if input.tags.len() > 12 {
        errs.push(VerifyError::new(
            "/tags",
            "too_many_tags",
            "at most 12 tags are allowed per puzzle",
        ));
    }
    for (i, tag) in input.tags.iter().enumerate() {
        let trimmed = tag.trim();
        if trimmed.is_empty() || trimmed.chars().count() > 40 {
            errs.push(VerifyError::new(
                format!("/tags/{i}"),
                "invalid_tag",
                "each tag must be 1..=40 characters",
            ));
        }
    }
    errs
}

pub async fn create_puzzles_batch(
    pool: &PgPool,
    user_id: Uuid,
    req: BatchCreateRequest,
) -> Result<BatchCreateResponse, ApiError> {
    if req.puzzles.is_empty() {
        return Err(ApiError::bad_request("puzzles array must not be empty"));
    }
    if req.puzzles.len() > MAX_BATCH_SIZE {
        return Err(ApiError::bad_request(format!(
            "at most {MAX_BATCH_SIZE} puzzles may be submitted in one batch"
        )));
    }

    // Run all CPU-bound verifiers/uniqueness solvers off the async executor and outside DB transactions.
    let inputs = req.puzzles;
    let verified_items = tokio::task::spawn_blocking(move || {
        inputs
            .into_iter()
            .enumerate()
            .map(|(index, item)| {
                let mut errs = validate_metadata(&item);
                let verified = match verify_puzzle(
                    item.game_type,
                    item.difficulty,
                    &item.puzzle_data,
                    &item.solution_data,
                ) {
                    Ok(v) => Some(v),
                    Err(mut v_errs) => {
                        errs.append(&mut v_errs);
                        None
                    }
                };
                (index, item, verified, errs)
            })
            .collect::<Vec<_>>()
    })
    .await
    .map_err(|_| ApiError::internal("puzzle verification task failed"))?;

    let mut results = Vec::with_capacity(verified_items.len());
    let mut created_count = 0usize;
    let mut failed_count = 0usize;
    let mut dry_run_seen = std::collections::BTreeSet::<String>::new();

    for (index, item, verified_opt, errs) in verified_items {
        if !errs.is_empty() {
            failed_count += 1;
            results.push(BatchCreateItemResult {
                index,
                ok: false,
                id: None,
                errors: errs,
            });
            continue;
        }
        let verified = verified_opt.expect("verified when no errors");
        if req.dry_run {
            let exists_in_db: bool = sqlx::query_scalar(
                "SELECT EXISTS(SELECT 1 FROM puzzles WHERE fingerprint = $1 AND deleted_at IS NULL)",
            )
            .bind(&verified.fingerprint)
            .fetch_one(pool)
            .await
            .map_err(|_| ApiError::internal("failed to check puzzle duplicate"))?;
            if exists_in_db || !dry_run_seen.insert(verified.fingerprint.clone()) {
                failed_count += 1;
                results.push(BatchCreateItemResult {
                    index,
                    ok: false,
                    id: None,
                    errors: vec![VerifyError::new(
                        "/puzzleData",
                        "duplicate_puzzle",
                        "an identical active puzzle already exists in the bank",
                    )],
                });
            } else {
                created_count += 1;
                results.push(BatchCreateItemResult {
                    index,
                    ok: true,
                    id: None,
                    errors: Vec::new(),
                });
            }
            continue;
        }

        let clean_title = item
            .title
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(String::from);
        let clean_note = item
            .author_note
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(String::from);
        let clean_tags: Vec<String> = item
            .tags
            .into_iter()
            .map(|t| t.trim().to_string())
            .collect();

        let insert_res: Result<Uuid, sqlx::Error> = sqlx::query_scalar(
            r#"
            INSERT INTO puzzles (
                game_type, difficulty, title, author_note, tags,
                puzzle_data, solution_data, fingerprint, status, created_by
            )
            VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'active', $9)
            RETURNING id
            "#,
        )
        .bind(item.game_type.as_str())
        .bind(item.difficulty.as_str())
        .bind(clean_title)
        .bind(clean_note)
        .bind(&clean_tags)
        .bind(&verified.puzzle_data)
        .bind(&verified.solution_data)
        .bind(&verified.fingerprint)
        .bind(user_id)
        .fetch_one(pool)
        .await;

        match insert_res {
            Ok(id) => {
                created_count += 1;
                results.push(BatchCreateItemResult {
                    index,
                    ok: true,
                    id: Some(id),
                    errors: Vec::new(),
                });
            }
            Err(sqlx::Error::Database(db_err)) if db_err.code().as_deref() == Some("23505") => {
                failed_count += 1;
                results.push(BatchCreateItemResult {
                    index,
                    ok: false,
                    id: None,
                    errors: vec![VerifyError::new(
                        "/puzzleData",
                        "duplicate_puzzle",
                        "an identical active puzzle already exists in the bank",
                    )],
                });
            }
            Err(_) => {
                return Err(ApiError::internal("failed to insert puzzle"));
            }
        }
    }

    Ok(BatchCreateResponse {
        dry_run: req.dry_run,
        created_count,
        failed_count,
        results,
    })
}

pub async fn update_puzzle(
    pool: &PgPool,
    puzzle_id: Uuid,
    req: UpdatePuzzleRequest,
) -> Result<PuzzleSummary, ApiError> {
    if let Some(t) = &req.title
        && t.chars().count() > 120
    {
        return Err(ApiError::bad_request(
            "title must be at most 120 characters",
        ));
    }
    if let Some(n) = &req.author_note
        && n.chars().count() > 500
    {
        return Err(ApiError::bad_request(
            "authorNote must be at most 500 characters",
        ));
    }
    if let Some(tags) = &req.tags {
        if tags.len() > 12 {
            return Err(ApiError::bad_request("at most 12 tags are allowed"));
        }
        if tags
            .iter()
            .any(|t| t.trim().is_empty() || t.trim().chars().count() > 40)
        {
            return Err(ApiError::bad_request("each tag must be 1..=40 characters"));
        }
    }

    let mut tx = pool
        .begin()
        .await
        .map_err(|_| ApiError::internal("failed to begin transaction"))?;

    let existing: PuzzleRow = sqlx::query_as(
        r#"
        SELECT
            id, game_type, difficulty, title, author_note, tags,
            puzzle_data, solution_data, status, created_at, updated_at
        FROM puzzles
        WHERE id = $1 AND deleted_at IS NULL
        FOR UPDATE
        "#,
    )
    .bind(puzzle_id)
    .fetch_optional(&mut *tx)
    .await
    .map_err(|_| ApiError::internal("failed to load puzzle"))?
    .ok_or_else(|| ApiError::not_found("puzzle not found"))?;

    if let Some(expected) = req.expected_updated_at
        && existing.updated_at != expected
    {
        return Err(ApiError::conflict("puzzle was modified concurrently"));
    }

    let next_status = req
        .status
        .map(|s| s.as_str().to_string())
        .unwrap_or(existing.status);
    let next_title = match req.title {
        Some(t) => {
            let trimmed = t.trim();
            (!trimmed.is_empty()).then(|| trimmed.to_string())
        }
        None => existing.title,
    };
    let next_note = match req.author_note {
        Some(n) => {
            let trimmed = n.trim();
            (!trimmed.is_empty()).then(|| trimmed.to_string())
        }
        None => existing.author_note,
    };
    let next_tags = match req.tags {
        Some(tags) => tags.into_iter().map(|t| t.trim().to_string()).collect(),
        None => existing.tags,
    };

    let updated: PuzzleRow = sqlx::query_as(
        r#"
        UPDATE puzzles
        SET status = $2,
            title = $3,
            author_note = $4,
            tags = $5,
            updated_at = NOW()
        WHERE id = $1
        RETURNING
            id, game_type, difficulty, title, author_note, tags,
            puzzle_data, solution_data, status, created_at, updated_at
        "#,
    )
    .bind(puzzle_id)
    .bind(next_status)
    .bind(next_title)
    .bind(next_note)
    .bind(&next_tags)
    .fetch_one(&mut *tx)
    .await
    .map_err(|_| ApiError::internal("failed to update puzzle"))?;

    tx.commit()
        .await
        .map_err(|_| ApiError::internal("failed to commit update"))?;

    puzzle_row_to_summary(&updated, None)
}

pub async fn soft_delete_puzzle(
    pool: &PgPool,
    puzzle_id: Uuid,
    expected_updated_at: Option<DateTime<Utc>>,
) -> Result<PuzzleSummary, ApiError> {
    let mut tx = pool
        .begin()
        .await
        .map_err(|_| ApiError::internal("failed to begin transaction"))?;

    let existing: PuzzleRow = sqlx::query_as(
        r#"
        SELECT
            id, game_type, difficulty, title, author_note, tags,
            puzzle_data, solution_data, status, created_at, updated_at
        FROM puzzles
        WHERE id = $1 AND deleted_at IS NULL
        FOR UPDATE
        "#,
    )
    .bind(puzzle_id)
    .fetch_optional(&mut *tx)
    .await
    .map_err(|_| ApiError::internal("failed to load puzzle"))?
    .ok_or_else(|| ApiError::not_found("puzzle not found"))?;

    if let Some(expected) = expected_updated_at
        && existing.updated_at != expected
    {
        return Err(ApiError::conflict("puzzle was modified concurrently"));
    }

    let deleted: PuzzleRow = sqlx::query_as(
        r#"
        UPDATE puzzles
        SET deleted_at = NOW(), updated_at = NOW()
        WHERE id = $1
        RETURNING
            id, game_type, difficulty, title, author_note, tags,
            puzzle_data, solution_data, status, created_at, updated_at
        "#,
    )
    .bind(puzzle_id)
    .fetch_one(&mut *tx)
    .await
    .map_err(|_| ApiError::internal("failed to delete puzzle"))?;

    tx.commit()
        .await
        .map_err(|_| ApiError::internal("failed to commit delete"))?;

    puzzle_row_to_summary(&deleted, None)
}

pub async fn restore_puzzle(
    pool: &PgPool,
    puzzle_id: Uuid,
    expected_updated_at: Option<DateTime<Utc>>,
) -> Result<PuzzleSummary, ApiError> {
    let mut tx = pool
        .begin()
        .await
        .map_err(|_| ApiError::internal("failed to begin transaction"))?;

    let existing: PuzzleRow = sqlx::query_as(
        r#"
        SELECT
            id, game_type, difficulty, title, author_note, tags,
            puzzle_data, solution_data, status, created_at, updated_at
        FROM puzzles
        WHERE id = $1 AND deleted_at IS NOT NULL
        FOR UPDATE
        "#,
    )
    .bind(puzzle_id)
    .fetch_optional(&mut *tx)
    .await
    .map_err(|_| ApiError::internal("failed to load deleted puzzle"))?
    .ok_or_else(|| ApiError::not_found("deleted puzzle not found"))?;

    if let Some(expected) = expected_updated_at
        && existing.updated_at != expected
    {
        return Err(ApiError::conflict("puzzle was modified concurrently"));
    }

    let restored_res: Result<PuzzleRow, sqlx::Error> = sqlx::query_as(
        r#"
        UPDATE puzzles
        SET deleted_at = NULL, updated_at = NOW()
        WHERE id = $1
        RETURNING
            id, game_type, difficulty, title, author_note, tags,
            puzzle_data, solution_data, status, created_at, updated_at
        "#,
    )
    .bind(puzzle_id)
    .fetch_one(&mut *tx)
    .await;

    let restored = match restored_res {
        Ok(row) => row,
        Err(sqlx::Error::Database(db_err)) if db_err.code().as_deref() == Some("23505") => {
            return Err(ApiError::conflict(
                "cannot restore puzzle because an identical active puzzle already exists",
            ));
        }
        Err(_) => return Err(ApiError::internal("failed to restore puzzle")),
    };

    tx.commit()
        .await
        .map_err(|_| ApiError::internal("failed to commit restore"))?;

    puzzle_row_to_summary(&restored, None)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn streak_counts_yesterday_anchor_and_best_run() {
        let today = NaiveDate::from_ymd_opt(2026, 11, 30).unwrap();
        let d = |off| today - Duration::days(off);

        // Solved yesterday and 2 days ago (not yet today): current = 2.
        assert_eq!(
            compute_streaks(&[d(1), d(2), d(5), d(6), d(7)], today),
            (2, 3)
        );
        // Solved today, yesterday, and 2 days ago: current = 3.
        assert_eq!(compute_streaks(&[d(0), d(1), d(2)], today), (3, 3));
        // Gap of 2 days: current = 0, best = 2.
        assert_eq!(compute_streaks(&[d(2), d(3)], today), (0, 2));
        // Future solved_on (UTC+14 vs UTC today) does not zero out today's streak.
        let tomorrow = today + Duration::days(1);
        assert_eq!(compute_streaks(&[tomorrow, d(0), d(1)], today), (2, 3));
        assert_eq!(compute_streaks(&[tomorrow], today), (0, 1));
        assert_eq!(compute_streaks(&[], today), (0, 0));
    }
}
