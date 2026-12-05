# Tech Stack & Architecture Decisions

`math-bites` builds on the versioned [`rust-home-server`](https://github.com/robert-crandall/rust-home-server) Rust crate with an app-owned **Solid 2.0** frontend.

## Stack Summary

| Layer | Choice | Why |
| --- | --- | --- |
| HTTP & API contract | Rust 2024 (`1.95`), `rust-home-server`, `axum 0.8`, `utoipa 6` + `utoipa-axum 0.3` | Shared core routes come from `rust_home_server::routes::core_openapi_router` and Math Bites routes live in `src/game_routes.rs` (composed in `src/lib.rs`) so endpoints and OpenAPI 3.1 docs cannot drift. |
| Database | PostgreSQL `18`, `sqlx 0.8` (`runtime-tokio-rustls`) | Combined `CORE_MIGRATOR` + app `migrations/` (with frozen legacy `0001`..`0004` preserved via `LEGACY_SKIP_CORE_MIGRATIONS`), async connection pooling, and zero OpenSSL runtime coupling. |
| Authentication | `FORWARD_AUTH_SECRET` / `CF_ACCESS_*`, Argon2id (`m=19 MiB, t=2, p=1`) 30-day sliding cookie sessions, `pat_` bearer tokens | Fails closed to edge auth in `APP_ENV=production` unless `ALLOW_LOCAL_AUTH=true`; local password auth works out of the box in development. |
| MCP server | `math-bites-mcp` (`rmcp 3.11` over `stdio`) | `<slug>-mcp token` mints and stores `~/.config/math-bites.json` (`0600`), and `<slug>-mcp serve` runs locally in any MCP client. |
| Frontend | Solid `2.0` (`solid-js@2.0.0-rc`), Tailwind CSS `4` + DaisyUI `5`, Vite `8`, Vitest `5`, Bun `1.3+`, `openapi-fetch` | Fine-grained reactivity with strict LLM-targeted diagnostics (`@solidjs/diagnostics`), semantic DaisyUI 5 themes (`light`/`dark`), and generated API types (`web/src/lib/api/schema.d.ts`). |
| Container & CD | Multi-stage `Dockerfile` -> `gcr.io/distroless/cc-debian12:nonroot`, GHCR + Watchtower | Single binary with embedded `web/build`, built-in `["/app", "healthcheck"]` probe, immutable `:sha-<40hex>` tags, and serialized `:main` promotion. |

## Key Invariants

### 1. Decoupled OpenAPI Generation (`src/bin/openapi.rs`)

`src/bin/server.rs` owns `#[derive(Embed)] #[folder = "web/build"]`, while `src/lib.rs` composes `build_openapi_router()`. Because `src/bin/openapi.rs` calls `split_for_parts()` on `build_openapi_router()` without touching `rust-embed` or `PgPool`, `make spec` runs cleanly with neither `web/build` nor `DATABASE_URL`. CI's `spec` job enforces zero contract drift on every PR.

### 2. Production Fail-Closed Edge Auth & Local Auth Mode

In `APP_ENV=production`, `rust_home_server::config::Config` requires either `FORWARD_AUTH_SECRET` (LAN reverse proxy) or `CF_ACCESS_*` (Cloudflare Access) unless `ALLOW_LOCAL_AUTH=true` is explicitly set. In `APP_ENV=development` (or unset) or with `ALLOW_LOCAL_AUTH=true`, local email/password login and registration are open.

### 3. Cookie vs. Bearer Separation & CSRF Defense

- Browser requests authenticate via `math_bites_session` (`HttpOnly`, `SameSite=Lax`, `Secure` in `APP_ENV=production`) with a 30-day TTL renewed when fewer than 15 days remain.
- Unsafe cookie-authenticated methods must pass `security_middleware`: `Sec-Fetch-Site: cross-site` is rejected immediately, and any present `Origin` header must match the request `Host`.
- Personal access tokens (`Authorization: Bearer pat_<uuid>_<secret>`) hash secrets with SHA-256 and compare digests in constant time (`subtle::ConstantTimeEq`). When an `Authorization` header is present, session cookies are ignored so a malformed or revoked bearer token never silently succeeds via ambient browser state.
- `/api/tokens` management endpoints require `SessionUser` (cookie session only), preventing a leaked bearer token from minting replacement tokens.

### 4. Commit-First Mutations & Compensating Undo

`AppShell` mounts `ToastProvider` (`web/src/components/UndoToast.tsx`) so feature views can offer undo without delaying writes behind client timers. Mutations commit to the server first and display the 6.5-second undo toast only after `2xx` confirmation, so closing a tab or installed PWA never drops an action. Clicking **Undo** issues a compensating API call (such as `POST /api/<resource>/{id}/restore` against a `deleted_at` soft-delete or a `PATCH` guarded by `expectedUpdatedAt`), while keeping credential revocations (`DELETE /api/tokens/{id}`) immediate and non-undoable.
