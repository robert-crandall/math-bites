<img src="web/public/icon-192.png" width="64" height="64" alt="">

# Math Bites

Phone-first installable math puzzle PWA built on [`rust-home-server`](https://github.com/robert-crandall/rust-home-server) (**Rust 2024 + Axum + SQLx Postgres + `rmcp` MCP + Solid 2.0 + DaisyUI 5**). Designed as a quick, zero-friction replacement for mindless phone scrolling.

## Games Included

All 8 games use pre-generated puzzles stored in PostgreSQL and verified deterministically by Rust on ingest (never generated on the fly):

- **Nerdle** - Guess a hidden 6-8 character ASCII math equation with two-pass green/yellow/gray feedback.
- **Crossmath** - Intersecting horizontal and vertical equations filled from a numeric tile bank (standard precedence: `*` and `/` before `+` and `-`).
- **No-Touch 1-9** - Place digits `1-9` into a connected 9-node graph so no edge-connected nodes differ by 1.
- **Equation Search** - Find hidden valid equations in 8 directions (drag or two-tap start -> end) matching the target results.
- **KenKen (Calcudoku)** - `N×N` Latin square (`1..N` once per row and column) with outlined `+`, `-`, `×`, `÷`, and fixed cages.
- **Mini Sudoku** - Quick 4×4 (`2×2` boxes) and 6×6 (`2×3` boxes) rounds.
- **Digits** - NYTimes-style number combiner: merge any subset of 6 numbers step by step with `+`, `-`, `*`, and `/` (positive whole numbers, exact division only) to reach the exact target, with one-tap step undo.
- **Make 1** - Family game: build an expression using every starting number (`1-10`; 4 numbers on easy/medium, 5 on hard) once to equal `1` using `+`, `-`, `*`, `/`, `( )`, integer exponents (`^`), exact rational square roots (`√`), and factorials (`!`).

Ships with **48 curated, Rust-verified seed puzzles** (2 per game × difficulty) idempotently loaded on startup.

## Topping Up Puzzles Ahead of Time via MCP

`math-bites-mcp` exposes tools so an LLM or scheduled agent can author and batch-upload new puzzles ahead of time while Rust enforces mathematical validity and unique solutions:

- `puzzle_inventory` - Inspect unsolved counts per game and difficulty plus user streaks.
- `puzzle_schemas` - Fetch exact verifier rules and live verified JSON examples for any game type.
- `create_puzzles` - Submit 1-50 puzzles (or `dryRun: true` to validate only); invalid items return detailed per-item errors (including alternate-solution diffs on uniqueness failures) so the LLM can fix and retry.
- `list_puzzles` - Browse puzzles in the bank (solutions omitted).
- `set_puzzle_lifecycle` - Archive, activate, soft-delete, or restore puzzles.

## Tech Stack

- **Backend**: Rust 2024 (`1.95+`), Axum `0.8`, SQLx `0.8` (PostgreSQL `18`), `utoipa` OpenAPI `3.1`, Argon2id cookie sessions + `pat_` personal access tokens, `rust-embed` single-binary SPA serving.
- **Frontend**: Solid `2.0`, Tailwind CSS `4` + DaisyUI `5`, Vite `8`, Vitest `5`, Bun `1.3`, `openapi-fetch` + `openapi-typescript`, static installable PWA (`manifest.webmanifest` + 192/512 PNG icons; intentionally no service worker or offline caching, and installable over HTTPS or `localhost`).
- **MCP Server**: `math-bites-mcp` (`rmcp` over local `stdio`), reading credentials from `~/.config/math-bites.json` or `MCP_APP_URL` / `MCP_APP_TOKEN`.
- **Deployment**: Nonroot distroless container (`ghcr.io/robert-crandall/math-bites:main`) with built-in healthcheck and Watchtower webhook promotion.

## Local Development

Prerequisites: Rust `1.95+`, Bun `1.3+`, Python `3` (stdlib only, for `make init` / `make icons`), and PostgreSQL `18+`.

```bash
# 1. Install frontend packages, initialize .env, and build web/build once
make setup

# 2. Point DATABASE_URL in .env at a local Postgres database, then start HMR + API
make dev
```

Vite serves on `http://localhost:5173` and proxies `/api` and `/healthz` to the Rust server on `http://127.0.0.1:8080`.

### Useful Make Targets

- `make init MODULE=github.com/you/my-app NAME="My App" ICON=path/to/icon.png` - rename the template and install your app's PWA icons.
- `make icons ICON=path/to/icon.png` - regenerate `web/public/icon-192.png` and `web/public/icon-512.png` from a square PNG (`>= 512x512`).
- `make spec` - regenerate `docs/openapi.json` and `web/src/lib/api/schema.d.ts` from Rust route definitions.
- `make check` - run `cargo fmt --check`, `cargo clippy --all-targets -- -D warnings`, and `tsc --noEmit`.
- `make test` - run Rust tests (`TEST_DATABASE_URL` enables Postgres integration tests) and frontend Vitest tests.
- `make build` - produce the standalone release binary at `bin/math-bites`.

## Local MCP Server (`math-bites-mcp`)

Install the binary into `~/bin`, sign in once to mint a personal access token (saved with `0600` permissions to `~/.config/math-bites.json`), and print the MCP client snippet:

```bash
make install-mcp
make mcp-token
make mcp-config
```

## Homelab Deployment (Docker Compose)

```yaml
services:
  math-bites:
    image: ghcr.io/robert-crandall/math-bites:main
    restart: unless-stopped
    ports:
      - "8080:8080"
    environment:
      DATABASE_URL: postgres://math_bites:${POSTGRES_PASSWORD}@db:5432/math_bites?sslmode=disable
      ADDR: ":8080"
      # Put HTTPS termination in front when setting APP_ENV=production;
      # leave APP_ENV unset when serving plain HTTP on a trusted LAN.
      APP_ENV: production
    depends_on:
      db:
        condition: service_healthy

  db:
    image: postgres:18
    restart: unless-stopped
    environment:
      POSTGRES_USER: math_bites
      POSTGRES_PASSWORD: ${POSTGRES_PASSWORD}
      POSTGRES_DB: math_bites
    volumes:
      - pgdata:/var/lib/postgresql
    healthcheck:
      test: ["CMD-SHELL", "pg_isready -U math_bites"]
      interval: 10s
      retries: 5

volumes:
  pgdata:
```

- **TLS vs. trusted-LAN HTTP**: `APP_ENV=production` marks the `math_bites_session` cookie `Secure`, so browsers (and `math-bites-mcp token` against an `http://` URL) drop it over plain HTTP. Put TLS termination in front of the container in production (preserving the incoming `Host` header, e.g., `proxy_set_header Host $host` in `nginx`, so same-origin CSRF checks match `Origin`), or leave `APP_ENV` unset when accessing `http://<homelab-ip>:8080` directly on a trusted home network.
- **Registration policy**: By default (`ALLOW_OPEN_REGISTRATION=false`), only the first account can register to bootstrap a new instance. Set `ALLOW_OPEN_REGISTRATION=true` when building a multi-user app where additional users register their own accounts.
- **Cloudflare Access**: Set both `CF_ACCESS_TEAM_DOMAIN` (e.g. `https://your-team.cloudflareaccess.com`) and `CF_ACCESS_AUD` (your Access application's AUD tag) to accept RS256 Cloudflare Access JWTs (`Cf-Access-Jwt-Assertion` header or `CF_Authorization` cookie). Authenticated users are matched or auto-provisioned by email without a local password, and signing out redirects through `/cdn-cgi/access/logout`. To connect `math-bites-mcp` through Cloudflare Access, create a Cloudflare Service Token, add a **Service Auth** policy to the Access application, mint a personal access token in the web UI (**Settings -> AI & API access**, opened by clicking your profile in the header), and configure the client with `math-bites-mcp token --url https://app.example.com --pat --cf-client-id <id>` (prompts securely for both secrets without putting them in shell history, validates against `/api/auth/me`, and writes `0600` `~/.config/math-bites.json`). When `CF_ACCESS_*` is enabled on the server, use `--pat` / `--token` rather than password login. You can also supply `MCP_CF_ACCESS_CLIENT_ID` and `MCP_CF_ACCESS_CLIENT_SECRET` via environment variables.
- **Forward Auth (LAN reverse proxy)**: Set `FORWARD_AUTH_SECRET` (>= 32 printable ASCII characters without spaces, mutually exclusive with `CF_ACCESS_*`) when running behind a trusted reverse proxy such as Caddy + `oauth2-proxy`. The proxy must strip client-supplied `X-Forward-Auth-Secret` and `X-Auth-Request-*` headers, enforce an explicit email allowlist (any authenticated email forwarded with the shared secret is matched or auto-provisioned by `lower(email)` using the same path as Cloudflare Access so `users.id` stays portable across exposure modes), inject `X-Forward-Auth-Secret`, and bypass `forward_auth` for `Authorization: Bearer pat_*` requests while keeping `/api/auth/reauth` protected so `math-bites-mcp` continues to authenticate via Bearer PATs (`math-bites-mcp token --url https://app.example.com --pat`). For sign-out (`/oauth2/sign_out?rd=...`) to return users to the sign-in chooser on the same origin without immediately auto-signing back into Google, configure `oauth2-proxy` with `--whitelist-domain` covering the app domain and `--skip-provider-button=false`.
- **Shared household profiles (names & avatars)**: Mount a shared read-only directory containing `users.yaml` (for example `./household:/etc/household:ro`, so atomic editor saves still hot-reload) into each app container and set `HOUSEHOLD_USERS_FILE=/etc/household/users.yaml`. Avatars are base64-encoded raster images (`png`, `jpg`, `webp`, `gif`, `avif`), either as a `data:image/...;base64,...` URI or raw base64:

```yaml
users:
  robert@example.com:
    name: Robert
    avatar: data:image/webp;base64,UklGR...
```

Changes to `users.yaml` hot-reload without restarting containers, override each matching user's display name, and serve cached authenticated avatars at `/api/users/{id}/avatar`.

