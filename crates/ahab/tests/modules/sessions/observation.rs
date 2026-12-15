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

/// Starts a chat on `project` and stops it before its agent told any
/// subagents or tasks (as chats did before Ahab kept them).
async fn stopped_chat(server: &TestServer, daemon: &FakeDaemon, project: &str, seq: u64) -> String {
    let (_, session) = server
        .post(
            &format!("/projects/{project}/sessions"),
            json!({ "chat": { "agent": "claude-code", "message": "Fix it" } }),
        )
        .await;
    let chat = session["chats"][0]["id"].as_str().unwrap().to_owned();
    let id: uuid::Uuid = chat.parse().unwrap();
    daemon.send(
        seq,
        &chat,
        Some(1),
        json!({ "type": "closed", "reason": { "type": "agent" } }),
    );
    let deadline = tokio::time::Instant::now() + Duration::from_secs(5);
    while server.chats().get(id).await.unwrap().unwrap().state
        == ahab::modules::sessions::chat::model::ChatState::Live
    {
        assert!(tokio::time::Instant::now() < deadline, "never stopped");
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
    chat
}

async fn kept_eventually(server: &TestServer, chat: &str) -> serde_json::Value {
    let id = chat.parse().unwrap();
    let deadline = tokio::time::Instant::now() + Duration::from_secs(5);
    loop {
        if let Some(kept) = server.chats().observation(id).await.unwrap() {
            return kept;
        }
        assert!(tokio::time::Instant::now() < deadline, "never kept");
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
}

async fn watch(server: &TestServer, chat: &str) -> reqwest::Response {
    server
        .http()
        .get(format!("{}/api/v1/chats/{chat}/stream", server.url))
        .send()
        .await
        .unwrap()
}

#[tokio::test]
async fn a_chat_stopped_before_any_was_kept_rebuilds_them_from_its_stored_session_once() {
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
    let chat = stopped_chat(&server, &daemon, &project, 1).await;

    // Opened: read from the agent's stored session, told, and kept.
    let mut response = watch(&server, &chat).await;
    let text = read_until(&mut response, "explorer").await;
    drop(response);
    let told = latest_observation(&text);
    assert_eq!(told["rootAgentId"], "native-1");
    assert_eq!(told["agents"][1]["status"], "interrupted");
    assert_eq!(told["agents"][1]["origin"]["itemId"], "call-1");
    assert_eq!(told["agents"][0]["status"], "completed");
    assert_eq!(told["tasks"][0]["status"], "completed");
    assert_eq!(told["canStopTask"], false);
    assert_eq!(kept_eventually(&server, &chat).await, told);
    let asked = daemon.asked_for("chats.storedSideWork");
    assert_eq!(
        asked,
        [json!({ "agent": "claude-code", "nativeId": "native-1" })]
    );

    // Opened again: as kept, the machine not asked again.
    let mut response = watch(&server, &chat).await;
    let text = read_until(&mut response, "\"queue\"").await;
    assert_eq!(latest_observation(&text)["agents"][1]["name"], "explorer");
    assert_eq!(daemon.asked_for("chats.storedSideWork").len(), 1);

    // An agent that cannot tell them: nothing, kept so it is asked once.
    daemon.refuse("chats.storedSideWork", "unsupported");
    let other = stopped_chat(&server, &daemon, &project, 2).await;
    let mut response = watch(&server, &other).await;
    read_until(&mut response, "\"queue\"").await;
    drop(response);
    let kept = kept_eventually(&server, &other).await;
    assert_eq!(kept["agents"], json!([]));
    assert_eq!(kept["tasks"], json!([]));
    let mut response = watch(&server, &other).await;
    read_until(&mut response, "\"queue\"").await;
    assert_eq!(daemon.asked_for("chats.storedSideWork").len(), 2);
}

#[tokio::test]
async fn a_chat_opened_while_its_machine_is_offline_is_rebuilt_once_it_is_back() {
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
    let chat = stopped_chat(&server, &daemon, &project, 1).await;
    daemon.disconnect();
    let id = machine.id;
    server
        .eventually("the daemon is offline", |state| {
            !state.presence.is_online(id)
        })
        .await;

    let mut response = watch(&server, &chat).await;
    read_until(&mut response, "\"queue\"").await;
    drop(response);
    tokio::time::sleep(Duration::from_millis(200)).await;
    assert!(
        server
            .chats()
            .observation(chat.parse().unwrap())
            .await
            .unwrap()
            .is_none()
    );

    let daemon =
        FakeDaemon::connect_with(&server, &key, Some(ahab::daemon::dispatch::METHODS)).await;
    server.online(&machine).await;
    let mut response = watch(&server, &chat).await;
    read_until(&mut response, "explorer").await;
    assert_eq!(daemon.asked_for("chats.storedSideWork").len(), 1);
}

#[tokio::test]
async fn a_chat_whose_subagents_or_tasks_still_work_counts_as_working_after_its_turn() {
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
    let session_id = session["id"].as_str().unwrap().to_owned();
    let chat = session["chats"][0]["id"].as_str().unwrap().to_owned();
    daemon.send(
        1,
        &chat,
        Some(1),
        json!({ "type": "turnStart", "turnId": "t1" }),
    );
    daemon.send(
        2,
        &chat,
        Some(2),
        json!({ "type": "turnEnd", "turnId": "t1", "status": "completed" }),
    );
    let picture = |status: &str| {
        json!({ "type": "observation", "rootAgentId": "root",
            "agents": [{ "id": "root", "parent": { "type": "root" }, "status": "running" }],
            "tasks": [{ "id": "cmd", "kind": { "type": "command", "command": "pnpm dev" },
                        "status": status, "background": true }] })
    };
    let state_of = || async {
        let (_, session) = server.get(&format!("/sessions/{session_id}")).await;
        (
            session["state"].as_str().unwrap().to_owned(),
            session["chats"][0]["sideWork"].clone(),
        )
    };
    let until = |wanted: &'static str| async move {
        let deadline = tokio::time::Instant::now() + Duration::from_secs(5);
        loop {
            let (state, side_work) = state_of().await;
            if state == wanted {
                return side_work;
            }
            assert!(
                tokio::time::Instant::now() < deadline,
                "never {wanted}: {state}"
            );
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
    };

    // Its turn over: idle.
    assert_eq!(until("idle").await, serde_json::Value::Null);
    // A background task still runs: working (in the background).
    daemon.send(0, &chat, None, picture("running"));
    assert_eq!(until("working").await, true);
    let (_, chats) = server.get(&format!("/chats/{chat}")).await;
    assert_eq!(chats["sideWork"], true);
    // Done: idle again.
    daemon.send(0, &chat, None, picture("completed"));
    assert_eq!(until("idle").await, serde_json::Value::Null);
}
