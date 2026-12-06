use std::collections::BTreeMap;
use std::net::TcpListener as StdTcpListener;
use std::path::PathBuf;
use std::process::Stdio;
use std::time::Duration;

use app::{META, build_router, connect_and_migrate, openapi_spec};
use reqwest::StatusCode;
use reqwest::header::{COOKIE, ORIGIN};
use rust_home_server::apiclient::{ClientConfig, mint_token_via_login};
use rust_home_server::routes::AppState;
use serde_json::{Value, json};
use sqlx::{Connection, Executor, PgConnection, PgPool};
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::net::TcpListener;
use tokio::process::Command;
use uuid::Uuid;

fn repo_root() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
}

#[test]
fn openapi_spec_matches_committed_file() {
    let mut generated = openapi_spec()
        .to_pretty_json()
        .expect("generate openapi json");
    generated.push('\n');
    let committed_path = repo_root().join("docs/openapi.json");
    let committed = std::fs::read_to_string(&committed_path).expect("read docs/openapi.json");
    assert_eq!(
        generated, committed,
        "docs/openapi.json is out of date; run `make spec`"
    );

    // Assert optional, non-nullable sparse integer-array `notes` schema on pencil-enabled state types.
    let doc: Value = serde_json::from_str(&generated).expect("valid openapi json");
    for schema_name in ["MiniSudokuState", "KenKenState", "NoTouchState"] {
        let schema = &doc["components"]["schemas"][schema_name];
        let required = schema["required"].as_array().expect("required array");
        assert!(
            !required.iter().any(|v| v == "notes"),
            "{schema_name}.notes must remain optional for legacy saved states"
        );
        let notes = &schema["properties"]["notes"];
        assert_eq!(notes["type"], "object", "{schema_name}.notes type");
        assert_eq!(
            notes["additionalProperties"]["type"], "array",
            "{schema_name}.notes values must be arrays"
        );
        assert_eq!(
            notes["additionalProperties"]["items"]["type"], "integer",
            "{schema_name}.notes items must be integers"
        );
        assert_eq!(
            schema["additionalProperties"], false,
            "{schema_name} must preserve deny_unknown_fields"
        );
    }
}

#[test]
fn app_migrations_use_utc_timestamp_prefixes() {
    const LEGACY_SEQUENTIAL_MIGRATIONS: &[&str] = &[
        "0001_auth.sql",
        "0002_nullable_password_hash.sql",
        "0003_puzzles.sql",
        "0004_digits_and_make1.sql",
    ];

    let dir = repo_root().join("migrations");
    let mut files: Vec<String> = std::fs::read_dir(&dir)
        .expect("read migrations/")
        .map(|entry| {
            entry
                .expect("read migrations entry")
                .file_name()
                .into_string()
                .expect("migration filename is valid UTF-8")
        })
        .filter(|name| name.ends_with(".sql"))
        .collect();
    files.sort();

    let mut seen_versions = BTreeMap::<i64, String>::new();
    for name in files {
        let (prefix, rest) = name
            .split_once('_')
            .unwrap_or_else(|| panic!("migration {name} must use YYYYMMDDHHMMSS_<snake_case>.sql"));
        let version: i64 = prefix
            .parse()
            .unwrap_or_else(|_| panic!("migration {name} must have a numeric version prefix"));
        if let Some(prev) = seen_versions.insert(version, name.clone()) {
            panic!("duplicate migration version {version}: {prev} and {name}");
        }
        if LEGACY_SEQUENTIAL_MIGRATIONS.contains(&name.as_str()) {
            continue;
        }
        assert!(
            prefix.len() == 14
                && prefix.bytes().all(|b| b.is_ascii_digit())
                && chrono::NaiveDateTime::parse_from_str(prefix, "%Y%m%d%H%M%S").is_ok(),
            "migration {name} must start with a valid 14-digit UTC timestamp"
        );
        let stem = rest.strip_suffix(".sql").expect("filtered to .sql");
        assert!(
            !stem.is_empty()
                && stem.as_bytes()[0].is_ascii_lowercase()
                && stem
                    .bytes()
                    .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'_'),
            "migration {name} description must be lowercase snake_case starting with [a-z]"
        );
    }
}

#[test]
fn make_migration_creates_valid_timestamped_file_and_rejects_invalid_names() {
    let temp = tempfile::tempdir().expect("tempdir");
    let makefile = repo_root().join("Makefile");

    for bad in ["", "BadName", "123_start", "bad-dash", "../escape"] {
        let output = std::process::Command::new("make")
            .arg("-f")
            .arg(&makefile)
            .arg("migration")
            .arg(format!("NAME={bad}"))
            .current_dir(temp.path())
            .output()
            .expect("run make migration");
        assert!(
            !output.status.success(),
            "expected make migration NAME={bad:?} to fail"
        );
    }

    let output = std::process::Command::new("make")
        .arg("--no-print-directory")
        .arg("-f")
        .arg(&makefile)
        .arg("migration")
        .arg("NAME=add_sample_items")
        .current_dir(temp.path())
        .output()
        .expect("run make migration");
    assert!(
        output.status.success(),
        "make migration failed: {}",
        String::from_utf8_lossy(&output.stderr)
    );
    let stdout = String::from_utf8_lossy(&output.stdout);
    let rel_path = stdout
        .lines()
        .find_map(|line| line.strip_prefix("created "))
        .expect("stdout includes 'created <path>'");
    let file_name = rel_path
        .strip_prefix("migrations/")
        .expect("file created under migrations/");
    let (ts, rest) = file_name
        .split_once('_')
        .expect("timestamp prefix separator");
    assert_eq!(ts.len(), 14);
    assert!(chrono::NaiveDateTime::parse_from_str(ts, "%Y%m%d%H%M%S").is_ok());
    assert_eq!(rest, "add_sample_items.sql");
    assert!(temp.path().join(rel_path).is_file());
    assert!(!temp.path().join(format!("migrations/.{ts}.lock")).exists());
}

#[test]
fn bun_lockfile_uses_default_registry_resolution() {
    let lock_path = repo_root().join("web/bun.lock");
    let lock = std::fs::read_to_string(&lock_path).expect("read web/bun.lock");
    assert!(
        !lock.contains("https://"),
        "web/bun.lock pins explicit tarball URLs; strip private registry URLs to \"\" so CI and Docker can resolve packages"
    );
}

#[test]
fn built_spa_includes_compiled_daisyui_themes() {
    let build_dir = repo_root().join("web/build");
    let index_html =
        std::fs::read_to_string(build_dir.join("index.html")).expect("read web/build/index.html");
    let (head, _) = index_html
        .split_once("</head>")
        .expect("index.html has </head>");
    assert!(
        head.contains("<script src=\"/theme.js\"></script>"),
        "web/build/index.html must load /theme.js blocking in <head> before paint"
    );

    let css_files: Vec<PathBuf> = std::fs::read_dir(build_dir.join("assets"))
        .expect("read web/build/assets")
        .filter_map(|entry| {
            let path = entry.ok()?.path();
            (path.extension().and_then(|e| e.to_str()) == Some("css")).then_some(path)
        })
        .collect();
    assert!(
        !css_files.is_empty(),
        "expected compiled CSS bundle in web/build/assets"
    );

    let combined_css = css_files
        .iter()
        .map(|path| std::fs::read_to_string(path).expect("read compiled css"))
        .collect::<Vec<_>>()
        .join("\n");
    assert!(
        combined_css.contains("data-theme=light")
            && combined_css.contains("data-theme=dark")
            && combined_css.contains("prefers-color-scheme:dark")
            && combined_css.contains(":root:not([data-theme])")
            && combined_css.contains("--color-base-100")
            && combined_css.contains("--color-primary"),
        "compiled CSS must include DaisyUI light, dark, and prefers-color-scheme:dark theme rules"
    );
    assert!(
        !combined_css.contains("@plugin") && !combined_css.contains("@theme"),
        "compiled CSS must not contain unprocessed Tailwind/DaisyUI @plugin or @theme directives"
    );
}

#[test]
fn publish_plan_script_matrix() {
    let sha = "0123456789abcdef0123456789abcdef01234567";
    let other_sha = "fedcba9876543210fedcba9876543210fedcba98";

    struct Case {
        name: &'static str,
        env: Vec<(&'static str, &'static str)>,
        want_publish: &'static str,
        want_promote: &'static str,
        want_ref: &'static str,
        want_sha_tag: &'static str,
        want_version: &'static str,
    }

    let cases = vec![
        Case {
            name: "green push CI at main tip publishes and promotes",
            env: vec![
                ("EVENT_NAME", "workflow_run"),
                ("REPOSITORY", "robert-crandall/math-bites"),
                ("RUN_EVENT", "push"),
                ("RUN_CONCLUSION", "success"),
                ("RUN_HEAD_SHA", sha),
                ("BRANCH_TIP", sha),
            ],
            want_publish: "true",
            want_promote: "true",
            want_ref: sha,
            want_sha_tag: "sha-0123456789abcdef0123456789abcdef01234567",
            want_version: "",
        },
        Case {
            name: "pull_request CI run never publishes even if tip matches",
            env: vec![
                ("EVENT_NAME", "workflow_run"),
                ("REPOSITORY", "robert-crandall/math-bites"),
                ("RUN_EVENT", "pull_request"),
                ("RUN_CONCLUSION", "success"),
                ("RUN_HEAD_SHA", sha),
                ("BRANCH_TIP", sha),
            ],
            want_publish: "false",
            want_promote: "false",
            want_ref: "",
            want_sha_tag: "",
            want_version: "",
        },
        Case {
            name: "stale main CI run declines when main moved",
            env: vec![
                ("EVENT_NAME", "workflow_run"),
                ("REPOSITORY", "robert-crandall/math-bites"),
                ("RUN_EVENT", "push"),
                ("RUN_CONCLUSION", "success"),
                ("RUN_HEAD_SHA", sha),
                ("BRANCH_TIP", other_sha),
            ],
            want_publish: "false",
            want_promote: "false",
            want_ref: "",
            want_sha_tag: "",
            want_version: "",
        },
        Case {
            name: "failed CI run declines",
            env: vec![
                ("EVENT_NAME", "workflow_run"),
                ("REPOSITORY", "robert-crandall/math-bites"),
                ("RUN_EVENT", "push"),
                ("RUN_CONCLUSION", "failure"),
                ("RUN_HEAD_SHA", sha),
                ("BRANCH_TIP", sha),
            ],
            want_publish: "false",
            want_promote: "false",
            want_ref: "",
            want_sha_tag: "",
            want_version: "",
        },
        Case {
            name: "version tag push publishes immutable tag without moving main",
            env: vec![
                ("EVENT_NAME", "push"),
                ("REPOSITORY", "robert-crandall/math-bites"),
                ("GITHUB_REF", "refs/tags/v0.2.0"),
                ("SHA", sha),
            ],
            want_publish: "true",
            want_promote: "false",
            want_ref: sha,
            want_sha_tag: "",
            want_version: "v0.2.0",
        },
        Case {
            name: "workflow_dispatch on main publishes and promotes",
            env: vec![
                ("EVENT_NAME", "workflow_dispatch"),
                ("REPOSITORY", "robert-crandall/math-bites"),
                ("GITHUB_REF", "refs/heads/main"),
                ("SHA", sha),
            ],
            want_publish: "true",
            want_promote: "true",
            want_ref: sha,
            want_sha_tag: "sha-0123456789abcdef0123456789abcdef01234567",
            want_version: "",
        },
        Case {
            name: "workflow_dispatch on feature branch is rejected",
            env: vec![
                ("EVENT_NAME", "workflow_dispatch"),
                ("REPOSITORY", "robert-crandall/math-bites"),
                ("GITHUB_REF", "refs/heads/feature-branch"),
                ("SHA", sha),
            ],
            want_publish: "false",
            want_promote: "false",
            want_ref: "",
            want_sha_tag: "",
            want_version: "",
        },
    ];

    let script = repo_root().join("scripts/ci/publish-plan.sh");
    for tc in cases {
        let output = std::process::Command::new(&script)
            .env_clear()
            .env("PATH", std::env::var("PATH").unwrap_or_default())
            .envs(tc.env)
            .output()
            .expect("run publish-plan.sh");
        assert!(
            output.status.success(),
            "case '{}' exited non-zero: {}",
            tc.name,
            String::from_utf8_lossy(&output.stderr)
        );
        let stdout = String::from_utf8(output.stdout).expect("utf8 stdout");
        let parsed: BTreeMap<&str, &str> = stdout
            .lines()
            .map(|line| line.split_once('=').expect("key=value line"))
            .collect();

        assert_eq!(
            parsed.get("image").copied(),
            Some("ghcr.io/robert-crandall/math-bites"),
            "case '{}': image must be lowercased",
            tc.name
        );
        assert_eq!(
            parsed.get("publish").copied(),
            Some(tc.want_publish),
            "{}",
            tc.name
        );
        assert_eq!(
            parsed.get("promote_main").copied(),
            Some(tc.want_promote),
            "{}",
            tc.name
        );
        assert_eq!(parsed.get("ref").copied(), Some(tc.want_ref), "{}", tc.name);
        assert_eq!(
            parsed.get("sha_tag").copied(),
            Some(tc.want_sha_tag),
            "{}",
            tc.name
        );
        assert_eq!(
            parsed.get("version").copied(),
            Some(tc.want_version),
            "{}",
            tc.name
        );
    }
}

#[test]
fn notify_decision_script_matrix() {
    let cases = vec![
        (
            "CI/push/success",
            "CI",
            "push",
            "success",
            "false",
            "not-a-failure",
        ),
        (
            "CI/push/failure",
            "CI",
            "push",
            "failure",
            "true",
            "main-broken",
        ),
        (
            "CI/push/timed_out",
            "CI",
            "push",
            "timed_out",
            "true",
            "main-broken",
        ),
        (
            "CI/push/startup_failure",
            "CI",
            "push",
            "startup_failure",
            "true",
            "main-broken",
        ),
        (
            "CI/push/cancelled",
            "CI",
            "push",
            "cancelled",
            "false",
            "not-a-failure",
        ),
        (
            "CI/pull_request/success",
            "CI",
            "pull_request",
            "success",
            "false",
            "not-a-failure",
        ),
        (
            "CI/pull_request/failure",
            "CI",
            "pull_request",
            "failure",
            "false",
            "not-a-push",
        ),
        (
            "CI/pull_request/timed_out",
            "CI",
            "pull_request",
            "timed_out",
            "false",
            "not-a-push",
        ),
        (
            "CI/pull_request/startup_failure",
            "CI",
            "pull_request",
            "startup_failure",
            "false",
            "not-a-push",
        ),
        (
            "CI/pull_request/cancelled",
            "CI",
            "pull_request",
            "cancelled",
            "false",
            "not-a-failure",
        ),
        (
            "Publish/workflow_run/success",
            "Publish",
            "workflow_run",
            "success",
            "false",
            "not-a-failure",
        ),
        (
            "Publish/workflow_run/failure",
            "Publish",
            "workflow_run",
            "failure",
            "true",
            "publish-failed",
        ),
        (
            "Publish/workflow_run/skipped",
            "Publish",
            "workflow_run",
            "skipped",
            "false",
            "not-a-failure",
        ),
        (
            "Publish/workflow_run/cancelled",
            "Publish",
            "workflow_run",
            "cancelled",
            "false",
            "not-a-failure",
        ),
        (
            "Publish/workflow_dispatch/success",
            "Publish",
            "workflow_dispatch",
            "success",
            "false",
            "not-a-failure",
        ),
        (
            "Publish/workflow_dispatch/failure",
            "Publish",
            "workflow_dispatch",
            "failure",
            "true",
            "publish-failed",
        ),
        (
            "Publish/workflow_dispatch/skipped",
            "Publish",
            "workflow_dispatch",
            "skipped",
            "false",
            "not-a-failure",
        ),
        (
            "Publish/workflow_dispatch/cancelled",
            "Publish",
            "workflow_dispatch",
            "cancelled",
            "false",
            "not-a-failure",
        ),
        (
            "Publish/push/success",
            "Publish",
            "push",
            "success",
            "false",
            "not-a-failure",
        ),
        (
            "Publish/push/failure",
            "Publish",
            "push",
            "failure",
            "true",
            "publish-failed",
        ),
        (
            "Publish/push/skipped",
            "Publish",
            "push",
            "skipped",
            "false",
            "not-a-failure",
        ),
        (
            "Publish/push/cancelled",
            "Publish",
            "push",
            "cancelled",
            "false",
            "not-a-failure",
        ),
    ];

    let script = repo_root().join("scripts/ci/notify-decision.sh");
    for (name, workflow, event, concl, want_notify, want_reason) in cases {
        let output = std::process::Command::new(&script)
            .env_clear()
            .env("PATH", std::env::var("PATH").unwrap_or_default())
            .env("WORKFLOW_NAME", workflow)
            .env("RUN_EVENT", event)
            .env("RUN_CONCLUSION", concl)
            .output()
            .expect("run notify-decision.sh");
        assert!(
            output.status.success(),
            "case '{}' exited non-zero: {}",
            name,
            String::from_utf8_lossy(&output.stderr)
        );
        let stdout = String::from_utf8(output.stdout).expect("utf8 stdout");
        let parsed: BTreeMap<&str, &str> = stdout
            .lines()
            .filter_map(|line| line.split_once('='))
            .collect();

        assert_eq!(parsed.get("notify").copied(), Some(want_notify), "{}", name);
        assert_eq!(parsed.get("reason").copied(), Some(want_reason), "{}", name);
    }
}

fn png_dimensions(bytes: &[u8]) -> Option<(u32, u32)> {
    if bytes.len() < 24 || &bytes[0..8] != b"\x89PNG\r\n\x1a\n" || &bytes[12..16] != b"IHDR" {
        return None;
    }
    let width = u32::from_be_bytes(bytes[16..20].try_into().ok()?);
    let height = u32::from_be_bytes(bytes[20..24].try_into().ok()?);
    Some((width, height))
}

fn write_solid_rgba_png(path: &std::path::Path, width: u32, height: u32, rgba: [u8; 4]) {
    let script = r#"
import struct, sys, zlib
path, w, h, r, g, b, a = sys.argv[1], int(sys.argv[2]), int(sys.argv[3]), int(sys.argv[4]), int(sys.argv[5]), int(sys.argv[6]), int(sys.argv[7])
def chunk(t, d):
    return struct.pack(">I", len(d)) + t + d + struct.pack(">I", zlib.crc32(t + d) & 0xFFFFFFFF)
ihdr = struct.pack(">IIBBBBB", w, h, 8, 6, 0, 0, 0)
row = b"\x00" + bytes((r, g, b, a)) * w
idat = zlib.compress(row * h, level=1)
with open(path, "wb") as f:
    f.write(b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", ihdr) + chunk(b"IDAT", idat) + chunk(b"IEND", b""))
"#;
    let status = std::process::Command::new("python3")
        .args([
            "-c",
            script,
            path.to_str().expect("utf8 path"),
            &width.to_string(),
            &height.to_string(),
            &rgba[0].to_string(),
            &rgba[1].to_string(),
            &rgba[2].to_string(),
            &rgba[3].to_string(),
        ])
        .status()
        .expect("write test png");
    assert!(status.success(), "failed to write test PNG");
}

#[test]
fn render_icons_script_validates_and_renders_variants() {
    let tmp = tempfile::tempdir().expect("tempdir");
    let script = repo_root().join("scripts/render-icons.py");
    let out_dir = tmp.path().join("out");

    // 1. Reject non-PNG (e.g. SVG)
    let svg_path = tmp.path().join("icon.svg");
    std::fs::write(&svg_path, "<svg xmlns=\"http://www.w3.org/2000/svg\"/>").unwrap();
    assert!(
        !std::process::Command::new("python3")
            .args([
                script.to_str().unwrap(),
                "--out-dir",
                out_dir.to_str().unwrap(),
                svg_path.to_str().unwrap(),
            ])
            .status()
            .unwrap()
            .success(),
        "SVG input should be rejected"
    );

    // 2. Reject non-square and too-small PNGs
    let rect_png = tmp.path().join("rect.png");
    write_solid_rgba_png(&rect_png, 600, 512, [10, 20, 30, 255]);
    assert!(
        !std::process::Command::new("python3")
            .args([
                script.to_str().unwrap(),
                "--out-dir",
                out_dir.to_str().unwrap(),
                rect_png.to_str().unwrap(),
            ])
            .status()
            .unwrap()
            .success(),
        "non-square PNG should be rejected"
    );

    let small_png = tmp.path().join("small.png");
    write_solid_rgba_png(&small_png, 192, 192, [10, 20, 30, 255]);
    assert!(
        !std::process::Command::new("python3")
            .args([
                script.to_str().unwrap(),
                "--out-dir",
                out_dir.to_str().unwrap(),
                small_png.to_str().unwrap(),
            ])
            .status()
            .unwrap()
            .success(),
        "< 512x512 PNG should be rejected"
    );

    // 3. Valid indexed palette + tRNS PNG renders 512 and 192 preserving alpha
    let pal_png = tmp.path().join("palette.png");
    let make_variants = r#"
import struct, sys, zlib
def chunk(t, d):
    return struct.pack(">I", len(d)) + t + d + struct.pack(">I", zlib.crc32(t + d) & 0xFFFFFFFF)

# 512x512 indexed PNG: index 0 = transparent, index 1 = opaque teal
plte = bytes([0, 0, 0, 20, 180, 140])
trns = bytes([0, 255])
rows = bytearray()
for y in range(512):
    rows.append(0)
    if y < 64:
        rows.extend(b"\x00" * 512)
    else:
        rows.extend(b"\x01" * 512)
ihdr = struct.pack(">IIBBBBB", 512, 512, 8, 3, 0, 0, 0)
with open(sys.argv[1], "wb") as f:
    f.write(b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", ihdr) + chunk(b"PLTE", plte) + chunk(b"tRNS", trns) + chunk(b"IDAT", zlib.compress(bytes(rows), 1)) + chunk(b"IEND", b""))

# 512x512 16-bit RGB PNG with linear gAMA=1.0 chunk
ihdr16 = struct.pack(">IIBBBBB", 512, 512, 16, 2, 0, 0, 0)
gama16 = struct.pack(">I", 100000)
row16 = b"\x00" + struct.pack(">HHH", 0x3300, 0x6600, 0x9900) * 512
with open(sys.argv[2], "wb") as f:
    f.write(b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", ihdr16) + chunk(b"gAMA", gama16) + chunk(b"IDAT", zlib.compress(row16 * 512, 1)) + chunk(b"IEND", b""))
"#;
    let rgb16_png = tmp.path().join("rgb16.png");
    assert!(
        std::process::Command::new("python3")
            .args([
                "-c",
                make_variants,
                pal_png.to_str().unwrap(),
                rgb16_png.to_str().unwrap(),
            ])
            .status()
            .unwrap()
            .success()
    );

    for (label, path) in [("palette+tRNS", &pal_png), ("16-bit RGB", &rgb16_png)] {
        let out = std::process::Command::new("python3")
            .args([
                script.to_str().unwrap(),
                "--out-dir",
                out_dir.to_str().unwrap(),
                path.to_str().unwrap(),
            ])
            .output()
            .unwrap();
        assert!(
            out.status.success(),
            "render-icons.py failed for {label}: {}",
            String::from_utf8_lossy(&out.stderr)
        );
        assert_eq!(
            png_dimensions(&std::fs::read(out_dir.join("icon-512.png")).unwrap()),
            Some((512, 512))
        );
        assert_eq!(
            png_dimensions(&std::fs::read(out_dir.join("icon-192.png")).unwrap()),
            Some((192, 192))
        );
        if label == "palette+tRNS" {
            let check_alpha = r#"
import importlib.util, sys
from pathlib import Path
spec = importlib.util.spec_from_file_location("ri", sys.argv[1])
mod = importlib.util.module_from_spec(spec)
spec.loader.exec_module(mod)
w, h, rgba, _ = mod.decode_png_rgba8(Path(sys.argv[2]).read_bytes())
assert (w, h) == (192, 192)
assert rgba[3] == 0, f"expected transparent top-left pixel, got alpha={rgba[3]}"
center = (100 * w + 100) * 4
assert rgba[center + 3] == 255, f"expected opaque center pixel, got alpha={rgba[center + 3]}"
"#;
            let status = std::process::Command::new("python3")
                .args([
                    "-B",
                    "-c",
                    check_alpha,
                    script.to_str().unwrap(),
                    out_dir.join("icon-192.png").to_str().unwrap(),
                ])
                .status()
                .unwrap();
            assert!(
                status.success(),
                "palette+tRNS transparency was not preserved"
            );
        }
        if label == "16-bit RGB" {
            let check_gama = r#"
import importlib.util, struct, sys
from pathlib import Path
spec = importlib.util.spec_from_file_location("ri", sys.argv[1])
mod = importlib.util.module_from_spec(spec)
spec.loader.exec_module(mod)
for p in sys.argv[2:]:
    _, _, _, chunks = mod.decode_png_rgba8(Path(p).read_bytes())
    assert (b"gAMA", struct.pack(">I", 100000)) in chunks, f"gAMA missing in {p}: {chunks}"
"#;
            let status = std::process::Command::new("python3")
                .args([
                    "-B",
                    "-c",
                    check_gama,
                    script.to_str().unwrap(),
                    out_dir.join("icon-512.png").to_str().unwrap(),
                    out_dir.join("icon-192.png").to_str().unwrap(),
                ])
                .status()
                .unwrap();
            assert!(status.success(), "gAMA color-space chunk was not preserved");
        }
    }

    // 4. Reject identical icon when --reject-sha256 matches rendered RGBA pixels
    let digest_out = std::process::Command::new("python3")
        .args([
            "-B",
            "-c",
            r#"
import hashlib, importlib.util, sys
from pathlib import Path
spec = importlib.util.spec_from_file_location("ri", sys.argv[1])
mod = importlib.util.module_from_spec(spec)
spec.loader.exec_module(mod)
_, _, rgba, _ = mod.decode_png_rgba8(Path(sys.argv[2]).read_bytes())
print(hashlib.sha256(rgba).hexdigest(), end="")
"#,
            script.to_str().unwrap(),
            out_dir.join("icon-512.png").to_str().unwrap(),
        ])
        .output()
        .unwrap();
    assert!(digest_out.status.success());
    let digest = String::from_utf8(digest_out.stdout).unwrap();
    assert!(
        !std::process::Command::new("python3")
            .args([
                "-B",
                script.to_str().unwrap(),
                "--out-dir",
                out_dir.to_str().unwrap(),
                "--reject-sha256",
                &digest,
                rgb16_png.to_str().unwrap(),
            ])
            .status()
            .unwrap()
            .success(),
        "--reject-sha256 should reject an identical rendered icon"
    );
}

struct EmptyTestDb {
    admin_url: String,
    db_name: String,
    db_url: String,
}

impl EmptyTestDb {
    async fn create() -> Option<Self> {
        let base_url = match std::env::var("TEST_DATABASE_URL") {
            Ok(val) if !val.trim().is_empty() => val,
            _ => {
                if std::env::var("REQUIRE_TEST_DB").as_deref() == Ok("1") {
                    panic!("REQUIRE_TEST_DB=1 is set, but TEST_DATABASE_URL is missing");
                }
                eprintln!("skipping Postgres integration test (TEST_DATABASE_URL not set)");
                return None;
            }
        };

        let mut parsed = url::Url::parse(&base_url).expect("parse TEST_DATABASE_URL");
        let db_name = format!("math_bites_test_{}", Uuid::new_v4().simple());

        let mut admin_conn = PgConnection::connect(parsed.as_str())
            .await
            .expect("connect to admin database");
        admin_conn
            .execute(format!("CREATE DATABASE \"{db_name}\"").as_str())
            .await
            .expect("create isolated test database");
        drop(admin_conn);

        parsed.set_path(&format!("/{db_name}"));
        let db_url = parsed.to_string();

        Some(Self {
            admin_url: base_url,
            db_name,
            db_url,
        })
    }

    async fn drop_db(self) {
        if let Ok(mut admin_conn) = PgConnection::connect(&self.admin_url).await {
            let _ = admin_conn
                .execute(
                    format!("DROP DATABASE IF EXISTS \"{}\" WITH (FORCE)", self.db_name).as_str(),
                )
                .await;
        }
    }
}

struct TestDb {
    empty: EmptyTestDb,
    db_url: String,
    pool: PgPool,
}

impl TestDb {
    async fn setup() -> Option<Self> {
        let empty = EmptyTestDb::create().await?;
        let db_url = empty.db_url.clone();
        let pool = connect_and_migrate(&db_url)
            .await
            .expect("connect and run sqlx migrations");

        Some(Self {
            empty,
            db_url,
            pool,
        })
    }

    async fn teardown(self) {
        self.pool.close().await;
        self.empty.drop_db().await;
    }
}

async fn spawn_in_process_server(pool: PgPool) -> String {
    let listener = TcpListener::bind("127.0.0.1:0")
        .await
        .expect("bind ephemeral port");
    let addr = listener.local_addr().expect("local addr");

    let state = AppState::new(pool).with_meta(META);
    let app = build_router(state);
    tokio::spawn(async move {
        let _ = axum::serve(listener, app).await;
    });

    format!("http://{addr}")
}

#[tokio::test]
async fn migrations_work_on_fresh_and_legacy_upgraded_databases() {
    const EXPECTED_VERSIONS: &[i64] = &[
        1,
        2,
        3,
        4,
        20261201074209,
        20261205005058,
        20261205014918,
        20261205024407,
    ];

    // (a) Fresh database: applies legacy app 0001..0004 + non-skipped core migrations + seeds.
    let Some(fresh_db) = EmptyTestDb::create().await else {
        return;
    };
    let fresh_pool = connect_and_migrate(&fresh_db.db_url)
        .await
        .expect("fresh DB migration and seed must succeed");
    let fresh_versions: Vec<i64> =
        sqlx::query_scalar("SELECT version FROM _sqlx_migrations ORDER BY version")
            .fetch_all(&fresh_pool)
            .await
            .expect("read _sqlx_migrations on fresh DB");
    assert_eq!(fresh_versions, EXPECTED_VERSIONS);
    let fresh_seed_count: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM puzzles")
        .fetch_one(&fresh_pool)
        .await
        .unwrap();
    assert_eq!(fresh_seed_count, 48);

    // Re-running connect_and_migrate on the already-migrated DB is idempotent.
    let fresh_pool_again = connect_and_migrate(&fresh_db.db_url)
        .await
        .expect("idempotent re-migration must succeed");
    fresh_pool_again.close().await;
    fresh_pool.close().await;
    fresh_db.drop_db().await;

    // (b) Existing production DB with legacy 0001..0004 already applied + live user/session/progress.
    let legacy_db = EmptyTestDb::create()
        .await
        .expect("create legacy test database");
    let pre_pool = rust_home_server::db::connect(&legacy_db.db_url)
        .await
        .expect("connect to legacy DB");
    app::APP_MIGRATOR
        .run(&pre_pool)
        .await
        .expect("apply legacy 0001..0004 migrations");
    app::seeds::ensure_seeded(&pre_pool)
        .await
        .expect("seed legacy puzzles");

    let pre_versions: Vec<i64> =
        sqlx::query_scalar("SELECT version FROM _sqlx_migrations ORDER BY version")
            .fetch_all(&pre_pool)
            .await
            .unwrap();
    assert_eq!(pre_versions, vec![1, 2, 3, 4]);

    let pw_hash = rust_home_server::auth::hash_password("legacy-strong-passphrase".to_string())
        .await
        .expect("hash legacy password");
    let legacy_user_id: Uuid = sqlx::query_scalar(
        "INSERT INTO users (email, password_hash, name) VALUES ($1, $2, $3) RETURNING id",
    )
    .bind("legacy@example.com")
    .bind(&pw_hash)
    .bind("Legacy Player")
    .fetch_one(&pre_pool)
    .await
    .expect("insert legacy user");
    let raw_session = rust_home_server::auth::create_session(&pre_pool, legacy_user_id)
        .await
        .expect("create legacy session");

    let puzzle_id: Uuid =
        sqlx::query_scalar("SELECT id FROM puzzles WHERE seed_key = 'seed-nerdle-easy-1'")
            .fetch_one(&pre_pool)
            .await
            .expect("find seeded puzzle");
    sqlx::query(
        "INSERT INTO puzzle_progress (user_id, puzzle_id, status, state_data, solved_on, completed_at)
         VALUES ($1, $2, 'solved', '{\"guesses\":[]}'::jsonb, CURRENT_DATE, now())",
    )
    .bind(legacy_user_id)
    .bind(puzzle_id)
    .execute(&pre_pool)
    .await
    .expect("insert legacy solved progress");
    pre_pool.close().await;

    // Upgrade the legacy database via connect_and_migrate.
    let upgraded_pool = connect_and_migrate(&legacy_db.db_url)
        .await
        .expect("upgrading existing legacy DB must succeed without VersionMissing/VersionMismatch");

    let post_versions: Vec<i64> =
        sqlx::query_scalar("SELECT version FROM _sqlx_migrations ORDER BY version")
            .fetch_all(&upgraded_pool)
            .await
            .unwrap();
    assert_eq!(post_versions, EXPECTED_VERSIONS);

    // Existing user row gets default timezone='UTC' and updated_at, and new core tables exist.
    let (tz, has_updated_at): (String, bool) =
        sqlx::query_as("SELECT timezone, updated_at IS NOT NULL FROM users WHERE id = $1")
            .bind(legacy_user_id)
            .fetch_one(&upgraded_pool)
            .await
            .unwrap();
    assert_eq!(tz, "UTC");
    assert!(has_updated_at);

    for table in ["idempotency_keys", "files", "push_subscriptions"] {
        let count: i64 = sqlx::query_scalar(&format!("SELECT COUNT(*) FROM {table}"))
            .fetch_one(&upgraded_pool)
            .await
            .unwrap_or_else(|err| panic!("expected core table {table} to exist: {err}"));
        assert_eq!(count, 0);
    }

    // Existing session cookie (`math_bites_session`) and solved progress keep working post-upgrade.
    let base_url = spawn_in_process_server(upgraded_pool.clone()).await;
    let client = reqwest::Client::new();
    let cookie_header = format!("{}={raw_session}", META.session_cookie);
    let me: Value = client
        .get(format!("{base_url}/api/auth/me"))
        .header(COOKIE, &cookie_header)
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(me["email"], "legacy@example.com");
    assert_eq!(me["name"], "Legacy Player");
    assert_eq!(me["timezone"], "UTC");

    let overview: Value = client
        .get(format!("{base_url}/api/overview"))
        .header(COOKIE, &cookie_header)
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(overview["stats"]["totalSolved"], 1);

    upgraded_pool.close().await;
    legacy_db.drop_db().await;
}

#[tokio::test]
async fn production_requires_edge_auth_unless_local_auth_enabled() {
    let Some(tdb) = TestDb::setup().await else {
        return;
    };
    let server_bin = env!("CARGO_BIN_EXE_math-bites");
    let temp_dir = tempfile::tempdir().expect("tempdir");

    let child = Command::new(server_bin)
        .current_dir(temp_dir.path())
        .env("DATABASE_URL", &tdb.db_url)
        .env("APP_ENV", "production")
        .env("FORWARD_AUTH_SECRET", "")
        .env("CF_ACCESS_TEAM_DOMAIN", "")
        .env("CF_ACCESS_AUD", "")
        .env("ALLOW_LOCAL_AUTH", "false")
        .stdout(Stdio::null())
        .stderr(Stdio::piped())
        .kill_on_drop(true)
        .spawn()
        .expect("spawn math-bites binary");
    let output = tokio::time::timeout(Duration::from_secs(5), child.wait_with_output())
        .await
        .expect("production rejection must exit promptly")
        .expect("wait for math-bites binary");
    assert!(
        !output.status.success(),
        "production startup must fail without edge auth or ALLOW_LOCAL_AUTH=true"
    );
    let stderr = String::from_utf8_lossy(&output.stderr);
    assert!(
        stderr.contains("FORWARD_AUTH_SECRET"),
        "expected helpful error mentioning FORWARD_AUTH_SECRET, got: {stderr}"
    );

    let prod_cf_state = AppState {
        secure_cookies: true,
        cf_access: Some(rust_home_server::auth::CfAccessAuth::new(
            rust_home_server::config::CfAccessConfig {
                team_domain: "https://example.cloudflareaccess.com".to_string(),
                aud: "aud-tag".to_string(),
            },
        )),
        ..AppState::new(tdb.pool.clone()).with_meta(META)
    };
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    tokio::spawn(async move {
        let _ = axum::serve(listener, build_router(prod_cf_state)).await;
    });
    let client = reqwest::Client::new();

    let http_origin_logout = client
        .post(format!("http://{addr}/api/auth/logout"))
        .header(ORIGIN, format!("http://{addr}"))
        .send()
        .await
        .unwrap();
    assert_eq!(http_origin_logout.status(), StatusCode::FORBIDDEN);

    let pw = rust_home_server::auth::hash_password("strong-passphrase".to_string())
        .await
        .unwrap();
    let (_user, raw_session) = rust_home_server::auth::register_user_with_session(
        &tdb.pool,
        "seeded@example.com",
        &pw,
        "Seeded",
        rust_home_server::timezone::DEFAULT_TIMEZONE_NAME,
    )
    .await
    .unwrap();
    let me = client
        .get(format!("http://{addr}/api/auth/me"))
        .header(COOKIE, format!("math_bites_session={raw_session}"))
        .send()
        .await
        .unwrap();
    assert_eq!(me.status(), StatusCode::UNAUTHORIZED);

    tdb.teardown().await;
}

#[tokio::test]
async fn binaries_spa_healthcheck_and_mcp_stdio_end_to_end() {
    let Some(tdb) = TestDb::setup().await else {
        return;
    };

    // Reserve a free port for the compiled `math-bites` server binary
    let probe = StdTcpListener::bind("127.0.0.1:0").expect("reserve port");
    let addr = probe.local_addr().expect("local addr");
    drop(probe);

    let temp_dir = std::env::temp_dir().join(format!("math-bites-mcp-test-{}", Uuid::new_v4()));
    std::fs::create_dir_all(&temp_dir).expect("create temp test dir");

    let server_bin = env!("CARGO_BIN_EXE_math-bites");
    let mut server_child = Command::new(server_bin)
        .current_dir(&temp_dir)
        .env("DATABASE_URL", &tdb.db_url)
        .env("ADDR", addr.to_string())
        .env("APP_ENV", "development")
        .env_remove("FORWARD_AUTH_SECRET")
        .env_remove("CF_ACCESS_TEAM_DOMAIN")
        .env_remove("CF_ACCESS_AUD")
        .env_remove("ALLOW_LOCAL_AUTH")
        .stdout(Stdio::null())
        .stderr(Stdio::piped())
        .kill_on_drop(true)
        .spawn()
        .expect("spawn math-bites binary");

    let base_url = format!("http://{addr}");
    let http = reqwest::Client::builder()
        .cookie_store(true)
        .build()
        .unwrap();

    let mut healthy = false;
    for _ in 0..50 {
        if let Ok(resp) = http.get(format!("{base_url}/healthz")).send().await
            && resp.status() == StatusCode::OK
        {
            healthy = true;
            break;
        }
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
    assert!(
        healthy,
        "math-bites binary did not become healthy on {base_url}"
    );

    // 1. Embedded Solid 2.0 SPA assets + client-side route fallback + API 404 boundary
    let root_html = http.get(&base_url).send().await.unwrap();
    assert_eq!(root_html.status(), StatusCode::OK);
    let body = root_html.text().await.unwrap();
    assert!(body.contains("<div id=\"app\"></div>"));

    let spa_route = http.get(format!("{base_url}/login")).send().await.unwrap();
    assert_eq!(spa_route.status(), StatusCode::OK);

    let theme_js = http
        .get(format!("{base_url}/theme.js"))
        .send()
        .await
        .unwrap();
    assert_eq!(theme_js.status(), StatusCode::OK);

    let manifest_resp = http
        .get(format!("{base_url}/manifest.webmanifest"))
        .send()
        .await
        .unwrap();
    assert_eq!(manifest_resp.status(), StatusCode::OK);
    assert_eq!(
        manifest_resp
            .headers()
            .get(reqwest::header::CONTENT_TYPE)
            .and_then(|v| v.to_str().ok()),
        Some("application/manifest+json")
    );

    let icon_resp = http
        .get(format!("{base_url}/icon-192.png"))
        .send()
        .await
        .unwrap();
    assert_eq!(icon_resp.status(), StatusCode::OK);
    assert_eq!(
        icon_resp
            .headers()
            .get(reqwest::header::CONTENT_TYPE)
            .and_then(|v| v.to_str().ok()),
        Some("image/png")
    );

    let api_404 = http
        .get(format!("{base_url}/api/does-not-exist"))
        .send()
        .await
        .unwrap();
    assert_eq!(api_404.status(), StatusCode::NOT_FOUND);

    // 2. Built-in container healthcheck subcommand (`math-bites healthcheck`)
    let hc_status = Command::new(server_bin)
        .arg("healthcheck")
        .env("ADDR", addr.to_string())
        .status()
        .await
        .expect("run math-bites healthcheck");
    assert!(hc_status.success(), "math-bites healthcheck failed");

    // 3. Register a user, mint MCP config (0600), and exercise math-bites-mcp over stdio
    let reg = http
        .post(format!("{base_url}/api/auth/register"))
        .json(&json!({
            "email": "agent@example.com",
            "password": "mcp-strong-passphrase",
            "name": "Homelab Agent"
        }))
        .send()
        .await
        .unwrap();
    assert_eq!(reg.status(), StatusCode::CREATED);
    let set_cookie = reg
        .headers()
        .get(reqwest::header::SET_COOKIE)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("");
    assert!(
        set_cookie.starts_with("math_bites_session="),
        "expected math_bites_session cookie, got: {set_cookie}"
    );

    let second_reg = reqwest::Client::new()
        .post(format!("{base_url}/api/auth/register"))
        .json(&json!({
            "email": "second@example.com",
            "password": "second-strong-passphrase"
        }))
        .send()
        .await
        .unwrap();
    assert_eq!(second_reg.status(), StatusCode::CREATED);

    let minted = mint_token_via_login(
        &base_url,
        "agent@example.com",
        "mcp-strong-passphrase",
        "stdio-test",
        None,
        None,
    )
    .await
    .expect("mint token via login");

    let cfg_path = temp_dir.join("math-bites.json");
    let cfg = ClientConfig {
        app_url: base_url.clone(),
        token: minted.token.clone(),
        cf_access_client_id: None,
        cf_access_client_secret: None,
    };
    cfg.write_atomic(&cfg_path)
        .expect("write atomic mcp config");

    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let mode = std::fs::metadata(&cfg_path).unwrap().permissions().mode() & 0o777;
        assert_eq!(
            mode, 0o600,
            "MCP config must be written with 0600 permissions"
        );
    }

    // Invoke `math-bites-mcp --config <path>` without `serve` to verify default subcommand dispatch
    let mcp_bin = env!("CARGO_BIN_EXE_math-bites-mcp");
    let mut mcp_child = Command::new(mcp_bin)
        .arg("--config")
        .arg(&cfg_path)
        .env_remove("MCP_APP_URL")
        .env_remove("MCP_APP_TOKEN")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true)
        .spawn()
        .expect("spawn math-bites-mcp");

    let mut mcp_stdin = mcp_child.stdin.take().unwrap();
    let mut mcp_lines = BufReader::new(mcp_child.stdout.take().unwrap()).lines();

    // JSON-RPC 1: initialize
    let init_req = json!({
        "jsonrpc": "2.0",
        "id": 1,
        "method": "initialize",
        "params": {
            "protocolVersion": "2024-11-05",
            "capabilities": {},
            "clientInfo": { "name": "integration-test", "version": "0.1.0" }
        }
    });
    mcp_stdin
        .write_all(format!("{init_req}\n").as_bytes())
        .await
        .unwrap();
    mcp_stdin.flush().await.unwrap();

    let init_line = tokio::time::timeout(Duration::from_secs(5), mcp_lines.next_line())
        .await
        .expect("initialize timeout")
        .expect("read initialize line")
        .expect("initialize eof");
    let init_resp: Value = serde_json::from_str(&init_line).unwrap();
    assert_eq!(init_resp["id"], 1);
    assert_eq!(init_resp["result"]["serverInfo"]["name"], "math-bites-mcp");

    // JSON-RPC notification: notifications/initialized
    let initialized_notif = json!({
        "jsonrpc": "2.0",
        "method": "notifications/initialized"
    });
    mcp_stdin
        .write_all(format!("{initialized_notif}\n").as_bytes())
        .await
        .unwrap();

    // JSON-RPC 2: tools/call whoami
    let call_req = json!({
        "jsonrpc": "2.0",
        "id": 2,
        "method": "tools/call",
        "params": {
            "name": "whoami",
            "arguments": {}
        }
    });
    mcp_stdin
        .write_all(format!("{call_req}\n").as_bytes())
        .await
        .unwrap();
    mcp_stdin.flush().await.unwrap();

    let call_line = tokio::time::timeout(Duration::from_secs(5), mcp_lines.next_line())
        .await
        .expect("whoami timeout")
        .expect("read whoami line")
        .expect("whoami eof");
    let call_resp: Value = serde_json::from_str(&call_line).unwrap();
    assert_eq!(call_resp["id"], 2);
    let text = call_resp["result"]["content"][0]["text"]
        .as_str()
        .expect("whoami text content");
    let whoami_user: Value = serde_json::from_str(text).expect("whoami json user");
    assert_eq!(whoami_user["email"], "agent@example.com");
    assert_eq!(whoami_user["name"], "Homelab Agent");

    drop(mcp_stdin);
    let _ = mcp_child.kill().await;
    let _ = std::fs::remove_dir_all(&temp_dir);
    let _ = server_child.kill().await;
    tdb.teardown().await;
}

#[tokio::test]
async fn puzzles_seed_play_streak_and_ingest_lifecycle() {
    let Some(tdb) = TestDb::setup().await else {
        return;
    };

    // 1. Seeding is idempotent and handles fingerprint collision with MCP-created rows safely.
    let second_seed = app::seeds::ensure_seeded(&tdb.pool)
        .await
        .expect("re-running ensure_seeded must be idempotent");
    assert_eq!(second_seed, 0);

    let total_seeded: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM puzzles")
        .fetch_one(&tdb.pool)
        .await
        .unwrap();
    assert_eq!(total_seeded, 48);

    // Simulate a seed collision: remove seed_key on one row so it looks like an MCP-created row
    // with the same fingerprint, then re-run ensure_seeded -> must succeed without crashing!
    sqlx::query("UPDATE puzzles SET seed_key = NULL WHERE seed_key = 'seed-nerdle-easy-1'")
        .execute(&tdb.pool)
        .await
        .unwrap();
    let collision_seed = app::seeds::ensure_seeded(&tdb.pool)
        .await
        .expect("ensure_seeded must survive fingerprint collision with non-seed row");
    assert_eq!(collision_seed, 0);

    let base_url = spawn_in_process_server(tdb.pool.clone()).await;
    let client = reqwest::Client::builder()
        .cookie_store(true)
        .build()
        .unwrap();

    // Register user
    let reg = client
        .post(format!("{base_url}/api/auth/register"))
        .json(&json!({
            "email": "player@example.com",
            "password": "math-bites-player-pass",
            "name": "Player One"
        }))
        .send()
        .await
        .unwrap();
    assert_eq!(reg.status(), StatusCode::CREATED);

    // Overview returns 24 buckets summing to 48 unsolved puzzles and 0 streak
    let overview: Value = client
        .get(format!("{base_url}/api/overview"))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(overview["stats"]["totalSolved"], 0);
    assert_eq!(overview["stats"]["currentStreak"], 0);
    assert_eq!(overview["inventory"].as_array().unwrap().len(), 24);
    assert!(overview["resumePuzzle"].is_null());

    // Schemas endpoint returns all 8 games with verified doc examples
    let schemas: Value = client
        .get(format!("{base_url}/api/puzzles/schemas"))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(schemas.as_array().unwrap().len(), 8);

    // List puzzles never exposes solutionData
    let list: Value = client
        .get(format!(
            "{base_url}/api/puzzles?gameType=nerdle&difficulty=easy"
        ))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(list["total"], 2);
    for item in list["puzzles"].as_array().unwrap() {
        assert!(item.get("solutionData").is_none());
        assert!(item.get("solution").is_none());
    }

    // GET /api/puzzles/next is strictly read-only and hides solution
    let next_nerdle: Value = client
        .get(format!(
            "{base_url}/api/puzzles/next?gameType=nerdle&difficulty=easy"
        ))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    let nerdle_id = next_nerdle["puzzle"]["id"].as_str().unwrap().to_string();
    assert!(next_nerdle["solution"].is_null());
    assert_eq!(next_nerdle["progress"]["hasStarted"], false);

    let progress_rows_before: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM puzzle_progress")
        .fetch_one(&tdb.pool)
        .await
        .unwrap();
    assert_eq!(
        progress_rows_before, 0,
        "GET /api/puzzles/next must not create progress rows"
    );

    // Nerdle gameplay: invalid math guess -> 400 (does not consume a guess)
    let bad_guess = client
        .post(format!("{base_url}/api/puzzles/{nerdle_id}/play"))
        .json(&json!({
            "action": "submit_guess",
            "guess": "1+1=99",
            "guessIndex": 0
        }))
        .send()
        .await
        .unwrap();
    assert_eq!(bad_guess.status(), StatusCode::BAD_REQUEST);

    // Valid wrong guess succeeds at guessIndex 0
    let wrong_guess = client
        .post(format!("{base_url}/api/puzzles/{nerdle_id}/play"))
        .json(&json!({
            "action": "submit_guess",
            "guess": "5+6=11",
            "guessIndex": 0
        }))
        .send()
        .await
        .unwrap();
    assert_eq!(wrong_guess.status(), StatusCode::OK);
    let wrong_body: Value = wrong_guess.json().await.unwrap();
    assert_eq!(wrong_body["progress"]["status"], "in_progress");
    assert!(wrong_body["solution"].is_null());
    assert_eq!(
        wrong_body["progress"]["stateData"]["guesses"]
            .as_array()
            .unwrap()
            .len(),
        1
    );

    // Stale duplicate retry with guessIndex 0 -> 409 Conflict
    let stale_guess = client
        .post(format!("{base_url}/api/puzzles/{nerdle_id}/play"))
        .json(&json!({
            "action": "submit_guess",
            "guess": "5+6=11",
            "guessIndex": 0
        }))
        .send()
        .await
        .unwrap();
    assert_eq!(stale_guess.status(), StatusCode::CONFLICT);

    // Unsupported save_state on nerdle -> 400
    let unsupported = client
        .post(format!("{base_url}/api/puzzles/{nerdle_id}/play"))
        .json(&json!({
            "action": "save_state",
            "stateData": {}
        }))
        .send()
        .await
        .unwrap();
    assert_eq!(unsupported.status(), StatusCode::BAD_REQUEST);

    // Solve Nerdle puzzle (read exact answer from DB for deterministic assertion)
    let nerdle_eq: String =
        sqlx::query_scalar("SELECT solution_data->>'equation' FROM puzzles WHERE id = $1")
            .bind(Uuid::parse_str(&nerdle_id).unwrap())
            .fetch_one(&tdb.pool)
            .await
            .unwrap();
    let solve_resp = client
        .post(format!("{base_url}/api/puzzles/{nerdle_id}/play"))
        .json(&json!({
            "action": "submit_guess",
            "guess": nerdle_eq,
            "guessIndex": 1
        }))
        .send()
        .await
        .unwrap();
    assert_eq!(solve_resp.status(), StatusCode::OK);
    let solved_body: Value = solve_resp.json().await.unwrap();
    assert_eq!(solved_body["progress"]["status"], "solved");
    assert_eq!(solved_body["solution"]["equation"], nerdle_eq);

    // Terminal puzzle rejects further mutations with 409
    let after_solve = client
        .post(format!("{base_url}/api/puzzles/{nerdle_id}/play"))
        .json(&json!({ "action": "give_up" }))
        .send()
        .await
        .unwrap();
    assert_eq!(after_solve.status(), StatusCode::CONFLICT);

    // Mini Sudoku play: save_state, check (wrongCells), reset + undo with expectedUpdatedAt
    let next_sudoku: Value = client
        .get(format!(
            "{base_url}/api/puzzles/next?gameType=mini_sudoku&difficulty=easy"
        ))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    let sudoku_id = next_sudoku["puzzle"]["id"].as_str().unwrap().to_string();
    let sudoku_sol: Vec<Vec<u8>> = serde_json::from_value(
        sqlx::query_scalar::<_, Value>("SELECT solution_data->'grid' FROM puzzles WHERE id = $1")
            .bind(Uuid::parse_str(&sudoku_id).unwrap())
            .fetch_one(&tdb.pool)
            .await
            .unwrap(),
    )
    .unwrap();
    let mut grid_state: Vec<Vec<Option<u8>>> =
        serde_json::from_value(next_sudoku["progress"]["stateData"]["grid"].clone()).unwrap();
    let (blank_r, blank_c) = (0..4)
        .flat_map(|r| (0..4).map(move |c| (r, c)))
        .find(|&(r, c)| grid_state[r][c].is_none())
        .unwrap();
    let wrong_digit = if sudoku_sol[blank_r][blank_c] == 1 {
        2
    } else {
        1
    };
    grid_state[blank_r][blank_c] = Some(wrong_digit);

    // Mutually exclusive preconditions return 400 Bad Request.
    let bad_precondition = client
        .post(format!("{base_url}/api/puzzles/{sudoku_id}/play"))
        .json(&json!({
            "action": "save_state",
            "stateData": { "grid": grid_state },
            "expectUnstarted": true,
            "expectedUpdatedAt": "2026-11-30T00:00:00Z"
        }))
        .send()
        .await
        .unwrap();
    assert_eq!(bad_precondition.status(), StatusCode::BAD_REQUEST);

    // Supplying expectedUpdatedAt for an unstarted puzzle returns 409 without creating progress.
    let stale_unstarted = client
        .post(format!("{base_url}/api/puzzles/{sudoku_id}/play"))
        .json(&json!({
            "action": "save_state",
            "stateData": { "grid": grid_state },
            "expectedUpdatedAt": "2026-11-30T00:00:00Z"
        }))
        .send()
        .await
        .unwrap();
    assert_eq!(stale_unstarted.status(), StatusCode::CONFLICT);

    // First save with expectUnstarted: true succeeds; a competing second tab gets 409 Conflict.
    let save_resp: Value = client
        .post(format!("{base_url}/api/puzzles/{sudoku_id}/play"))
        .json(&json!({
            "action": "save_state",
            "stateData": { "grid": grid_state },
            "expectUnstarted": true
        }))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(save_resp["progress"]["status"], "in_progress");

    let competing_first_save = client
        .post(format!("{base_url}/api/puzzles/{sudoku_id}/play"))
        .json(&json!({
            "action": "save_state",
            "stateData": { "grid": next_sudoku["progress"]["stateData"]["grid"] },
            "expectUnstarted": true
        }))
        .send()
        .await
        .unwrap();
    assert_eq!(competing_first_save.status(), StatusCode::CONFLICT);

    let check_resp: Value = client
        .post(format!("{base_url}/api/puzzles/{sudoku_id}/play"))
        .json(&json!({ "action": "check" }))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(
        check_resp["wrongCells"],
        json!([format!("{blank_r},{blank_c}")])
    );

    let reset_resp: Value = client
        .post(format!("{base_url}/api/puzzles/{sudoku_id}/play"))
        .json(&json!({ "action": "reset" }))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    let reset_updated_at = reset_resp["progress"]["updatedAt"]
        .as_str()
        .unwrap()
        .to_string();
    let prev_state = reset_resp["previousStateData"].clone();
    assert!(!prev_state.is_null());

    // Compensating Undo with exact expectedUpdatedAt succeeds
    let undo_resp = client
        .post(format!("{base_url}/api/puzzles/{sudoku_id}/play"))
        .json(&json!({
            "action": "save_state",
            "stateData": prev_state,
            "expectedUpdatedAt": reset_updated_at
        }))
        .send()
        .await
        .unwrap();
    assert_eq!(undo_resp.status(), StatusCode::OK);

    // Reusing the stale expectedUpdatedAt returns 409 Conflict
    let stale_undo = client
        .post(format!("{base_url}/api/puzzles/{sudoku_id}/play"))
        .json(&json!({
            "action": "save_state",
            "stateData": prev_state,
            "expectedUpdatedAt": reset_updated_at
        }))
        .send()
        .await
        .unwrap();
    assert_eq!(stale_undo.status(), StatusCode::CONFLICT);

    // Simultaneous competing first saves with expectUnstarted: true on an untouched puzzle:
    // exactly one succeeds (200), one conflicts (409), and persisted progress matches the winner.
    let race_sudoku: Value = client
        .get(format!(
            "{base_url}/api/puzzles/next?gameType=mini_sudoku&difficulty=medium"
        ))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    let race_id = race_sudoku["puzzle"]["id"].as_str().unwrap().to_string();
    let base_race_grid: Vec<Vec<Option<u8>>> =
        serde_json::from_value(race_sudoku["progress"]["stateData"]["grid"].clone()).unwrap();
    let race_n = base_race_grid.len();
    let (race_r, race_c) = (0..race_n)
        .flat_map(|r| (0..race_n).map(move |c| (r, c)))
        .find(|&(r, c)| base_race_grid[r][c].is_none())
        .unwrap();
    let mut grid_a = base_race_grid.clone();
    grid_a[race_r][race_c] = Some(1);
    let mut grid_b = base_race_grid;
    grid_b[race_r][race_c] = Some(2);

    let (race_resp_a, race_resp_b) = tokio::join!(
        client
            .post(format!("{base_url}/api/puzzles/{race_id}/play"))
            .json(&json!({
                "action": "save_state",
                "stateData": { "grid": grid_a },
                "expectUnstarted": true
            }))
            .send(),
        client
            .post(format!("{base_url}/api/puzzles/{race_id}/play"))
            .json(&json!({
                "action": "save_state",
                "stateData": { "grid": grid_b },
                "expectUnstarted": true
            }))
            .send()
    );
    let resp_a = race_resp_a.unwrap();
    let resp_b = race_resp_b.unwrap();
    let status_a = resp_a.status();
    let status_b = resp_b.status();
    assert!(
        (status_a == StatusCode::OK && status_b == StatusCode::CONFLICT)
            || (status_a == StatusCode::CONFLICT && status_b == StatusCode::OK),
        "expected one 200 and one 409, got ({status_a}, {status_b})"
    );
    let expected_winner_grid = if status_a == StatusCode::OK {
        grid_a
    } else {
        grid_b
    };
    let persisted_race: Value = client
        .get(format!("{base_url}/api/puzzles/{race_id}"))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(
        persisted_race["progress"]["stateData"]["grid"],
        json!(expected_winner_grid)
    );

    // Batch ingest: 1 valid Nerdle + 1 invalid Nerdle (bad arithmetic)
    let dry_run: Value = client
        .post(format!("{base_url}/api/puzzles/batch"))
        .json(&json!({
            "dryRun": true,
            "puzzles": [
                {
                    "gameType": "nerdle",
                    "difficulty": "easy",
                    "title": "MCP Fresh",
                    "puzzleData": { "length": 6, "maxGuesses": 6 },
                    "solutionData": { "equation": "4+9=13" }
                },
                {
                    "gameType": "nerdle",
                    "difficulty": "easy",
                    "title": "Broken Math",
                    "puzzleData": { "length": 6, "maxGuesses": 6 },
                    "solutionData": { "equation": "4+9=99" }
                }
            ]
        }))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(dry_run["dryRun"], true);
    assert_eq!(dry_run["createdCount"], 1);
    assert_eq!(dry_run["failedCount"], 1);
    assert!(dry_run["results"][0]["id"].is_null());
    assert_eq!(
        dry_run["results"][1]["errors"][0]["code"],
        "invalid_equation"
    );

    let real_batch: Value = client
        .post(format!("{base_url}/api/puzzles/batch"))
        .json(&json!({
            "puzzles": [
                {
                    "gameType": "nerdle",
                    "difficulty": "easy",
                    "title": "MCP Fresh",
                    "puzzleData": { "length": 6, "maxGuesses": 6 },
                    "solutionData": { "equation": "4+9=13" }
                },
                {
                    "gameType": "nerdle",
                    "difficulty": "easy",
                    "title": "Duplicate In Same Batch",
                    "puzzleData": { "length": 6, "maxGuesses": 6 },
                    "solutionData": { "equation": "4+9=13" }
                }
            ]
        }))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(real_batch["createdCount"], 1);
    assert_eq!(real_batch["failedCount"], 1);
    let created_id = real_batch["results"][0]["id"].as_str().unwrap().to_string();
    assert_eq!(
        real_batch["results"][1]["errors"][0]["code"],
        "duplicate_puzzle"
    );

    // Archive, soft-delete, and restore lifecycle (including duplicate restore 409)
    let archived: Value = client
        .patch(format!("{base_url}/api/puzzles/{created_id}"))
        .json(&json!({ "status": "archived" }))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(archived["status"], "archived");

    let del_resp = client
        .delete(format!("{base_url}/api/puzzles/{created_id}"))
        .send()
        .await
        .unwrap();
    assert_eq!(del_resp.status(), StatusCode::OK);

    let restored: Value = client
        .post(format!("{base_url}/api/puzzles/{created_id}/restore"))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(restored["id"], created_id);

    // Soft-deleting the solved Nerdle puzzle must NOT erase user's solved stats or streak!
    let del_solved = client
        .delete(format!("{base_url}/api/puzzles/{nerdle_id}"))
        .send()
        .await
        .unwrap();
    assert_eq!(del_solved.status(), StatusCode::OK);

    let overview_after: Value = client
        .get(format!("{base_url}/api/overview"))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(overview_after["stats"]["totalSolved"], 1);
    assert_eq!(overview_after["stats"]["currentStreak"], 1);

    // Exhaust remaining easy Nerdle puzzles (seed-nerdle-easy-2) and confirm /next -> 404
    let second_nerdle: Value = client
        .get(format!(
            "{base_url}/api/puzzles/next?gameType=nerdle&difficulty=easy"
        ))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    let second_id = second_nerdle["puzzle"]["id"].as_str().unwrap();
    let give_up = client
        .post(format!("{base_url}/api/puzzles/{second_id}/play"))
        .json(&json!({ "action": "give_up" }))
        .send()
        .await
        .unwrap();
    assert_eq!(give_up.status(), StatusCode::OK);

    let exhausted = client
        .get(format!(
            "{base_url}/api/puzzles/next?gameType=nerdle&difficulty=easy"
        ))
        .send()
        .await
        .unwrap();
    assert_eq!(exhausted.status(), StatusCode::NOT_FOUND);

    tdb.teardown().await;
}

#[tokio::test]
async fn mcp_puzzle_tools_work_over_stdio() {
    use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
    use tokio::process::Command;

    let Some(tdb) = TestDb::setup().await else {
        return;
    };

    let base_url = spawn_in_process_server(tdb.pool.clone()).await;
    let client = reqwest::Client::builder()
        .cookie_store(true)
        .build()
        .unwrap();
    client
        .post(format!("{base_url}/api/auth/register"))
        .json(&json!({
            "email": "mcp@example.com",
            "password": "mcp-strong-passphrase",
            "name": "Puzzle Author"
        }))
        .send()
        .await
        .unwrap();
    let minted: Value = client
        .post(format!("{base_url}/api/tokens"))
        .json(&json!({ "name": "mcp-test" }))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();

    let temp_dir = tempfile::tempdir().unwrap();
    let cfg_path = temp_dir.path().join("math-bites.json");
    ClientConfig {
        app_url: base_url.clone(),
        token: minted["token"].as_str().unwrap().to_string(),
        cf_access_client_id: None,
        cf_access_client_secret: None,
    }
    .write_atomic(&cfg_path)
    .unwrap();

    let mcp_bin = env!("CARGO_BIN_EXE_math-bites-mcp");
    let mut child = Command::new(mcp_bin)
        .arg("--config")
        .arg(&cfg_path)
        .env_remove("MCP_APP_URL")
        .env_remove("MCP_APP_TOKEN")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true)
        .spawn()
        .expect("spawn math-bites-mcp");

    let mut stdin = child.stdin.take().unwrap();
    let mut lines = BufReader::new(child.stdout.take().unwrap()).lines();

    async fn send_recv(
        req: Value,
        stdin: &mut tokio::process::ChildStdin,
        lines: &mut tokio::io::Lines<tokio::io::BufReader<tokio::process::ChildStdout>>,
    ) -> Value {
        use tokio::io::AsyncWriteExt;
        stdin
            .write_all(format!("{req}\n").as_bytes())
            .await
            .unwrap();
        stdin.flush().await.unwrap();
        let line = tokio::time::timeout(Duration::from_secs(5), lines.next_line())
            .await
            .expect("mcp timeout")
            .expect("read line")
            .expect("mcp eof");
        serde_json::from_str::<Value>(&line).unwrap()
    }

    let init = send_recv(
        json!({
            "jsonrpc": "2.0", "id": 1, "method": "initialize",
            "params": {
                "protocolVersion": "2024-11-05",
                "capabilities": {},
                "clientInfo": { "name": "puzzle-mcp-test", "version": "0.1.0" }
            }
        }),
        &mut stdin,
        &mut lines,
    )
    .await;
    assert_eq!(init["id"], 1);

    stdin
        .write_all(b"{\"jsonrpc\":\"2.0\",\"method\":\"notifications/initialized\"}\n")
        .await
        .unwrap();
    stdin.flush().await.unwrap();

    // Call puzzle_inventory
    let inv_resp = send_recv(
        json!({
            "jsonrpc": "2.0", "id": 2, "method": "tools/call",
            "params": { "name": "puzzle_inventory", "arguments": {} }
        }),
        &mut stdin,
        &mut lines,
    )
    .await;
    let inv_json: Value =
        serde_json::from_str(inv_resp["result"]["content"][0]["text"].as_str().unwrap()).unwrap();
    assert_eq!(inv_json["inventory"].as_array().unwrap().len(), 24);

    // Call puzzle_schemas for kenken
    let sch_resp = send_recv(
        json!({
            "jsonrpc": "2.0", "id": 3, "method": "tools/call",
            "params": { "name": "puzzle_schemas", "arguments": { "gameType": "kenken" } }
        }),
        &mut stdin,
        &mut lines,
    )
    .await;
    let sch_json: Value =
        serde_json::from_str(sch_resp["result"]["content"][0]["text"].as_str().unwrap()).unwrap();
    assert_eq!(sch_json.as_array().unwrap().len(), 1);
    assert_eq!(sch_json[0]["gameType"], "kenken");

    // Call create_puzzles with a valid puzzle
    let create_resp = send_recv(
        json!({
            "jsonrpc": "2.0", "id": 4, "method": "tools/call",
            "params": {
                "name": "create_puzzles",
                "arguments": {
                    "puzzles": [{
                        "gameType": "nerdle",
                        "difficulty": "medium",
                        "title": "Via MCP",
                        "puzzleData": { "length": 7, "maxGuesses": 6 },
                        "solutionData": { "equation": "15+9=24" }
                    }]
                }
            }
        }),
        &mut stdin,
        &mut lines,
    )
    .await;
    let create_json: Value = serde_json::from_str(
        create_resp["result"]["content"][0]["text"]
            .as_str()
            .unwrap(),
    )
    .unwrap();
    assert_eq!(create_json["createdCount"], 1);
    assert_eq!(create_json["failedCount"], 0);

    // Call puzzle_schemas for make_1 and verify exact wire name "make_1"
    let m1_sch_resp = send_recv(
        json!({
            "jsonrpc": "2.0", "id": 5, "method": "tools/call",
            "params": { "name": "puzzle_schemas", "arguments": { "gameType": "make_1" } }
        }),
        &mut stdin,
        &mut lines,
    )
    .await;
    let m1_sch_json: Value = serde_json::from_str(
        m1_sch_resp["result"]["content"][0]["text"]
            .as_str()
            .unwrap(),
    )
    .unwrap();
    assert_eq!(m1_sch_json.as_array().unwrap().len(), 1);
    assert_eq!(m1_sch_json[0]["gameType"], "make_1");

    // Verify MCP batch ingest accepts valid Digits + Make 1 and enforces Make 1 difficulty count (5 for hard)
    let new_games_resp = send_recv(
        json!({
            "jsonrpc": "2.0", "id": 6, "method": "tools/call",
            "params": {
                "name": "create_puzzles",
                "arguments": {
                    "puzzles": [
                        {
                            "gameType": "digits",
                            "difficulty": "easy",
                            "title": "MCP Digits",
                            "puzzleData": { "numbers": [2, 4, 6, 8, 10, 25], "target": 158 },
                            "solutionData": {
                                "steps": [
                                    { "left": 5, "op": "*", "right": 2 },
                                    { "left": 6, "op": "+", "right": 3 }
                                ]
                            }
                        },
                        {
                            "gameType": "make_1",
                            "difficulty": "hard",
                            "title": "Bad Hard Make 1 (only 4 numbers)",
                            "puzzleData": { "numbers": [1, 2, 3, 4] },
                            "solutionData": { "expression": "(4 - 3) * (2 - 1)" }
                        },
                        {
                            "gameType": "make_1",
                            "difficulty": "hard",
                            "title": "Valid Hard Make 1",
                            "puzzleData": { "numbers": [1, 2, 3, 4, 5] },
                            "solutionData": { "expression": "(5 - 4) * (3 - 2) * 1" }
                        }
                    ]
                }
            }
        }),
        &mut stdin,
        &mut lines,
    )
    .await;
    let new_games_json: Value = serde_json::from_str(
        new_games_resp["result"]["content"][0]["text"]
            .as_str()
            .unwrap(),
    )
    .unwrap();
    assert_eq!(new_games_json["createdCount"], 2);
    assert_eq!(new_games_json["failedCount"], 1);
    assert_eq!(new_games_json["results"][1]["ok"], false);
    assert_eq!(
        new_games_json["results"][1]["errors"][0]["code"],
        "invalid_numbers_count"
    );

    drop(stdin);
    let _ = child.kill().await;
    tdb.teardown().await;
}

#[tokio::test]
async fn digits_and_make_1_gameplay_and_alternate_solutions() {
    let Some(tdb) = TestDb::setup().await else {
        return;
    };
    app::seeds::ensure_seeded(&tdb.pool).await.unwrap();

    let base_url = spawn_in_process_server(tdb.pool.clone()).await;
    let client = reqwest::Client::builder()
        .cookie_store(true)
        .build()
        .unwrap();

    let reg = client
        .post(format!("{base_url}/api/auth/register"))
        .json(&json!({
            "email": "digits-player@example.com",
            "password": "math-bites-player-pass",
            "name": "Digits Player"
        }))
        .send()
        .await
        .unwrap();
    assert_eq!(reg.status(), StatusCode::CREATED);

    // Play Digits & Make 1: create custom puzzles and solve with ALTERNATE paths/expressions
    let batch_ok: Value = client
        .post(format!("{base_url}/api/puzzles/batch"))
        .json(&json!({
            "puzzles": [
                {
                    "gameType": "digits",
                    "difficulty": "easy",
                    "title": "Dual Path Digits",
                    "puzzleData": { "numbers": [2, 3, 5, 7, 11, 25], "target": 230 },
                    "solutionData": {
                        "steps": [
                            { "left": 5, "op": "-", "right": 0 },
                            { "left": 3, "op": "+", "right": 1 },
                            { "left": 6, "op": "*", "right": 7 }
                        ]
                    }
                },
                {
                    "gameType": "make_1",
                    "difficulty": "easy",
                    "title": "Dual Path Make 1",
                    "puzzleData": { "numbers": [1, 3, 5, 7] },
                    "solutionData": { "expression": "(7 - 5) / (3 - 1)" }
                }
            ]
        }))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(batch_ok["createdCount"], 2);
    let digits_id = batch_ok["results"][0]["id"]
        .as_str()
        .expect("digits id")
        .to_string();
    let make1_id = batch_ok["results"][1]["id"]
        .as_str()
        .expect("make_1 id")
        .to_string();

    // Solve Digits using alternate path: 25*7=175 (6), 11*5=55 (7), 175+55=230 (8)
    let digits_win: Value = client
        .post(format!("{base_url}/api/puzzles/{digits_id}/play"))
        .json(&json!({
            "action": "save_state",
            "expectUnstarted": true,
            "stateData": {
                "steps": [
                    { "left": 5, "op": "*", "right": 3 },
                    { "left": 4, "op": "*", "right": 2 },
                    { "left": 6, "op": "+", "right": 7 }
                ]
            }
        }))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(digits_win["progress"]["status"], "solved");
    assert!(digits_win["solution"].is_object());

    // Make 1: save partial draft, run Check diagnostic, then solve with alternate expression (7 - 3) / (5 - 1)
    let m1_draft: Value = client
        .post(format!("{base_url}/api/puzzles/{make1_id}/play"))
        .json(&json!({
            "action": "save_state",
            "expectUnstarted": true,
            "stateData": { "tokens": ["7", "-", "3"] }
        }))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(m1_draft["progress"]["status"], "in_progress");
    let token = m1_draft["progress"]["updatedAt"].as_str().unwrap();

    let m1_check: Value = client
        .post(format!("{base_url}/api/puzzles/{make1_id}/play"))
        .json(&json!({
            "action": "check",
            "expectedUpdatedAt": token
        }))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    assert!(m1_check["wrongCells"].is_null());
    assert!(
        m1_check["hintMessage"]
            .as_str()
            .unwrap()
            .contains("missing")
    );
    let token2 = m1_check["progress"]["updatedAt"].as_str().unwrap();

    let m1_win: Value = client
        .post(format!("{base_url}/api/puzzles/{make1_id}/play"))
        .json(&json!({
            "action": "save_state",
            "expectedUpdatedAt": token2,
            "stateData": { "tokens": ["(", "7", "-", "3", ")", "/", "(", "5", "-", "1", ")"] }
        }))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(m1_win["progress"]["status"], "solved");
    assert_eq!(m1_win["solution"]["expression"], "(7 - 5) / (3 - 1)");

    tdb.teardown().await;
}

#[tokio::test]
async fn next_puzzle_random_selection_and_cross_game_preference() {
    use std::collections::HashSet;

    let Some(tdb) = TestDb::setup().await else {
        return;
    };

    let base_url = spawn_in_process_server(tdb.pool.clone()).await;
    let client = reqwest::Client::builder()
        .cookie_store(true)
        .build()
        .unwrap();

    let reg = client
        .post(format!("{base_url}/api/auth/register"))
        .json(&json!({
            "email": "random-player@example.com",
            "password": "math-bites-random-pass",
            "name": "Random Player"
        }))
        .send()
        .await
        .unwrap();
    assert_eq!(reg.status(), StatusCode::CREATED);
    let user_id: Uuid = sqlx::query_scalar("SELECT id FROM users WHERE email = $1")
        .bind("random-player@example.com")
        .fetch_one(&tdb.pool)
        .await
        .unwrap();

    // 1. Repeated read-only calls without gameType draw randomly across puzzles and games.
    let mut seen_ids = HashSet::new();
    let mut seen_games = HashSet::new();
    for _ in 0..20 {
        let resp: Value = client
            .get(format!("{base_url}/api/puzzles/next"))
            .send()
            .await
            .unwrap()
            .json()
            .await
            .unwrap();
        assert!(resp["solution"].is_null());
        assert_eq!(resp["progress"]["hasStarted"], false);
        seen_ids.insert(resp["puzzle"]["id"].as_str().unwrap().to_string());
        seen_games.insert(resp["puzzle"]["gameType"].as_str().unwrap().to_string());
    }
    assert!(
        seen_ids.len() >= 2,
        "expected random selection across multiple puzzles, got only {seen_ids:?}"
    );
    assert!(
        seen_games.len() >= 2,
        "expected random selection across multiple game types, got only {seen_games:?}"
    );
    let progress_rows: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM puzzle_progress")
        .fetch_one(&tdb.pool)
        .await
        .unwrap();
    assert_eq!(
        progress_rows, 0,
        "GET /api/puzzles/next must remain read-only"
    );

    // 2. Soft different-game tie-breaker: with excludeId pointing to a nerdle puzzle, prefer
    //    another game in the same bucket, and fall back to the remaining nerdle when alone.
    let nerdle_ids: Vec<Uuid> = sqlx::query_scalar(
        "SELECT id FROM puzzles WHERE game_type = 'nerdle' AND difficulty = 'medium' ORDER BY id",
    )
    .fetch_all(&tdb.pool)
    .await
    .unwrap();
    assert!(nerdle_ids.len() >= 2);
    let nerdle_excluded = nerdle_ids[0];
    let nerdle_remaining = nerdle_ids[1];

    let sudoku_remaining: Uuid = sqlx::query_scalar(
        "SELECT id FROM puzzles WHERE game_type = 'mini_sudoku' AND difficulty = 'medium' ORDER BY id LIMIT 1",
    )
    .fetch_one(&tdb.pool)
    .await
    .unwrap();

    // Mark every medium puzzle solved except nerdle_remaining and sudoku_remaining.
    sqlx::query(
        r#"
        INSERT INTO puzzle_progress (user_id, puzzle_id, status, state_data, solved_on, completed_at)
        SELECT $1, id, 'solved', '{}'::jsonb, CURRENT_DATE, now()
        FROM puzzles
        WHERE difficulty = 'medium' AND id NOT IN ($2, $3)
        "#,
    )
    .bind(user_id)
    .bind(nerdle_remaining)
    .bind(sudoku_remaining)
    .execute(&tdb.pool)
    .await
    .unwrap();

    for _ in 0..5 {
        let next: Value = client
            .get(format!(
                "{base_url}/api/puzzles/next?difficulty=medium&excludeId={nerdle_excluded}"
            ))
            .send()
            .await
            .unwrap()
            .json()
            .await
            .unwrap();
        assert_eq!(
            next["puzzle"]["id"].as_str(),
            Some(sudoku_remaining.to_string().as_str()),
            "expected cross-game next to prefer a different game type over another nerdle"
        );
    }

    // Once sudoku_remaining is solved, nerdle_remaining is still returned (no premature 404).
    sqlx::query(
        "INSERT INTO puzzle_progress (user_id, puzzle_id, status, state_data, solved_on, completed_at)
         VALUES ($1, $2, 'solved', '{}'::jsonb, CURRENT_DATE, now())",
    )
    .bind(user_id)
    .bind(sudoku_remaining)
    .execute(&tdb.pool)
    .await
    .unwrap();

    let fallback_same_game: Value = client
        .get(format!(
            "{base_url}/api/puzzles/next?difficulty=medium&excludeId={nerdle_excluded}"
        ))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(
        fallback_same_game["puzzle"]["id"].as_str(),
        Some(nerdle_remaining.to_string().as_str())
    );

    // 3. Unseen-before-in_progress priority still holds under random().
    sqlx::query(
        "INSERT INTO puzzle_progress (user_id, puzzle_id, status, state_data)
         VALUES ($1, $2, 'in_progress', '{\"guesses\":[],\"revealedHints\":{}}'::jsonb)",
    )
    .bind(user_id)
    .bind(nerdle_remaining)
    .execute(&tdb.pool)
    .await
    .unwrap();
    sqlx::query("DELETE FROM puzzle_progress WHERE user_id = $1 AND puzzle_id = $2")
        .bind(user_id)
        .bind(sudoku_remaining)
        .execute(&tdb.pool)
        .await
        .unwrap();

    for _ in 0..5 {
        let next: Value = client
            .get(format!("{base_url}/api/puzzles/next?difficulty=medium"))
            .send()
            .await
            .unwrap()
            .json()
            .await
            .unwrap();
        assert_eq!(
            next["puzzle"]["id"].as_str(),
            Some(sudoku_remaining.to_string().as_str()),
            "unseen puzzle must still beat in_progress puzzle"
        );
    }

    tdb.teardown().await;
}

#[tokio::test]
async fn ensure_seeded_refreshes_unplayed_eqsearch_seeds_and_preserves_progress() {
    let Some(tdb) = TestDb::setup().await else {
        return;
    };

    let base_url = spawn_in_process_server(tdb.pool.clone()).await;
    let client_a = reqwest::Client::builder()
        .cookie_store(true)
        .build()
        .unwrap();

    let reg_a = client_a
        .post(format!("{base_url}/api/auth/register"))
        .json(&json!({
            "email": "eq-a@example.com",
            "password": "math-bites-player-pass",
            "name": "Player A"
        }))
        .send()
        .await
        .unwrap();
    assert_eq!(reg_a.status(), StatusCode::CREATED);
    let user_a: Uuid = sqlx::query_scalar("SELECT id FROM users WHERE email = $1")
        .bind("eq-a@example.com")
        .fetch_one(&tdb.pool)
        .await
        .unwrap();

    let pw_b = rust_home_server::auth::hash_password("math-bites-player-pass".to_string())
        .await
        .unwrap();
    let (user_b, _) = rust_home_server::auth::register_user_with_session(
        &tdb.pool,
        "eq-b@example.com",
        &pw_b,
        "Player B",
        rust_home_server::timezone::DEFAULT_TIMEZONE_NAME,
    )
    .await
    .unwrap();

    // Legacy row-0 Equation Search payloads matching pre-fix seeds/puzzles.json.
    let legacy_easy_1_puzzle = json!({
        "rows": 5, "cols": 5,
        "grid": [
            ["3", "+", "4", "=", "7"],
            ["*", "9", "2", "1", "-"],
            ["2", "5", "6", "8", "+"],
            ["=", "1", "0", "3", "4"],
            ["6", "+", "2", "=", "8"]
        ],
        "targets": [7, 6, 8]
    });
    let legacy_easy_1_solution = json!({
        "equations": [
            { "text": "3+4=7", "start": [0, 0], "end": [0, 4] },
            { "text": "3*2=6", "start": [0, 0], "end": [4, 0] },
            { "text": "6+2=8", "start": [4, 0], "end": [4, 4] }
        ]
    });

    let legacy_easy_2_puzzle = json!({
        "rows": 5, "cols": 5,
        "grid": [
            ["9", "-", "4", "=", "5"],
            ["3", "7", "8", "6", "+"],
            ["1", "2", "6", "9", "3"],
            ["8", "4", "7", "1", "="],
            ["2", "*", "4", "=", "8"]
        ],
        "targets": [5, 8, 8]
    });
    let legacy_easy_2_solution = json!({
        "equations": [
            { "text": "9-4=5", "start": [0, 0], "end": [0, 4] },
            { "text": "5+3=8", "start": [0, 4], "end": [4, 4] },
            { "text": "2*4=8", "start": [4, 0], "end": [4, 4] }
        ]
    });

    let reset_to_legacy = |seed_key: &'static str,
                           puzzle_data: Value,
                           solution_data: Value,
                           author_note: &'static str,
                           fp: &'static str| {
        let pool = tdb.pool.clone();
        async move {
            let id: Uuid = sqlx::query_scalar(
                r#"
                UPDATE puzzles
                SET puzzle_data = $2,
                    solution_data = $3,
                    fingerprint = $4,
                    author_note = $5,
                    updated_at = now() - interval '1 hour'
                WHERE seed_key = $1
                RETURNING id
                "#,
            )
            .bind(seed_key)
            .bind(&puzzle_data)
            .bind(&solution_data)
            .bind(fp)
            .bind(author_note)
            .fetch_one(&pool)
            .await
            .unwrap();
            id
        }
    };

    // 1. Unplayed active seed -> should refresh in place.
    let easy1_id = reset_to_legacy(
        "seed-eqsearch-easy-1",
        legacy_easy_1_puzzle.clone(),
        legacy_easy_1_solution.clone(),
        "Legacy easy-1 note",
        "legacy-fp-eqsearch-easy-1",
    )
    .await;

    // 2. Active seed with in_progress row for user A (user B has not played) -> must stay untouched.
    let easy2_id = reset_to_legacy(
        "seed-eqsearch-easy-2",
        legacy_easy_2_puzzle.clone(),
        legacy_easy_2_solution.clone(),
        "Three crisp equations framing the board.",
        "legacy-fp-eqsearch-easy-2",
    )
    .await;
    let in_progress_state = json!({
        "found": [{ "text": "9-4=5", "start": [0, 0], "end": [0, 4] }],
        "hintedStarts": [[0, 4]]
    });
    sqlx::query(
        "INSERT INTO puzzle_progress (user_id, puzzle_id, status, state_data, hints_used)
         VALUES ($1, $2, 'in_progress', $3, 1)",
    )
    .bind(user_a)
    .bind(easy2_id)
    .bind(&in_progress_state)
    .execute(&tdb.pool)
    .await
    .unwrap();

    // 3. Active seed with solved progress -> must stay untouched.
    let med1_id = reset_to_legacy(
        "seed-eqsearch-medium-1",
        legacy_easy_1_puzzle.clone(),
        legacy_easy_1_solution.clone(),
        "Legacy medium-1 note",
        "legacy-fp-eqsearch-medium-1",
    )
    .await;
    sqlx::query(
        "INSERT INTO puzzle_progress (user_id, puzzle_id, status, state_data, solved_on, completed_at)
         VALUES ($1, $2, 'solved', $3, CURRENT_DATE, now())",
    )
    .bind(user_a)
    .bind(med1_id)
    .bind(&in_progress_state)
    .execute(&tdb.pool)
    .await
    .unwrap();

    // 4. Active seed with given_up progress (user B) -> must stay untouched.
    let med2_id = reset_to_legacy(
        "seed-eqsearch-medium-2",
        legacy_easy_1_puzzle.clone(),
        legacy_easy_1_solution.clone(),
        "Legacy medium-2 note",
        "legacy-fp-eqsearch-medium-2",
    )
    .await;
    sqlx::query(
        "INSERT INTO puzzle_progress (user_id, puzzle_id, status, state_data, completed_at)
         VALUES ($1, $2, 'given_up', $3, now())",
    )
    .bind(user_b.id)
    .bind(med2_id)
    .bind(&in_progress_state)
    .execute(&tdb.pool)
    .await
    .unwrap();

    // 5. Archived seed -> must stay archived and untouched.
    let hard1_id = reset_to_legacy(
        "seed-eqsearch-hard-1",
        legacy_easy_1_puzzle.clone(),
        legacy_easy_1_solution.clone(),
        "Legacy hard-1 note",
        "legacy-fp-eqsearch-hard-1",
    )
    .await;
    sqlx::query("UPDATE puzzles SET status = 'archived' WHERE id = $1")
        .bind(hard1_id)
        .execute(&tdb.pool)
        .await
        .unwrap();

    // 6. Active unplayed seed whose target fingerprint collides with an active custom puzzle -> must not crash or overwrite.
    let hard2_new_fp: String = sqlx::query_scalar(
        "SELECT fingerprint FROM puzzles WHERE seed_key = 'seed-eqsearch-hard-2'",
    )
    .fetch_one(&tdb.pool)
    .await
    .unwrap();
    let hard2_id = reset_to_legacy(
        "seed-eqsearch-hard-2",
        legacy_easy_1_puzzle.clone(),
        legacy_easy_1_solution.clone(),
        "Legacy hard-2 note",
        "legacy-fp-eqsearch-hard-2",
    )
    .await;
    sqlx::query(
        r#"
        INSERT INTO puzzles (
            seed_key, game_type, difficulty, title, author_note, tags,
            puzzle_data, solution_data, fingerprint, status
        )
        VALUES (NULL, 'equation_search', 'hard', 'Custom Colliding Puzzle', NULL, '{}', $1, $2, $3, 'active')
        "#,
    )
    .bind(&legacy_easy_2_puzzle)
    .bind(&legacy_easy_2_solution)
    .bind(&hard2_new_fp)
    .execute(&tdb.pool)
    .await
    .unwrap();

    // Run ensure_seeded: 0 newly inserted rows; unplayed active easy-1 refreshes in place.
    let inserted = app::seeds::ensure_seeded(&tdb.pool)
        .await
        .expect("ensure_seeded must refresh unplayed seeds cleanly");
    assert_eq!(inserted, 0);

    // Verify easy-1 was refreshed to the new embedded layout.
    let (easy1_fp, easy1_puzzle, easy1_updated_at): (String, Value, chrono::DateTime<chrono::Utc>) =
        sqlx::query_as("SELECT fingerprint, puzzle_data, updated_at FROM puzzles WHERE id = $1")
            .bind(easy1_id)
            .fetch_one(&tdb.pool)
            .await
            .unwrap();
    assert_ne!(easy1_fp, "legacy-fp-eqsearch-easy-1");
    assert_ne!(easy1_puzzle, legacy_easy_1_puzzle);

    // Re-running ensure_seeded must be a complete no-op (leaving updated_at unchanged).
    let second_run = app::seeds::ensure_seeded(&tdb.pool).await.unwrap();
    assert_eq!(second_run, 0);
    let easy1_updated_at_after: chrono::DateTime<chrono::Utc> =
        sqlx::query_scalar("SELECT updated_at FROM puzzles WHERE id = $1")
            .bind(easy1_id)
            .fetch_one(&tdb.pool)
            .await
            .unwrap();
    assert_eq!(easy1_updated_at_after, easy1_updated_at);

    // Verify easy-2 (in_progress), medium-1 (solved), medium-2 (given_up), hard-1 (archived),
    // and hard-2 (fingerprint collision) all stayed on their legacy definitions.
    for (id, expected_fp) in [
        (easy2_id, "legacy-fp-eqsearch-easy-2"),
        (med1_id, "legacy-fp-eqsearch-medium-1"),
        (med2_id, "legacy-fp-eqsearch-medium-2"),
        (hard1_id, "legacy-fp-eqsearch-hard-1"),
        (hard2_id, "legacy-fp-eqsearch-hard-2"),
    ] {
        let fp: String = sqlx::query_scalar("SELECT fingerprint FROM puzzles WHERE id = $1")
            .bind(id)
            .fetch_one(&tdb.pool)
            .await
            .unwrap();
        assert_eq!(fp, expected_fp);
    }

    // Verify user A can still complete their in_progress legacy easy-2 puzzle via HTTP play.
    let step1: Value = client_a
        .post(format!("{base_url}/api/puzzles/{easy2_id}/play"))
        .json(&json!({ "action": "select_line", "start": [0, 4], "end": [4, 4] }))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(step1["progress"]["status"], "in_progress");
    assert_eq!(
        step1["progress"]["stateData"]["found"]
            .as_array()
            .unwrap()
            .len(),
        2
    );

    let step2: Value = client_a
        .post(format!("{base_url}/api/puzzles/{easy2_id}/play"))
        .json(&json!({ "action": "select_line", "start": [4, 0], "end": [4, 4] }))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(step2["progress"]["status"], "solved");
    assert!(step2["solution"].is_object());

    // 7. Overlapping play and refresh lock serialization (two independent connections).
    // (a) First play holds FOR SHARE before inserting progress: ensure_seeded must wait for play
    //     to commit, then see the committed progress row and preserve the legacy definition.
    let easy1_new_row: (Value, Value, String) =
        sqlx::query_as("SELECT puzzle_data, solution_data, fingerprint FROM puzzles WHERE id = $1")
            .bind(easy1_id)
            .fetch_one(&tdb.pool)
            .await
            .unwrap();
    reset_to_legacy(
        "seed-eqsearch-easy-1",
        legacy_easy_1_puzzle.clone(),
        legacy_easy_1_solution.clone(),
        "Legacy easy-1 lock test",
        "legacy-fp-eqsearch-easy-1-lock",
    )
    .await;

    let mut play_tx = tdb.pool.begin().await.unwrap();
    let play_pid: i32 =
        sqlx::query_scalar("SELECT pg_backend_pid() FROM puzzles WHERE id = $1 FOR SHARE")
            .bind(easy1_id)
            .fetch_one(&mut *play_tx)
            .await
            .unwrap();

    let refresh_pool = tdb.pool.clone();
    let mut refresh_task =
        tokio::spawn(async move { app::seeds::ensure_seeded(&refresh_pool).await });

    // Wait deterministically until ensure_seeded blocks on play_tx's FOR SHARE row lock.
    let mut refresh_blocked = false;
    for _ in 0..100 {
        let waiting: bool = sqlx::query_scalar(
            "SELECT EXISTS (
                 SELECT 1 FROM pg_stat_activity
                 WHERE $1 = ANY(pg_blocking_pids(pid))
             )",
        )
        .bind(play_pid)
        .fetch_one(&tdb.pool)
        .await
        .unwrap();
        if waiting {
            refresh_blocked = true;
            break;
        }
        tokio::time::sleep(Duration::from_millis(20)).await;
    }
    assert!(
        refresh_blocked,
        "ensure_seeded must block on play_puzzle's FOR SHARE lock"
    );
    assert!(
        !refresh_task.is_finished(),
        "ensure_seeded must not finish before play_tx commits"
    );

    sqlx::query(
        "INSERT INTO puzzle_progress (user_id, puzzle_id, status, state_data)
         VALUES ($1, $2, 'in_progress', $3)",
    )
    .bind(user_a)
    .bind(easy1_id)
    .bind(json!({
        "found": [{ "text": "3+4=7", "start": [0, 0], "end": [0, 4] }],
        "hintedStarts": []
    }))
    .execute(&mut *play_tx)
    .await
    .unwrap();
    play_tx.commit().await.unwrap();

    let refresh_res = tokio::time::timeout(Duration::from_secs(5), &mut refresh_task)
        .await
        .expect("ensure_seeded should unblock after play_tx commits")
        .unwrap()
        .unwrap();
    assert_eq!(refresh_res, 0);

    let easy1_fp_after_race: String =
        sqlx::query_scalar("SELECT fingerprint FROM puzzles WHERE id = $1")
            .bind(easy1_id)
            .fetch_one(&tdb.pool)
            .await
            .unwrap();
    assert_eq!(
        easy1_fp_after_race, "legacy-fp-eqsearch-easy-1-lock",
        "ensure_seeded must recheck puzzle_progress after lock acquisition and keep legacy grid"
    );

    // (b) Refresh holds FOR UPDATE first: concurrent play_puzzle must block until refresh commits,
    //     then read the refreshed layout and accept a move valid only on the new grid.
    sqlx::query("DELETE FROM puzzle_progress WHERE puzzle_id = $1")
        .bind(easy1_id)
        .execute(&tdb.pool)
        .await
        .unwrap();

    let mut refresh_tx = tdb.pool.begin().await.unwrap();
    let refresh_pid: i32 =
        sqlx::query_scalar("SELECT pg_backend_pid() FROM puzzles WHERE id = $1 FOR UPDATE")
            .bind(easy1_id)
            .fetch_one(&mut *refresh_tx)
            .await
            .unwrap();

    // Update the row inside refresh_tx (uncommitted) while holding FOR UPDATE, then verify
    // play_puzzle blocks until commit and reads the refreshed grid.
    sqlx::query(
        "UPDATE puzzles SET puzzle_data = $2, solution_data = $3, fingerprint = $4 WHERE id = $1",
    )
    .bind(easy1_id)
    .bind(&easy1_new_row.0)
    .bind(&easy1_new_row.1)
    .bind(&easy1_new_row.2)
    .execute(&mut *refresh_tx)
    .await
    .unwrap();

    let play_client = client_a.clone();
    let play_url = format!("{base_url}/api/puzzles/{easy1_id}/play");
    let mut play_task = tokio::spawn(async move {
        play_client
            .post(&play_url)
            .json(&json!({ "action": "select_line", "start": [2, 0], "end": [2, 4] }))
            .send()
            .await
            .unwrap()
    });

    let mut play_blocked = false;
    for _ in 0..100 {
        let waiting: bool = sqlx::query_scalar(
            "SELECT EXISTS (
                 SELECT 1 FROM pg_stat_activity
                 WHERE $1 = ANY(pg_blocking_pids(pid))
             )",
        )
        .bind(refresh_pid)
        .fetch_one(&tdb.pool)
        .await
        .unwrap();
        if waiting {
            play_blocked = true;
            break;
        }
        tokio::time::sleep(Duration::from_millis(20)).await;
    }
    assert!(
        play_blocked,
        "play_puzzle must block on refresh's FOR UPDATE lock"
    );
    assert!(
        !play_task.is_finished(),
        "play_puzzle must not read the stale row while refresh holds FOR UPDATE"
    );

    refresh_tx.commit().await.unwrap();

    let play_resp = tokio::time::timeout(Duration::from_secs(5), &mut play_task)
        .await
        .expect("play_puzzle should unblock after refresh commits")
        .unwrap();
    assert_eq!(play_resp.status(), StatusCode::OK);
    let play_body: Value = play_resp.json().await.unwrap();
    assert_eq!(
        play_body["progress"]["stateData"]["found"][0]["text"],
        "4+3=7"
    );

    tdb.teardown().await;
}

#[tokio::test]
async fn pencil_notes_persist_across_reload_reset_and_undo() {
    let Some(tdb) = TestDb::setup().await else {
        return;
    };

    let base_url = spawn_in_process_server(tdb.pool.clone()).await;
    let client = reqwest::Client::builder()
        .cookie_store(true)
        .build()
        .unwrap();

    let reg = client
        .post(format!("{base_url}/api/auth/register"))
        .json(&json!({
            "email": "pencil-player@example.com",
            "password": "math-bites-player-pass",
            "name": "Pencil Player"
        }))
        .send()
        .await
        .unwrap();
    assert_eq!(reg.status(), StatusCode::CREATED);

    let session: Value = client
        .get(format!("{base_url}/api/puzzles/next?gameType=mini_sudoku"))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    let puzzle_id = session["puzzle"]["id"].as_str().unwrap().to_string();
    let grid = session["progress"]["stateData"]["grid"]
        .as_array()
        .unwrap()
        .clone();
    let (empty_r, empty_c) = grid
        .iter()
        .enumerate()
        .find_map(|(r, row)| {
            row.as_array()
                .unwrap()
                .iter()
                .enumerate()
                .find_map(|(c, v)| v.is_null().then_some((r, c)))
        })
        .expect("seeded mini_sudoku must have an empty cell");
    let cell_key = format!("{empty_r},{empty_c}");

    // Save candidate notes on the empty cell.
    let saved: Value = client
        .post(format!("{base_url}/api/puzzles/{puzzle_id}/play"))
        .json(&json!({
            "action": "save_state",
            "expectUnstarted": true,
            "stateData": {
                "grid": grid,
                "notes": { &cell_key: [3, 1] }
            }
        }))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(
        saved["progress"]["stateData"]["notes"][&cell_key],
        json!([1, 3])
    );

    // Fresh GET reloads persisted sorted notes from Postgres JSONB.
    let reloaded: Value = client
        .get(format!("{base_url}/api/puzzles/{puzzle_id}"))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(
        reloaded["progress"]["stateData"]["notes"][&cell_key],
        json!([1, 3])
    );
    let updated_at = reloaded["progress"]["updatedAt"]
        .as_str()
        .unwrap()
        .to_string();

    // Check does not flag cells that only contain candidate notes.
    let checked: Value = client
        .post(format!("{base_url}/api/puzzles/{puzzle_id}/play"))
        .json(&json!({
            "action": "check",
            "expectedUpdatedAt": updated_at
        }))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(checked["wrongCells"], json!([]));
    assert_eq!(
        checked["progress"]["stateData"]["notes"][&cell_key],
        json!([1, 3])
    );
    let after_check_at = checked["progress"]["updatedAt"]
        .as_str()
        .unwrap()
        .to_string();

    // Reset clears notes and returns them in previousStateData for Undo.
    let reset: Value = client
        .post(format!("{base_url}/api/puzzles/{puzzle_id}/play"))
        .json(&json!({
            "action": "reset",
            "expectedUpdatedAt": after_check_at
        }))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    assert!(reset["progress"]["stateData"].get("notes").is_none());
    let prev_state = reset["previousStateData"].clone();
    assert_eq!(prev_state["notes"][&cell_key], json!([1, 3]));
    let after_reset_at = reset["progress"]["updatedAt"].as_str().unwrap().to_string();

    // Undo restores the full snapshot with notes, and a fresh GET confirms persistence.
    let undone: Value = client
        .post(format!("{base_url}/api/puzzles/{puzzle_id}/play"))
        .json(&json!({
            "action": "save_state",
            "expectedUpdatedAt": after_reset_at,
            "stateData": prev_state
        }))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(
        undone["progress"]["stateData"]["notes"][&cell_key],
        json!([1, 3])
    );

    let reloaded_after_undo: Value = client
        .get(format!("{base_url}/api/puzzles/{puzzle_id}"))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(
        reloaded_after_undo["progress"]["stateData"]["notes"][&cell_key],
        json!([1, 3])
    );

    tdb.teardown().await;
}
