use std::env;
use std::io::{self, IsTerminal, Write};
use std::path::PathBuf;
use std::process::ExitCode;

use app::META;
use app::puzzles::{Difficulty, GameType, PuzzleStatus};
use app::seeds::GameSchemaDoc;
use app::store::{
    BatchCreateRequest, BatchCreateResponse, CreatePuzzleInput, LifecycleRequest, OverviewResponse,
    PuzzleListResponse, PuzzleSummary, UpdatePuzzleRequest,
};
use reqwest::Method;
use rmcp::handler::server::router::tool::ToolRouter;
use rmcp::handler::server::wrapper::Parameters;
use rmcp::model::{CallToolResult, ContentBlock, Implementation, ServerCapabilities, ServerConfig};
use rmcp::{ErrorData as McpError, ServerHandler, ServiceExt, tool, tool_handler, tool_router};
use rust_home_server::apiclient::{
    ApiClient, ClientConfig, mint_token_via_login, normalize_cf_service_token, read_api_error,
};
use schemars::JsonSchema;
use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};
use uuid::Uuid;

fn ok_json<T: Serialize>(value: &T) -> Result<CallToolResult, McpError> {
    let text = serde_json::to_string_pretty(value)
        .map_err(|err| McpError::internal_error(err.to_string(), None))?;
    Ok(CallToolResult::success(vec![ContentBlock::text(text)]))
}

fn tool_res<T: Serialize>(res: Result<T, String>) -> Result<CallToolResult, McpError> {
    match res {
        Ok(val) => ok_json(&val),
        Err(err) => Ok(CallToolResult::error(vec![ContentBlock::text(err)])),
    }
}

async fn send_json<T: DeserializeOwned>(
    req: reqwest::RequestBuilder,
    label: &str,
) -> Result<T, String> {
    let resp = req
        .send()
        .await
        .map_err(|err| format!("request to {label} failed: {err}"))?;
    if !resp.status().is_success() {
        return Err(read_api_error(resp).await);
    }
    resp.json::<T>()
        .await
        .map_err(|err| format!("invalid {label} response: {err}"))
}

#[derive(Debug, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
struct SchemasParams {
    /// Optional filter to one game type (`nerdle`, `crossmath`, `no_touch`, `equation_search`, `kenken`, `mini_sudoku`, `digits`, `make_1`).
    #[serde(default)]
    game_type: Option<GameType>,
}

#[derive(Debug, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
struct ListPuzzlesParams {
    #[serde(default)]
    game_type: Option<GameType>,
    #[serde(default)]
    difficulty: Option<Difficulty>,
    #[serde(default)]
    status: Option<PuzzleStatus>,
    #[serde(default)]
    unsolved_only: bool,
    #[serde(default)]
    limit: Option<i64>,
    #[serde(default)]
    offset: Option<i64>,
}

#[derive(Debug, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
struct CreatePuzzlesParams {
    /// Between 1 and 50 puzzles to verify and insert.
    puzzles: Vec<CreatePuzzleInput>,
    /// When true, run the strict Rust verifier without saving to Postgres.
    #[serde(default)]
    dry_run: bool,
}

#[derive(Debug, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
enum LifecycleOperation {
    Archive,
    Activate,
    Delete,
    Restore,
}

#[derive(Debug, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
struct LifecycleParams {
    /// Puzzle UUID string.
    id: String,
    operation: LifecycleOperation,
}

#[derive(Clone)]
struct AppMcp {
    client: ApiClient,
    tool_router: ToolRouter<Self>,
}

#[tool_router]
impl AppMcp {
    fn new(client: ApiClient) -> Self {
        Self {
            client,
            tool_router: Self::tool_router(),
        }
    }

    #[tool(
        description = "Verify connectivity to the Math Bites homelab portal and return the signed-in user."
    )]
    async fn whoami(&self) -> Result<CallToolResult, McpError> {
        tool_res(self.client.me().await)
    }

    #[tool(
        description = "Inspect puzzle bank inventory counts (total, unsolved, in-progress, solved) per game type and difficulty, plus user streak stats."
    )]
    async fn puzzle_inventory(&self) -> Result<CallToolResult, McpError> {
        let res = match self.client.request(Method::GET, "/api/overview") {
            Ok(req) => send_json::<OverviewResponse>(req, "/api/overview").await,
            Err(err) => Err(err),
        };
        tool_res(res)
    }

    #[tool(
        description = "Get verifier rules and live verified JSON examples for all 8 Math Bites game types (or a single gameType) before authoring new puzzles."
    )]
    async fn puzzle_schemas(
        &self,
        Parameters(params): Parameters<SchemasParams>,
    ) -> Result<CallToolResult, McpError> {
        let res = match self.client.request(Method::GET, "/api/puzzles/schemas") {
            Ok(mut req) => {
                if let Some(gt) = params.game_type {
                    req = req.query(&[("gameType", gt.as_str())]);
                }
                send_json::<Vec<GameSchemaDoc>>(req, "/api/puzzles/schemas").await
            }
            Err(err) => Err(err),
        };
        tool_res(res)
    }

    #[tool(
        description = "List puzzles in the Math Bites bank filtered by gameType, difficulty, status, or unsolvedOnly (solutions are omitted)."
    )]
    async fn list_puzzles(
        &self,
        Parameters(params): Parameters<ListPuzzlesParams>,
    ) -> Result<CallToolResult, McpError> {
        let mut query: Vec<(&str, String)> = Vec::new();
        if let Some(gt) = params.game_type {
            query.push(("gameType", gt.as_str().to_string()));
        }
        if let Some(diff) = params.difficulty {
            query.push(("difficulty", diff.as_str().to_string()));
        }
        if let Some(st) = params.status {
            query.push(("status", st.as_str().to_string()));
        }
        if params.unsolved_only {
            query.push(("unsolvedOnly", "true".to_string()));
        }
        if let Some(l) = params.limit {
            query.push(("limit", l.to_string()));
        }
        if let Some(o) = params.offset {
            query.push(("offset", o.to_string()));
        }
        let res = match self.client.request(Method::GET, "/api/puzzles") {
            Ok(req) => send_json::<PuzzleListResponse>(req.query(&query), "/api/puzzles").await,
            Err(err) => Err(err),
        };
        tool_res(res)
    }

    #[tool(
        description = "Verify and insert 1 to 50 pre-generated puzzles into Math Bites. Every puzzle is checked by Rust deterministic verifiers and uniqueness solvers; invalid items return detailed per-item errors so you can fix and retry. Set dryRun=true to validate without saving."
    )]
    async fn create_puzzles(
        &self,
        Parameters(params): Parameters<CreatePuzzlesParams>,
    ) -> Result<CallToolResult, McpError> {
        let body = BatchCreateRequest {
            puzzles: params.puzzles,
            dry_run: params.dry_run,
        };
        let res = match self.client.request(Method::POST, "/api/puzzles/batch") {
            Ok(req) => {
                send_json::<BatchCreateResponse>(req.json(&body), "/api/puzzles/batch").await
            }
            Err(err) => Err(err),
        };
        tool_res(res)
    }

    #[tool(
        description = "Archive, activate, soft-delete, or restore a puzzle in the Math Bites bank."
    )]
    async fn set_puzzle_lifecycle(
        &self,
        Parameters(params): Parameters<LifecycleParams>,
    ) -> Result<CallToolResult, McpError> {
        let id = match Uuid::parse_str(params.id.trim()) {
            Ok(id) => id,
            Err(_) => {
                return Ok(CallToolResult::error(vec![ContentBlock::text(format!(
                    "invalid puzzle UUID '{}'",
                    params.id
                ))]));
            }
        };
        let res = match params.operation {
            LifecycleOperation::Archive => {
                let path = format!("/api/puzzles/{id}");
                let body = UpdatePuzzleRequest {
                    status: Some(PuzzleStatus::Archived),
                    title: None,
                    author_note: None,
                    tags: None,
                    expected_updated_at: None,
                };
                match self.client.request(Method::PATCH, &path) {
                    Ok(req) => {
                        send_json::<PuzzleSummary>(req.json(&body), &format!("PATCH {path}")).await
                    }
                    Err(err) => Err(err),
                }
            }
            LifecycleOperation::Activate => {
                let path = format!("/api/puzzles/{id}");
                let body = UpdatePuzzleRequest {
                    status: Some(PuzzleStatus::Active),
                    title: None,
                    author_note: None,
                    tags: None,
                    expected_updated_at: None,
                };
                match self.client.request(Method::PATCH, &path) {
                    Ok(req) => {
                        send_json::<PuzzleSummary>(req.json(&body), &format!("PATCH {path}")).await
                    }
                    Err(err) => Err(err),
                }
            }
            LifecycleOperation::Delete => {
                let path = format!("/api/puzzles/{id}");
                let body = LifecycleRequest {
                    expected_updated_at: None,
                };
                match self.client.request(Method::DELETE, &path) {
                    Ok(req) => {
                        send_json::<PuzzleSummary>(req.json(&body), &format!("DELETE {path}")).await
                    }
                    Err(err) => Err(err),
                }
            }
            LifecycleOperation::Restore => {
                let path = format!("/api/puzzles/{id}/restore");
                let body = LifecycleRequest {
                    expected_updated_at: None,
                };
                match self.client.request(Method::POST, &path) {
                    Ok(req) => {
                        send_json::<PuzzleSummary>(req.json(&body), &format!("POST {path}")).await
                    }
                    Err(err) => Err(err),
                }
            }
        };
        tool_res(res)
    }
}

#[tool_handler(router = self.tool_router)]
impl ServerHandler for AppMcp {
    fn get_info(&self) -> ServerConfig {
        ServerConfig::new(ServerCapabilities::builder().enable_tools().build())
            .with_server_info(Implementation::new(
                format!("{}-mcp", META.slug),
                env!("CARGO_PKG_VERSION"),
            ))
            .with_instructions(
                "Math Bites homelab MCP server. Connects to the Math Bites API using personal access tokens.",
            )
    }
}

#[tokio::main]
async fn main() -> ExitCode {
    let args: Vec<String> = env::args().skip(1).collect();
    match args.first().map(String::as_str) {
        None | Some("serve") | Some("--config") => {
            let rest = if args.first().map(String::as_str) == Some("serve") {
                &args[1..]
            } else {
                &args[..]
            };
            if let Err(err) = run_serve(rest).await {
                eprintln!("math-bites-mcp error: {err}");
                return ExitCode::FAILURE;
            }
            ExitCode::SUCCESS
        }
        Some("token") => {
            if let Err(err) = run_token(&args[1..]).await {
                eprintln!("math-bites-mcp token error: {err}");
                return ExitCode::FAILURE;
            }
            ExitCode::SUCCESS
        }
        Some("-h" | "--help" | "help") => {
            print_usage();
            ExitCode::SUCCESS
        }
        Some(other) => {
            eprintln!("unknown subcommand '{other}'\n");
            print_usage();
            ExitCode::FAILURE
        }
    }
}

fn print_usage() {
    eprintln!(
        "Usage:
  math-bites-mcp [serve] [--config <path>]
  math-bites-mcp token [--url <app-url>] [--email <email>] [--name <token-name>] [--pat | --token <pat>] [--cf-client-id <id>] [--cf-client-secret <secret>] [--config <path>]"
    );
}

async fn run_serve(args: &[String]) -> Result<(), String> {
    let mut config_path: Option<PathBuf> = None;
    let mut iter = args.iter();
    while let Some(arg) = iter.next() {
        match arg.as_str() {
            "--config" => {
                let val = iter
                    .next()
                    .ok_or_else(|| "--config requires a path".to_string())?;
                config_path = Some(PathBuf::from(val));
            }
            other => return Err(format!("unexpected argument '{other}'")),
        }
    }

    let cfg = ClientConfig::load(META.slug.as_ref(), config_path.as_deref())?;
    let client = ApiClient::new(&cfg)?;
    let service = AppMcp::new(client)
        .serve(rmcp::transport::stdio())
        .await
        .map_err(|err| format!("failed to start MCP stdio server: {err}"))?;

    service
        .waiting()
        .await
        .map_err(|err| format!("MCP stdio session terminated with error: {err}"))?;
    Ok(())
}

fn next_flag_value<'a>(
    flag: &str,
    iter: &mut std::slice::Iter<'a, String>,
) -> Result<String, String> {
    let val = iter
        .next()
        .ok_or_else(|| format!("{flag} requires a value"))?;
    if val.trim().is_empty() || val.starts_with("--") {
        return Err(format!("{flag} requires a value"));
    }
    Ok(val.clone())
}

async fn run_token(args: &[String]) -> Result<(), String> {
    let mut url: Option<String> = env::var("MCP_APP_URL")
        .ok()
        .filter(|v| !v.trim().is_empty());
    let mut email: Option<String> = env::var("MCP_EMAIL").ok().filter(|v| !v.trim().is_empty());
    let mut existing_token: Option<String> = None;
    let mut prompt_pat = false;
    let mut cf_client_id: Option<String> = env::var("MCP_CF_ACCESS_CLIENT_ID")
        .ok()
        .filter(|v| !v.trim().is_empty());
    let mut cf_client_secret: Option<String> = env::var("MCP_CF_ACCESS_CLIENT_SECRET")
        .ok()
        .filter(|v| !v.trim().is_empty());
    let mut token_name = format!("{}-mcp", META.slug);
    let mut config_path: Option<PathBuf> = None;

    let mut iter = args.iter();
    while let Some(arg) = iter.next() {
        match arg.as_str() {
            "--url" => url = Some(next_flag_value("--url", &mut iter)?),
            "--email" => email = Some(next_flag_value("--email", &mut iter)?),
            "--name" => token_name = next_flag_value("--name", &mut iter)?,
            "--pat" => prompt_pat = true,
            "--token" => existing_token = Some(next_flag_value("--token", &mut iter)?),
            "--cf-client-id" => {
                cf_client_id = Some(next_flag_value("--cf-client-id", &mut iter)?);
            }
            "--cf-client-secret" => {
                cf_client_secret = Some(next_flag_value("--cf-client-secret", &mut iter)?);
            }
            "--config" => {
                config_path = Some(PathBuf::from(next_flag_value("--config", &mut iter)?));
            }
            _ => return Err("unexpected argument (run `help` for usage)".to_string()),
        }
    }

    let app_url = match url {
        Some(v) => v,
        None => prompt_line("App URL [http://localhost:8080]: ").map(|v| {
            if v.trim().is_empty() {
                "http://localhost:8080".to_string()
            } else {
                v.trim().to_string()
            }
        })?,
    };

    if cf_client_id.is_some() && cf_client_secret.is_none() && io::stdin().is_terminal() {
        cf_client_secret = Some(
            rpassword::prompt_password("CF-Access-Client-Secret: ")
                .map_err(|err| format!("failed to read CF-Access-Client-Secret: {err}"))?,
        );
    }
    let (cf_id, cf_secret) =
        normalize_cf_service_token(cf_client_id.as_deref(), cf_client_secret.as_deref())?;

    if prompt_pat && existing_token.is_none() {
        if !io::stdin().is_terminal() {
            return Err(
                "--pat requires an interactive terminal (use --token in scripts)".to_string(),
            );
        }
        let entered = rpassword::prompt_password("Personal access token (pat_...): ")
            .map_err(|err| format!("failed to read personal access token: {err}"))?;
        if entered.trim().is_empty() {
            return Err("personal access token is required".to_string());
        }
        existing_token = Some(entered);
    }

    let dest = match config_path {
        Some(p) => p,
        None => ClientConfig::default_path(META.slug.as_ref())?,
    };

    let normalized_url = app_url.trim().trim_end_matches('/').to_string();

    if let Some(pat) = existing_token {
        let cfg = ClientConfig {
            app_url: normalized_url,
            token: pat.trim().to_string(),
            cf_access_client_id: cf_id,
            cf_access_client_secret: cf_secret,
        };
        let client = ApiClient::new(&cfg)?;
        let user = client.me().await?;
        cfg.write_atomic(&dest)?;
        println!(
            "verified token for {} and wrote {}",
            user.email,
            dest.display()
        );
        return Ok(());
    }

    let user_email = match email {
        Some(v) => v,
        None => {
            let entered = prompt_line("Email: ")?;
            if entered.trim().is_empty() {
                return Err("email is required".to_string());
            }
            entered.trim().to_string()
        }
    };

    let password = match env::var("MCP_PASSWORD") {
        Ok(v) if !v.is_empty() => v,
        _ => {
            if !io::stdin().is_terminal() {
                return Err("MCP_PASSWORD must be set when running non-interactively".to_string());
            }
            rpassword::prompt_password("Password: ")
                .map_err(|err| format!("failed to read password: {err}"))?
        }
    };

    let created = mint_token_via_login(
        &normalized_url,
        &user_email,
        &password,
        &token_name,
        cf_id.as_deref(),
        cf_secret.as_deref(),
    )
    .await?;
    let cfg = ClientConfig {
        app_url: normalized_url,
        token: created.token,
        cf_access_client_id: cf_id,
        cf_access_client_secret: cf_secret,
    };
    cfg.write_atomic(&dest)?;

    println!(
        "minted token '{}' (...{}) and wrote {}",
        created.name,
        created.last4,
        dest.display()
    );
    Ok(())
}

fn prompt_line(prompt: &str) -> Result<String, String> {
    if !io::stdin().is_terminal() {
        return Err(format!(
            "missing required value for '{prompt}' in non-interactive mode"
        ));
    }
    eprint!("{prompt}");
    io::stderr()
        .flush()
        .map_err(|err| format!("failed to flush prompt: {err}"))?;
    let mut line = String::new();
    io::stdin()
        .read_line(&mut line)
        .map_err(|err| format!("failed to read input: {err}"))?;
    Ok(line)
}
