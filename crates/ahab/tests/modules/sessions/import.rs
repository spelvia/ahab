//! Importing the sessions agents keep in a project's folder.

use std::sync::Arc;
use std::time::Duration;

use ahab::modules::machines::MachineKey;
use reqwest::StatusCode;
use serde_json::{Value, json};

use crate::support::{FakeDaemon, TestServer};

/// A project whose machine runs Claude Code, with one chat Ahab started
/// (its agent's session is `native-1`).
async fn project() -> (TestServer, Arc<FakeDaemon>, String) {
    let server = TestServer::start().await;
    let key = MachineKey::from_secret([7; 32]);
    let machine = server.local_machine(&key, "atlas").await;
    let daemon = Arc::new(
        FakeDaemon::connect_with(&server, &key, Some(ahab::daemon::dispatch::METHODS)).await,
    );
    server.online(&machine).await;
    let (_, project) = server
        .post(
            "/projects",
            json!({ "name": "app", "machine": "atlas", "path": "/work/app" }),
        )
        .await;
    let project = project["id"].as_str().unwrap().to_owned();
    let (status, session) = server
        .post(
            &format!("/projects/{project}/sessions"),
            json!({ "chat": { "agent": "claude-code", "message": "Fix it" } }),
        )
        .await;
    assert_eq!(status, StatusCode::CREATED, "{session}");
    (server, daemon, project)
}

fn ids(agent: &Value) -> Vec<&str> {
    agent["sessions"]
        .as_array()
        .unwrap()
        .iter()
        .map(|session| session["id"].as_str().unwrap())
        .collect()
}

#[tokio::test]
async fn lists_each_agents_sessions_sorted_and_paged() {
    let (server, daemon, project) = project().await;
    let path = format!("/projects/{project}/sessions/import");

    let (status, listed) = server.get(&path).await;
    assert_eq!(status, StatusCode::OK, "{listed}");
    let claude = &listed["agents"][0];
    assert_eq!(claude["agent"], "claude-code");
    assert_eq!(claude["state"], "available");
    assert_eq!(claude["history"], true);
    assert_eq!(claude["total"], 4);
    // The chat Ahab started is in Ahab already.
    assert_eq!(claude["importable"], 3);
    // Most recently changed first, by default.
    assert_eq!(ids(claude), ["native-1", "old-a", "old-c", "old-b"]);
    assert!(claude["sessions"][0]["sessionId"].is_string());
    assert!(claude["sessions"][1]["sessionId"].is_null());
    assert_eq!(claude["sessions"][2]["active"], true);
    assert_eq!(claude["sessions"][1]["updatedAt"], "1970-01-01T00:05:00Z");

    // By title, a missing one read from the first message.
    let (_, by_title) = server
        .get(&format!("{path}?agent=claude-code&sort=title&order=asc"))
        .await;
    assert_eq!(
        ids(&by_title["agents"][0]),
        ["old-b", "native-1", "old-c", "old-a"]
    );
    let (_, created) = server
        .get(&format!("{path}?sort=created&order=desc&offset=1&limit=2"))
        .await;
    let page = &created["agents"][0];
    assert_eq!(page["offset"], 1);
    assert_eq!(page["total"], 4);
    assert_eq!(ids(page), ["old-b", "old-c"]);

    // Pages and orders use the listing read first; `refresh` reads it again.
    assert_eq!(daemon.asked_for("chats.stored").len(), 1);
    server.get(&format!("{path}?refresh=true")).await;
    assert_eq!(daemon.asked_for("chats.stored").len(), 2);
    assert_eq!(
        daemon.asked_for("chats.stored")[0]["project"].as_str(),
        Some(project.as_str())
    );

    let (status, _) = server.get(&format!("{path}?agent=codex")).await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);
}

#[tokio::test]
async fn imports_the_chosen_sessions_with_their_history_and_continues_them() {
    let (server, daemon, project) = project().await;
    let path = format!("/projects/{project}/sessions/import");
    server.get(&path).await;

    let (status, job) = server
        .post(
            &path,
            json!({ "agents": [{ "agent": "claude-code", "all": true, "except": ["old-c"] }] }),
        )
        .await;
    assert_eq!(status, StatusCode::ACCEPTED, "{job}");
    // `native-1` is in Ahab already, and `old-c` is left out.
    assert_eq!(job["total"], 2);
    let id = job["id"].as_str().unwrap();
    let mut job = job.clone();
    for _ in 0..100 {
        if job["finished"] == true {
            break;
        }
        tokio::time::sleep(Duration::from_millis(20)).await;
        job = server.get(&format!("{path}/{id}")).await.1;
    }
    assert_eq!(job["finished"], true, "{job}");
    assert_eq!(job["imported"], 2);
    assert_eq!(job["failed"], json!([]));

    let (_, sessions) = server.get(&format!("/projects/{project}/sessions")).await;
    let imported: Vec<&Value> = sessions["items"]
        .as_array()
        .unwrap()
        .iter()
        .filter(|session| session["title"] != "Fix it")
        .collect();
    let mut titles: Vec<&str> = imported
        .iter()
        .map(|session| session["title"].as_str().unwrap())
        .collect();
    titles.sort_unstable();
    assert_eq!(titles, ["Zeta work", "alpha task"]);
    let zeta = imported
        .iter()
        .find(|session| session["title"] == "Zeta work")
        .unwrap();
    // It keeps the agent's own times, so it sorts among older sessions.
    assert_eq!(zeta["createdAt"], "1970-01-01T00:01:40Z");
    assert_eq!(zeta["updatedAt"], "1970-01-01T00:05:00Z");
    assert_eq!(zeta["state"], "ended");
    let chat = &zeta["chats"][0];
    assert_eq!(chat["agent"], "claude-code");
    assert_eq!(chat["model"], "claude-opus-5-5");
    let chat = chat["id"].as_str().unwrap().to_owned();

    // Both history pages, numbered in order, and searchable.
    let (_, events) = server.get(&format!("/chats/{chat}/events")).await;
    let kinds: Vec<(i64, &str)> = events["items"]
        .as_array()
        .unwrap()
        .iter()
        .map(|event| {
            (
                event["seq"].as_i64().unwrap(),
                event["event"]["type"].as_str().unwrap(),
            )
        })
        .collect();
    assert_eq!(kinds, [(1, "turnStart"), (2, "itemEnd"), (3, "turnEnd")]);
    let (_, found) = server
        .get(&format!("/projects/{project}/session-search?q=old-a"))
        .await;
    assert!(found.to_string().contains("hello from old-a"), "{found}");

    // Listed again, they are in Ahab; importing everything again finds
    // only `old-c` left.
    let (_, listed) = server.get(&path).await;
    assert_eq!(listed["agents"][0]["importable"], 1);
    let (_, again) = server
        .post(
            &path,
            json!({ "agents": [{ "agent": "claude-code", "all": true }] }),
        )
        .await;
    assert_eq!(again["total"], 1);

    // Writing to it continues the agent's own session after its history.
    let (status, sent) = server
        .post(
            &format!("/chats/{chat}/messages"),
            json!({ "text": "go on" }),
        )
        .await;
    assert!(status.is_success(), "{sent}");
    let resumed = daemon.asked_for("chats.resume").pop().unwrap();
    assert_eq!(resumed["nativeId"], "old-a");
    assert_eq!(resumed["after"], 3);
}

#[tokio::test]
async fn refuses_agents_it_cannot_import_from() {
    let (server, _daemon, project) = project().await;
    let (status, problem) = server
        .post(
            &format!("/projects/{project}/sessions/import"),
            json!({ "agents": [{ "agent": "codex", "all": true }] }),
        )
        .await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY, "{problem}");
    let (status, _) = server
        .get(&format!(
            "/projects/{project}/sessions/import/0193a1db-0000-7000-8000-000000000001"
        ))
        .await;
    assert_eq!(status, StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn names_sessions_and_hides_those_in_ahab_on_request() {
    let (server, _daemon, project) = project().await;
    let (_, listed) = server
        .get(&format!(
            "/projects/{project}/sessions/import?pending=true&sort=title&order=asc"
        ))
        .await;
    let claude = &listed["agents"][0];
    // `native-1` is in Ahab: left out, and not counted.
    assert_eq!(claude["total"], 3);
    assert_eq!(claude["importable"], 3);
    assert_eq!(ids(claude), ["old-b", "old-c", "old-a"]);
    let names: Vec<&str> = claude["sessions"]
        .as_array()
        .unwrap()
        .iter()
        .map(|session| session["name"].as_str().unwrap())
        .collect();
    assert_eq!(names, ["alpha task", "Mid", "Zeta work"]);
}

#[tokio::test]
async fn shows_a_stored_session_a_page_at_a_time_before_importing_it() {
    let (server, daemon, project) = project().await;
    let path = format!("/projects/{project}/agent-sessions/claude-code/old-a/turns");
    let (status, first) = server.get(&path).await;
    assert_eq!(status, StatusCode::OK, "{first}");
    let kinds = |page: &Value| -> Vec<String> {
        page["events"]
            .as_array()
            .unwrap()
            .iter()
            .map(|event| event["event"]["type"].as_str().unwrap().to_owned())
            .collect()
    };
    assert_eq!(kinds(&first), ["turnStart", "itemEnd"]);
    assert_eq!(first["events"][0]["createdAt"], "1970-01-01T00:01:40Z");
    assert_eq!(first["nextCursor"], "1");
    let (_, second) = server.get(&format!("{path}?cursor=1")).await;
    assert_eq!(kinds(&second), ["turnEnd"]);
    assert!(second["nextCursor"].is_null());
    // Looked at again, the page is the one read before.
    server.get(&path).await;
    assert_eq!(daemon.asked_for("chats.storedTurns").len(), 2);
    // Nothing was imported by looking.
    let (_, listed) = server
        .get(&format!("/projects/{project}/sessions/import"))
        .await;
    assert_eq!(listed["agents"][0]["importable"], 3);

    let (status, _) = server
        .get(&format!(
            "/projects/{project}/agent-sessions/claude-code/gone/turns"
        ))
        .await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    let (status, _) = server
        .get(&format!("/projects/{project}/agent-sessions/codex/x/turns"))
        .await;
    assert_eq!(status, StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn an_import_tells_which_session_each_became() {
    let (server, _daemon, project) = project().await;
    let path = format!("/projects/{project}/sessions/import");
    server.get(&path).await;
    let (_, job) = server
        .post(
            &path,
            json!({ "agents": [{ "agent": "claude-code", "ids": ["old-b"] }] }),
        )
        .await;
    let id = job["id"].as_str().unwrap().to_owned();
    let mut job = job;
    for _ in 0..100 {
        if job["finished"] == true {
            break;
        }
        tokio::time::sleep(Duration::from_millis(20)).await;
        job = server.get(&format!("{path}/{id}")).await.1;
    }
    let made = &job["sessions"][0];
    assert_eq!(made["agent"], "claude-code");
    assert_eq!(made["id"], "old-b");
    let (status, session) = server
        .get(&format!(
            "/sessions/{}",
            made["sessionId"].as_str().unwrap()
        ))
        .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(session["title"], "alpha task");
}
