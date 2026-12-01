//! Updating Ahab on every computer from one place: `/api/v1/updates`.

use std::time::Duration;

use axum::http::StatusCode;
use base64::Engine;
use base64::engine::general_purpose::STANDARD;
use serde_json::{Value, json};
use sha2::{Digest, Sha256};

use ahab::modules::machines::MachineKey;
use ahab::modules::machines::enrollment::model::enroll_message;

use crate::support::{FakeDaemon, TestServer};

/// A release `v9.9.9` and a release candidate `v10.0.0-rc.1`, each with a
/// Linux `x86_64` archive, served on a port of their own: the releases
/// list's URL.
async fn releases() -> String {
    let archive = b"not really an archive".to_vec();
    let sha256 = Sha256::digest(&archive)
        .iter()
        .fold(String::new(), |mut hex, byte| {
            hex.push_str(&format!("{byte:02x}"));
            hex
        });
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let base = format!("http://{}", listener.local_addr().unwrap());
    let name = "ahab-linux-x86_64.tar.gz";
    let assets = json!([
        { "name": name, "browser_download_url": format!("{base}/archive") },
        { "name": format!("{name}.sha256"), "browser_download_url": format!("{base}/checksum") },
    ]);
    let list = json!([
        {
            "tag_name": "v9.9.9",
            "html_url": format!("{base}/page"),
            "body": "## What's new\n\nA stable release.",
            "assets": assets,
        },
        {
            "tag_name": "v10.0.0-rc.1",
            "prerelease": true,
            "html_url": format!("{base}/rc-page"),
            "body": "A release candidate.",
            "assets": assets,
        },
    ]);
    let app = axum::Router::new()
        .route(
            "/releases",
            axum::routing::get(move || async move { axum::Json(list) }),
        )
        .route(
            "/archive",
            axum::routing::get(move || async move { archive }),
        )
        .route(
            "/checksum",
            axum::routing::get(move || async move { format!("{sha256}  {name}\n") }),
        );
    tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
    format!("{base}/releases")
}

/// A machine `atlas` joined to the server (not its own), its daemon on
/// `version` and able to update itself.
async fn joined(server: &TestServer, key: &MachineKey, version: &str) -> (String, FakeDaemon) {
    let host = server.url.trim_start_matches("http://");
    let public_key = STANDARD.encode(key.public_key().as_bytes());
    let signature = STANDARD.encode(key.sign(&enroll_message(host, &public_key)));
    let (status, request) = server
        .post(
            "/enrollments",
            json!({ "publicKey": public_key, "signature": signature, "hostname": "atlas" }),
        )
        .await;
    assert_eq!(status, StatusCode::CREATED, "{request}");
    let id = request["id"].as_str().unwrap().to_owned();
    let (status, approved) = server
        .post(&format!("/machines/{id}/approve"), json!({}))
        .await;
    assert_eq!(status, StatusCode::OK, "{approved}");
    let daemon = connect(server, key, version).await;
    server
        .eventually("atlas is online", |state| {
            state
                .presence
                .is_online(uuid::Uuid::parse_str(&id).unwrap())
        })
        .await;
    (id, daemon)
}

async fn connect(server: &TestServer, key: &MachineKey, version: &str) -> FakeDaemon {
    let hello = json!({
        "type": "hello",
        "protocol": 1,
        "facts": { "os": "linux", "arch": "x86_64", "hostname": "atlas", "version": version },
        "challenge": "test",
        "capabilities": ahab::daemon::dispatch::METHODS,
    });
    FakeDaemon::connect_hello(server, key, hello).await
}

fn row<'a>(updates: &'a Value, name: &str) -> &'a Value {
    updates["installations"]
        .as_array()
        .unwrap()
        .iter()
        .find(|row| row["name"] == name)
        .unwrap()
}

#[tokio::test]
async fn a_machine_is_updated_through_the_server_and_followed_until_it_is_back() {
    let server = TestServer::start().await;
    let data = tempfile::tempdir().unwrap();
    server.state.installs.configure(data.path().to_path_buf());
    server.state.installs.use_releases(releases().await, false);
    let key = MachineKey::from_secret([31; 32]);
    let (id, daemon) = joined(&server, &key, "0.1.0").await;

    let (status, updates) = server.get("/updates").await;
    assert_eq!(status, StatusCode::OK, "{updates}");
    assert_eq!(updates["newest"], "9.9.9");
    let atlas = row(&updates, "atlas");
    assert_eq!(atlas["role"], "machine");
    assert_eq!(atlas["version"], "0.1.0");
    assert_eq!(atlas["target"], "9.9.9");
    assert_eq!(atlas["how"], "here");
    // The server's own row comes first.
    assert_ne!(updates["installations"][0]["role"], "machine");

    let (status, run) = server
        .post(&format!("/updates/machines/{id}"), json!({}))
        .await;
    assert_eq!(status, StatusCode::ACCEPTED, "{run}");
    assert_eq!(
        (run["state"].as_str(), run["to"].as_str()),
        (Some("running"), Some("9.9.9"))
    );
    // The server keeps the archive, and tells the machine where it is.
    let mut asked = Vec::new();
    for _ in 0..100 {
        asked = daemon.asked_for("ahab.update");
        if !asked.is_empty() {
            break;
        }
        tokio::time::sleep(Duration::from_millis(20)).await;
    }
    assert!(!asked.is_empty(), "{}", server.get("/updates").await.1);
    assert_eq!(asked[0]["version"], "9.9.9");
    let archive = asked[0]["archive"].as_str().unwrap().to_owned();
    assert_eq!(
        archive,
        "/api/v1/updates/ahab/archives/9.9.9/ahab-linux-x86_64.tar.gz"
    );
    let (status, _) = server.get(archive.trim_start_matches("/api/v1")).await;
    assert_eq!(status, StatusCode::OK);
    let (_, during) = server.get("/updates").await;
    assert_eq!(row(&during, "atlas")["run"]["state"], "running");
    let (status, _) = server
        .post(&format!("/updates/machines/{id}"), json!({}))
        .await;
    assert_eq!(status, StatusCode::CONFLICT);

    // It restarts, and comes back as the new version: its old connection
    // ends before the new one opens, as when its process restarts.
    daemon.disconnect();
    let machine = uuid::Uuid::parse_str(&id).unwrap();
    server
        .eventually("atlas is offline", |state| {
            !state.presence.is_online(machine)
        })
        .await;
    let _back = connect(&server, &key, "9.9.9").await;
    let mut after = Value::Null;
    for _ in 0..100 {
        after = server.get("/updates").await.1;
        if row(&after, "atlas")["run"]["state"] == "done" {
            break;
        }
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
    let atlas = row(&after, "atlas");
    assert_eq!(atlas["run"]["state"], "done", "{after}");
    assert_eq!(atlas["version"], "9.9.9");
    assert_eq!(atlas["how"], "upToDate");
}

#[tokio::test]
async fn a_machine_too_old_to_update_itself_says_what_to_run() {
    let server = TestServer::start().await;
    server.state.installs.use_releases(releases().await, false);
    let key = MachineKey::from_secret([32; 32]);
    let host = server.url.trim_start_matches("http://");
    let public_key = STANDARD.encode(key.public_key().as_bytes());
    let signature = STANDARD.encode(key.sign(&enroll_message(host, &public_key)));
    let (_, request) = server
        .post(
            "/enrollments",
            json!({ "publicKey": public_key, "signature": signature, "hostname": "atlas" }),
        )
        .await;
    let id = request["id"].as_str().unwrap().to_owned();
    server
        .post(&format!("/machines/{id}/approve"), json!({}))
        .await;
    // A daemon from before machines updated themselves.
    let _old = FakeDaemon::connect(&server, &key).await;
    server
        .eventually("atlas is online", |state| {
            state
                .presence
                .is_online(uuid::Uuid::parse_str(&id).unwrap())
        })
        .await;

    let (_, updates) = server.get("/updates").await;
    let atlas = row(&updates, "atlas");
    assert_eq!(atlas["how"], "command");
    assert!(
        atlas["command"]
            .as_str()
            .unwrap()
            .contains("install script")
    );
    let (status, problem) = server
        .post(&format!("/updates/machines/{id}"), json!({}))
        .await;
    assert_eq!(status, StatusCode::CONFLICT);
    assert_eq!(problem["code"], "machine_outdated");
}

#[tokio::test]
async fn without_releases_nothing_is_offered() {
    let server = TestServer::start().await;
    let (_, updates) = server.get("/updates").await;
    assert!(updates["newest"].is_null());
    assert!(updates["checkFailed"].is_string());
    assert_eq!(updates["installations"][0]["how"], "unknown");
}

#[tokio::test]
async fn a_server_without_a_daemon_is_a_machine_of_its_own() {
    let server = TestServer::start().await;
    let key = MachineKey::from_secret([33; 32]);
    let machine = server
        .state
        .machines
        .register_server_only(
            key.public_key(),
            "solo",
            "linux",
            "x86_64",
            env!("CARGO_PKG_VERSION"),
        )
        .await
        .unwrap();

    let (_, listed) = server.get("/machines").await;
    let solo = listed["items"]
        .as_array()
        .unwrap()
        .iter()
        .find(|item| item["id"] == machine.id.to_string())
        .unwrap();
    assert_eq!(solo["serverOnly"], true);
    assert_eq!(solo["online"], true);
    assert_eq!(solo["isLocal"], true);
    assert_eq!(solo["version"], env!("CARGO_PKG_VERSION"));
    // Its resources are the server's own, measured without a daemon.
    let (status, metrics) = server
        .get(&format!("/machines/{}/metrics", machine.id))
        .await;
    assert_eq!(status, StatusCode::OK, "{metrics}");
    let (_, updates) = server.get("/updates").await;
    assert_eq!(updates["installations"][0]["role"], "server");
    assert_eq!(
        updates["installations"][0]["machineId"],
        machine.id.to_string()
    );
}

#[tokio::test]
async fn each_machine_follows_the_channel_it_chose_and_tells_what_is_new() {
    let server = TestServer::start().await;
    // The server's `[update] channel`: stable.
    server.state.installs.use_releases(releases().await, false);
    let key = MachineKey::from_secret([34; 32]);
    let (id, _daemon) = joined(&server, &key, "0.0.1").await;

    let (_, updates) = server.get("/updates").await;
    assert_eq!(updates["defaultChannel"], "stable");
    let atlas = row(&updates, "atlas");
    assert_eq!(atlas["channel"], "stable");
    assert_eq!(atlas["channelChosen"], false);
    assert_eq!(atlas["target"], "9.9.9");
    assert_eq!(atlas["targetNotes"], "## What's new\n\nA stable release.");
    assert!(atlas["targetUrl"].as_str().unwrap().ends_with("/page"));

    // Release candidates too, for this machine only.
    let (status, _) = server
        .put(
            &format!("/updates/machines/{id}/channel"),
            json!({ "channel": "preRelease" }),
        )
        .await;
    assert_eq!(status, StatusCode::NO_CONTENT);
    let (_, updates) = server.get("/updates").await;
    let atlas = row(&updates, "atlas");
    assert_eq!(atlas["channel"], "preRelease");
    assert_eq!(atlas["channelChosen"], true);
    assert_eq!(atlas["target"], "10.0.0-rc.1");
    assert_eq!(atlas["targetNotes"], "A release candidate.");
    assert_eq!(updates["newest"], "9.9.9");

    // Back to the server's.
    server
        .put(
            &format!("/updates/machines/{id}/channel"),
            json!({ "channel": null }),
        )
        .await;
    let (_, updates) = server.get("/updates").await;
    assert_eq!(row(&updates, "atlas")["target"], "9.9.9");
    assert_eq!(row(&updates, "atlas")["channelChosen"], false);

    let (status, problem) = server
        .put(
            &format!("/updates/machines/{}/channel", uuid::Uuid::now_v7()),
            json!({ "channel": "stable" }),
        )
        .await;
    assert_eq!(status, StatusCode::NOT_FOUND, "{problem}");
}
