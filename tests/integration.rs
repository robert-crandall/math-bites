use std::collections::BTreeMap;
use std::net::TcpListener as StdTcpListener;
use std::path::PathBuf;
use std::process::Stdio;
use std::time::Duration;

use app::apiclient::{ClientConfig, mint_token_via_login};
use app::db;
use app::routes::{self, AppState, build_router};
use reqwest::StatusCode;
use reqwest::header::{AUTHORIZATION, COOKIE, ORIGIN};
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
    let mut generated = routes::openapi_spec()
        .to_pretty_json()
        .expect("generate openapi json");
    generated.push('\n');
    let committed_path = repo_root().join("docs/openapi.json");
    let committed = std::fs::read_to_string(&committed_path).expect("read docs/openapi.json");
    assert_eq!(
        generated, committed,
        "docs/openapi.json is out of date; run `make spec`"
    );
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

fn copy_template_repo() -> tempfile::TempDir {
    let dir = tempfile::tempdir().expect("tempdir");
    let root = repo_root();

    let status = std::process::Command::new("sh")
        .arg("-c")
        .arg("tar -cf - --exclude=./target --exclude=./bin --exclude=./.bin --exclude=./web/node_modules --exclude=./web/build --exclude=./.git . | (cd \"$1\" && tar -xf -)")
        .arg("copy-template")
        .arg(dir.path())
        .current_dir(&root)
        .status()
        .expect("copy template tree");
    assert!(status.success(), "copy template tree failed");

    let git_init = std::process::Command::new("git")
        .args(["init", "-q"])
        .current_dir(dir.path())
        .status()
        .expect("git init");
    assert!(git_init.success());

    let git_add = std::process::Command::new("git")
        .args(["add", "-A"])
        .current_dir(dir.path())
        .status()
        .expect("git add");
    assert!(git_add.success());

    dir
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
fn init_script_renames_template_cleanly() {
    if env!("CARGO_PKG_NAME") != concat!("rust-home-", "server") {
        return;
    }
    let dir = copy_template_repo();
    let orig_512 = std::fs::read(dir.path().join("web/public/icon-512.png")).expect("orig 512");
    let orig_192 = std::fs::read(dir.path().join("web/public/icon-192.png")).expect("orig 192");

    // Plant a tracked binary PNG (uppercase .PNG) containing the template name bytes to verify
    // case-insensitive binary PNG exclusion.
    let planted_path = dir.path().join("web/public/keep-binary.PNG");
    let marker = "Math Bites math-bites";
    let mut planted_bytes = b"\x89PNG\r\n\x1a\n".to_vec();
    planted_bytes.extend_from_slice(marker.as_bytes());
    std::fs::write(&planted_path, &planted_bytes).expect("write planted png");
    assert!(
        std::process::Command::new("git")
            .args(["add", "web/public/keep-binary.PNG"])
            .current_dir(dir.path())
            .status()
            .expect("git add planted png")
            .success()
    );

    let icon_dir = tempfile::tempdir().expect("icon tempdir");
    let custom_icon = icon_dir.path().join("my app icon.png");
    write_solid_rgba_png(&custom_icon, 600, 600, [40, 120, 210, 255]);

    let output = std::process::Command::new("bash")
        .args([
            "scripts/init.sh",
            "github.com/acme/chore-board",
            "Chore Board",
            "",
            custom_icon.to_str().expect("custom icon path"),
        ])
        .current_dir(dir.path())
        .output()
        .expect("run scripts/init.sh");
    assert!(
        output.status.success(),
        "scripts/init.sh failed: {}\n{}",
        String::from_utf8_lossy(&output.stdout),
        String::from_utf8_lossy(&output.stderr)
    );

    let cargo_toml =
        std::fs::read_to_string(dir.path().join("Cargo.toml")).expect("read renamed Cargo.toml");
    assert!(cargo_toml.contains("name = \"chore-board\""));
    assert!(cargo_toml.contains("name = \"chore-board-mcp\""));
    assert!(cargo_toml.contains("name = \"app\""));

    let apiclient_rs = std::fs::read_to_string(dir.path().join("src/apiclient.rs"))
        .expect("read renamed src/apiclient.rs");
    assert!(apiclient_rs.contains("pub const APP_SLUG: &str = \"chore-board\";"));

    let auth_rs =
        std::fs::read_to_string(dir.path().join("src/auth.rs")).expect("read renamed src/auth.rs");
    assert!(auth_rs.contains("pub const SESSION_COOKIE_NAME: &str = \"chore_board_session\";"));

    let manifest: serde_json::Value = serde_json::from_str(
        &std::fs::read_to_string(dir.path().join("web/public/manifest.webmanifest"))
            .expect("read renamed manifest.webmanifest"),
    )
    .expect("renamed manifest.webmanifest must be valid JSON");
    assert_eq!(manifest["name"].as_str(), Some("Chore Board"));
    assert_eq!(manifest["short_name"].as_str(), Some("Chore Board"));

    let new_512 = std::fs::read(dir.path().join("web/public/icon-512.png")).expect("new 512");
    let new_192 = std::fs::read(dir.path().join("web/public/icon-192.png")).expect("new 192");
    assert_eq!(png_dimensions(&new_512), Some((512, 512)));
    assert_eq!(png_dimensions(&new_192), Some((192, 192)));
    assert_ne!(new_512, orig_512, "icon-512.png must be replaced");
    assert_ne!(new_192, orig_192, "icon-192.png must be replaced");
    let check_color = r#"
import importlib.util, sys
from pathlib import Path
spec = importlib.util.spec_from_file_location("ri", sys.argv[1])
mod = importlib.util.module_from_spec(spec)
spec.loader.exec_module(mod)
w, h, rgba, _ = mod.decode_png_rgba8(Path(sys.argv[2]).read_bytes())
idx = ((h // 2) * w + (w // 2)) * 4
assert list(rgba[idx:idx+4]) == [40, 120, 210, 255], f"unexpected pixel {list(rgba[idx:idx+4])}"
"#;
    assert!(
        std::process::Command::new("python3")
            .args([
                "-B",
                "-c",
                check_color,
                dir.path().join("scripts/render-icons.py").to_str().unwrap(),
                dir.path().join("web/public/icon-192.png").to_str().unwrap(),
            ])
            .status()
            .expect("verify rendered pixel color")
            .success(),
        "rendered icon-192.png did not contain the supplied input icon color"
    );

    assert_eq!(
        std::fs::read(&planted_path).expect("read planted png"),
        planted_bytes,
        "unrelated tracked PNG must stay byte-identical"
    );
}

#[test]
fn init_script_requires_new_icon_without_modifying_tree() {
    if env!("CARGO_PKG_NAME") != concat!("rust-home-", "server") {
        return;
    }
    let dir = copy_template_repo();
    assert!(
        std::process::Command::new("git")
            .args([
                "-c",
                "user.name=Test",
                "-c",
                "user.email=test@example.com",
                "-c",
                "commit.gpgsign=false",
                "commit",
                "-q",
                "-m",
                "baseline",
            ])
            .current_dir(dir.path())
            .status()
            .expect("git commit baseline")
            .success()
    );

    let cases: [(&str, Vec<&str>, &str); 7] = [
        (
            "missing ICON",
            vec![
                "scripts/init.sh",
                "github.com/acme/chore-board",
                "Chore Board",
            ],
            "Usage:",
        ),
        (
            "flag-like ICON (--help)",
            vec![
                "scripts/init.sh",
                "github.com/acme/chore-board",
                "Chore Board",
                "",
                "--help",
            ],
            "icon file not found",
        ),
        (
            "unchanged template icon",
            vec![
                "scripts/init.sh",
                "github.com/acme/chore-board",
                "Chore Board",
                "",
                "web/public/icon-512.png",
            ],
            "default template icon",
        ),
        (
            "quoted NAME",
            vec![
                "scripts/init.sh",
                "github.com/acme/chore-board",
                "Chore \"Board\"",
                "",
                "web/public/icon-512.png",
            ],
            "NAME must not contain",
        ),
        (
            "backslash NAME",
            vec![
                "scripts/init.sh",
                "github.com/acme/chore-board",
                "Chore\\Board",
                "",
                "web/public/icon-512.png",
            ],
            "NAME must not contain",
        ),
        (
            "tab NAME",
            vec![
                "scripts/init.sh",
                "github.com/acme/chore-board",
                "Chore\tBoard",
                "",
                "web/public/icon-512.png",
            ],
            "NAME must not contain",
        ),
        (
            "newline NAME",
            vec![
                "scripts/init.sh",
                "github.com/acme/chore-board",
                "Chore\nBoard",
                "",
                "web/public/icon-512.png",
            ],
            "NAME must not contain",
        ),
    ];

    for (label, args, want_stderr) in cases {
        let output = std::process::Command::new("bash")
            .args(&args)
            .env_remove("ICON")
            .current_dir(dir.path())
            .output()
            .expect("run scripts/init.sh");
        assert!(
            !output.status.success(),
            "expected scripts/init.sh to fail for {label}"
        );
        let stderr = String::from_utf8_lossy(&output.stderr);
        assert!(
            stderr.contains(want_stderr),
            "expected stderr for {label} to contain {want_stderr:?}, got: {stderr}"
        );

        let status_out = std::process::Command::new("git")
            .args(["status", "--porcelain"])
            .current_dir(dir.path())
            .output()
            .expect("git status");
        assert!(
            status_out.stdout.is_empty(),
            "failed init ({label}) left modified files: {}",
            String::from_utf8_lossy(&status_out.stdout)
        );
    }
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

struct TestDb {
    admin_url: String,
    db_name: String,
    db_url: String,
    pool: PgPool,
}

impl TestDb {
    async fn setup() -> Option<Self> {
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

        let pool = db::connect_and_migrate(&db_url)
            .await
            .expect("connect and run sqlx migrations");

        Some(Self {
            admin_url: base_url,
            db_name,
            db_url,
            pool,
        })
    }

    async fn teardown(self) {
        self.pool.close().await;
        if let Ok(mut admin_conn) = PgConnection::connect(&self.admin_url).await {
            let _ = admin_conn
                .execute(
                    format!("DROP DATABASE IF EXISTS \"{}\" WITH (FORCE)", self.db_name).as_str(),
                )
                .await;
        }
    }
}

async fn spawn_in_process_server(pool: PgPool, allow_open_registration: bool) -> String {
    let listener = TcpListener::bind("127.0.0.1:0")
        .await
        .expect("bind ephemeral port");
    let addr = listener.local_addr().expect("local addr");

    let state = AppState {
        pool,
        secure_cookies: false,
        allow_open_registration,
        cf_access: None,
        forward_auth: None,
        household: None,
    };
    let app = build_router(state);
    tokio::spawn(async move {
        let _ = axum::serve(listener, app).await;
    });

    format!("http://{addr}")
}

#[tokio::test]
async fn multi_user_auth_csrf_and_tokens_flow() {
    let Some(tdb) = TestDb::setup().await else {
        return;
    };
    let base_url = spawn_in_process_server(tdb.pool.clone(), true).await;

    let client_a = reqwest::Client::builder()
        .cookie_store(true)
        .build()
        .expect("client a");
    let client_b = reqwest::Client::builder()
        .cookie_store(true)
        .build()
        .expect("client b");
    let bare_client = reqwest::Client::new();

    // 1. Healthz and open-registration app info
    let health: Value = bare_client
        .get(format!("{base_url}/healthz"))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(health, json!({ "status": "ok" }));

    let app_info: Value = bare_client
        .get(format!("{base_url}/api/app"))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(
        app_info,
        json!({ "registrationOpen": true, "cloudflareAccessEnabled": false, "forwardAuthEnabled": false })
    );

    // 2. Register two users; duplicate email (case-insensitive) fails with 409
    let reg_a = client_a
        .post(format!("{base_url}/api/auth/register"))
        .json(&json!({
            "email": "Leo@Example.com",
            "password": "very-strong-passphrase",
            "name": "Leo"
        }))
        .send()
        .await
        .unwrap();
    assert_eq!(reg_a.status(), StatusCode::CREATED);
    let user_a: Value = reg_a.json().await.unwrap();
    assert_eq!(user_a["email"], "leo@example.com");
    assert_eq!(user_a["name"], "Leo");

    let dup = bare_client
        .post(format!("{base_url}/api/auth/register"))
        .json(&json!({
            "email": "leo@example.com",
            "password": "another-strong-passphrase"
        }))
        .send()
        .await
        .unwrap();
    assert_eq!(dup.status(), StatusCode::CONFLICT);

    let reg_b = client_b
        .post(format!("{base_url}/api/auth/register"))
        .json(&json!({
            "email": "dad@example.com",
            "password": "dad-strong-passphrase",
            "name": "Dad"
        }))
        .send()
        .await
        .unwrap();
    assert_eq!(reg_b.status(), StatusCode::CREATED);

    // 3. Invalid login attempts return 401
    let bad_pw = bare_client
        .post(format!("{base_url}/api/auth/login"))
        .json(&json!({
            "email": "leo@example.com",
            "password": "wrong-password"
        }))
        .send()
        .await
        .unwrap();
    assert_eq!(bad_pw.status(), StatusCode::UNAUTHORIZED);

    let bad_user = bare_client
        .post(format!("{base_url}/api/auth/login"))
        .json(&json!({
            "email": "nobody@example.com",
            "password": "wrong-password"
        }))
        .send()
        .await
        .unwrap();
    assert_eq!(bad_user.status(), StatusCode::UNAUTHORIZED);

    // 4. CSRF defense blocks cross-site Sec-Fetch-Site and mismatched Origin
    let csrf_fetch_site = client_a
        .post(format!("{base_url}/api/tokens"))
        .header("Sec-Fetch-Site", "cross-site")
        .json(&json!({ "name": "evil" }))
        .send()
        .await
        .unwrap();
    assert_eq!(csrf_fetch_site.status(), StatusCode::FORBIDDEN);

    let csrf_origin = client_a
        .post(format!("{base_url}/api/tokens"))
        .header(ORIGIN, "https://attacker.example")
        .json(&json!({ "name": "evil" }))
        .send()
        .await
        .unwrap();
    assert_eq!(csrf_origin.status(), StatusCode::FORBIDDEN);

    // 5. Same-origin token minting, listing, bearer auth, and cookie-fallback isolation
    let create_tok = client_a
        .post(format!("{base_url}/api/tokens"))
        .header(ORIGIN, &base_url)
        .json(&json!({ "name": "laptop-mcp" }))
        .send()
        .await
        .unwrap();
    assert_eq!(create_tok.status(), StatusCode::CREATED);
    let minted: Value = create_tok.json().await.unwrap();
    let token_id = minted["id"].as_str().unwrap().to_string();
    let raw_token = minted["token"].as_str().unwrap().to_string();
    assert!(raw_token.starts_with("pat_"));

    // Bearer token authenticates /api/auth/me without cookies (including case-insensitive scheme)
    let bearer_me = bare_client
        .get(format!("{base_url}/api/auth/me"))
        .header(AUTHORIZATION, format!("BEARER {raw_token}"))
        .send()
        .await
        .unwrap();
    assert_eq!(bearer_me.status(), StatusCode::OK);
    let bearer_user: Value = bearer_me.json().await.unwrap();
    assert_eq!(bearer_user["email"], "leo@example.com");

    // Unauthenticated /api/auth/me returns 401
    let unauth_me = bare_client
        .get(format!("{base_url}/api/auth/me"))
        .send()
        .await
        .unwrap();
    assert_eq!(unauth_me.status(), StatusCode::UNAUTHORIZED);

    // Logout rejects Authorization headers (403) and preserves any active browser session
    let bearer_logout = client_a
        .post(format!("{base_url}/api/auth/logout"))
        .header(ORIGIN, &base_url)
        .header(AUTHORIZATION, format!("Bearer {raw_token}"))
        .send()
        .await
        .unwrap();
    assert_eq!(bearer_logout.status(), StatusCode::FORBIDDEN);

    let still_logged_in = client_a
        .get(format!("{base_url}/api/auth/me"))
        .send()
        .await
        .unwrap();
    assert_eq!(still_logged_in.status(), StatusCode::OK);

    // Token listing returns metadata + updated lastUsedAt, never the raw token
    let list_tok: Vec<Value> = client_a
        .get(format!("{base_url}/api/tokens"))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(list_tok.len(), 1);
    assert!(list_tok[0].get("token").is_none());
    assert!(list_tok[0]["lastUsedAt"].is_string());

    // Bearer token cannot mint another token (SessionUser required -> 403 Forbidden)
    let bearer_mint = bare_client
        .post(format!("{base_url}/api/tokens"))
        .header(AUTHORIZATION, format!("Bearer {raw_token}"))
        .json(&json!({ "name": "escalate" }))
        .send()
        .await
        .unwrap();
    assert_eq!(bearer_mint.status(), StatusCode::FORBIDDEN);

    // Invalid Authorization header must NOT fall back to a valid session cookie
    let bad_bearer_with_cookie = client_a
        .get(format!("{base_url}/api/auth/me"))
        .header(AUTHORIZATION, "Bearer pat_invalid_token")
        .send()
        .await
        .unwrap();
    assert_eq!(bad_bearer_with_cookie.status(), StatusCode::UNAUTHORIZED);

    // User B cannot delete User A's personal access token
    let wrong_owner_del = client_b
        .delete(format!("{base_url}/api/tokens/{token_id}"))
        .send()
        .await
        .unwrap();
    assert_eq!(wrong_owner_del.status(), StatusCode::NOT_FOUND);

    // User A revokes token; subsequent bearer call fails
    let owner_del = client_a
        .delete(format!("{base_url}/api/tokens/{token_id}"))
        .send()
        .await
        .unwrap();
    assert_eq!(owner_del.status(), StatusCode::NO_CONTENT);

    let revoked_me = bare_client
        .get(format!("{base_url}/api/auth/me"))
        .header(AUTHORIZATION, format!("Bearer {raw_token}"))
        .send()
        .await
        .unwrap();
    assert_eq!(revoked_me.status(), StatusCode::UNAUTHORIZED);

    // 6. Sliding session renewal extends DB expiry and re-emits Set-Cookie
    sqlx::query("UPDATE sessions SET expires_at = now() + interval '5 days'")
        .execute(&tdb.pool)
        .await
        .unwrap();

    let login_fresh = bare_client
        .post(format!("{base_url}/api/auth/login"))
        .json(&json!({
            "email": "leo@example.com",
            "password": "very-strong-passphrase"
        }))
        .send()
        .await
        .unwrap();
    let set_cookie = login_fresh
        .headers()
        .get("set-cookie")
        .unwrap()
        .to_str()
        .unwrap()
        .split(';')
        .next()
        .unwrap()
        .to_string();
    assert!(set_cookie.starts_with("math_bites_session="));

    sqlx::query("UPDATE sessions SET expires_at = now() + interval '5 days'")
        .execute(&tdb.pool)
        .await
        .unwrap();

    let renewed_resp = bare_client
        .get(format!("{base_url}/api/auth/me"))
        .header(COOKIE, &set_cookie)
        .send()
        .await
        .unwrap();
    assert_eq!(renewed_resp.status(), StatusCode::OK);
    assert!(
        renewed_resp.headers().get("set-cookie").is_some(),
        "sliding renewal must refresh Set-Cookie when <15 days remain"
    );

    tdb.teardown().await;
}

#[tokio::test]
async fn closed_registration_allows_only_bootstrap_user() {
    let Some(tdb) = TestDb::setup().await else {
        return;
    };
    let base_url = spawn_in_process_server(tdb.pool.clone(), false).await;
    let client = reqwest::Client::new();

    // Fresh DB reports registrationOpen=true so the initial bootstrap user can register
    let before: Value = client
        .get(format!("{base_url}/api/app"))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(
        before,
        json!({ "registrationOpen": true, "cloudflareAccessEnabled": false, "forwardAuthEnabled": false })
    );

    // Race two simultaneous registrations against ALLOW_OPEN_REGISTRATION=false
    let fut1 = client
        .post(format!("{base_url}/api/auth/register"))
        .json(&json!({
            "email": "first@example.com",
            "password": "first-strong-passphrase"
        }))
        .send();
    let fut2 = client
        .post(format!("{base_url}/api/auth/register"))
        .json(&json!({
            "email": "second@example.com",
            "password": "second-strong-passphrase"
        }))
        .send();

    let (r1, r2) = tokio::join!(fut1, fut2);
    let mut statuses = [r1.unwrap().status(), r2.unwrap().status()];
    statuses.sort_by_key(|s| s.as_u16());
    assert_eq!(statuses, [StatusCode::CREATED, StatusCode::FORBIDDEN]);

    let after: Value = client
        .get(format!("{base_url}/api/app"))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(
        after,
        json!({ "registrationOpen": false, "cloudflareAccessEnabled": false, "forwardAuthEnabled": false })
    );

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
        .env_remove("ALLOW_OPEN_REGISTRATION")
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

    let second_reg = reqwest::Client::new()
        .post(format!("{base_url}/api/auth/register"))
        .json(&json!({
            "email": "second@example.com",
            "password": "second-strong-passphrase"
        }))
        .send()
        .await
        .unwrap();
    assert_eq!(second_reg.status(), StatusCode::FORBIDDEN);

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
async fn cloudflare_access_auth_provisioning_and_logout_flow() {
    use base64::Engine as _;
    use rsa::RsaPrivateKey;
    use rsa::pkcs8::EncodePrivateKey;
    use rsa::traits::PublicKeyParts;

    let Some(tdb) = TestDb::setup().await else {
        return;
    };

    let team_domain = "https://household.cloudflareaccess.com";
    let aud = "test-cf-aud";
    let kid = "cf-test-key";

    let mut rng = rsa::rand_core::OsRng;
    let priv_key = RsaPrivateKey::new(&mut rng, 2048).expect("generate RSA key");
    let pem = priv_key
        .to_pkcs8_pem(rsa::pkcs8::LineEnding::LF)
        .expect("encode PEM");
    let encoding_key =
        jsonwebtoken::EncodingKey::from_rsa_pem(pem.as_bytes()).expect("encoding key");
    let n = base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(priv_key.n().to_bytes_be());
    let e = base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(priv_key.e().to_bytes_be());
    let jwks: jsonwebtoken::jwk::JwkSet = serde_json::from_value(json!({
        "keys": [{
            "kty": "RSA",
            "alg": "RS256",
            "use": "sig",
            "kid": kid,
            "n": n,
            "e": e,
        }]
    }))
    .expect("parse JwkSet");

    let sign_jwt = |email: &str| {
        let now = chrono::Utc::now().timestamp();
        let mut header = jsonwebtoken::Header::new(jsonwebtoken::Algorithm::RS256);
        header.kid = Some(kid.to_string());
        jsonwebtoken::encode(
            &header,
            &json!({
                "email": email,
                "iss": team_domain,
                "aud": [aud],
                "exp": now + 300,
                "nbf": now - 10,
            }),
            &encoding_key,
        )
        .expect("sign CF Access JWT")
    };

    let household_dir = tempfile::tempdir().expect("household tempdir");
    let png_b64 = base64::engine::general_purpose::STANDARD.encode(b"\x89PNG\r\n\x1a\ncf-avatar");
    let yaml_path = household_dir.path().join("users.yaml");
    std::fs::write(
        &yaml_path,
        format!(
            "users:\n  alice@example.com:\n    name: Alice Household\n    avatar: \"data:image/png;base64,{png_b64}\"\n"
        ),
    )
    .unwrap();

    let cf_auth = app::auth::CfAccessAuth::with_jwks(
        app::config::CfAccessConfig {
            team_domain: team_domain.to_string(),
            aud: aud.to_string(),
        },
        jwks,
    );
    let state = AppState {
        pool: tdb.pool.clone(),
        secure_cookies: false,
        allow_open_registration: false,
        cf_access: Some(cf_auth),
        forward_auth: None,
        household: Some(app::household::HouseholdProfiles::new(yaml_path.clone())),
    };
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    tokio::spawn(async move {
        axum::serve(listener, build_router(state)).await.unwrap();
    });
    let base_url = format!("http://{addr}");
    let client = reqwest::Client::new();

    let app_info: Value = client
        .get(format!("{base_url}/api/app"))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(
        app_info,
        json!({ "registrationOpen": true, "cloudflareAccessEnabled": true, "forwardAuthEnabled": false })
    );

    // Pre-existing password-backed user links by email (case-insensitively) without losing
    // their display name or password login.
    let existing_reg = client
        .post(format!("{base_url}/api/auth/register"))
        .json(&json!({
            "email": "carol@example.com",
            "password": "carol-strong-passphrase",
            "name": "Carol Custom"
        }))
        .send()
        .await
        .unwrap();
    assert_eq!(existing_reg.status(), StatusCode::CREATED);
    let carol_local: Value = existing_reg.json().await.unwrap();

    let carol_jwt = sign_jwt("Carol@Example.com");
    let carol_cf: Value = client
        .get(format!("{base_url}/api/auth/me"))
        .header("Cf-Access-Jwt-Assertion", &carol_jwt)
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(carol_cf["id"], carol_local["id"]);
    assert_eq!(carol_cf["name"], "Carol Custom");

    let carol_relogin = client
        .post(format!("{base_url}/api/auth/login"))
        .json(&json!({
            "email": "carol@example.com",
            "password": "carol-strong-passphrase"
        }))
        .send()
        .await
        .unwrap();
    assert_eq!(carol_relogin.status(), StatusCode::OK);

    // Race two concurrent first requests to verify ON CONFLICT auto-provisioning
    let jwt = sign_jwt("Alice@Example.com");
    let req1 = client
        .get(format!("{base_url}/api/auth/me"))
        .header("Cf-Access-Jwt-Assertion", &jwt)
        .send();
    let req2 = client
        .get(format!("{base_url}/api/auth/me"))
        .header("Cf-Access-Jwt-Assertion", &jwt)
        .send();
    let (r1, r2) = tokio::join!(req1, req2);
    let r1 = r1.unwrap();
    let r2 = r2.unwrap();
    assert_eq!(r1.status(), StatusCode::OK);
    assert_eq!(r2.status(), StatusCode::OK);
    let u1: Value = r1.json().await.unwrap();
    let u2: Value = r2.json().await.unwrap();
    assert_eq!(u1["id"], u2["id"]);
    assert_eq!(u1["email"], "alice@example.com");
    assert_eq!(u1["name"], "Alice Household");
    let alice_id = u1["id"].as_str().expect("alice id");
    assert!(
        u1["avatarUrl"]
            .as_str()
            .is_some_and(|url| url.starts_with(&format!("/api/users/{alice_id}/avatar")))
    );
    let stored_alice_name = sqlx::query_scalar::<_, String>("SELECT name FROM users WHERE id = $1")
        .bind(Uuid::parse_str(alice_id).unwrap())
        .fetch_one(&tdb.pool)
        .await
        .unwrap();
    assert_eq!(stored_alice_name, "Alice Household");

    // CF Access user can mint a PAT via SessionUser and Bearer PAT takes precedence over CF JWT
    let minted: Value = client
        .post(format!("{base_url}/api/tokens"))
        .header("Cf-Access-Jwt-Assertion", &jwt)
        .json(&json!({ "name": "cf-mcp" }))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    let pat = minted["token"].as_str().expect("minted PAT");
    let other_jwt = sign_jwt("bob@example.com");
    let bearer_me: Value = client
        .get(format!("{base_url}/api/auth/me"))
        .header("Authorization", format!("Bearer {pat}"))
        .header("Cf-Access-Jwt-Assertion", &other_jwt)
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(bearer_me["email"], "alice@example.com");

    // Logout with CF Access JWT returns 200 with Cloudflare logoutUrl
    let cf_logout = client
        .post(format!("{base_url}/api/auth/logout"))
        .header("Cf-Access-Jwt-Assertion", &jwt)
        .send()
        .await
        .unwrap();
    assert_eq!(cf_logout.status(), StatusCode::OK);
    let cf_logout_body: Value = cf_logout.json().await.unwrap();
    assert_eq!(
        cf_logout_body,
        json!({ "logoutUrl": "/cdn-cgi/access/logout" })
    );

    // Logout without CF Access JWT returns 200 with logoutUrl: null
    let plain_logout = client
        .post(format!("{base_url}/api/auth/logout"))
        .send()
        .await
        .unwrap();
    assert_eq!(plain_logout.status(), StatusCode::OK);
    let plain_logout_body: Value = plain_logout.json().await.unwrap();
    assert_eq!(plain_logout_body, json!({ "logoutUrl": null }));

    // Local login and registration are rejected while Cloudflare Access credentials are present
    let conflict_login = client
        .post(format!("{base_url}/api/auth/login"))
        .header("Cf-Access-Jwt-Assertion", &jwt)
        .json(&json!({
            "email": "bob@example.com",
            "password": "bob-strong-passphrase"
        }))
        .send()
        .await
        .unwrap();
    assert_eq!(conflict_login.status(), StatusCode::CONFLICT);
    assert!(conflict_login.headers().get("set-cookie").is_none());

    let conflict_login_cookie = client
        .post(format!("{base_url}/api/auth/login"))
        .header(COOKIE, format!("CF_Authorization={jwt}"))
        .json(&json!({
            "email": "bob@example.com",
            "password": "bob-strong-passphrase"
        }))
        .send()
        .await
        .unwrap();
    assert_eq!(conflict_login_cookie.status(), StatusCode::CONFLICT);

    let conflict_register = client
        .post(format!("{base_url}/api/auth/register"))
        .header("Cf-Access-Jwt-Assertion", &jwt)
        .json(&json!({
            "email": "bob@example.com",
            "password": "bob-strong-passphrase"
        }))
        .send()
        .await
        .unwrap();
    assert_eq!(conflict_register.status(), StatusCode::CONFLICT);
    assert!(conflict_register.headers().get("set-cookie").is_none());

    // Passwordless CF-provisioned user cannot sign in locally without a password
    let passwordless_login = client
        .post(format!("{base_url}/api/auth/login"))
        .json(&json!({
            "email": "alice@example.com",
            "password": "any-attempted-password"
        }))
        .send()
        .await
        .unwrap();
    assert_eq!(passwordless_login.status(), StatusCode::UNAUTHORIZED);
    assert!(passwordless_login.headers().get("set-cookie").is_none());

    // Cookie-only CF_Authorization authenticates browser requests
    let cookie_me = client
        .get(format!("{base_url}/api/auth/me"))
        .header(COOKIE, format!("CF_Authorization={jwt}"))
        .send()
        .await
        .unwrap();
    assert_eq!(cookie_me.status(), StatusCode::OK);
    let cookie_user: Value = cookie_me.json().await.unwrap();
    assert_eq!(cookie_user["email"], "alice@example.com");

    // Subsequent CF authentication reflects manifest updates without rewriting the stored DB name
    std::fs::write(
        &yaml_path,
        "users:\n  alice@example.com:\n    name: Alice Updated\n",
    )
    .unwrap();
    let updated_cf_me: Value = client
        .get(format!("{base_url}/api/auth/me"))
        .header("Cf-Access-Jwt-Assertion", &jwt)
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(updated_cf_me["name"], "Alice Updated");
    assert!(updated_cf_me["avatarUrl"].is_null());
    let stored_alice_name_after =
        sqlx::query_scalar::<_, String>("SELECT name FROM users WHERE id = $1")
            .bind(Uuid::parse_str(alice_id).unwrap())
            .fetch_one(&tdb.pool)
            .await
            .unwrap();
    assert_eq!(stored_alice_name_after, "Alice Household");

    // Invalid CF JWT must not fall back to a valid local session cookie
    let local_session = app::auth::create_session(
        &tdb.pool,
        Uuid::parse_str(u1["id"].as_str().unwrap()).unwrap(),
    )
    .await
    .unwrap();
    let bad_cf_with_session = client
        .get(format!("{base_url}/api/auth/me"))
        .header(
            COOKIE,
            format!("{}={local_session}", app::auth::SESSION_COOKIE_NAME),
        )
        .header("Cf-Access-Jwt-Assertion", "not-a-valid-jwt")
        .send()
        .await
        .unwrap();
    assert_eq!(bad_cf_with_session.status(), StatusCode::UNAUTHORIZED);

    tdb.teardown().await;
}

#[tokio::test]
async fn household_profiles_override_name_and_serve_authenticated_avatars() {
    use base64::Engine as _;

    let Some(tdb) = TestDb::setup().await else {
        return;
    };

    let household_dir = tempfile::tempdir().expect("household tempdir");
    let png_bytes = b"\x89PNG\r\n\x1a\nhousehold-avatar";
    let png_b64 = base64::engine::general_purpose::STANDARD.encode(png_bytes);
    let yaml_path = household_dir.path().join("users.yaml");
    std::fs::write(
        &yaml_path,
        format!(
            "users:\n  robert@example.com:\n    name: Robert Example\n    avatar: \"data:image/png;base64,{png_b64}\"\n"
        ),
    )
    .unwrap();

    let state = AppState {
        pool: tdb.pool.clone(),
        secure_cookies: false,
        allow_open_registration: true,
        cf_access: None,
        forward_auth: None,
        household: Some(app::household::HouseholdProfiles::new(yaml_path.clone())),
    };
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    tokio::spawn(async move {
        axum::serve(listener, build_router(state)).await.unwrap();
    });
    let base_url = format!("http://{addr}");

    let authed = reqwest::Client::builder()
        .cookie_store(true)
        .build()
        .unwrap();
    let anon = reqwest::Client::new();

    let reg = authed
        .post(format!("{base_url}/api/auth/register"))
        .json(&json!({
            "email": "robert@example.com",
            "password": "very-strong-passphrase"
        }))
        .send()
        .await
        .unwrap();
    assert_eq!(reg.status(), StatusCode::CREATED);
    let user: Value = reg.json().await.unwrap();
    let user_id = user["id"].as_str().expect("user id");
    assert_eq!(user["name"], "Robert Example");
    let avatar_url = user["avatarUrl"].as_str().expect("avatarUrl");
    assert!(avatar_url.starts_with(&format!("/api/users/{user_id}/avatar")));

    // Password login also returns hydrated household name and avatarUrl
    let login_resp = anon
        .post(format!("{base_url}/api/auth/login"))
        .json(&json!({
            "email": "robert@example.com",
            "password": "very-strong-passphrase"
        }))
        .send()
        .await
        .unwrap();
    assert_eq!(login_resp.status(), StatusCode::OK);
    let login_user: Value = login_resp.json().await.unwrap();
    assert_eq!(login_user["name"], "Robert Example");
    assert_eq!(login_user["avatarUrl"], avatar_url);

    // Unauthenticated callers cannot fetch avatars
    let unauth_resp = anon
        .get(format!("{base_url}{avatar_url}"))
        .send()
        .await
        .unwrap();
    assert_eq!(unauth_resp.status(), StatusCode::UNAUTHORIZED);

    // Authenticated callers receive the avatar image with nosniff header
    let avatar_resp = authed
        .get(format!("{base_url}{avatar_url}"))
        .send()
        .await
        .unwrap();
    assert_eq!(avatar_resp.status(), StatusCode::OK);
    assert_eq!(
        avatar_resp
            .headers()
            .get(reqwest::header::CONTENT_TYPE)
            .and_then(|v| v.to_str().ok()),
        Some("image/png")
    );
    assert_eq!(
        avatar_resp
            .headers()
            .get(reqwest::header::X_CONTENT_TYPE_OPTIONS)
            .and_then(|v| v.to_str().ok()),
        Some("nosniff")
    );
    assert_eq!(avatar_resp.bytes().await.unwrap().as_ref(), png_bytes);

    // Bearer tokens also receive hydrated household profiles and can fetch avatars
    let tok_resp = authed
        .post(format!("{base_url}/api/tokens"))
        .json(&json!({ "name": "household-pat" }))
        .send()
        .await
        .unwrap();
    assert_eq!(tok_resp.status(), StatusCode::CREATED);
    let tok_body: Value = tok_resp.json().await.unwrap();
    let bearer = format!("Bearer {}", tok_body["token"].as_str().unwrap());

    let pat_me = anon
        .get(format!("{base_url}/api/auth/me"))
        .header(reqwest::header::AUTHORIZATION, &bearer)
        .send()
        .await
        .unwrap();
    assert_eq!(pat_me.status(), StatusCode::OK);
    let pat_user: Value = pat_me.json().await.unwrap();
    assert_eq!(pat_user["name"], "Robert Example");
    assert_eq!(pat_user["avatarUrl"], avatar_url);

    let pat_avatar = anon
        .get(format!("{base_url}{avatar_url}"))
        .header(reqwest::header::AUTHORIZATION, &bearer)
        .send()
        .await
        .unwrap();
    assert_eq!(pat_avatar.status(), StatusCode::OK);
    assert_eq!(pat_avatar.bytes().await.unwrap().as_ref(), png_bytes);

    // Updating users.yaml hot-reloads on /api/auth/me without changing the DB row
    std::fs::write(&yaml_path, "users:\n  robert@example.com:\n    name: Rob\n").unwrap();
    let me_resp = authed
        .get(format!("{base_url}/api/auth/me"))
        .send()
        .await
        .unwrap();
    assert_eq!(me_resp.status(), StatusCode::OK);
    let me_user: Value = me_resp.json().await.unwrap();
    assert_eq!(me_user["name"], "Rob");
    assert!(me_user["avatarUrl"].is_null());

    // Previously issued avatar URL now returns 404 after removal
    let removed_avatar_resp = authed
        .get(format!("{base_url}{avatar_url}"))
        .send()
        .await
        .unwrap();
    assert_eq!(removed_avatar_resp.status(), StatusCode::NOT_FOUND);

    let stored_name = sqlx::query_scalar::<_, String>("SELECT name FROM users WHERE id = $1")
        .bind(uuid::Uuid::parse_str(user_id).unwrap())
        .fetch_one(&tdb.pool)
        .await
        .unwrap();
    assert_eq!(stored_name, "Robert Example");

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

    let base_url = spawn_in_process_server(tdb.pool.clone(), true).await;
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

    let base_url = spawn_in_process_server(tdb.pool.clone(), true).await;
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

    let base_url = spawn_in_process_server(tdb.pool.clone(), true).await;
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
async fn forward_auth_provisioning_isolation_and_cf_access_portability() {
    use base64::Engine as _;
    use rsa::RsaPrivateKey;
    use rsa::pkcs8::EncodePrivateKey;
    use rsa::traits::PublicKeyParts;

    let Some(tdb) = TestDb::setup().await else {
        return;
    };

    let household_dir = tempfile::tempdir().expect("household tempdir");
    let png_b64 = base64::engine::general_purpose::STANDARD.encode(b"\x89PNG\r\n\x1a\nfa-avatar");
    let yaml_path = household_dir.path().join("users.yaml");
    std::fs::write(
        &yaml_path,
        format!(
            "users:\n  alice@example.com:\n    name: Alice Household\n    avatar: \"data:image/png;base64,{png_b64}\"\n"
        ),
    )
    .unwrap();

    let secret = "forward-auth-shared-secret-0123456789abcdef";
    let fa_state = AppState {
        pool: tdb.pool.clone(),
        secure_cookies: false,
        allow_open_registration: true,
        cf_access: None,
        forward_auth: Some(app::auth::ForwardAuth::new(
            app::config::ForwardAuthConfig {
                secret: secret.to_string(),
            },
        )),
        household: Some(app::household::HouseholdProfiles::new(yaml_path.clone())),
    };
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    tokio::spawn(async move {
        axum::serve(listener, build_router(fa_state)).await.unwrap();
    });
    let base_url = format!("http://{addr}");
    let client = reqwest::Client::new();

    let app_info: Value = client
        .get(format!("{base_url}/api/app"))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(
        app_info,
        json!({ "registrationOpen": false, "cloudflareAccessEnabled": false, "forwardAuthEnabled": true })
    );

    let reg_resp = client
        .post(format!("{base_url}/api/auth/register"))
        .json(&json!({ "email": "bob@example.com", "password": "strong-password-123" }))
        .send()
        .await
        .unwrap();
    assert_eq!(reg_resp.status(), StatusCode::CONFLICT);

    let login_resp = client
        .post(format!("{base_url}/api/auth/login"))
        .json(&json!({ "email": "bob@example.com", "password": "strong-password-123" }))
        .send()
        .await
        .unwrap();
    assert_eq!(login_resp.status(), StatusCode::CONFLICT);

    let no_secret = client
        .get(format!("{base_url}/api/auth/me"))
        .header("X-Auth-Request-Email", "alice@example.com")
        .send()
        .await
        .unwrap();
    assert_eq!(no_secret.status(), StatusCode::UNAUTHORIZED);

    let bad_secret = client
        .get(format!("{base_url}/api/auth/me"))
        .header("X-Auth-Request-Email", "alice@example.com")
        .header(
            "X-Forward-Auth-Secret",
            "wrong-secret-value-000000000000000",
        )
        .send()
        .await
        .unwrap();
    assert_eq!(bad_secret.status(), StatusCode::UNAUTHORIZED);

    let req1 = client
        .get(format!("{base_url}/api/auth/me"))
        .header("X-Auth-Request-Email", "Alice@Example.com")
        .header("X-Forward-Auth-Secret", secret)
        .send();
    let req2 = client
        .get(format!("{base_url}/api/auth/me"))
        .header("X-Auth-Request-Email", "Alice@Example.com")
        .header("X-Forward-Auth-Secret", secret)
        .send();
    let (r1, r2) = tokio::join!(req1, req2);
    let r1 = r1.unwrap();
    let r2 = r2.unwrap();
    assert_eq!(r1.status(), StatusCode::OK);
    assert_eq!(r2.status(), StatusCode::OK);
    let u1: Value = r1.json().await.unwrap();
    let u2: Value = r2.json().await.unwrap();
    assert_eq!(u1["id"], u2["id"]);
    assert_eq!(u1["email"], "alice@example.com");
    assert_eq!(u1["name"], "Alice Household");
    let alice_id = Uuid::parse_str(u1["id"].as_str().unwrap()).unwrap();

    let raw_session = app::auth::create_session(&tdb.pool, alice_id)
        .await
        .unwrap();
    let cookie_only = client
        .get(format!("{base_url}/api/auth/me"))
        .header(
            reqwest::header::COOKIE,
            format!("{}={raw_session}", app::auth::SESSION_COOKIE_NAME),
        )
        .send()
        .await
        .unwrap();
    assert_eq!(cookie_only.status(), StatusCode::UNAUTHORIZED);

    let minted: Value = client
        .post(format!("{base_url}/api/tokens"))
        .header("X-Auth-Request-Email", "alice@example.com")
        .header("X-Forward-Auth-Secret", secret)
        .json(&json!({ "name": "lan-mcp" }))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    let pat = minted["token"].as_str().unwrap();

    let pat_me: Value = client
        .get(format!("{base_url}/api/auth/me"))
        .header(reqwest::header::AUTHORIZATION, format!("Bearer {pat}"))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(pat_me["id"], u1["id"]);

    let pat_tokens = client
        .get(format!("{base_url}/api/tokens"))
        .header(reqwest::header::AUTHORIZATION, format!("Bearer {pat}"))
        .send()
        .await
        .unwrap();
    assert_eq!(pat_tokens.status(), StatusCode::FORBIDDEN);

    let logout_resp: Value = client
        .post(format!("{base_url}/api/auth/logout"))
        .header("X-Auth-Request-Email", "alice@example.com")
        .header("X-Forward-Auth-Secret", secret)
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(logout_resp, json!({ "logoutUrl": "/oauth2/sign_out" }));

    let no_redirect_client = reqwest::Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .unwrap();
    let reauth_resp = no_redirect_client
        .get(format!("{base_url}/api/auth/reauth"))
        .send()
        .await
        .unwrap();
    assert_eq!(reauth_resp.status(), StatusCode::SEE_OTHER);
    assert_eq!(
        reauth_resp
            .headers()
            .get(reqwest::header::LOCATION)
            .and_then(|v| v.to_str().ok()),
        Some("/")
    );

    let team_domain = "https://household.cloudflareaccess.com";
    let aud = "test-portability-aud";
    let kid = "cf-port-key";
    let mut rng = rsa::rand_core::OsRng;
    let priv_key = RsaPrivateKey::new(&mut rng, 2048).expect("generate RSA key");
    let pem = priv_key
        .to_pkcs8_pem(rsa::pkcs8::LineEnding::LF)
        .expect("encode PEM");
    let encoding_key =
        jsonwebtoken::EncodingKey::from_rsa_pem(pem.as_bytes()).expect("encoding key");
    let n = base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(priv_key.n().to_bytes_be());
    let e = base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(priv_key.e().to_bytes_be());
    let jwks: jsonwebtoken::jwk::JwkSet = serde_json::from_value(json!({
        "keys": [{ "kty": "RSA", "alg": "RS256", "use": "sig", "kid": kid, "n": n, "e": e }]
    }))
    .unwrap();
    let cf_state = AppState {
        pool: tdb.pool.clone(),
        secure_cookies: false,
        allow_open_registration: false,
        cf_access: Some(app::auth::CfAccessAuth::with_jwks(
            app::config::CfAccessConfig {
                team_domain: team_domain.to_string(),
                aud: aud.to_string(),
            },
            jwks,
        )),
        forward_auth: None,
        household: Some(app::household::HouseholdProfiles::new(yaml_path)),
    };
    let cf_listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let cf_addr = cf_listener.local_addr().unwrap();
    tokio::spawn(async move {
        axum::serve(cf_listener, build_router(cf_state))
            .await
            .unwrap();
    });
    let now = chrono::Utc::now().timestamp();
    let mut header = jsonwebtoken::Header::new(jsonwebtoken::Algorithm::RS256);
    header.kid = Some(kid.to_string());
    let jwt = jsonwebtoken::encode(
        &header,
        &json!({
            "email": "ALICE@EXAMPLE.COM",
            "iss": team_domain,
            "aud": [aud],
            "exp": now + 300,
            "nbf": now - 10,
        }),
        &encoding_key,
    )
    .unwrap();
    let cf_me: Value = client
        .get(format!("http://{cf_addr}/api/auth/me"))
        .header("Cf-Access-Jwt-Assertion", &jwt)
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(cf_me["id"], u1["id"]);

    tdb.teardown().await;
}
