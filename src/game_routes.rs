//! Authenticated HTTP API routes for Math Bites gameplay, inventory, schemas, and ingest.

use axum::Json;
use axum::extract::{Path, Query, State};
use chrono::{DateTime, NaiveDate, Utc};
use rust_home_server::auth::AuthenticatedUser;
use rust_home_server::routes::{ApiError, AppState, ErrorBody};
use serde::Deserialize;
use utoipa::{IntoParams, OpenApi, ToSchema};
use utoipa_axum::router::OpenApiRouter;
use utoipa_axum::routes;
use uuid::Uuid;

use crate::puzzles::crossmath::{CrossmathPuzzle, CrossmathSolution, CrossmathState};
use crate::puzzles::digits::{DigitsOp, DigitsPuzzle, DigitsSolution, DigitsState, DigitsStep};
use crate::puzzles::eqsearch::{
    EquationPlacement, EquationSearchPuzzle, EquationSearchSolution, EquationSearchState,
};
use crate::puzzles::kenken::{KenKenCage, KenKenPuzzle, KenKenSolution, KenKenState};
use crate::puzzles::make1::{Make1Puzzle, Make1Solution, Make1State};
use crate::puzzles::nerdle::{
    NerdleGuessRow, NerdleMark, NerdlePuzzle, NerdleSolution, NerdleState,
};
use crate::puzzles::notouch::{NoTouchNode, NoTouchPuzzle, NoTouchSolution, NoTouchState};
use crate::puzzles::sudoku::{MiniSudokuPuzzle, MiniSudokuSolution, MiniSudokuState};
use crate::puzzles::{Difficulty, GameType, PlayAction, PuzzleStatus};
use crate::seeds::{GameSchemaDoc, game_schema_docs};
use crate::store::{
    self, BatchCreateRequest, BatchCreateResponse, LifecycleRequest, ListPuzzlesFilter,
    OverviewResponse, PlaySessionResponse, PuzzleListResponse, PuzzleSummary, UpdatePuzzleRequest,
};

#[derive(OpenApi)]
#[openapi(
    components(schemas(
        NerdlePuzzle,
        NerdleSolution,
        NerdleMark,
        NerdleGuessRow,
        NerdleState,
        CrossmathPuzzle,
        CrossmathSolution,
        CrossmathState,
        NoTouchNode,
        NoTouchPuzzle,
        NoTouchSolution,
        NoTouchState,
        EquationPlacement,
        EquationSearchPuzzle,
        EquationSearchSolution,
        EquationSearchState,
        KenKenCage,
        KenKenPuzzle,
        KenKenSolution,
        KenKenState,
        MiniSudokuPuzzle,
        MiniSudokuSolution,
        MiniSudokuState,
        DigitsOp,
        DigitsStep,
        DigitsPuzzle,
        DigitsSolution,
        DigitsState,
        Make1Puzzle,
        Make1Solution,
        Make1State,
    )),
    tags(
        (name = "puzzles", description = "Pre-generated math puzzles, gameplay, streaks, and ingest")
    )
)]
struct GameApiDoc;

#[derive(Debug, Deserialize, IntoParams)]
#[serde(rename_all = "camelCase")]
pub struct OverviewQuery {
    /// Optional client local date (`YYYY-MM-DD`, clamped to UTC ±1 day) for streak calculation.
    pub local_date: Option<NaiveDate>,
}

#[derive(Debug, Deserialize, IntoParams)]
#[serde(rename_all = "camelCase")]
pub struct SchemasQuery {
    pub game_type: Option<GameType>,
}

#[derive(Debug, Deserialize, IntoParams)]
#[serde(rename_all = "camelCase")]
pub struct ListPuzzlesQuery {
    pub game_type: Option<GameType>,
    pub difficulty: Option<Difficulty>,
    pub status: Option<PuzzleStatus>,
    #[serde(default)]
    pub unsolved_only: bool,
    pub limit: Option<i64>,
    pub offset: Option<i64>,
}

#[derive(Debug, Deserialize, IntoParams)]
#[serde(rename_all = "camelCase")]
pub struct NextPuzzleQuery {
    pub game_type: Option<GameType>,
    pub difficulty: Option<Difficulty>,
    pub exclude_id: Option<Uuid>,
}

#[derive(Debug, Deserialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct PlayPuzzleRequest {
    #[serde(flatten)]
    pub action: PlayAction,
    #[serde(default)]
    pub local_date: Option<NaiveDate>,
    #[serde(default)]
    pub expected_updated_at: Option<DateTime<Utc>>,
    /// When true, fails with 409 Conflict if progress already exists for this puzzle.
    #[serde(default)]
    pub expect_unstarted: bool,
}

#[utoipa::path(
    get,
    path = "/api/overview",
    tag = "puzzles",
    params(OverviewQuery),
    security(("sessionCookie" = []), ("bearerToken" = [])),
    responses(
        (status = 200, description = "Streak stats, puzzle inventory counts, and resumable puzzle", body = OverviewResponse),
        (status = 401, description = "Unauthorized", body = ErrorBody)
    )
)]
pub async fn get_overview(
    State(state): State<AppState>,
    AuthenticatedUser(user): AuthenticatedUser,
    Query(query): Query<OverviewQuery>,
) -> Result<Json<OverviewResponse>, ApiError> {
    let overview = store::get_overview(&state.pool, user.id, query.local_date).await?;
    Ok(Json(overview))
}

#[utoipa::path(
    get,
    path = "/api/puzzles/schemas",
    tag = "puzzles",
    params(SchemasQuery),
    security(("sessionCookie" = []), ("bearerToken" = [])),
    responses(
        (status = 200, description = "Verifier rules and verified JSON examples per game type", body = Vec<GameSchemaDoc>),
        (status = 401, description = "Unauthorized", body = ErrorBody)
    )
)]
pub async fn get_puzzle_schemas(
    AuthenticatedUser(_user): AuthenticatedUser,
    Query(query): Query<SchemasQuery>,
) -> Json<Vec<GameSchemaDoc>> {
    Json(game_schema_docs(query.game_type))
}

#[utoipa::path(
    get,
    path = "/api/puzzles",
    tag = "puzzles",
    params(ListPuzzlesQuery),
    security(("sessionCookie" = []), ("bearerToken" = [])),
    responses(
        (status = 200, description = "Filtered list of puzzles (solutions omitted)", body = PuzzleListResponse),
        (status = 401, description = "Unauthorized", body = ErrorBody)
    )
)]
pub async fn list_puzzles(
    State(state): State<AppState>,
    AuthenticatedUser(user): AuthenticatedUser,
    Query(query): Query<ListPuzzlesQuery>,
) -> Result<Json<PuzzleListResponse>, ApiError> {
    let resp = store::list_puzzles(
        &state.pool,
        user.id,
        ListPuzzlesFilter {
            game_type: query.game_type,
            difficulty: query.difficulty,
            status: query.status,
            unsolved_only: query.unsolved_only,
            limit: query.limit.unwrap_or(50),
            offset: query.offset.unwrap_or(0),
        },
    )
    .await?;
    Ok(Json(resp))
}

#[utoipa::path(
    get,
    path = "/api/puzzles/next",
    tag = "puzzles",
    params(NextPuzzleQuery),
    security(("sessionCookie" = []), ("bearerToken" = [])),
    responses(
        (status = 200, description = "Next unseen active puzzle", body = PlaySessionResponse),
        (status = 404, description = "No unsolved puzzles match filter", body = ErrorBody),
        (status = 401, description = "Unauthorized", body = ErrorBody)
    )
)]
pub async fn get_next_puzzle(
    State(state): State<AppState>,
    AuthenticatedUser(user): AuthenticatedUser,
    Query(query): Query<NextPuzzleQuery>,
) -> Result<Json<PlaySessionResponse>, ApiError> {
    let session = store::get_next_puzzle(
        &state.pool,
        user.id,
        query.game_type,
        query.difficulty,
        query.exclude_id,
    )
    .await?;
    Ok(Json(session))
}

#[utoipa::path(
    get,
    path = "/api/puzzles/{id}",
    tag = "puzzles",
    params(("id" = Uuid, Path, description = "Puzzle ID")),
    security(("sessionCookie" = []), ("bearerToken" = [])),
    responses(
        (status = 200, description = "Puzzle play session (solution included only once terminal)", body = PlaySessionResponse),
        (status = 404, description = "Puzzle not found", body = ErrorBody),
        (status = 401, description = "Unauthorized", body = ErrorBody)
    )
)]
pub async fn get_puzzle(
    State(state): State<AppState>,
    AuthenticatedUser(user): AuthenticatedUser,
    Path(id): Path<Uuid>,
) -> Result<Json<PlaySessionResponse>, ApiError> {
    let session = store::get_play_session(&state.pool, user.id, id).await?;
    Ok(Json(session))
}

#[utoipa::path(
    post,
    path = "/api/puzzles/{id}/play",
    tag = "puzzles",
    params(("id" = Uuid, Path, description = "Puzzle ID")),
    request_body = PlayPuzzleRequest,
    security(("sessionCookie" = []), ("bearerToken" = [])),
    responses(
        (status = 200, description = "Updated play session", body = PlaySessionResponse),
        (status = 400, description = "Invalid move or unsupported action", body = ErrorBody),
        (status = 404, description = "Puzzle not found", body = ErrorBody),
        (status = 409, description = "Terminal puzzle, stale guessIndex, or concurrent edit", body = ErrorBody),
        (status = 401, description = "Unauthorized", body = ErrorBody)
    )
)]
pub async fn play_puzzle(
    State(state): State<AppState>,
    AuthenticatedUser(user): AuthenticatedUser,
    Path(id): Path<Uuid>,
    Json(req): Json<PlayPuzzleRequest>,
) -> Result<Json<PlaySessionResponse>, ApiError> {
    let session = store::play_puzzle(
        &state.pool,
        user.id,
        id,
        req.action,
        req.local_date,
        req.expected_updated_at,
        req.expect_unstarted,
    )
    .await?;
    Ok(Json(session))
}

#[utoipa::path(
    post,
    path = "/api/puzzles/batch",
    tag = "puzzles",
    request_body = BatchCreateRequest,
    security(("sessionCookie" = []), ("bearerToken" = [])),
    responses(
        (status = 200, description = "Per-item verification and insert results", body = BatchCreateResponse),
        (status = 400, description = "Invalid batch envelope", body = ErrorBody),
        (status = 401, description = "Unauthorized", body = ErrorBody)
    )
)]
pub async fn create_puzzles_batch(
    State(state): State<AppState>,
    AuthenticatedUser(user): AuthenticatedUser,
    Json(req): Json<BatchCreateRequest>,
) -> Result<Json<BatchCreateResponse>, ApiError> {
    let resp = store::create_puzzles_batch(&state.pool, user.id, req).await?;
    Ok(Json(resp))
}

#[utoipa::path(
    patch,
    path = "/api/puzzles/{id}",
    tag = "puzzles",
    params(("id" = Uuid, Path, description = "Puzzle ID")),
    request_body = UpdatePuzzleRequest,
    security(("sessionCookie" = []), ("bearerToken" = [])),
    responses(
        (status = 200, description = "Updated puzzle metadata or lifecycle status", body = PuzzleSummary),
        (status = 400, description = "Invalid metadata", body = ErrorBody),
        (status = 404, description = "Puzzle not found", body = ErrorBody),
        (status = 409, description = "Concurrent modification conflict", body = ErrorBody),
        (status = 401, description = "Unauthorized", body = ErrorBody)
    )
)]
pub async fn update_puzzle(
    State(state): State<AppState>,
    AuthenticatedUser(_user): AuthenticatedUser,
    Path(id): Path<Uuid>,
    Json(req): Json<UpdatePuzzleRequest>,
) -> Result<Json<PuzzleSummary>, ApiError> {
    let updated = store::update_puzzle(&state.pool, id, req).await?;
    Ok(Json(updated))
}

#[utoipa::path(
    delete,
    path = "/api/puzzles/{id}",
    tag = "puzzles",
    params(("id" = Uuid, Path, description = "Puzzle ID")),
    request_body(content = Option<LifecycleRequest>, description = "Optional optimistic concurrency token"),
    security(("sessionCookie" = []), ("bearerToken" = [])),
    responses(
        (status = 200, description = "Soft-deleted puzzle summary", body = PuzzleSummary),
        (status = 404, description = "Puzzle not found", body = ErrorBody),
        (status = 409, description = "Concurrent modification conflict", body = ErrorBody),
        (status = 401, description = "Unauthorized", body = ErrorBody)
    )
)]
pub async fn delete_puzzle(
    State(state): State<AppState>,
    AuthenticatedUser(_user): AuthenticatedUser,
    Path(id): Path<Uuid>,
    req: Option<Json<LifecycleRequest>>,
) -> Result<Json<PuzzleSummary>, ApiError> {
    let expected = req.and_then(|Json(r)| r.expected_updated_at);
    let deleted = store::soft_delete_puzzle(&state.pool, id, expected).await?;
    Ok(Json(deleted))
}

#[utoipa::path(
    post,
    path = "/api/puzzles/{id}/restore",
    tag = "puzzles",
    params(("id" = Uuid, Path, description = "Puzzle ID")),
    request_body(content = Option<LifecycleRequest>, description = "Optional optimistic concurrency token"),
    security(("sessionCookie" = []), ("bearerToken" = [])),
    responses(
        (status = 200, description = "Restored puzzle summary", body = PuzzleSummary),
        (status = 404, description = "Deleted puzzle not found", body = ErrorBody),
        (status = 409, description = "Duplicate fingerprint or concurrent modification conflict", body = ErrorBody),
        (status = 401, description = "Unauthorized", body = ErrorBody)
    )
)]
pub async fn restore_puzzle(
    State(state): State<AppState>,
    AuthenticatedUser(_user): AuthenticatedUser,
    Path(id): Path<Uuid>,
    req: Option<Json<LifecycleRequest>>,
) -> Result<Json<PuzzleSummary>, ApiError> {
    let expected = req.and_then(|Json(r)| r.expected_updated_at);
    let restored = store::restore_puzzle(&state.pool, id, expected).await?;
    Ok(Json(restored))
}

pub fn app_routes() -> OpenApiRouter<AppState> {
    OpenApiRouter::with_openapi(GameApiDoc::openapi())
        .routes(routes!(get_overview))
        .routes(routes!(get_puzzle_schemas))
        .routes(routes!(list_puzzles))
        .routes(routes!(get_next_puzzle))
        .routes(routes!(create_puzzles_batch))
        .routes(routes!(get_puzzle, update_puzzle, delete_puzzle))
        .routes(routes!(play_puzzle))
        .routes(routes!(restore_puzzle))
}
