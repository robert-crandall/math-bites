<img src="web/public/icon-192.png" width="64" height="64" alt="">

# Math Bites

Math Bites is a phone-first math puzzle PWA I built as a quick replacement for mindless phone scrolling, and mostly as a fun project to play around with tech I wanted to try out.

It's built on [my Rust + Solid 2.0 homelab template](https://github.com/robert-crandall/rust-home-server), and the fun parts for me have been wiring it up behind **Cloudflare Access** (including Service Tokens for an MCP client), using **LLMs to generate puzzles ahead of time** while Rust verifies the math, and seeing how clean a single-binary self-hosted PWA can feel on a phone.

## The Games

There are 8 games right now. Everything runs on pre-generated puzzles stored in PostgreSQL and checked deterministically by Rust on ingest, never generated on the fly. A fresh instance automatically loads **48 curated, Rust-verified seed puzzles** (2 per game and difficulty) on startup.

<table>
  <tr>
    <td align="center" width="33%">
      <img src="docs/screenshots/home.png" width="220" alt="Math Bites home screen"><br>
      <sub><b>Quick Play Home</b></sub>
    </td>
    <td align="center" width="33%">
      <img src="docs/screenshots/nerdle.png" width="220" alt="Nerdle game board"><br>
      <sub><b>Nerdle</b></sub>
    </td>
    <td align="center" width="33%">
      <img src="docs/screenshots/crossmath.png" width="220" alt="Crossmath game board"><br>
      <sub><b>Crossmath</b></sub>
    </td>
  </tr>
  <tr>
    <td align="center">
      <img src="docs/screenshots/no-touch.png" width="220" alt="No-Touch 1-9 game board"><br>
      <sub><b>No-Touch 1-9</b></sub>
    </td>
    <td align="center">
      <img src="docs/screenshots/equation-search.png" width="220" alt="Equation Search game board"><br>
      <sub><b>Equation Search</b></sub>
    </td>
    <td align="center">
      <img src="docs/screenshots/kenken.png" width="220" alt="KenKen game board"><br>
      <sub><b>KenKen</b></sub>
    </td>
  </tr>
  <tr>
    <td align="center">
      <img src="docs/screenshots/mini-sudoku.png" width="220" alt="Mini Sudoku game board"><br>
      <sub><b>Mini Sudoku</b></sub>
    </td>
    <td align="center">
      <img src="docs/screenshots/digits.png" width="220" alt="Digits game board"><br>
      <sub><b>Digits</b></sub>
    </td>
    <td align="center">
      <img src="docs/screenshots/make-1.png" width="220" alt="Make 1 game board"><br>
      <sub><b>Make 1</b></sub>
    </td>
  </tr>
</table>

- **Nerdle** - Guess a hidden 6-8 character ASCII math equation with two-pass green/yellow/gray feedback.
- **Crossmath** - Intersecting horizontal and vertical equations filled from a numeric tile bank (standard precedence: `*` and `/` before `+` and `-`).
- **No-Touch 1-9** - Place digits `1-9` into a connected 9-node graph so no edge-connected nodes differ by 1.
- **Equation Search** - Find hidden valid equations in 8 directions (drag or two-tap start -> end) matching the target results.
- **KenKen (Calcudoku)** - `N×N` Latin square (`1..N` once per row and column) with outlined `+`, `-`, `×`, `÷`, and fixed cages.
- **Mini Sudoku** - Quick 4×4 (`2×2` boxes) and 6×6 (`2×3` boxes) rounds.
- **Digits** - NYTimes-style number combiner: merge any subset of 6 numbers step by step with `+`, `-`, `*`, and `/` (positive whole numbers, exact division only) to hit the target, with one-tap step undo.
- **Make 1** - Family game: build an expression using every starting number (`1-10`, 4 numbers on easy/medium and 5 on hard) once to equal `1` using `+`, `-`, `*`, `/`, `( )`, integer exponents (`^`), exact rational square roots (`√`), and factorials (`!`).

## Having LLMs Generate Puzzles via MCP

This was one of the main experiments I wanted to try. LLMs are fun for dreaming up puzzle ideas and titles, and pretty unreliable at guaranteeing a puzzle actually has a unique valid solution.

So I split the job in two. `math-bites-mcp` (a local `stdio` MCP server built with `rmcp`) lets an LLM or scheduled agent check what's running low and batch-upload new puzzles ahead of time, while Rust deterministically validates every submission before it hits Postgres. If a puzzle breaks a rule or fails a uniqueness check (for games that require a unique solution, like Crossmath, No-Touch 1-9, KenKen, and Mini Sudoku), `create_puzzles` returns detailed per-item errors (including alternate-solution diffs) so the model can fix its work and retry.

The MCP tools exposed are:

- `whoami` - Verify connectivity and return the signed-in user.
- `puzzle_inventory` - Check unsolved counts per game and difficulty plus user streaks.
- `puzzle_schemas` - Pull exact verifier rules and live verified JSON examples for any game type.
- `create_puzzles` - Submit 1-50 puzzles (or pass `dryRun: true` to validate without saving).
- `list_puzzles` - Browse puzzles in the bank (solutions omitted).
- `set_puzzle_lifecycle` - Archive, activate, soft-delete, or restore puzzles.

## Playing with Cloudflare Access (and Other Auth Modes)

Another piece I wanted to experiment with here was putting a self-hosted app behind **Cloudflare Access**, including letting a local MCP server talk through it cleanly.

- **Cloudflare Access (`CF_ACCESS_TEAM_DOMAIN` + `CF_ACCESS_AUD`)**: Set both (for example `https://your-team.cloudflareaccess.com` and your Access application's AUD tag) and the server validates RS256 Cloudflare Access JWTs from the `Cf-Access-Jwt-Assertion` header or `CF_Authorization` cookie. Users are matched or auto-provisioned by email with no local password, and signing out redirects through `/cdn-cgi/access/logout`. To connect `math-bites-mcp` through Cloudflare Access, create a Cloudflare Service Token, add a **Service Auth** policy to the Access app, mint a personal access token in the web UI (**Settings -> AI & API access**, from your profile in the header), and run `math-bites-mcp token --url https://app.example.com --pat --cf-client-id <id>`. That prompts for both secrets without putting them in shell history, checks `/api/auth/me`, and writes `0600` `~/.config/math-bites.json` (you can also pass `MCP_CF_ACCESS_CLIENT_ID` and `MCP_CF_ACCESS_CLIENT_SECRET` via env vars). When `CF_ACCESS_*` is enabled, use `--pat` / `--token` instead of password login.
- **Forward Auth for a LAN reverse proxy (`FORWARD_AUTH_SECRET`)**: Set a secret (`>= 32` printable ASCII characters, no spaces, mutually exclusive with `CF_ACCESS_*`) when running behind something like Caddy + `oauth2-proxy`. The proxy needs to strip client-supplied `X-Forward-Auth-Secret` and `X-Auth-Request-*` headers, enforce an explicit email allowlist, inject `X-Forward-Auth-Secret`, and bypass `forward_auth` for `Authorization: Bearer pat_*` requests while keeping `/api/auth/reauth` protected so `math-bites-mcp` can still use Bearer PATs (`math-bites-mcp token --url https://app.example.com --pat`). Users are matched or auto-provisioned by `lower(email)` on the same path as Cloudflare Access so `users.id` stays portable if you switch modes. For sign-out (`/oauth2/sign_out?rd=...`) to land back on the sign-in chooser without auto-signing right back into Google, run `oauth2-proxy` with `--whitelist-domain` covering your app domain and `--skip-provider-button=false`.
- **Production auth default (`FORWARD_AUTH_SECRET` / `CF_ACCESS_*` / `ALLOW_LOCAL_AUTH`)**: `APP_ENV=production` marks the `math_bites_session` cookie `Secure` and requires either `FORWARD_AUTH_SECRET` (LAN `oauth2-proxy`) or `CF_ACCESS_*` (Cloudflare Access) at startup unless `ALLOW_LOCAL_AUTH=true` is explicitly set. In `APP_ENV=development` (or unset) or when `ALLOW_LOCAL_AUTH=true`, local email/password login and registration are both open without a proxy.

## Tech Stack

Part of the point was playing with a stack I enjoy working in:

- **Backend**: Rust 2024 (`1.95+`), Axum `0.8`, SQLx `0.8` (PostgreSQL `18`), `utoipa` OpenAPI `3.1`, Argon2id cookie sessions + `pat_` personal access tokens, and `rust-embed` so the whole app ships as one binary.
- **Frontend**: Solid `2.0`, Tailwind CSS `4` + DaisyUI `5`, Vite `8`, Vitest `5`, Bun `1.3`, `openapi-fetch` + `openapi-typescript`, and a static installable PWA (`manifest.webmanifest` + 192/512 PNG icons, intentionally no service worker or offline cache, installable over HTTPS or `localhost`).
- **MCP Server**: `math-bites-mcp` (`rmcp` over local `stdio`), reading credentials from `~/.config/math-bites.json` or `MCP_APP_URL` / `MCP_APP_TOKEN`.
- **Deployment**: Nonroot distroless container (`ghcr.io/robert-crandall/math-bites:main`) with a built-in healthcheck and Watchtower webhook promotion.

## Local Development

Prerequisites: Rust `1.95+`, Bun `1.3+`, Python `3` (stdlib only, for `make icons`), and PostgreSQL `18+`.

```bash
# 1. Install frontend packages, initialize .env, and build web/build once
make setup

# 2. Point DATABASE_URL in .env at a local Postgres database, then start HMR + API
make dev
```

Vite serves on `http://localhost:5173` and proxies `/api` and `/healthz` to the Rust server on `http://127.0.0.1:8080`.

### Useful Make Targets

- `make spec` - regenerate `docs/openapi.json` and `web/src/lib/api/schema.d.ts` from Rust route definitions.
- `make check` - run `cargo fmt --check`, `cargo clippy --all-targets -- -D warnings`, and `tsc --noEmit`.
- `make test` - run Rust tests (`TEST_DATABASE_URL` enables Postgres integration tests) and frontend Vitest tests.
- `make build` - produce the standalone release binary at `bin/math-bites`.
- `make migration NAME=<snake_case>` - create a new UTC-timestamped SQL migration in `migrations/`.
- `make icons ICON=path/to/icon.png` - regenerate `web/public/icon-192.png` and `web/public/icon-512.png` from a square PNG (`>= 512x512`).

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
      # Put HTTPS termination in front when setting APP_ENV=production.
      # Production requires FORWARD_AUTH_SECRET or CF_ACCESS_* unless ALLOW_LOCAL_AUTH=true.
      APP_ENV: production
      FORWARD_AUTH_SECRET: ${FORWARD_AUTH_SECRET:?}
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

- **TLS vs. trusted-LAN HTTP**: `APP_ENV=production` marks the `math_bites_session` cookie `Secure`, so browsers (and `math-bites-mcp token` against an `http://` URL) drop it over plain HTTP. Put TLS termination in front of the container in production (preserving the incoming `Host` header, like `proxy_set_header Host $host` in `nginx`, so same-origin CSRF checks match `Origin`), or leave `APP_ENV` unset when hitting `http://<homelab-ip>:8080` directly on a trusted home network.
- **Shared household profiles (names & avatars)**: Mount a shared read-only directory containing `users.yaml` (for example `./household:/etc/household:ro`, so atomic editor saves still hot-reload) into each app container and set `HOUSEHOLD_USERS_FILE=/etc/household/users.yaml`. Avatars are base64-encoded raster images (`png`, `jpg`, `webp`, `gif`, `avif`), either as a `data:image/...;base64,...` URI or raw base64:

```yaml
users:
  robert@example.com:
    name: Robert
    avatar: data:image/webp;base64,UklGR...
```

Changes to `users.yaml` hot-reload without restarting containers, override each matching user's display name, and serve cached authenticated avatars at `/api/users/{id}/avatar`.

