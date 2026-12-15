//! A chat's subagents and background tasks (Stubb's observation): the latest
//! picture from its machine reaches whoever watches, even one who connects
//! later, and is kept: after the chat stops (its unfinished work
//! interrupted) and after the server restarts.

use std::time::Duration;

use serde_json::json;

use ahab::modules::machines::MachineKey;
use ahab::modules::sessions::chat::store::ChatRepository;

use crate::support::{FakeDaemon, TestServer};

async fn read_until(response: &mut reqwest::Response, wanted: &str) -> String {
    let mut text = String::new();
    let deadline = tokio::time::Instant::now() + Duration::from_secs(5);
    while !text.contains(wanted) {
        let chunk = tokio::time::timeout_at(deadline, response.chunk())
            .await
            .unwrap_or_else(|_| panic!("never saw {wanted}: {text}"));
        text.push_str(&String::from_utf8_lossy(&chunk.unwrap().unwrap()));
    }
    text
}

#[tokio::test]
async fn the_latest_subagents_and_tasks_reach_a_late_watcher_and_stay_when_the_chat_stops() {
    let server = TestServer::start().await;
    let key = MachineKey::from_secret([7; 32]);
    let machine = server.local_machine(&key, "atlas").await;
    let daemon =
        FakeDaemon::connect_with(&server, &key, Some(ahab::daemon::dispatch::METHODS)).await;
    server.online(&machine).await;
    let (_, project) = server
        .post(
            "/projects",
            json!({ "name": "app", "machine": "atlas", "path": "/work/app" }),
        )
        .await;
    let project = project["id"].as_str().unwrap().to_owned();
    let (_, session) = server
        .post(
            &format!("/projects/{project}/sessions"),
            json!({ "chat": { "agent": "claude-code", "message": "Fix it" } }),
        )
        .await;
    let chat = session["chats"][0]["id"].as_str().unwrap().to_owned();
    daemon.send(
        1,
        &chat,
        Some(1),
        json!({ "type": "turnStart", "turnId": "t1" }),
    );

    let picture = |tasks: serde_json::Value| {
        json!({ "type": "observation", "rootAgentId": "root",
            "agents": [
                { "id": "root", "parent": { "type": "root" }, "status": "running" },
                { "id": "sub", "parent": { "type": "agent", "id": "root" }, "name": "explorer", "status": "running" }
            ],
            "tasks": tasks })
    };
    daemon.send(0, &chat, None, picture(json!([])));
    daemon.send(0, &chat, None, picture(json!([{ "id": "cmd", "kind": { "type": "command", "command": "pnpm dev" }, "status": "running", "background": true }])));
    tokio::time::sleep(Duration::from_millis(300)).await;

    // Connecting now: the history, then the latest picture only.
    let mut response = server
        .http()
        .get(format!("{}/api/v1/chats/{chat}/stream", server.url))
        .send()
        .await
        .unwrap();
    let text = read_until(&mut response, "pnpm dev").await;
    assert_eq!(text.matches("\"observation\"").count(), 1, "{text}");
    assert!(text.contains("explorer"));
    drop(response);

    // Not one of the chat's events.
    let (_, events) = server.get(&format!("/chats/{chat}/events")).await;
    assert!(!events.to_string().contains("observation"));

    // A stop is scoped to this chat and its native task. Acceptance is not completion.
    let (status, receipt) = server
        .post(
            &format!("/chats/{chat}/stop-work"),
            json!({"type":"task","id":"cmd"}),
        )
        .await;
    assert_eq!(status, 200);
    assert_eq!(receipt["disposition"], "accepted");
    assert_eq!(
        daemon.asked_for("chats.stopWork")[0],
        json!({"chat":chat,"target":{"type":"task","id":"cmd"}})
    );
    let (status, modes) = server.get(&format!("/chats/{chat}/modes")).await;
    assert_eq!(status, 200);
    assert_eq!(modes["available"][0]["id"], "ask");

    // Stopped: still shown, what was at work interrupted, nothing to stop.
    let mut watching = server
        .http()
        .get(format!("{}/api/v1/chats/{chat}/stream", server.url))
        .send()
        .await
        .unwrap();
    read_until(&mut watching, "pnpm dev").await;
    daemon.send(
        2,
        &chat,
        Some(2),
        json!({ "type": "closed", "reason": { "type": "agent" } }),
    );
    // Told to whoever watches, too.
    let told = read_until(&mut watching, "\"interrupted\"").await;
    assert!(told.contains("\"closed\""), "{told}");
    drop(watching);
    let mut response = server
        .http()
        .get(format!("{}/api/v1/chats/{chat}/stream", server.url))
        .send()
        .await
        .unwrap();
    let text = read_until(&mut response, "\"queue\"").await;
    let observation = latest_observation(&text);
    assert_eq!(observation["agents"][1]["name"], "explorer");
    assert_eq!(observation["agents"][1]["status"], "interrupted");
    assert_eq!(observation["tasks"][0]["status"], "interrupted");
    assert_eq!(observation["canStopTask"], false);
    // Its subagent's conversation is still asked of the machine.
    server
        .get(&format!("/chats/{chat}/agents/sub/history"))
        .await;
    assert_eq!(
        daemon.asked_for("chats.agentHistory").last().unwrap()["subagent"],
        "sub"
    );
}

/// The `observation` event last sent in a stream's text.
fn latest_observation(text: &str) -> serde_json::Value {
    text.lines()
        .rev()
        .filter_map(|line| line.strip_prefix("data:"))
        .filter_map(|data| serde_json::from_str::<serde_json::Value>(data.trim()).ok())
        .map(|line| line["event"].clone())
        .find(|event| event["type"] == "observation")
        .unwrap_or_else(|| panic!("no observation in {text}"))
}

#[tokio::test]
async fn a_chats_subagents_and_tasks_are_kept_across_a_restart_and_go_with_the_chat() {
    let mut server = TestServer::start().await;
    let key = MachineKey::from_secret([7; 32]);
    let machine = server.local_machine(&key, "atlas").await;
    let daemon =
        FakeDaemon::connect_with(&server, &key, Some(ahab::daemon::dispatch::METHODS)).await;
    server.online(&machine).await;
    let (_, project) = server
        .post(
            "/projects",
            json!({ "name": "app", "machine": "atlas", "path": "/work/app" }),
        )
        .await;
    let project = project["id"].as_str().unwrap().to_owned();
    let (_, session) = server
        .post(
            &format!("/projects/{project}/sessions"),
            json!({ "chat": { "agent": "claude-code", "message": "Fix it" } }),
        )
        .await;
    let chat = session["chats"][0]["id"].as_str().unwrap().to_owned();
    let id = chat.parse().unwrap();
    daemon.send(
        1,
        &chat,
        Some(1),
        json!({ "type": "turnStart", "turnId": "t1" }),
    );
    let picture = |status: &str| {
        json!({ "type": "observation", "rootAgentId": "root",
            "agents": [
                { "id": "root", "parent": { "type": "root" }, "status": "running" },
                { "id": "sub", "parent": { "type": "agent", "id": "root" }, "name": "explorer", "status": status }
            ],
            "tasks": [] })
    };
    daemon.send(0, &chat, None, picture("running"));
    daemon.send(0, &chat, None, picture("completed"));
    // Kept a moment after it changed: the latest then.
    let deadline = tokio::time::Instant::now() + Duration::from_secs(5);
    let kept = loop {
        if let Some(kept) = server.chats().observation(id).await.unwrap() {
            break kept;
        }
        assert!(tokio::time::Instant::now() < deadline, "never kept");
        tokio::time::sleep(Duration::from_millis(100)).await;
    };
    assert_eq!(kept["agents"][1]["status"], "completed");
    drop(daemon);

    server.restart().await;
    let mut response = server
        .http()
        .get(format!("{}/api/v1/chats/{chat}/stream", server.url))
        .send()
        .await
        .unwrap();
    let text = read_until(&mut response, "\"queue\"").await;
    let observation = latest_observation(&text);
    assert_eq!(observation["agents"][1]["name"], "explorer");
    assert_eq!(observation["agents"][1]["status"], "completed");
    drop(response);

    // Gone with its chat.
    server.chats().delete(id).await.unwrap();
    assert!(server.chats().observation(id).await.unwrap().is_none());
}
