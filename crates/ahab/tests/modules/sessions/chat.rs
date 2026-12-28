//! Sessions through the API, with a fake daemon standing in for the agent:
//! starting, storing events once, acknowledging them, requests,
//! closing, the live stream, and sessions that stopped with their machine.

use std::time::Duration;

use reqwest::StatusCode;
use serde_json::{Value, json};

use ahab::modules::machines::MachineKey;
use ahab::modules::sessions::chat::store::ChatRepository;

use crate::support::{FakeDaemon, TestServer};

struct Setup {
    server: TestServer,
    daemon: FakeDaemon,
    key: MachineKey,
    project: String,
    http: reqwest::Client,
}

impl Setup {
    async fn new() -> Self {
        Self::with_capabilities(None).await
    }

    /// With a daemon whose hello lists `capabilities` (none: an old one).
    async fn with_capabilities(capabilities: Option<&[&str]>) -> Self {
        let server = TestServer::start().await;
        let key = MachineKey::from_secret([9; 32]);
        let machine = server.local_machine(&key, "atlas").await;
        let daemon = FakeDaemon::connect_with(&server, &key, capabilities).await;
        server.online(&machine).await;
        let http = server.http();
        let (_, project) = server
            .post(
                "/projects",
                json!({ "name": "app", "machine": "atlas", "path": "/work/app" }),
            )
            .await;
        let project = project["id"].as_str().unwrap().to_owned();
        Self {
            server,
            daemon,
            key,
            project,
            http,
        }
    }

    fn url(&self, path: &str) -> String {
        format!("{}/api/v1{path}", self.server.url)
    }

    async fn get(&self, path: &str) -> Value {
        self.server.get(path).await.1
    }

    async fn post(&self, path: &str, body: Value) -> (StatusCode, Value) {
        self.server.post(path, body).await
    }

    /// Starts a session with its first chat; the chat's ID.
    async fn start(&self) -> String {
        let (status, session) = self
            .post(
                &format!("/projects/{}/sessions", self.project),
                json!({ "chat": { "agent": "claude-code", "message": "Fix the flaky test\nmore detail",
                                  "model": "opus", "effort": "high" } }),
            )
            .await;
        assert_eq!(status, StatusCode::CREATED, "{session}");
        assert_eq!(session["title"], "Fix the flaky test");
        session["chats"][0]["id"].as_str().unwrap().to_owned()
    }

    /// Waits until the session matches `check`.
    async fn until(&self, id: &str, what: &str, check: impl Fn(&Value) -> bool) -> Value {
        for _ in 0..100 {
            let session = self.get(&format!("/chats/{id}")).await;
            if check(&session) {
                return session;
            }
            tokio::time::sleep(Duration::from_millis(30)).await;
        }
        panic!("timed out waiting until {what}");
    }
}

#[tokio::test]
async fn a_message_id_can_be_retried_without_sending_to_the_agent_twice() {
    let setup = Setup::new().await;
    let id = setup.start().await;
    let path = format!("/chats/{id}/messages");
    let key = uuid::Uuid::now_v7();
    let body = json!({ "text": "Just once", "submissionId": key });
    let (first, overlapping) = tokio::join!(
        setup.post(&path, body.clone()),
        setup.post(&path, body.clone())
    );
    assert!(first.0 == StatusCode::ACCEPTED || overlapping.0 == StatusCode::ACCEPTED);
    assert_eq!(
        setup.post(&path, body.clone()).await.0,
        StatusCode::ACCEPTED
    );
    assert_eq!(setup.daemon.asked_for("chats.send").len(), 1);
    let (status, problem) = setup
        .post(
            &path,
            json!({ "text": "Another message", "submissionId": key }),
        )
        .await;
    assert_eq!(status, StatusCode::CONFLICT);
    assert_eq!(problem["code"], "submission_changed");
    let Setup {
        mut server, daemon, ..
    } = setup;
    daemon.disconnect();
    server.restart().await;
    assert_eq!(server.post(&path, body).await.0, StatusCode::ACCEPTED);
}

#[tokio::test]
async fn the_agents_echo_of_a_message_carries_its_submission_id() {
    let setup = Setup::new().await;
    let id = setup.start().await;
    let key = uuid::Uuid::now_v7();
    let (status, _) = setup
        .post(
            &format!("/chats/{id}/messages"),
            json!({ "text": "Echo me", "submissionId": key }),
        )
        .await;
    assert_eq!(status, StatusCode::ACCEPTED);
    let daemon = &setup.daemon;
    daemon.send(
        1,
        &id,
        Some(1),
        json!({ "type": "turnStart", "turnId": "t1" }),
    );
    daemon.send(2, &id, Some(2), json!({ "type": "itemStart", "turnId": "t1",
        "item": { "type": "userMessage", "id": "u1", "content": [{ "type": "text", "text": "Echo me" }] } }));
    daemon.send(3, &id, Some(3), json!({ "type": "itemEnd", "turnId": "t1",
        "item": { "type": "userMessage", "id": "u1", "content": [{ "type": "text", "text": "Echo me" }] } }));
    daemon.send(4, &id, Some(4), json!({ "type": "itemEnd", "turnId": "t1",
        "item": { "type": "userMessage", "id": "u2", "content": [{ "type": "text", "text": "Not ours" }] } }));
    let mut items = Vec::new();
    for _ in 0..100 {
        items = setup.get(&format!("/chats/{id}/events")).await["items"]
            .as_array()
            .cloned()
            .unwrap_or_default();
        if items.len() >= 4 {
            break;
        }
        tokio::time::sleep(Duration::from_millis(30)).await;
    }
    let tagged: Vec<Value> = items
        .iter()
        .map(|item| item["event"]["item"]["submissionId"].clone())
        .collect();
    assert_eq!(
        tagged,
        [
            Value::Null,
            json!(key.to_string()),
            json!(key.to_string()),
            Value::Null
        ]
    );
}

#[tokio::test]
async fn an_agents_title_names_the_chat_and_its_session_unless_someone_did() {
    let setup = Setup::new().await;
    let id = setup.start().await;
    setup.daemon.send(
        1,
        &id,
        Some(1),
        json!({ "type": "title", "title": "Stabilize the login test" }),
    );
    let chat = setup
        .until(&id, "the agent's title", |chat| {
            chat["title"] == "Stabilize the login test"
        })
        .await;
    let session = chat["sessionId"].as_str().unwrap().to_owned();
    let mut shown = Value::Null;
    for _ in 0..100 {
        shown = setup.get(&format!("/sessions/{session}")).await;
        if shown["title"] == "Stabilize the login test" {
            break;
        }
        tokio::time::sleep(Duration::from_millis(30)).await;
    }
    assert_eq!(shown["title"], "Stabilize the login test");

    // Once someone names the chat, the agent's titles leave it, and the
    // session no longer follows it.
    let (status, _) = setup
        .server
        .call(
            reqwest::Method::PATCH,
            &format!("/chats/{id}"),
            Some(json!({ "title": "Mine" })),
        )
        .await;
    assert_eq!(status, StatusCode::OK);
    setup.daemon.send(
        2,
        &id,
        Some(2),
        json!({ "type": "title", "title": "Something else" }),
    );
    setup.daemon.send(
        3,
        &id,
        Some(3),
        json!({ "type": "turnAccounting", "turnId": "t1", "tokens": 1, "sessionCostUsd": 0.1 }),
    );
    for _ in 0..100 {
        if setup.get(&format!("/chats/{id}/usage")).await["tokens"] == 1 {
            break;
        }
        tokio::time::sleep(Duration::from_millis(30)).await;
    }
    assert_eq!(setup.get(&format!("/chats/{id}")).await["title"], "Mine");
    assert_eq!(
        setup.get(&format!("/sessions/{session}")).await["title"],
        "Stabilize the login test"
    );
}

#[tokio::test]
async fn lists_every_turn_of_a_chat_for_the_rail() {
    let setup = Setup::new().await;
    let id = setup.start().await;
    for (seq, text) in [(1_i64, "Fix the flaky test"), (5, "Now the other one")] {
        setup.daemon.send(
            seq.unsigned_abs(),
            &id,
            Some(seq),
            json!({ "type": "itemEnd", "turnId": format!("t{seq}"),
                    "item": { "type": "userMessage", "id": format!("u{seq}"),
                              "content": [{ "type": "text", "text": text }] } }),
        );
    }
    let mut turns = Value::Null;
    for _ in 0..100 {
        turns = setup.get(&format!("/chats/{id}/turns")).await;
        if turns["items"]
            .as_array()
            .is_some_and(|items| items.len() == 2)
        {
            break;
        }
        tokio::time::sleep(Duration::from_millis(30)).await;
    }
    let items = turns["items"].as_array().cloned().unwrap_or_default();
    for item in &items {
        assert!(
            item["at"].as_str().is_some_and(|at| at.ends_with('Z')),
            "{item}"
        );
    }
    let shown: Vec<Value> = items
        .iter()
        .map(|item| json!({ "seq": item["seq"], "text": item["text"] }))
        .collect();
    assert_eq!(
        shown,
        [
            json!({ "seq": 1, "text": "Fix the flaky test" }),
            json!({ "seq": 5, "text": "Now the other one" }),
        ]
    );
}

#[tokio::test]
async fn a_chats_usage_adds_up_what_its_agent_reported() {
    let setup = Setup::new().await;
    let id = setup.start().await;
    assert_eq!(
        setup.get(&format!("/chats/{id}/usage")).await,
        json!({ "tokens": null, "costUsd": null })
    );
    let daemon = &setup.daemon;
    daemon.send(
        1,
        &id,
        Some(1),
        json!({ "type": "turnAccounting", "turnId": "t1", "tokens": 1200, "sessionCostUsd": 0.5 }),
    );
    daemon.send(
        2,
        &id,
        Some(2),
        json!({ "type": "turnAccounting", "turnId": "t2", "tokens": 800, "sessionCostUsd": 0.75 }),
    );
    let mut usage = Value::Null;
    for _ in 0..100 {
        usage = setup.get(&format!("/chats/{id}/usage")).await;
        if usage["tokens"] == 2000 {
            break;
        }
        tokio::time::sleep(Duration::from_millis(30)).await;
    }
    assert_eq!(usage, json!({ "tokens": 2000, "costUsd": 0.75 }));
}

#[tokio::test]
async fn a_lost_daemon_reply_leaves_delivery_unconfirmed_and_retry_does_not_redispatch() {
    let setup = Setup::new().await;
    let id = setup.start().await;
    let path = format!("/chats/{id}/messages");
    let body = json!({ "text": "Maybe delivered", "submissionId": uuid::Uuid::now_v7() });
    setup.daemon.withhold("chats.send");
    let http = setup.http.clone();
    let url = setup.url(&path);
    let message = body.clone();
    let send = tokio::spawn(async move { http.post(url).json(&message).send().await.unwrap() });
    asked(&setup.daemon, "chats.send", 1).await;
    let Setup {
        server,
        daemon,
        key,
        ..
    } = setup;
    daemon.disconnect();
    let answer = tokio::time::timeout(Duration::from_secs(5), send)
        .await
        .unwrap()
        .unwrap();
    assert_eq!(answer.status(), StatusCode::CONFLICT);
    assert_eq!(
        answer.json::<Value>().await.unwrap()["code"],
        "message_unconfirmed"
    );
    let daemon = FakeDaemon::connect(&server, &key).await;
    let (status, problem) = server.post(&path, body).await;
    assert_eq!(status, StatusCode::CONFLICT);
    assert_eq!(problem["code"], "message_unconfirmed");
    assert!(daemon.asked_for("chats.send").is_empty());
}

/// Changes the text of waiting message `item` of chat `id`.
async fn edit(setup: &Setup, id: &str, item: uuid::Uuid, text: &str) -> (StatusCode, Value) {
    setup
        .server
        .call(
            reqwest::Method::PATCH,
            &format!("/chats/{id}/queue/{item}"),
            Some(json!({ "text": text })),
        )
        .await
}

#[tokio::test]
async fn waiting_messages_can_be_reordered_and_edited() {
    let setup = Setup::new().await;
    let id = setup.start().await;
    let path = format!("/chats/{id}/messages");
    let ids: Vec<uuid::Uuid> = (0..3).map(|_| uuid::Uuid::now_v7()).collect();
    for (text, submission) in ["A", "B", "C"].iter().zip(&ids) {
        let body = json!({ "text": text, "delivery": "queue", "submissionId": submission });
        assert_eq!(setup.post(&path, body).await.0, StatusCode::ACCEPTED);
    }
    let chat: uuid::Uuid = id.parse().unwrap();
    let texts = |snapshot: &Value| -> Vec<String> {
        snapshot["items"]
            .as_array()
            .unwrap()
            .iter()
            .map(|item| item["text"].as_str().unwrap().to_owned())
            .collect()
    };

    let (status, _) = setup
        .server
        .put(
            &format!("/chats/{id}/queue"),
            json!({ "order": [ids[2], ids[0], ids[1]] }),
        )
        .await;
    assert_eq!(status, StatusCode::NO_CONTENT);
    let snapshot = setup.server.state.chats.queue_event(chat).await.unwrap();
    assert_eq!(texts(&snapshot), ["C", "A", "B"]);

    assert_eq!(
        edit(&setup, &id, ids[1], "B, but better").await.0,
        StatusCode::NO_CONTENT
    );
    let snapshot = setup.server.state.chats.queue_event(chat).await.unwrap();
    assert_eq!(texts(&snapshot), ["C", "A", "B, but better"]);
    assert_eq!(
        edit(&setup, &id, ids[1], "  ").await.0,
        StatusCode::UNPROCESSABLE_ENTITY
    );
    assert_eq!(
        edit(&setup, &id, uuid::Uuid::now_v7(), "X").await.0,
        StatusCode::NOT_FOUND
    );
}

#[tokio::test]
async fn queued_messages_survive_restart_but_an_inflight_message_is_not_replayed() {
    let setup = Setup::new().await;
    let id = setup.start().await;
    let path = format!("/chats/{id}/messages");
    let waiting = uuid::Uuid::now_v7();
    let in_flight = uuid::Uuid::now_v7();
    let accepted =
        json!({ "text": "Wait for the next turn", "delivery": "queue", "submissionId": waiting });
    for body in [
        accepted.clone(),
        json!({ "text": "Already being delivered", "delivery": "queue", "submissionId": in_flight }),
    ] {
        assert_eq!(setup.post(&path, body).await.0, StatusCode::ACCEPTED);
    }
    assert!(
        setup
            .server
            .chats()
            .claim_submission(id.parse().unwrap(), in_flight, None)
            .await
            .unwrap()
    );
    let Setup {
        mut server,
        daemon,
        key,
        ..
    } = setup;
    daemon.disconnect();
    server.restart().await;
    assert_eq!(server.post(&path, accepted).await.0, StatusCode::ACCEPTED);
    let snapshot = server
        .state
        .chats
        .queue_event(id.parse().unwrap())
        .await
        .unwrap();
    assert_eq!(snapshot["items"][0]["id"], waiting.to_string());
    assert_eq!(snapshot["items"][0]["unconfirmed"], false);
    assert_eq!(snapshot["items"][1]["id"], in_flight.to_string());
    assert_eq!(snapshot["items"][1]["unconfirmed"], true);
    assert_eq!(snapshot["items"].as_array().unwrap().len(), 2);

    let daemon = FakeDaemon::connect(&server, &key).await;
    for _ in 0..100 {
        if server.get(&format!("/chats/{id}")).await.1["state"] == "closed" {
            break;
        }
        tokio::time::sleep(Duration::from_millis(20)).await;
    }
    assert_eq!(
        server
            .post(&format!("/chats/{id}/queue/{in_flight}/now"), json!({}))
            .await
            .0,
        StatusCode::NOT_FOUND
    );
    let (status, body) = server
        .post(&format!("/chats/{id}/queue/{waiting}/now"), json!({}))
        .await;
    assert_eq!(status, StatusCode::ACCEPTED, "{body}");
    assert_eq!(
        daemon.asked_for("chats.resume")[0]["message"],
        "Wait for the next turn"
    );
    assert!(daemon.asked_for("chats.send").is_empty());
}

#[tokio::test]
async fn a_session_starts_stores_its_events_once_and_answers_requests() {
    let setup = Setup::new().await;
    let id = setup.start().await;

    let session = setup.get(&format!("/chats/{id}")).await;
    assert_eq!(session["title"], "Fix the flaky test");
    assert_eq!(session["state"], "live");
    let started = setup.daemon.asked_for("chats.start");
    assert_eq!(started[0]["agent"], "claude-code");
    assert_eq!(started[0]["message"], "Fix the flaky test\nmore detail");
    assert_eq!(started[0]["model"], "opus");
    assert_eq!(started[0]["effort"], "high");
    // The fake agent answers with its own model name, which wins.
    assert_eq!(session["model"], "test-model");
    assert_eq!(session["effort"], "high");

    let daemon = &setup.daemon;
    daemon.send(
        1,
        &id,
        Some(1),
        json!({ "type": "turnStart", "turnId": "t1" }),
    );
    daemon.send(0, &id, None, json!({ "type": "itemDelta", "turnId": "t1", "itemId": "i1", "delta": { "type": "text", "text": "Look" } }));
    daemon.send(2, &id, Some(2), json!({ "type": "itemEnd", "turnId": "t1", "item": { "type": "agentMessage", "id": "i1", "text": "Looking." } }));
    daemon.send(3, &id, Some(3), json!({ "type": "request", "request": {
        "id": "r1", "turnId": "t1", "native": {},
        "kind": { "type": "tool", "name": "Write", "displayName": null, "description": null,
                  "input": { "file_path": "a.rs" }, "toolCallId": null, "canAllowForSession": true } } }));
    // Sent again after a reconnect: stored once.
    daemon.send(4, &id, Some(2), json!({ "type": "itemEnd", "turnId": "t1", "item": { "type": "agentMessage", "id": "i1", "text": "Looking." } }));

    let waiting = setup
        .until(&id, "the request is open", |s| {
            s["openRequests"].as_array().is_some_and(|r| r.len() == 1)
        })
        .await;
    assert_eq!(waiting["status"], "working");
    let events = setup.get(&format!("/chats/{id}/events")).await;
    let seqs: Vec<i64> = events["items"]
        .as_array()
        .unwrap()
        .iter()
        .map(|e| e["seq"].as_i64().unwrap())
        .collect();
    assert_eq!(seqs, [1, 2, 3]);
    assert_eq!(
        setup.get(&format!("/chats/{id}/events?after=2")).await["items"]
            .as_array()
            .unwrap()
            .len(),
        1
    );
    // Every kept event is acknowledged, live-only ones are not. An ack
    // covers everything up to its number, so acks that arrive together can
    // come as one (3 and 4 as just 4): they only ever go up.
    for _ in 0..50 {
        if daemon.acks.lock().unwrap().last() == Some(&4) {
            break;
        }
        tokio::time::sleep(Duration::from_millis(20)).await;
    }
    let acks = daemon.acks.lock().unwrap().clone();
    assert_eq!(acks.last(), Some(&4), "{acks:?}");
    assert!(acks.windows(2).all(|pair| pair[0] < pair[1]), "{acks:?}");
    assert!(!acks.contains(&0), "{acks:?}");

    let counts = setup.get("/sessions/waiting").await;
    assert_eq!(
        counts["projects"][&waiting["projectId"].as_str().unwrap()],
        1
    );

    let (status, refused) = setup
        .post(
            &format!("/chats/{id}/requests/nope"),
            json!({ "decision": "allow" }),
        )
        .await;
    assert_eq!(status, StatusCode::CONFLICT);
    assert_eq!(refused["code"], "request_not_open");
    let (status, _) = setup
        .post(
            &format!("/chats/{id}/requests/r1"),
            json!({ "decision": "allowForSession" }),
        )
        .await;
    assert_eq!(status, StatusCode::ACCEPTED);
    let answered = daemon.asked_for("chats.respond");
    assert_eq!(answered[0]["request"], "r1");
    assert_eq!(answered[0]["decision"], "allowForSession");

    daemon.send(5, &id, Some(4), json!({ "type": "requestResolved", "id": "r1", "outcome": { "type": "answered", "decision": { "type": "allowForSession" } } }));
    daemon.send(
        6,
        &id,
        Some(5),
        json!({ "type": "turnEnd", "turn": { "id": "t1", "status": "completed", "items": [] } }),
    );
    let idle = setup
        .until(&id, "the turn ends", |s| s["status"] == "idle")
        .await;
    assert_eq!(idle["openRequests"], json!([]));

    let (status, _) = setup
        .post(
            &format!("/chats/{id}/messages"),
            json!({ "text": "Thanks" }),
        )
        .await;
    assert_eq!(status, StatusCode::ACCEPTED);
    assert_eq!(daemon.asked_for("chats.send")[0]["text"], "Thanks");

    let (status, closed) = setup.post(&format!("/chats/{id}/close"), json!({})).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(closed["state"], "closed");
    assert_eq!(daemon.asked_for("chats.close").len(), 1);
    let list = setup.get("/projects/app/sessions").await;
    assert_eq!(list["items"].as_array().unwrap().len(), 1);
    assert_eq!(list["items"][0]["state"], "ended");
    assert_eq!(list["items"][0]["chats"][0]["id"], id.as_str());

    // Writing to an ended chat continues it: the agent loads its own
    // session, and new events are numbered after the kept ones.
    let kept = setup.get(&format!("/chats/{id}/events?after=0")).await;
    let last = kept["items"].as_array().unwrap().last().unwrap()["seq"].clone();
    let (status, body) = setup
        .post(&format!("/chats/{id}/messages"), json!({ "text": "again" }))
        .await;
    assert_eq!(status, StatusCode::ACCEPTED, "{body}");
    let resumed = &daemon.asked_for("chats.resume")[0];
    assert_eq!(resumed["nativeId"], "native-1");
    assert_eq!(resumed["message"], "again");
    assert_eq!(resumed["after"], last);
    let chat = setup.get(&format!("/chats/{id}")).await;
    assert_eq!(chat["state"], "live");
    assert!(chat["closeReason"].is_null());
}

#[tokio::test]
async fn the_stream_replays_kept_events_then_goes_live() {
    let setup = Setup::new().await;
    let id = setup.start().await;
    setup.daemon.send(
        1,
        &id,
        Some(1),
        json!({ "type": "turnStart", "turnId": "t1" }),
    );
    setup
        .until(&id, "the turn starts", |s| s["status"] == "working")
        .await;

    let mut response = setup
        .http
        .get(setup.url(&format!("/chats/{id}/stream")))
        .send()
        .await
        .unwrap();
    assert!(
        response.headers()["content-type"]
            .to_str()
            .unwrap()
            .starts_with("text/event-stream")
    );
    let mut text = String::new();
    let mut sent = false;
    let deadline = tokio::time::Instant::now() + Duration::from_secs(5);
    while !text.contains("\"Hel\"") {
        let chunk = tokio::time::timeout_at(deadline, response.chunk())
            .await
            .expect("stream stalled");
        text.push_str(&String::from_utf8_lossy(&chunk.unwrap().unwrap()));
        if text.contains("turnStart") && !sent {
            sent = true;
            setup.daemon.send(0, &id, None, json!({ "type": "itemDelta", "turnId": "t1", "itemId": "i1", "delta": { "type": "text", "text": "Hel" } }));
        }
    }
    assert!(text.contains("\"seq\":1"));
    assert!(text.contains("\"seq\":null"));
}

#[tokio::test]
async fn idle_chat_streams_can_repeatedly_disconnect_and_resume_from_their_cursor() {
    let setup = Setup::new().await;
    let id = setup.start().await;
    let path = setup.url(&format!("/chats/{id}/stream?after=1"));
    for _ in 0..64 {
        let mut stream = setup.http.get(&path).send().await.unwrap();
        assert!(stream.chunk().await.unwrap().is_some());
        drop(stream);
    }
    for seq in [1_u64, 2] {
        setup.daemon.send(seq, &id, Some(i64::try_from(seq).unwrap()), json!({
            "type":"itemEnd", "item": {"id":seq.to_string(), "type":"agentMessage", "text":"kept"}
        }));
    }
    let mut stream = setup.http.get(path).send().await.unwrap();
    let mut data = String::new();
    tokio::time::timeout(Duration::from_secs(5), async {
        while !data.contains("\"seq\":2") {
            data.push_str(&String::from_utf8_lossy(
                &stream.chunk().await.unwrap().unwrap(),
            ));
        }
    })
    .await
    .unwrap();
    assert!(!data.contains("\"seq\":1"), "{data}");
}

#[tokio::test]
async fn a_later_event_cannot_acknowledge_an_earlier_unfinished_event_from_another_route() {
    let setup = Setup::new().await;
    let id = setup.start().await;
    // Keep the first event unfinished on the separate tools route.
    setup.daemon.emit(1, "tools.testUnfinished", json!({}));
    setup.daemon.send(
        2,
        &id,
        Some(1),
        json!({ "type":"turnStart", "turnId":"two" }),
    );
    setup
        .until(&id, "the later event is stored", |chat| {
            chat["status"] == "working"
        })
        .await;
    assert!(setup.daemon.acks.lock().unwrap().is_empty());

    // On replay the first event can be completed and the duplicate is harmless.
    setup.daemon.disconnect();
    let daemon = FakeDaemon::connect(&setup.server, &setup.key).await;
    daemon.send(
        1,
        &id,
        Some(1),
        json!({ "type":"turnStart", "turnId":"two" }),
    );
    daemon.send(
        2,
        &id,
        Some(1),
        json!({ "type":"turnStart", "turnId":"two" }),
    );
    for _ in 0..100 {
        if daemon.acks.lock().unwrap().contains(&2) {
            return;
        }
        tokio::time::sleep(Duration::from_millis(20)).await;
    }
    panic!("the replay was not acknowledged");
}

#[tokio::test]
async fn history_pages_join_without_losing_events_at_turn_boundaries() {
    let setup = Setup::new().await;
    let id = setup.start().await;
    for turn in 0..40_u64 {
        let first = turn * 3 + 1;
        let turn_id = format!("turn-{turn}");
        for (number, event) in [
            (first, json!({ "type": "turnStart", "turnId": turn_id })),
            (
                first + 1,
                json!({ "type": "itemEnd", "item": { "type": "agentMessage", "id": turn_id, "text": "answer" } }),
            ),
            (
                first + 2,
                json!({ "type": "turnEnd", "turn": { "id": turn_id, "status": "completed" } }),
            ),
        ] {
            setup
                .daemon
                .send(number, &id, Some(i64::try_from(number).unwrap()), event);
        }
    }
    tokio::time::timeout(Duration::from_secs(15), async {
        while !setup.daemon.acks.lock().unwrap().contains(&120) {
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
    })
    .await
    .expect("the daemon's last event was stored");
    let latest = setup.get(&format!("/chats/{id}/events?before=0")).await;
    assert_eq!(
        latest["items"].as_array().unwrap().last().unwrap()["seq"],
        120
    );
    assert_eq!(latest["more"], true, "{latest}");
    let first = latest["historyBefore"].as_u64().unwrap();
    assert_eq!(first % 3, 1);
    let earlier = setup
        .get(&format!("/chats/{id}/events?before={first}"))
        .await;
    assert_eq!(earlier["historyBefore"], 0);
    let numbers: Vec<_> = earlier["items"]
        .as_array()
        .unwrap()
        .iter()
        .chain(latest["items"].as_array().unwrap())
        .map(|event| event["seq"].as_u64().unwrap())
        .collect();
    assert_eq!(numbers, (1..=120).collect::<Vec<_>>());
    let legacy = setup.get(&format!("/chats/{id}/events?after=119")).await;
    assert!(legacy.get("historyBefore").is_none());
    assert_eq!(legacy["items"][0]["seq"], 120);
}

#[tokio::test]
async fn opening_a_chat_with_one_long_turn_only_reads_the_latest_window() {
    let setup = Setup::new().await;
    let id = setup.start().await;
    for seq in 1..=110 {
        let event = if seq == 1 {
            json!({"type": "turnStart", "turnId": "long"})
        } else {
            json!({"type": "itemEnd", "item": {"id": seq.to_string(), "type": "agentMessage", "text": "answer"}})
        };
        setup
            .daemon
            .send(seq, &id, Some(i64::try_from(seq).unwrap()), event);
    }
    tokio::time::timeout(Duration::from_secs(15), async {
        while !setup.daemon.acks.lock().unwrap().contains(&110) {
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
    })
    .await
    .unwrap();
    let latest = setup
        .get(&format!("/chats/{id}/events?before=0&bounded=true"))
        .await;
    let items = latest["items"].as_array().unwrap();
    assert_eq!(items.len(), 96);
    assert_eq!(items.last().unwrap()["seq"], 110);
    assert_eq!(latest["historyBefore"], 15);
    let older = setup
        .get(&format!("/chats/{id}/events?before=15&bounded=true"))
        .await;
    assert_eq!(older["historyBefore"], 0);
    assert_eq!(
        older["items"].as_array().unwrap().last().unwrap()["seq"],
        14
    );
}

#[tokio::test]
async fn reconnecting_chat_stream_reports_an_empty_queue() {
    async fn snapshot(setup: &Setup, id: &str) -> Value {
        let mut response = setup
            .http
            .get(setup.url(&format!("/chats/{id}/stream")))
            .send()
            .await
            .unwrap();
        let deadline = tokio::time::Instant::now() + Duration::from_secs(5);
        let mut text = String::new();
        loop {
            if let Some(queue) = text
                .lines()
                .filter_map(|line| line.strip_prefix("data:"))
                .find_map(|line| {
                    let event: Value = serde_json::from_str(line).ok()?;
                    (event["event"]["type"] == "queue").then(|| event["event"]["items"].clone())
                })
            {
                return queue;
            }
            let chunk = tokio::time::timeout_at(deadline, response.chunk())
                .await
                .expect("stream stalled")
                .unwrap()
                .unwrap();
            text.push_str(&String::from_utf8_lossy(&chunk));
        }
    }
    let setup = Setup::new().await;
    let id = setup.start().await;
    let (status, _) = setup
        .post(
            &format!("/chats/{id}/messages"),
            json!({ "text": "Waiting", "delivery": "queue" }),
        )
        .await;
    assert_eq!(status, StatusCode::ACCEPTED);

    let waiting = snapshot(&setup, &id).await;
    let item = waiting[0]["id"].as_str().unwrap();
    let removed = setup
        .http
        .delete(setup.url(&format!("/chats/{id}/queue/{item}")))
        .send()
        .await
        .unwrap();
    assert_eq!(removed.status(), StatusCode::NO_CONTENT);
    assert_eq!(snapshot(&setup, &id).await, json!([]));
}

#[tokio::test]
async fn a_shared_event_stream_announces_session_activity() {
    let setup = Setup::new().await;
    let mut response = setup
        .http
        .get(setup.url("/plugin-events?metadata=true&names=sessions.changed"))
        .send()
        .await
        .unwrap();
    let chat = setup.start().await;
    let chat = setup.get(&format!("/chats/{chat}")).await;
    let mut text = String::new();
    let deadline = tokio::time::Instant::now() + Duration::from_secs(5);
    while !text.contains("\"name\":\"sessions.changed\"") {
        let chunk = tokio::time::timeout_at(deadline, response.chunk())
            .await
            .expect("stream stalled")
            .unwrap()
            .unwrap();
        text.push_str(&String::from_utf8_lossy(&chunk));
    }
    let mut frames = text
        .lines()
        .filter_map(|line| line.strip_prefix("data:"))
        .filter_map(|line| serde_json::from_str::<Value>(line).ok());
    assert_eq!(
        frames.next(),
        Some(json!({ "name": "stream.ready", "data": { "sessions": true } }))
    );
    let changed = frames
        .find(|event| event["name"] == "sessions.changed")
        .unwrap();
    assert_eq!(changed["data"]["session"], chat["sessionId"]);
    assert_eq!(changed["data"]["project"], chat["projectId"]);
}

#[tokio::test]
async fn an_event_applied_from_an_older_copy_keeps_what_the_start_recorded() {
    use ahab::modules::sessions::chat::store::ChatRepository;

    let setup = Setup::new().await;
    let id = setup.start().await;
    let chats = setup.server.chats();
    let uuid = id.parse().unwrap();
    // An event's copy, read before the daemon's answer was recorded.
    let mut stale = chats.get(uuid).await.unwrap().unwrap();
    stale.native_id = None;
    stale.model = None;
    let mut started = stale.clone();
    started.native_id = Some("native-2".to_owned());
    started.model = Some("other-model".to_owned());
    chats.record_started(&started).await.unwrap();

    let now = time::OffsetDateTime::now_utc();
    assert!(stale.apply(&json!({ "type": "turnStart", "turnId": "t1" }), now));
    chats.update_activity(&stale).await.unwrap();
    assert!(stale.apply(&json!({ "type": "closed", "reason": null }), now));
    chats.update_activity(&stale).await.unwrap();

    let chat = setup.get(&format!("/chats/{id}")).await;
    assert_eq!(chat["state"], "closed");
    assert_eq!(chat["model"], "other-model");
    // So it can still be continued.
    assert_eq!(chat["resumable"], true);
}

#[tokio::test]
async fn sessions_end_when_their_machine_restarted() {
    let setup = Setup::new().await;
    let id = setup.start().await;
    setup.daemon.send(
        1,
        &id,
        Some(1),
        json!({ "type": "turnStart", "turnId": "t1" }),
    );
    setup
        .until(&id, "the turn starts", |s| s["status"] == "working")
        .await;

    // The machine comes back without the session.
    let Setup {
        server,
        daemon,
        key,
        ..
    } = setup;
    daemon.disconnect();
    tokio::time::sleep(Duration::from_millis(100)).await;
    let _again = FakeDaemon::connect(&server, &key).await;
    let http = server.http();
    for _ in 0..100 {
        let session: Value = http
            .get(format!("{}/api/v1/chats/{id}", server.url))
            .send()
            .await
            .unwrap()
            .json()
            .await
            .unwrap();
        if session["state"] == "closed" {
            assert!(
                session["closeReason"]
                    .as_str()
                    .unwrap()
                    .contains("restarted")
            );
            return;
        }
        tokio::time::sleep(Duration::from_millis(30)).await;
    }
    panic!("the session stayed live");
}

impl Setup {
    async fn send(
        &self,
        method: reqwest::Method,
        path: &str,
        body: Option<Value>,
    ) -> (StatusCode, Value) {
        let mut request = self.http.request(method, self.url(path));
        if let Some(body) = body {
            request = request.json(&body);
        }
        let response = request.send().await.unwrap();
        let status = response.status();
        (status, response.json().await.unwrap_or(Value::Null))
    }
}

#[tokio::test]
async fn sessions_are_renamed_pinned_filed_archived_and_deleted() {
    use reqwest::Method;
    let setup = Setup::new().await;
    let chat = setup.start().await;
    let chat = setup
        .until(&chat, "it runs", |c| c["state"] == "live")
        .await;
    let sessions = setup.get("/projects/app/sessions").await;
    let session = sessions["items"][0]["id"].as_str().unwrap().to_owned();
    let path = format!("/sessions/{session}");

    // Renaming and pinning.
    let (status, body) = setup
        .send(
            Method::PATCH,
            &path,
            Some(json!({ "title": "Flaky test", "pinned": true })),
        )
        .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["title"], "Flaky test");
    assert!(body["pinnedAt"].is_string());
    assert!(body["folderId"].is_null());

    // Folders belong to the project; a session is filed in one.
    let (status, folder) = setup
        .post(
            "/projects/app/session-folders",
            json!({ "name": " Tests " }),
        )
        .await;
    assert_eq!(status, StatusCode::CREATED, "{folder}");
    assert_eq!(folder["name"], "Tests");
    let folder_id = folder["id"].as_str().unwrap();
    let (_, body) = setup
        .send(Method::PATCH, &path, Some(json!({ "folderId": folder_id })))
        .await;
    assert_eq!(body["folderId"], folder_id);
    assert_eq!(body["title"], "Flaky test", "absent fields stay");
    let (status, _) = setup
        .send(
            Method::PATCH,
            &path,
            Some(json!({ "folderId": uuid::Uuid::now_v7() })),
        )
        .await;
    assert_eq!(status, StatusCode::NOT_FOUND);

    // A session can start in a folder; not in another project's or none.
    let start = |folder: Value| json!({ "chat": { "agent": "claude-code", "message": "In a folder" }, "folderId": folder });
    let (status, filed) = setup
        .post(
            &format!("/projects/{}/sessions", setup.project),
            start(json!(folder_id)),
        )
        .await;
    assert_eq!(status, StatusCode::CREATED, "{filed}");
    assert_eq!(filed["folderId"], folder_id);
    let (status, _) = setup
        .post(
            &format!("/projects/{}/sessions", setup.project),
            start(json!(uuid::Uuid::now_v7())),
        )
        .await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    let listed = setup.get("/projects/app/sessions").await;
    assert_eq!(
        listed["items"].as_array().unwrap().len(),
        2,
        "the refused one isn't kept"
    );
    let (status, _) = setup
        .post("/projects/app/session-folders", json!({ "name": "  " }))
        .await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);
    let folders = setup.get("/projects/app/session-folders").await;
    assert_eq!(folders["items"].as_array().unwrap().len(), 1);

    // Deleting the folder keeps the session, out of any folder.
    let (status, _) = setup
        .send(
            Method::DELETE,
            &format!("/session-folders/{folder_id}"),
            None,
        )
        .await;
    assert_eq!(status, StatusCode::NO_CONTENT);
    assert!(setup.get(&path).await["folderId"].is_null());

    // Only archived sessions are deleted; archiving ends their chats.
    let (status, body) = setup.send(Method::DELETE, &path, None).await;
    assert_eq!(status, StatusCode::CONFLICT);
    assert_eq!(body["code"], "session_not_archived");
    let (status, body) = setup.post(&format!("{path}/archive"), json!({})).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert!(body["archivedAt"].is_string());
    assert_eq!(body["state"], "ended");
    let (status, body) = setup
        .post(
            &format!("/chats/{}/messages", chat["id"].as_str().unwrap()),
            json!({ "text": "more" }),
        )
        .await;
    assert_eq!(status, StatusCode::CONFLICT, "{body}");
    assert_eq!(
        body["code"], "session_archived",
        "an archived session is not continued"
    );

    // Unarchiving brings it back; archived again, it can be deleted.
    let (_, body) = setup.post(&format!("{path}/unarchive"), json!({})).await;
    assert!(body["archivedAt"].is_null());
    setup.post(&format!("{path}/archive"), json!({})).await;
    let (status, _) = setup.send(Method::DELETE, &path, None).await;
    assert_eq!(status, StatusCode::NO_CONTENT);
    let (status, _) = setup.send(Method::GET, &path, None).await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    let (status, _) = setup
        .send(
            Method::GET,
            &format!("/chats/{}", chat["id"].as_str().unwrap()),
            None,
        )
        .await;
    assert_eq!(status, StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn attachments_are_kept_on_the_machine_and_sent_with_messages() {
    let setup = Setup::new().await;
    let response = setup
        .http
        .post(setup.url(&format!(
            "/projects/{}/attachments?name=../shot.png",
            setup.project
        )))
        .body(b"png".to_vec())
        .send()
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::CREATED);
    let attachment: Value = response.json().await.unwrap();
    let put = setup.daemon.asked_for("attachments.put");
    assert_eq!(put[0]["name"], "shot.png", "the name is made safe first");
    assert_eq!(put[0]["data"], "cG5n");

    // Read back, as an image.
    let id = attachment["id"].as_str().unwrap();
    let file = setup
        .http
        .get(setup.url(&format!(
            "/projects/{}/attachments/{id}/shot.png",
            setup.project
        )))
        .send()
        .await
        .unwrap();
    assert_eq!(file.status(), StatusCode::OK);
    assert_eq!(file.headers()["content-type"], "image/png");
    assert_eq!(file.bytes().await.unwrap().as_ref(), b"png");

    // Empty files are refused; attachments go with the first message.
    let empty = setup
        .http
        .post(setup.url(&format!(
            "/projects/{}/attachments?name=x.txt",
            setup.project
        )))
        .send()
        .await
        .unwrap();
    assert_eq!(empty.status(), StatusCode::UNPROCESSABLE_ENTITY);
    let (status, session) = setup
        .post(
            &format!("/projects/{}/sessions", setup.project),
            json!({ "chat": { "agent": "claude-code", "message": "", "attachments": [id] } }),
        )
        .await;
    assert_eq!(status, StatusCode::CREATED, "{session}");
    assert_eq!(session["title"], "Attached files");
    let started = setup.daemon.asked_for("chats.start");
    assert_eq!(started[0]["attachments"], json!([id]));

    let chat = session["chats"][0]["id"].as_str().unwrap().to_owned();
    setup
        .until(&chat, "it runs", |c| c["state"] == "live")
        .await;
    let (status, _) = setup
        .post(
            &format!("/chats/{chat}/messages"),
            json!({ "attachments": [id] }),
        )
        .await;
    assert_eq!(status, StatusCode::ACCEPTED);
    assert_eq!(
        setup.daemon.asked_for("chats.send")[0]["attachments"],
        json!([id])
    );
    let (status, _) = setup
        .post(&format!("/chats/{chat}/messages"), json!({ "text": " " }))
        .await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);
}

#[tokio::test]
async fn chats_run_in_a_permission_mode_that_can_change() {
    use reqwest::Method;
    let setup = Setup::new().await;
    // Each agent has its own modes, and a default.
    let (status, body) = setup
        .post(
            &format!("/projects/{}/sessions", setup.project),
            json!({ "chat": { "agent": "claude-code", "message": "go", "mode": "fullAccess" } }),
        )
        .await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY, "{body}");
    let (status, session) = setup
        .post(
            &format!("/projects/{}/sessions", setup.project),
            json!({ "chat": { "agent": "claude-code", "message": "go", "mode": "plan" } }),
        )
        .await;
    assert_eq!(status, StatusCode::CREATED, "{session}");
    assert_eq!(session["chats"][0]["mode"], "plan");
    assert_eq!(setup.daemon.asked_for("chats.start")[0]["mode"], "plan");
    let id = session["chats"][0]["id"].as_str().unwrap().to_owned();
    setup.until(&id, "it runs", |c| c["state"] == "live").await;

    // A live chat changes at once, through its machine.
    let (status, chat) = setup
        .send(
            Method::PUT,
            &format!("/chats/{id}/mode"),
            Some(json!({ "mode": "acceptEdits" })),
        )
        .await;
    assert_eq!(status, StatusCode::OK, "{chat}");
    assert_eq!(chat["mode"], "acceptEdits");
    let asked = setup.daemon.asked_for("chats.mode");
    assert_eq!(asked[0]["mode"], "acceptEdits");
    assert_eq!(asked[0]["project"], setup.project.as_str());

    // An ended chat keeps it, and resumes in it.
    setup.post(&format!("/chats/{id}/close"), json!({})).await;
    let (status, chat) = setup
        .send(
            Method::PUT,
            &format!("/chats/{id}/mode"),
            Some(json!({ "mode": "bypass" })),
        )
        .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(chat["mode"], "bypass");
    assert_eq!(setup.daemon.asked_for("chats.mode").len(), 1);
    setup
        .post(&format!("/chats/{id}/messages"), json!({ "text": "again" }))
        .await;
    assert_eq!(setup.daemon.asked_for("chats.resume")[0]["mode"], "bypass");
    let (status, _) = setup
        .send(
            Method::PUT,
            &format!("/chats/{id}/mode"),
            Some(json!({ "mode": "nope" })),
        )
        .await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);
}

#[tokio::test]
async fn an_added_agent_resumes_in_its_own_mode_when_the_saved_one_is_gone() {
    use reqwest::Method;
    let setup = Setup::with_capabilities(Some(ahab::daemon::dispatch::METHODS)).await;
    let machine = setup.get("/machines").await["items"][0]["id"]
        .as_str()
        .unwrap()
        .to_owned();
    let (status, added) = setup
        .post(
            &format!("/machines/{machine}/agents"),
            json!({ "agent": "acp:gemini" }),
        )
        .await;
    assert_eq!(status, StatusCode::CREATED, "{added}");
    setup
        .post(&format!("/machines/{machine}/agents/refresh"), json!({}))
        .await;
    let (status, session) = setup
        .post(
            &format!("/projects/{}/sessions", setup.project),
            json!({ "chat": { "agent": "acp:gemini", "message": "go" } }),
        )
        .await;
    assert_eq!(status, StatusCode::CREATED, "{session}");
    let id = session["chats"][0]["id"].as_str().unwrap().to_owned();
    setup.until(&id, "it runs", |c| c["state"] == "live").await;
    let (status, chat) = setup
        .send(
            Method::PUT,
            &format!("/chats/{id}/mode"),
            Some(json!({ "mode": "retired" })),
        )
        .await;
    assert_eq!(status, StatusCode::OK, "{chat}");
    setup.post(&format!("/chats/{id}/close"), json!({})).await;

    // The agent no longer offers it: the chat continues, in the agent's mode.
    let (status, body) = setup
        .post(&format!("/chats/{id}/messages"), json!({ "text": "again" }))
        .await;
    assert_eq!(status, StatusCode::ACCEPTED, "{body}");
    assert_eq!(setup.daemon.asked_for("chats.resume")[0]["mode"], "retired");
    let chat = setup.get(&format!("/chats/{id}")).await;
    assert_eq!(chat["state"], "live", "{chat}");
    assert_eq!(chat["mode"], "ask");

    // The daemon's note of it is kept with the chat's events.
    let notice = json!({ "type": "modeUnavailable", "mode": "retired", "current": "ask" });
    setup.daemon.send(1, &id, Some(1), notice.clone());
    let mut kept = Value::Null;
    for _ in 0..100 {
        kept = setup.get(&format!("/chats/{id}/events")).await;
        if !kept["items"].as_array().unwrap().is_empty() {
            break;
        }
        tokio::time::sleep(Duration::from_millis(20)).await;
    }
    assert_eq!(kept["items"][0]["event"], notice, "{kept}");
}

/// A server with the added agent `acp:gemini`, and its machine.
async fn with_added_agent() -> (Setup, String) {
    let setup = Setup::with_capabilities(Some(ahab::daemon::dispatch::METHODS)).await;
    let machine = setup.get("/machines").await["items"][0]["id"]
        .as_str()
        .unwrap()
        .to_owned();
    let (status, added) = setup
        .post(
            &format!("/machines/{machine}/agents"),
            json!({ "agent": "acp:gemini" }),
        )
        .await;
    assert_eq!(status, StatusCode::CREATED, "{added}");
    setup
        .post(&format!("/machines/{machine}/agents/refresh"), json!({}))
        .await;
    (setup, machine)
}

#[tokio::test]
async fn an_added_agent_not_asked_for_its_modes_yet_is_asked_when_one_is_chosen() {
    let (setup, _machine) = with_added_agent().await;
    let (status, session) = setup
        .post(
            &format!("/projects/{}/sessions", setup.project),
            json!({ "chat": { "agent": "acp:gemini", "message": "go", "mode": "auto-approve" } }),
        )
        .await;
    assert_eq!(status, StatusCode::CREATED, "{session}");
    assert_eq!(session["chats"][0]["mode"], "auto-approve");
}

#[tokio::test]
async fn an_added_agents_stored_sessions_are_imported() {
    let (setup, _machine) = with_added_agent().await;
    let path = format!("/projects/{}/sessions/import", setup.project);
    let listed = setup.get(&path).await;
    let found = listed["agents"]
        .as_array()
        .unwrap()
        .iter()
        .find(|agent| agent["agent"] == "acp:gemini")
        .unwrap();
    assert_eq!(found["state"], "available", "{listed}");
    assert_eq!(found["sessions"][0]["name"], "Added work");
    let page = setup
        .get(&format!(
            "/projects/{}/agent-sessions/acp:gemini/added-a/turns",
            setup.project
        ))
        .await;
    assert_eq!(page["events"][0]["event"]["type"], "turnStart", "{page}");
    let asked = &setup.daemon.asked_for("chats.storedTurns")[0];
    assert_eq!(asked["added"]["agent"], "acp:gemini");

    let (status, job) = setup
        .post(
            &path,
            json!({ "agents": [{ "agent": "acp:gemini", "all": true }] }),
        )
        .await;
    assert_eq!(status, StatusCode::ACCEPTED, "{job}");
    let progress = format!("{path}/{}", job["id"].as_str().unwrap());
    let mut done = setup.get(&progress).await;
    for _ in 0..100 {
        if done["finished"] == true {
            break;
        }
        tokio::time::sleep(std::time::Duration::from_millis(20)).await;
        done = setup.get(&progress).await;
    }
    assert_eq!(done["imported"], 1, "{done}");
}

#[tokio::test]
async fn an_added_agent_starts_in_one_of_its_own_modes() {
    use reqwest::Method;
    let (setup, machine) = with_added_agent().await;
    let models = setup
        .get(&format!("/machines/{machine}/agents/acp:gemini/models"))
        .await;
    assert_eq!(models["modes"]["current"], "ask", "{models}");
    assert_eq!(models["modes"]["available"][0]["bypass"], false);
    assert_eq!(models["modes"]["available"][1]["bypass"], true);
    // The built-in agents' modes are Ahab's.
    let claude = setup
        .get(&format!("/machines/{machine}/agents/claude-code/models"))
        .await;
    assert!(claude.get("modes").is_none(), "{claude}");

    // The last choice is kept for it, as for the others.
    let (status, saved) = setup
        .send(
            Method::PUT,
            "/agent-defaults/acp:gemini",
            Some(json!({ "mode": "auto-approve" })),
        )
        .await;
    assert_eq!(status, StatusCode::OK, "{saved}");
    assert_eq!(saved["mode"], "auto-approve");

    let start =
        |mode: &str| json!({ "chat": { "agent": "acp:gemini", "message": "go", "mode": mode } });
    let path = format!("/projects/{}/sessions", setup.project);
    let (status, body) = setup.post(&path, start("nope")).await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY, "{body}");
    let (status, session) = setup.post(&path, start("auto-approve")).await;
    assert_eq!(status, StatusCode::CREATED, "{session}");
    assert_eq!(session["chats"][0]["mode"], "auto-approve");
    assert_eq!(
        setup.daemon.asked_for("chats.start")[0]["mode"],
        "auto-approve"
    );
}

#[tokio::test]
async fn an_added_agent_that_stops_asking_is_allowed_what_it_already_asked() {
    use reqwest::Method;
    let (setup, _) = with_added_agent().await;
    let (status, session) = setup
        .post(
            &format!("/projects/{}/sessions", setup.project),
            json!({ "chat": { "agent": "acp:gemini", "message": "go" } }),
        )
        .await;
    assert_eq!(status, StatusCode::CREATED, "{session}");
    let id = session["chats"][0]["id"].as_str().unwrap().to_owned();
    setup.until(&id, "it runs", |c| c["state"] == "live").await;
    let permission = |id: &str, name: &str| {
        json!({ "type": "request", "request": { "id": id, "turnId": "t1", "native": {},
            "kind": { "type": "permission", "name": name, "displayName": null, "description": null,
                "input": {}, "toolCallId": null, "options": [
                    { "id": "always", "label": "Always", "description": null, "kind": "allowAlways" },
                    { "id": "once", "label": "Once", "description": null, "kind": "allowOnce" }] } } })
    };
    setup.daemon.send(
        1,
        &id,
        Some(1),
        json!({ "type": "turnStart", "turnId": "t1" }),
    );
    setup
        .daemon
        .send(2, &id, Some(2), permission("shell", "execute"));
    // Leaving planning, and a form, are the person's to answer.
    setup
        .daemon
        .send(3, &id, Some(3), permission("plan", "switch_mode"));
    setup.daemon.send(
        4,
        &id,
        Some(4),
        json!({ "type": "request", "request": { "id": "form", "turnId": "t1", "native": {},
            "kind": { "type": "form", "message": "Which?", "fields": [], "url": null } } }),
    );
    setup
        .until(&id, "three requests wait", |c| {
            c["openRequests"].as_array().is_some_and(|r| r.len() == 3)
        })
        .await;

    let mode = |mode: &str| Some(json!({ "mode": mode }));
    let path = format!("/chats/{id}/mode");
    let (status, _) = setup.send(Method::PUT, &path, mode("ask")).await;
    assert_eq!(status, StatusCode::OK);
    assert!(setup.daemon.asked_for("chats.decide").is_empty());

    let (status, chat) = setup.send(Method::PUT, &path, mode("auto-approve")).await;
    assert_eq!(status, StatusCode::OK, "{chat}");
    assert_eq!(chat["mode"], "auto-approve");
    let decided = setup.daemon.asked_for("chats.decide");
    assert_eq!(decided.len(), 1, "{decided:?}");
    assert_eq!(decided[0]["request"], "shell");
    assert_eq!(
        decided[0]["decision"],
        json!({ "type": "select", "optionId": "once" })
    );
}

#[tokio::test]
async fn each_agent_keeps_its_last_choices() {
    use reqwest::Method;
    let setup = Setup::new().await;
    assert_eq!(setup.get("/agent-defaults").await["items"], json!([]));
    let (status, saved) = setup
        .send(
            Method::PUT,
            "/agent-defaults/claude-code",
            Some(json!({ "model": "opus", "effort": "medium", "mode": "bypass" })),
        )
        .await;
    assert_eq!(status, StatusCode::OK, "{saved}");
    // Saving again replaces them; empty means the agent's own.
    setup
        .send(
            Method::PUT,
            "/agent-defaults/claude-code",
            Some(json!({ "model": "opus", "effort": "", "mode": "bypass" })),
        )
        .await;
    let list = setup.get("/agent-defaults").await;
    assert_eq!(list["items"].as_array().unwrap().len(), 1);
    assert_eq!(list["items"][0]["model"], "opus");
    assert!(list["items"][0]["effort"].is_null());
    assert_eq!(list["items"][0]["mode"], "bypass");

    let (status, _) = setup
        .send(
            Method::PUT,
            "/agent-defaults/codex",
            Some(json!({ "mode": "bypass" })),
        )
        .await;
    assert_eq!(
        status,
        StatusCode::UNPROCESSABLE_ENTITY,
        "Codex has no bypass"
    );
    let (status, _) = setup
        .send(Method::PUT, "/agent-defaults/gpt", Some(json!({})))
        .await;
    assert_eq!(status, StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn a_session_whose_agent_cannot_start_is_not_kept() {
    let setup = Setup::new().await;
    let (status, body) = setup
        .post(
            &format!("/projects/{}/sessions", setup.project),
            json!({ "chat": { "agent": "claude-code", "message": "go", "mode": "nope" } }),
        )
        .await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY, "{body}");
    assert_eq!(
        setup.get("/projects/app/sessions").await["items"],
        json!([])
    );
    let (status, _) = setup
        .post(
            &format!("/projects/{}/sessions", setup.project),
            json!({ "title": "x" }),
        )
        .await;
    assert_eq!(
        status,
        StatusCode::UNPROCESSABLE_ENTITY,
        "a session starts with its conversation"
    );
}

#[tokio::test]
async fn context_references_reach_the_agent_after_the_message() {
    let setup = Setup::new().await;
    let lines = json!({
        "path": "src/join.rs", "startLine": 40, "endLine": 42,
        "text": "fn join() {\n    todo!()\n}\n", "version": "v-now",
    });
    // A session with only context takes its title from the first reference.
    let (status, session) = setup
        .post(
            &format!("/projects/{}/sessions", setup.project),
            json!({ "chat": { "agent": "claude-code", "message": "", "references": [lines] } }),
        )
        .await;
    assert_eq!(status, StatusCode::CREATED, "{session}");
    assert_eq!(session["title"], "src/join.rs, lines 40\u{2013}42");
    assert_eq!(
        setup.daemon.asked_for("chats.start")[0]["message"],
        "Context: src/join.rs, lines 40\u{2013}42\n```rust\nfn join() {\n    todo!()\n}\n```"
    );

    let chat = session["chats"][0]["id"].as_str().unwrap().to_owned();
    setup
        .until(&chat, "it runs", |c| c["state"] == "live")
        .await;
    // Lines whose file changed since they were selected say so; a whole
    // file is its path.
    let (status, _) = setup
        .post(
            &format!("/chats/{chat}/messages"),
            json!({ "text": "Why?", "references": [
                { "path": "src/join.rs", "startLine": 7, "endLine": 7, "text": "x", "version": "v-then" },
                { "kind": "file", "path": "README.md" },
                { "kind": "terminalOutput", "label": "cargo test", "text": "1 failed" },
            ] }),
        )
        .await;
    assert_eq!(status, StatusCode::ACCEPTED);
    assert_eq!(
        setup.daemon.asked_for("chats.send")[0]["text"],
        "Why?\n\n\
         Context: src/join.rs, line 7 (changed on disk since it was selected)\n```rust\nx\n```\n\n\
         Context: README.md (the whole file)\n\n\
         Context: terminal output from cargo test\n```text\n1 failed\n```"
    );

    // A reference to a file needs its path; too many are refused.
    let (status, refused) = setup
        .post(
            &format!("/chats/{chat}/messages"),
            json!({ "references": [{ "kind": "lines", "text": "x" }] }),
        )
        .await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY, "{refused}");
    let many: Vec<Value> = (0..21)
        .map(|_| json!({ "kind": "file", "path": "a" }))
        .collect();
    let (status, _) = setup
        .post(
            &format!("/chats/{chat}/messages"),
            json!({ "references": many }),
        )
        .await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);
}

/// Waits until the daemon was asked `method` `count` times.
async fn asked(daemon: &FakeDaemon, method: &str, count: usize) -> Vec<Value> {
    for _ in 0..100 {
        let asked = daemon.asked_for(method);
        if asked.len() >= count {
            return asked;
        }
        tokio::time::sleep(Duration::from_millis(20)).await;
    }
    panic!("timed out waiting for {count} {method}");
}

#[tokio::test]
async fn messages_sent_while_the_agent_works_wait_for_its_turn_to_end() {
    let setup = Setup::new().await;
    let id = setup.start().await;
    let daemon = &setup.daemon;
    daemon.send(
        1,
        &id,
        Some(1),
        json!({ "type": "turnStart", "turnId": "t1" }),
    );
    // Started chats work at once: wait for the turn's start to be kept.
    for _ in 0..100 {
        let events = setup.get(&format!("/chats/{id}/events")).await;
        if !events["items"].as_array().unwrap().is_empty() {
            break;
        }
        tokio::time::sleep(Duration::from_millis(20)).await;
    }

    // Queued: nothing reaches the agent yet.
    for text in ["first", "second", "dropped"] {
        let (status, body) = setup
            .post(
                &format!("/chats/{id}/messages"),
                json!({ "text": text, "delivery": "queue" }),
            )
            .await;
        assert_eq!(status, StatusCode::ACCEPTED, "{body}");
    }
    assert!(daemon.asked_for("chats.send").is_empty());
    assert!(daemon.asked_for("chats.interrupt").is_empty());

    // Taken back, by its ID from the stream's `queue` event.
    let mut response = setup
        .http
        .get(setup.url(&format!("/chats/{id}/stream")))
        .send()
        .await
        .unwrap();
    let deadline = tokio::time::Instant::now() + Duration::from_secs(5);
    let mut text = String::new();
    let queue = loop {
        if let Some(line) = text
            .lines()
            .find(|line| line.contains("\"type\":\"queue\""))
        {
            let data: Value =
                serde_json::from_str(line.trim_start_matches("data:").trim()).unwrap();
            break data["event"]["items"].clone();
        }
        let chunk = tokio::time::timeout_at(deadline, response.chunk())
            .await
            .expect("stream stalled");
        text.push_str(&String::from_utf8_lossy(&chunk.unwrap().unwrap()));
    };
    let texts: Vec<&str> = queue
        .as_array()
        .unwrap()
        .iter()
        .map(|item| item["text"].as_str().unwrap())
        .collect();
    assert_eq!(texts, ["first", "second", "dropped"]);
    let dropped = queue[2]["id"].as_str().unwrap();
    let response = setup
        .http
        .delete(setup.url(&format!("/chats/{id}/queue/{dropped}")))
        .send()
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::NO_CONTENT);
    let again = setup
        .http
        .delete(setup.url(&format!("/chats/{id}/queue/{dropped}")))
        .send()
        .await
        .unwrap();
    assert_eq!(again.status(), StatusCode::NOT_FOUND);

    // Interrupting: the turn is stopped, and the message goes first.
    let (status, _) = setup
        .post(
            &format!("/chats/{id}/messages"),
            json!({ "text": "stop, do this", "delivery": "interrupt" }),
        )
        .await;
    assert_eq!(status, StatusCode::ACCEPTED);
    assert_eq!(daemon.asked_for("chats.interrupt")[0]["turn"], "t1");
    assert!(daemon.asked_for("chats.send").is_empty());

    // Each turn's end sends the next one.
    daemon.send(
        2,
        &id,
        Some(2),
        json!({ "type": "turnEnd", "turn": { "id": "t1", "status": "interrupted", "items": [] } }),
    );
    assert_eq!(
        asked(daemon, "chats.send", 1).await[0]["text"],
        "stop, do this"
    );
    daemon.send(
        3,
        &id,
        Some(3),
        json!({ "type": "turnStart", "turnId": "t2" }),
    );
    daemon.send(
        4,
        &id,
        Some(4),
        json!({ "type": "turnEnd", "turn": { "id": "t2", "status": "completed", "items": [] } }),
    );
    assert_eq!(asked(daemon, "chats.send", 2).await[1]["text"], "first");
    daemon.send(
        5,
        &id,
        Some(5),
        json!({ "type": "turnStart", "turnId": "t3" }),
    );
    daemon.send(
        6,
        &id,
        Some(6),
        json!({ "type": "turnEnd", "turn": { "id": "t3", "status": "completed", "items": [] } }),
    );
    assert_eq!(asked(daemon, "chats.send", 3).await[2]["text"], "second");

    // Idle: a message goes at once, whatever it asks.
    daemon.send(
        7,
        &id,
        Some(7),
        json!({ "type": "turnStart", "turnId": "t4" }),
    );
    daemon.send(
        8,
        &id,
        Some(8),
        json!({ "type": "turnEnd", "turn": { "id": "t4", "status": "completed", "items": [] } }),
    );
    setup
        .until(&id, "the turn ends", |s| s["status"] == "idle")
        .await;
    let (status, _) = setup
        .post(
            &format!("/chats/{id}/messages"),
            json!({ "text": "now", "delivery": "queue" }),
        )
        .await;
    assert_eq!(status, StatusCode::ACCEPTED);
    assert_eq!(asked(daemon, "chats.send", 4).await[3]["text"], "now");
    assert_eq!(daemon.asked_for("chats.send").len(), 4);
}

#[tokio::test]
async fn a_queued_message_can_be_sent_now() {
    let setup = Setup::new().await;
    let id = setup.start().await;
    let daemon = &setup.daemon;
    daemon.send(
        1,
        &id,
        Some(1),
        json!({ "type": "turnStart", "turnId": "t1" }),
    );
    // Started chats work at once: wait for the turn's start to be kept.
    for _ in 0..100 {
        let events = setup.get(&format!("/chats/{id}/events")).await;
        if !events["items"].as_array().unwrap().is_empty() {
            break;
        }
        tokio::time::sleep(Duration::from_millis(20)).await;
    }
    for text in ["later", "urgent"] {
        let (status, _) = setup
            .post(
                &format!("/chats/{id}/messages"),
                json!({ "text": text, "delivery": "queue" }),
            )
            .await;
        assert_eq!(status, StatusCode::ACCEPTED);
    }
    let mut response = setup
        .http
        .get(setup.url(&format!("/chats/{id}/stream")))
        .send()
        .await
        .unwrap();
    let deadline = tokio::time::Instant::now() + Duration::from_secs(5);
    let mut text = String::new();
    let urgent = loop {
        if let Some(line) = text
            .lines()
            .find(|line| line.contains("\"type\":\"queue\""))
        {
            let data: Value =
                serde_json::from_str(line.trim_start_matches("data:").trim()).unwrap();
            break data["event"]["items"][1]["id"].as_str().unwrap().to_owned();
        }
        let chunk = tokio::time::timeout_at(deadline, response.chunk())
            .await
            .expect("stream stalled");
        text.push_str(&String::from_utf8_lossy(&chunk.unwrap().unwrap()));
    };

    let (status, _) = setup
        .post(&format!("/chats/{id}/queue/{urgent}/now"), json!({}))
        .await;
    assert_eq!(status, StatusCode::ACCEPTED);
    assert_eq!(daemon.asked_for("chats.interrupt")[0]["turn"], "t1");
    let (status, _) = setup
        .post(&format!("/chats/{id}/queue/{urgent}/now"), json!({}))
        .await;
    assert_eq!(
        status,
        StatusCode::ACCEPTED,
        "still waiting: it can be asked again"
    );

    daemon.send(
        2,
        &id,
        Some(2),
        json!({ "type": "turnEnd", "turn": { "id": "t1", "status": "interrupted", "items": [] } }),
    );
    assert_eq!(asked(daemon, "chats.send", 1).await[0]["text"], "urgent");
    let missing = uuid::Uuid::now_v7();
    let (status, _) = setup
        .post(&format!("/chats/{id}/queue/{missing}/now"), json!({}))
        .await;
    assert_eq!(status, StatusCode::NOT_FOUND);
}

/// Questions, plans and forms take their own answers, checked against what
/// they ask before the agent hears them; what the agent refuses stays open.
#[tokio::test]
async fn questions_plans_and_forms_are_answered_with_their_decisions() {
    let setup = Setup::with_capabilities(Some(ahab::daemon::dispatch::METHODS)).await;
    let id = setup.start().await;
    let daemon = &setup.daemon;
    daemon.send(
        1,
        &id,
        Some(1),
        json!({ "type": "turnStart", "turnId": "t1" }),
    );
    daemon.send(
        2,
        &id,
        Some(2),
        json!({ "type": "request", "request": {
        "id": "q1", "turnId": "t1", "native": {},
        "kind": { "type": "question", "toolCallId": "toolu_1", "questions": [{
            "id": "Which library?", "header": "Library", "question": "Which library?",
            "options": [{ "label": "chrono", "description": null, "preview": null },
                        { "label": "time", "description": null, "preview": null }],
            "multiSelect": false, "allowOther": true, "secret": false }] } } }),
    );
    daemon.send(3, &id, Some(3), json!({ "type": "request", "request": {
        "id": "p1", "turnId": "t1", "native": {},
        "kind": { "type": "planApproval", "plan": "# Plan", "path": null, "toolCallId": null,
            "options": [{ "id": "acceptEdits", "label": "Yes, and accept edits", "description": null, "kind": "allowOnce" }] } } }));
    daemon.send(4, &id, Some(4), json!({ "type": "request", "request": {
        "id": "refused", "turnId": "t1", "native": {},
        "kind": { "type": "permission", "name": "edit", "displayName": null, "description": null,
            "input": {}, "toolCallId": null,
            "options": [{ "id": "x", "label": "Allow", "description": null, "kind": "allowOnce" }] } } }));
    setup
        .until(&id, "three requests wait", |s| {
            s["openRequests"].as_array().is_some_and(|r| r.len() == 3)
        })
        .await;

    // Checked by the server: nothing reaches the agent.
    let (status, refused) = setup
        .post(
            &format!("/chats/{id}/requests/q1"),
            json!({ "decision": "allow" }),
        )
        .await;
    assert_eq!(status, StatusCode::CONFLICT);
    assert_eq!(refused["code"], "invalid_decision");
    let (status, refused) = setup
        .post(
            &format!("/chats/{id}/requests/q1"),
            json!({ "decision": "answer", "answers": [{ "questionId": "Which library?", "selected": ["moment"] }] }),
        )
        .await;
    assert_eq!(status, StatusCode::CONFLICT);
    assert_eq!(refused["code"], "invalid_decision");
    assert!(daemon.asked_for("chats.decide").is_empty());

    let (status, body) = setup
        .post(
            &format!("/chats/{id}/requests/q1"),
            json!({ "decision": "answer", "answers": [
                { "questionId": "Which library?", "selected": ["time"], "other": "pinned" }] }),
        )
        .await;
    assert_eq!(status, StatusCode::ACCEPTED, "{body}");
    let (status, _) = setup
        .post(
            &format!("/chats/{id}/requests/p1"),
            json!({ "decision": "select", "optionId": "acceptEdits" }),
        )
        .await;
    assert_eq!(status, StatusCode::ACCEPTED);
    let decided = daemon.asked_for("chats.decide");
    assert_eq!(
        decided[0]["decision"],
        json!({ "type": "answer", "answers": [
            { "questionId": "Which library?", "selected": ["time"], "other": "pinned" }] })
    );
    assert_eq!(decided[0]["request"], "q1");
    assert_eq!(
        decided[1]["decision"],
        json!({ "type": "select", "optionId": "acceptEdits" })
    );
    assert!(daemon.asked_for("chats.respond").is_empty());
    // The plan's option switched Claude Code's mode: the chat's follows.
    assert_eq!(
        setup.get(&format!("/chats/{id}")).await["mode"],
        "acceptEdits"
    );

    // Checked by the agent: its refusal is the same Problem.
    let (status, refused) = setup
        .post(
            &format!("/chats/{id}/requests/refused"),
            json!({ "decision": "select", "optionId": "x" }),
        )
        .await;
    assert_eq!(status, StatusCode::CONFLICT);
    assert_eq!(refused["code"], "invalid_decision");

    // Deny with a reason, and Deny and stop.
    let (status, _) = setup
        .post(
            &format!("/chats/{id}/requests/p1"),
            json!({ "decision": "deny", "message": "Keep it smaller" }),
        )
        .await;
    assert_eq!(status, StatusCode::ACCEPTED);
    let (status, _) = setup
        .post(
            &format!("/chats/{id}/requests/q1"),
            json!({ "decision": "cancel" }),
        )
        .await;
    assert_eq!(status, StatusCode::ACCEPTED);
    let decided = daemon.asked_for("chats.decide");
    assert_eq!(
        decided[3]["decision"],
        json!({ "type": "deny", "message": "Keep it smaller" })
    );
    assert_eq!(decided[4]["decision"], json!({ "type": "cancel" }));
}

/// A daemon from before `chats.decide` still answers permissions; what it
/// cannot answer says to update it.
#[tokio::test]
async fn an_old_daemon_answers_permissions_only() {
    let setup = Setup::new().await;
    let id = setup.start().await;
    let daemon = &setup.daemon;
    daemon.send(
        1,
        &id,
        Some(1),
        json!({ "type": "turnStart", "turnId": "t1" }),
    );
    daemon.send(
        2,
        &id,
        Some(2),
        json!({ "type": "request", "request": {
        "id": "q1", "turnId": "t1", "native": {},
        "kind": { "type": "question", "toolCallId": null, "questions": [{
            "id": "q", "header": null, "question": "Name?", "options": [],
            "multiSelect": false, "allowOther": true, "secret": false }] } } }),
    );
    setup
        .until(&id, "the question waits", |s| {
            s["openRequests"].as_array().is_some_and(|r| r.len() == 1)
        })
        .await;
    let (status, refused) = setup
        .post(
            &format!("/chats/{id}/requests/q1"),
            json!({ "decision": "answer", "answers": [{ "questionId": "q", "other": "Ann" }] }),
        )
        .await;
    assert_eq!(status, StatusCode::CONFLICT);
    assert_eq!(refused["code"], "machine_outdated");
    let (status, _) = setup
        .post(
            &format!("/chats/{id}/requests/q1"),
            json!({ "decision": "deny", "message": "Not now" }),
        )
        .await;
    assert_eq!(status, StatusCode::ACCEPTED);
    assert_eq!(daemon.asked_for("chats.respond")[0]["decision"], "deny");
}

#[tokio::test]
async fn a_chat_credential_only_changes_its_projects_tasks_and_expires_on_close() {
    let setup = Setup::new().await;
    let chat = setup.start().await;
    let launch = setup.daemon.asked_for("chats.start").pop().unwrap();
    let token = launch["taskToken"].as_str().unwrap();
    let client = reqwest::Client::new();
    let list = setup.url(&format!("/projects/{}/tasks", setup.project));
    let created = client
        .post(&list)
        .bearer_auth(token)
        .json(&json!({"title":"From the chat"}))
        .send()
        .await
        .unwrap();
    assert_eq!(created.status(), StatusCode::CREATED);
    let task: Value = created.json().await.unwrap();
    assert_eq!(
        task["createdBy"],
        json!({"kind":"session","id":launch["session"]})
    );
    let other = setup.server.stored_project("other").await;
    let (_, foreign_task) = setup
        .post(
            &format!("/projects/{other}/tasks"),
            json!({"title":"Separate project"}),
        )
        .await;
    for path in [
        "/features".to_owned(),
        format!("/projects/{other}/tasks"),
        format!("/tasks/{}", foreign_task["id"].as_str().unwrap()),
    ] {
        assert_eq!(
            client
                .get(setup.url(&path))
                .bearer_auth(token)
                .send()
                .await
                .unwrap()
                .status(),
            StatusCode::FORBIDDEN
        );
    }
    let status = setup
        .post(&format!("/chats/{chat}/close"), json!({}))
        .await
        .0;
    assert_eq!(status, StatusCode::OK);
    let status_of = |bearer: String| {
        let request = client.get(&list).bearer_auth(bearer);
        async move { request.send().await.unwrap().status() }
    };
    assert_eq!(status_of(token.to_owned()).await, StatusCode::FORBIDDEN);
    let status = setup
        .post(
            &format!("/chats/{chat}/messages"),
            json!({"text":"Continue"}),
        )
        .await
        .0;
    assert_eq!(status, StatusCode::ACCEPTED);
    let resumed = setup.daemon.asked_for("chats.resume").pop().unwrap();
    assert_eq!(
        status_of(resumed["taskToken"].as_str().unwrap().to_owned()).await,
        StatusCode::OK
    );
    assert_eq!(status_of(token.to_owned()).await, StatusCode::FORBIDDEN);
}

#[tokio::test]
async fn starting_from_a_task_links_the_session_and_honours_the_status_setting() {
    let setup = Setup::new().await;
    for (enabled, expected) in [(true, "inProgress"), (false, "todo")] {
        let (status, settings) = setup
            .server
            .patch("/settings/tasks", json!({"startInProgress":enabled}))
            .await;
        assert_eq!(status, StatusCode::OK, "{settings}");
        let (status, task) = setup
            .post(
                "/projects/app/tasks",
                json!({"title":"Check the join","onBoard":false}),
            )
            .await;
        assert_eq!(status, StatusCode::CREATED, "{task}");
        let id = task["id"].as_str().unwrap();
        let (status, session) = setup
            .post(
                "/projects/app/sessions",
                json!({"taskId":id,"chat":{"agent":"claude-code","message":"Check the join"}}),
            )
            .await;
        assert_eq!(status, StatusCode::CREATED, "{session}");
        let links = setup.get("/projects/app/task-sessions").await;
        assert!(
            links
                .as_array()
                .unwrap()
                .iter()
                .any(|link| link["sessionId"] == session["id"] && link["taskId"] == id)
        );
        let current = setup.get(&format!("/tasks/{id}")).await;
        assert_eq!(current["status"], expected);
        assert_eq!(current["onBoard"], false);
        let history = setup.get(&format!("/tasks/{id}/history")).await;
        assert!(
            history
                .as_array()
                .unwrap()
                .iter()
                .any(|event| event["kind"] == "linked" && event["actor"]["id"] == session["id"])
        );
    }
}

#[tokio::test]
async fn refining_a_task_links_the_session_as_refine_and_leaves_its_status() {
    let setup = Setup::new().await;
    let (status, settings) = setup
        .server
        .patch("/settings/tasks", json!({"startInProgress":true}))
        .await;
    assert_eq!(status, StatusCode::OK, "{settings}");
    let (_, task) = setup
        .post("/projects/app/tasks", json!({"title":"Shape the export"}))
        .await;
    let id = task["id"].as_str().unwrap();
    let (status, session) = setup
        .post(
            "/projects/app/sessions",
            json!({"taskId":id,"taskPurpose":"refine","chat":{"agent":"claude-code","message":"Help"}}),
        )
        .await;
    assert_eq!(status, StatusCode::CREATED, "{session}");
    let links = setup.get("/projects/app/task-sessions").await;
    let link = links
        .as_array()
        .unwrap()
        .iter()
        .find(|link| link["sessionId"] == session["id"])
        .unwrap();
    assert_eq!(link["purpose"], "refine");
    assert_eq!(setup.get(&format!("/tasks/{id}")).await["status"], "todo");
}

#[tokio::test]
async fn starting_a_session_from_a_task_records_it_as_the_origin() {
    let setup = Setup::new().await;
    let (_, task) = setup
        .post("/projects/app/tasks", json!({"title":"Parent"}))
        .await;
    let (_, other) = setup
        .post("/projects/app/tasks", json!({"title":"Linked later"}))
        .await;
    let (status, session) = setup
        .post(
            "/projects/app/sessions",
            json!({"taskId":task["id"],"chat":{"agent":"claude-code","message":"Go"}}),
        )
        .await;
    assert_eq!(status, StatusCode::CREATED, "{session}");
    let session = session["id"].as_str().unwrap();
    let (status, body) = setup
        .server
        .call(
            reqwest::Method::PUT,
            &format!(
                "/tasks/{}/sessions/{session}",
                other["id"].as_str().unwrap()
            ),
            None,
        )
        .await;
    assert_eq!(status, StatusCode::NO_CONTENT, "{body}");
    let links = setup.get("/projects/app/task-sessions").await;
    let link = |id: &Value| {
        links
            .as_array()
            .unwrap()
            .iter()
            .find(|link| link["sessionId"] == session && link["taskId"] == *id)
            .unwrap()
            .clone()
    };
    let origin = link(&task["id"]);
    assert_eq!(origin["origin"], true);
    assert!(origin["linkedAt"].is_string(), "{origin}");
    let later = link(&other["id"]);
    assert!(later.get("origin").is_none(), "{later}");
    assert!(later["linkedAt"].is_string(), "{later}");
}

#[tokio::test]
async fn chat_cli_assigns_an_existing_type_without_managing_definitions() {
    let setup = Setup::new().await;
    setup.start().await;
    let launch = setup.daemon.asked_for("chats.start").pop().unwrap();
    let token = launch["taskToken"].as_str().unwrap();
    let (_, task) = setup
        .post("/projects/app/tasks", json!({"title":"Filed"}))
        .await;
    let catalog = setup.get("/task-label-catalog").await;
    let group = &catalog["typeGroupId"];
    let (_, bug) = setup
        .post("/task-labels", json!({"name":"Bug","groupId":group}))
        .await;
    let (_, feature) = setup
        .post("/task-labels", json!({"name":"Feature","groupId":group}))
        .await;
    let cli = |args: &[&str]| {
        let mut command = tokio::process::Command::new(env!("CARGO_BIN_EXE_ahab"));
        command
            .env("AHAB_TOKEN", token)
            .env("AHAB_PROJECT", &setup.project)
            .args(["--server", &setup.server.url, "--json", "tasks"])
            .args(args);
        async move { command.output().await.unwrap() }
    };
    let list = cli(&["labels"]).await;
    assert!(
        list.status.success(),
        "{}",
        String::from_utf8_lossy(&list.stderr)
    );
    for (name, rev) in [("bug", "1"), ("Feature", "2")] {
        let result = cli(&["labels", "add", "1", name, "--revision", rev]).await;
        assert!(
            result.status.success(),
            "{}",
            String::from_utf8_lossy(&result.stderr)
        );
    }
    let stale = cli(&["labels", "add", "1", "Bug", "--revision", "1"]).await;
    assert!(!stale.status.success());
    // The session's own links, listed, made and taken back.
    let session = launch["session"].as_str().unwrap();
    let listed = |output: std::process::Output| {
        assert!(
            output.status.success(),
            "{}",
            String::from_utf8_lossy(&output.stderr)
        );
        let answer: Value = serde_json::from_slice(&output.stdout).unwrap();
        answer["items"]
            .as_array()
            .unwrap()
            .iter()
            .map(|link| link["sessionId"].as_str().unwrap().to_owned())
            .collect::<Vec<_>>()
    };
    let linked = cli(&["sessions", "link", "1", "--session", session]).await;
    assert!(
        linked.status.success(),
        "{}",
        String::from_utf8_lossy(&linked.stderr)
    );
    assert_eq!(listed(cli(&["sessions", "list", "1"]).await), [session]);
    let unlinked = cli(&["sessions", "unlink", "#1", "--session", session]).await;
    assert!(
        unlinked.status.success(),
        "{}",
        String::from_utf8_lossy(&unlinked.stderr)
    );
    assert!(listed(cli(&["sessions", "list", "1"]).await).is_empty());
    // The flat commands are gone.
    assert!(!cli(&["label", "1", "Bug"]).await.status.success());
    assert_eq!(
        setup.get("/projects/app/task-organization").await["assignments"][0]["labelIds"],
        json!([feature])
    );
    let history = setup
        .get(&format!("/tasks/{}/history", task["id"].as_str().unwrap()))
        .await;
    assert_eq!(
        history[0]["actor"],
        json!({"kind":"session","id":launch["session"]})
    );
    let other = setup.server.stored_project("other").await;
    let (_, foreign) = setup
        .post(
            &format!("/projects/{other}/tasks"),
            json!({"title":"Separate"}),
        )
        .await;
    let denied = reqwest::Client::new()
        .put(setup.url(&format!(
            "/tasks/{}/labels/{}",
            foreign["id"].as_str().unwrap(),
            bug.as_str().unwrap()
        )))
        .bearer_auth(token)
        .json(&json!({"selected":true}))
        .send()
        .await
        .unwrap();
    assert_eq!(denied.status(), StatusCode::FORBIDDEN);
    let denied = reqwest::Client::new()
        .post(setup.url("/task-labels"))
        .bearer_auth(token)
        .json(&json!({"name":"Arbitrary"}))
        .send()
        .await
        .unwrap();
    assert_eq!(denied.status(), StatusCode::FORBIDDEN);
    // Another project's session links, and unlinking another session.
    let denied = reqwest::Client::new()
        .get(setup.url(&format!("/projects/{other}/task-sessions")))
        .bearer_auth(token)
        .send()
        .await
        .unwrap();
    assert_eq!(denied.status(), StatusCode::FORBIDDEN);
    let denied = reqwest::Client::new()
        .delete(setup.url(&format!(
            "/tasks/{}/sessions/{}",
            task["id"].as_str().unwrap(),
            uuid::Uuid::now_v7()
        )))
        .bearer_auth(token)
        .send()
        .await
        .unwrap();
    assert_eq!(denied.status(), StatusCode::FORBIDDEN);
}

#[tokio::test]
async fn chat_cli_links_branches_and_commits_read_from_git() {
    let setup = Setup::new().await;
    setup.start().await;
    let launch = setup.daemon.asked_for("chats.start").pop().unwrap();
    let token = launch["taskToken"].as_str().unwrap();
    let (_, top) = setup
        .post("/projects/app/tasks", json!({"title":"Feature"}))
        .await;
    setup
        .post(
            "/projects/app/tasks",
            json!({"title":"Part","parentId":top["id"]}),
        )
        .await;
    // A checkout with two commits on its branch.
    let folder = tempfile::tempdir().unwrap();
    let git = |args: &[&str]| {
        let output = std::process::Command::new("git")
            .arg("-C")
            .arg(folder.path())
            .args(["-c", "user.name=Test", "-c", "user.email=test@example.com"])
            .args(args)
            .output()
            .unwrap();
        assert!(
            output.status.success(),
            "{}",
            String::from_utf8_lossy(&output.stderr)
        );
        String::from_utf8_lossy(&output.stdout).trim().to_owned()
    };
    git(&["init", "-q", "-b", "feature/part"]);
    git(&["commit", "-q", "--allow-empty", "-m", "Start"]);
    let base = git(&["rev-parse", "HEAD"]);
    git(&["commit", "-q", "--allow-empty", "-m", "Do the part"]);
    git(&[
        "commit",
        "-q",
        "--allow-empty",
        "-m",
        "Finish the part\n\nDetails",
    ]);
    let cli = |args: &[&str]| {
        let mut command = tokio::process::Command::new(env!("CARGO_BIN_EXE_ahab"));
        command
            .current_dir(folder.path())
            .env("AHAB_TOKEN", token)
            .env("AHAB_PROJECT", &setup.project)
            .args(["--server", &setup.server.url, "--json", "tasks"])
            .args(args);
        async move {
            let output = command.output().await.unwrap();
            assert!(
                output.status.success(),
                "{}",
                String::from_utf8_lossy(&output.stderr)
            );
            serde_json::from_slice::<Value>(&output.stdout).unwrap()
        }
    };
    // The branch checked out here, on the project's own folder.
    cli(&["branches", "link", "2", "--checkout", "."]).await;
    let listed = cli(&["branches", "list", "1"]).await;
    assert_eq!(listed["items"][0]["branch"], "feature/part");
    assert_eq!(listed["items"][0]["number"], 2);

    // The sub-task's share of the branch: a range, oldest first.
    let range = format!("{base}..HEAD");
    let linked = cli(&["commits", "link", "2", &range, "--checkout", "."]).await;
    assert_eq!(linked["linked"].as_array().unwrap().len(), 2);
    let listed = cli(&["commits", "list", "1"]).await;
    assert_eq!(listed["items"][0]["summary"], "Do the part");
    assert_eq!(listed["items"][1]["summary"], "Finish the part");
    assert_eq!(listed["items"][1]["linkedBy"]["kind"], "session");

    // Rewritten: what no branch holds any more goes as the new ones come.
    git(&["reset", "-q", "--hard", &base]);
    git(&["commit", "-q", "--allow-empty", "-m", "Do the part again"]);
    git(&["reflog", "expire", "--expire=now", "--all"]);
    git(&["gc", "-q", "--prune=now"]);
    let linked = cli(&["commits", "link", "2", "--checkout", "."]).await;
    assert_eq!(linked["pruned"].as_array().unwrap().len(), 2);
    let listed = cli(&["commits", "list", "2"]).await;
    let items = listed["items"].as_array().unwrap();
    assert_eq!(items.len(), 1);
    assert_eq!(items[0]["summary"], "Do the part again");
    let sha = items[0]["sha"].as_str().unwrap();
    cli(&["commits", "unlink", "2", &sha[..8]]).await;
    assert!(
        cli(&["commits", "list", "2"]).await["items"]
            .as_array()
            .unwrap()
            .is_empty()
    );
    // A review of the sub-task's branch, started and linked; its comments read back.
    git(&["branch", "main", &base]);
    let started = cli(&["reviews", "start", "2", "--base", "main", "--checkout", "."]).await;
    let review = started["review"]["id"].as_str().unwrap().to_owned();
    assert_eq!(started["review"]["head"], "feature/part");
    // Where the branch leaves main is kept: the review outlives a merge.
    assert_eq!(started["review"]["fork"], base.as_str());
    setup
        .post(
            &format!("/reviews/{review}/comments"),
            json!({"path":"a.rs","side":"new","startLine":1,"endLine":1,"diff":"+x","body":"Why?"}),
        )
        .await;
    let listed = cli(&["reviews", "list", "1"]).await;
    assert_eq!(listed["items"][0]["reviewId"], review.as_str());
    assert_eq!(listed["items"][0]["number"], 2);
    let shown = cli(&["reviews", "show", &review]).await;
    assert_eq!(shown["comments"][0]["body"], "Why?");
    cli(&["reviews", "unlink", "2", &review]).await;
    cli(&["branches", "unlink", "2", "--checkout", "."]).await;
    assert!(
        cli(&["branches", "list", "2"]).await["items"]
            .as_array()
            .unwrap()
            .is_empty()
    );
}

#[tokio::test]
async fn chat_cli_starts_one_review_across_the_repositories_a_task_touched() {
    let setup = Setup::new().await;
    let chat = setup.start().await;
    let launch = setup.daemon.asked_for("chats.start").pop().unwrap();
    let token = launch["taskToken"].as_str().unwrap();
    setup
        .post("/projects/app/tasks", json!({"title":"Across"}))
        .await;
    // The project's folder holds two repositories, each with the work on a branch.
    let root = tempfile::tempdir().unwrap();
    sqlx::query("UPDATE projects SET path=$1 WHERE id=$2")
        .bind(root.path().display().to_string())
        .bind(&setup.project)
        .execute(&setup.server.db())
        .await
        .unwrap();
    for (repository, branch) in [
        ("services/api", "feature/across"),
        ("web", "feature/across-web"),
    ] {
        let folder = root.path().join(repository);
        std::fs::create_dir_all(&folder).unwrap();
        let git = |args: &[&str]| {
            let output = std::process::Command::new("git")
                .arg("-C")
                .arg(&folder)
                .args(["-c", "user.name=Test", "-c", "user.email=test@example.com"])
                .args(args)
                .output()
                .unwrap();
            assert!(
                output.status.success(),
                "{}",
                String::from_utf8_lossy(&output.stderr)
            );
        };
        git(&["init", "-q", "-b", "main"]);
        git(&["commit", "-q", "--allow-empty", "-m", "Start"]);
        git(&["checkout", "-q", "-b", branch]);
        git(&["commit", "-q", "--allow-empty", "-m", "The work"]);
    }
    let cli = |folder: std::path::PathBuf, args: &[&str]| {
        let mut command = tokio::process::Command::new(env!("CARGO_BIN_EXE_ahab"));
        command
            .current_dir(folder)
            .env("AHAB_TOKEN", token)
            .env("AHAB_PROJECT", &setup.project)
            .args(["--server", &setup.server.url, "--json"])
            .args(args);
        async move { command.output().await.unwrap() }
    };
    let json = |output: std::process::Output| {
        assert!(
            output.status.success(),
            "{}",
            String::from_utf8_lossy(&output.stderr)
        );
        serde_json::from_slice::<Value>(&output.stdout).unwrap()
    };
    let web = root.path().join("web");
    // Nothing linked yet: said so.
    let refused = cli(web.clone(), &["tasks", "reviews", "start", "1", "--linked"]).await;
    assert!(!refused.status.success());
    assert!(
        String::from_utf8_lossy(&refused.stderr).contains("branches link"),
        "{}",
        String::from_utf8_lossy(&refused.stderr)
    );
    // Each repository's branch linked where it is checked out.
    json(
        cli(
            root.path().join("services/api"),
            &["tasks", "branches", "link", "1"],
        )
        .await,
    );
    json(cli(web.clone(), &["tasks", "branches", "link", "1"]).await);

    // Run in web: one review, web's first, the API's taken in as its part.
    let started = json(cli(web.clone(), &["tasks", "reviews", "start", "1", "--linked"]).await);
    let review = &started["review"];
    assert_eq!(review["repository"], "web");
    assert_eq!(review["head"], "feature/across-web");
    assert!(review["fork"].is_string(), "{review}");
    let parts = review["parts"].as_array().unwrap();
    assert_eq!(parts.len(), 1);
    let part = setup
        .get(&format!("/reviews/{}", parts[0].as_str().unwrap()))
        .await;
    assert_eq!(part["repository"], "services/api");
    assert_eq!(part["head"], "feature/across");
    assert_eq!(part["base"], "main");
    let listed = json(cli(web.clone(), &["tasks", "reviews", "list", "1"]).await);
    assert_eq!(listed["items"].as_array().unwrap().len(), 1);

    // Another repository taken in by hand, on the branch checked out there.
    let docs = root.path().join("docs");
    std::fs::create_dir_all(&docs).unwrap();
    for args in [
        vec!["init", "-q", "-b", "main"],
        vec![
            "-c",
            "user.name=T",
            "-c",
            "user.email=t@e.st",
            "commit",
            "-q",
            "--allow-empty",
            "-m",
            "Start",
        ],
        vec!["checkout", "-q", "-b", "docs/across"],
    ] {
        let output = std::process::Command::new("git")
            .arg("-C")
            .arg(&docs)
            .args(&args)
            .output()
            .unwrap();
        assert!(output.status.success());
    }
    let id = review["id"].as_str().unwrap();
    let added = json(cli(web, &["reviews", "add", id, "--checkout", "docs"]).await);
    assert_eq!(added["parts"].as_array().unwrap().len(), 2);

    // The session behind it: it worked on the task, and linked both branches.
    let session = setup.get(&format!("/chats/{chat}")).await["sessionId"].clone();
    for asked in [id.to_owned(), parts[0].as_str().unwrap().to_owned()] {
        let behind = setup.get(&format!("/reviews/{asked}/contributors")).await;
        let items = behind["items"].as_array().unwrap();
        assert_eq!(items.len(), 1, "{behind}");
        assert_eq!(items[0]["sessionId"], session);
        assert_eq!(items[0]["tasks"][0]["number"], 1);
        assert_eq!(items[0]["tasks"][0]["title"], "Across");
        let branches: Vec<&str> = items[0]["branches"]
            .as_array()
            .unwrap()
            .iter()
            .map(|branch| branch["branch"].as_str().unwrap())
            .collect();
        assert_eq!(branches, ["feature/across", "feature/across-web"]);
    }
}

#[tokio::test]
async fn chat_cli_attaches_files_and_saves_them_back() {
    let setup = Setup::new().await;
    setup.start().await;
    let launch = setup.daemon.asked_for("chats.start").pop().unwrap();
    let token = launch["taskToken"].as_str().unwrap();
    setup
        .post("/projects/app/tasks", json!({"title":"Screens"}))
        .await;
    let folder = tempfile::tempdir().unwrap();
    std::fs::write(folder.path().join("shot.png"), b"\x89PNG fake").unwrap();
    let cli = |args: &[&str]| {
        let mut command = tokio::process::Command::new(env!("CARGO_BIN_EXE_ahab"));
        command
            .current_dir(folder.path())
            .env("AHAB_TOKEN", token)
            .env("AHAB_PROJECT", &setup.project)
            .args(["--server", &setup.server.url, "--json", "tasks"])
            .args(args);
        async move {
            let output = command.output().await.unwrap();
            assert!(
                output.status.success(),
                "{}",
                String::from_utf8_lossy(&output.stderr)
            );
            serde_json::from_slice::<Value>(&output.stdout).unwrap()
        }
    };
    let added = cli(&["attachments", "add", "1", "shot.png"]).await;
    let attachment = &added["added"][0];
    assert_eq!(attachment["name"], "shot.png");
    assert_eq!(attachment["addedBy"]["kind"], "session");
    let markdown = attachment["markdown"].as_str().unwrap();
    assert!(
        markdown.starts_with("![shot.png](/api/v1/tasks/"),
        "{markdown}"
    );
    let listed = cli(&["attachments", "list", "1"]).await;
    assert_eq!(listed["items"].as_array().unwrap().len(), 1);
    // Saved back by the address the description links.
    let url = attachment["url"].as_str().unwrap();
    let saved = cli(&["attachments", "get", "1", url, "--output", "copy.png"]).await;
    assert!(saved["saved"].as_str().unwrap().ends_with("copy.png"));
    assert_eq!(
        std::fs::read(folder.path().join("copy.png")).unwrap(),
        b"\x89PNG fake"
    );
}

#[tokio::test]
async fn an_agent_summarises_a_review_and_answers_its_questions() {
    let setup = Setup::new().await;
    let chat = setup.start().await;
    let launch = setup.daemon.asked_for("chats.start").pop().unwrap();
    let token = launch["taskToken"].as_str().unwrap();
    let session = setup.get(&format!("/chats/{chat}")).await["sessionId"]
        .as_str()
        .unwrap()
        .to_owned();
    let (_, review) = setup
        .post(
            "/projects/app/reviews",
            json!({"name":"feature/x","base":"main","head":"feature/x","mode":"pullRequest"}),
        )
        .await;
    let review = review["id"].as_str().unwrap().to_owned();
    // The chat about it, noted on the review.
    let (status, noted) = setup
        .server
        .patch(
            &format!("/reviews/{review}"),
            json!({"chat":{"sessionId":session,"chatId":chat}}),
        )
        .await;
    assert_eq!(status, StatusCode::OK, "{noted}");
    assert_eq!(noted["chat"]["chatId"], chat.as_str());
    let (_, question) = setup
        .post(
            &format!("/reviews/{review}/comments"),
            json!({"path":"","side":"new","startLine":0,"endLine":0,"diff":"",
                   "body":"Why a new table?","kind":"question"}),
        )
        .await;
    let question = question["id"].as_str().unwrap().to_owned();
    // Across two repositories: the other one's comments are the agent's to read too.
    let (_, joined) = setup
        .post(
            &format!("/reviews/{review}/parts"),
            json!({"repository":"api","name":"feature/x","base":"main",
                   "head":"feature/x","mode":"pullRequest"}),
        )
        .await;
    let part = joined["parts"][0].as_str().unwrap().to_owned();
    setup
        .post(
            &format!("/reviews/{part}/comments"),
            json!({"path":"src/lib.rs","side":"new","startLine":2,"endLine":2,
                   "diff":"+pub mod table;","body":"Is this public on purpose?",
                   "kind":"question"}),
        )
        .await;

    let cli = |args: &[&str]| {
        let mut command = tokio::process::Command::new(env!("CARGO_BIN_EXE_ahab"));
        command
            .env("AHAB_TOKEN", token)
            .env("AHAB_PROJECT", &setup.project)
            .args(["--server", &setup.server.url, "--json", "reviews"])
            .args(args);
        async move {
            let output = command.output().await.unwrap();
            assert!(
                output.status.success(),
                "{}",
                String::from_utf8_lossy(&output.stderr)
            );
            serde_json::from_slice::<Value>(&output.stdout).unwrap()
        }
    };
    let written = cli(&["summary", &review, "--body", "# Overview\n\nAdds a table."]).await;
    assert_eq!(written["summary"]["body"], "# Overview\n\nAdds a table.");
    let reply = cli(&["reply", &question, "--body", "Older releases keep reading."]).await;
    assert_eq!(reply["author"], "agent");
    assert_eq!(reply["sessionId"], session.as_str());
    let shown = cli(&["get", &review]).await;
    assert_eq!(
        shown["review"]["summary"]["body"],
        "# Overview\n\nAdds a table."
    );
    assert_eq!(shown["comments"][0]["replies"][0]["author"], "agent");
    assert_eq!(shown["parts"][0]["review"]["repository"], "api");
    assert_eq!(
        shown["parts"][0]["comments"][0]["body"],
        "Is this public on purpose?"
    );
    let listed = cli(&["list"]).await;
    assert_eq!(listed["items"][0]["id"], review.as_str());
    // Answered by the agent: no question left open.
    assert_eq!(listed["items"][0]["questions"], 0);

    // Another project's review stays out of reach.
    setup.server.stored_project("other").await;
    let (_, foreign) = setup
        .post(
            "/projects/other/reviews",
            json!({"name":"x","base":"main","mode":"direct"}),
        )
        .await;
    let denied = setup
        .http
        .patch(setup.url(&format!("/reviews/{}", foreign["id"].as_str().unwrap())))
        .bearer_auth(token)
        .json(&json!({"summary":"Mine now"}))
        .send()
        .await
        .unwrap();
    assert_eq!(denied.status(), StatusCode::FORBIDDEN);
}

#[tokio::test]
async fn an_agent_reviews_the_changes_on_their_lines_and_files() {
    let setup = Setup::new().await;
    let chat = setup.start().await;
    let launch = setup.daemon.asked_for("chats.start").pop().unwrap();
    let token = launch["taskToken"].as_str().unwrap();
    let session = setup.get(&format!("/chats/{chat}")).await["sessionId"]
        .as_str()
        .unwrap()
        .to_owned();
    // The project's folder is a checkout, the work on a branch.
    let root = tempfile::tempdir().unwrap();
    sqlx::query("UPDATE projects SET path=$1 WHERE id=$2")
        .bind(root.path().display().to_string())
        .bind(&setup.project)
        .execute(&setup.server.db())
        .await
        .unwrap();
    let git = |args: &[&str]| {
        let output = std::process::Command::new("git")
            .arg("-C")
            .arg(root.path())
            .args(["-c", "user.name=Test", "-c", "user.email=test@example.com"])
            .args(args)
            .output()
            .unwrap();
        assert!(
            output.status.success(),
            "{}",
            String::from_utf8_lossy(&output.stderr)
        );
    };
    git(&["init", "-q", "-b", "main"]);
    std::fs::write(root.path().join("a.rs"), "one\ntwo\nthree\nfour\nfive\n").unwrap();
    git(&["add", "a.rs"]);
    git(&["commit", "-q", "-m", "Start"]);
    git(&["checkout", "-q", "-b", "feature/x"]);
    std::fs::write(
        root.path().join("a.rs"),
        "one\ntwo\nTHREE\nfour\nfive\nsix\n",
    )
    .unwrap();
    git(&["commit", "-q", "-am", "The work"]);
    let (_, review) = setup
        .post(
            "/projects/app/reviews",
            json!({"name":"feature/x","base":"main","head":"feature/x","mode":"pullRequest"}),
        )
        .await;
    let review = review["id"].as_str().unwrap().to_owned();
    let cli = |args: &[&str]| {
        let mut command = tokio::process::Command::new(env!("CARGO_BIN_EXE_ahab"));
        command
            .env("AHAB_TOKEN", token)
            .env("AHAB_PROJECT", &setup.project)
            .args(["--server", &setup.server.url, "--json", "reviews"])
            .args(args);
        async move {
            let output = command.output().await.unwrap();
            assert!(
                output.status.success(),
                "{}",
                String::from_utf8_lossy(&output.stderr)
            );
            serde_json::from_slice::<Value>(&output.stdout).unwrap()
        }
    };

    // On lines: their diff read from Git, as the review shows them.
    let lines = cli(&[
        "comment",
        &review,
        "--path",
        "a.rs",
        "--lines",
        "3-4",
        "--body",
        "Why shout?",
    ])
    .await;
    assert_eq!(lines["author"], "agent");
    assert_eq!(lines["sessionId"], session.as_str());
    assert_eq!(
        (lines["startLine"].as_i64(), lines["endLine"].as_i64()),
        (Some(3), Some(4))
    );
    assert_eq!(lines["diff"], "-three\n+THREE\n four");
    assert_eq!(lines["kind"], "review");
    assert!(lines["headCommit"].is_string(), "{lines}");
    // Removed lines, by the base's numbers.
    let old = cli(&[
        "comment", &review, "--path", "a.rs", "--lines", "3", "--old", "--body", "Kept?",
    ])
    .await;
    assert_eq!(
        (old["side"].as_str(), old["diff"].as_str()),
        (Some("old"), Some("-three"))
    );
    // A file as a whole, and a question.
    let file = cli(&[
        "comment",
        &review,
        "--path",
        "a.rs",
        "--question",
        "--body",
        "Tested?",
    ])
    .await;
    assert_eq!(
        (file["startLine"].as_i64(), file["diff"].as_str()),
        (Some(0), Some(""))
    );
    assert_eq!(file["kind"], "question");
    // The person's own stay theirs.
    let (_, mine) = setup
        .post(
            &format!("/reviews/{review}/comments"),
            json!({"path":"a.rs","side":"new","startLine":6,"endLine":6,"diff":"+six","body":"Ok"}),
        )
        .await;
    assert_eq!(mine["author"], "person");
    assert!(mine["sessionId"].is_null());
    let shown = cli(&["get", &review]).await;
    assert_eq!(shown["comments"].as_array().unwrap().len(), 4);
}

#[tokio::test]
async fn an_agent_fixes_a_review_started_on_the_wrong_base() {
    let setup = Setup::new().await;
    setup.start().await;
    let launch = setup.daemon.asked_for("chats.start").pop().unwrap();
    let token = launch["taskToken"].as_str().unwrap();
    setup
        .post("/projects/app/tasks", json!({"title":"Fix"}))
        .await;
    let root = tempfile::tempdir().unwrap();
    sqlx::query("UPDATE projects SET path=$1 WHERE id=$2")
        .bind(root.path().display().to_string())
        .bind(&setup.project)
        .execute(&setup.server.db())
        .await
        .unwrap();
    // Two repositories whose work left `develop`, itself well ahead of `master`.
    for repository in ["client", "api"] {
        let folder = root.path().join(repository);
        std::fs::create_dir_all(&folder).unwrap();
        let git = |args: &[&str]| {
            let output = std::process::Command::new("git")
                .arg("-C")
                .arg(&folder)
                .args(["-c", "user.name=Test", "-c", "user.email=test@example.com"])
                .args(args)
                .output()
                .unwrap();
            assert!(
                output.status.success(),
                "{}",
                String::from_utf8_lossy(&output.stderr)
            );
        };
        git(&["init", "-q", "-b", "master"]);
        git(&["commit", "-q", "--allow-empty", "-m", "Start"]);
        git(&["checkout", "-q", "-b", "develop"]);
        for n in 0..3 {
            git(&[
                "commit",
                "-q",
                "--allow-empty",
                "-m",
                &format!("Develop {n}"),
            ]);
        }
        git(&["checkout", "-q", "-b", "feature/fix"]);
        git(&["commit", "-q", "--allow-empty", "-m", "The work"]);
    }
    let cli = |folder: std::path::PathBuf, args: &[&str]| {
        let mut command = tokio::process::Command::new(env!("CARGO_BIN_EXE_ahab"));
        command
            .current_dir(folder)
            .env("AHAB_TOKEN", token)
            .env("AHAB_PROJECT", &setup.project)
            .args(["--server", &setup.server.url, "--json"])
            .args(args);
        async move { command.output().await.unwrap() }
    };
    let json = |output: std::process::Output| {
        assert!(
            output.status.success(),
            "{}",
            String::from_utf8_lossy(&output.stderr)
        );
        serde_json::from_slice::<Value>(&output.stdout).unwrap()
    };
    let client = root.path().join("client");
    let api = root.path().join("api");
    json(cli(client.clone(), &["tasks", "branches", "link", "1"]).await);
    json(cli(api.clone(), &["tasks", "branches", "link", "1"]).await);

    // Started without a base: each repository's is the branch its work left.
    let started = json(
        cli(
            client.clone(),
            &["tasks", "reviews", "start", "1", "--linked"],
        )
        .await,
    );
    let review = started["review"]["id"].as_str().unwrap().to_owned();
    assert_eq!(started["review"]["base"], "develop");
    let part = started["review"]["parts"][0].as_str().unwrap().to_owned();
    assert_eq!(
        setup.get(&format!("/reviews/{part}")).await["base"],
        "develop"
    );

    // One on the wrong base, as an older Ahab started it: compared with master.
    let (_, wrong) = setup
        .post(
            "/projects/app/reviews",
            json!({"repository":"client","name":"feature/fix","base":"master",
                   "head":"feature/fix","mode":"pullRequest"}),
        )
        .await;
    let wrong = wrong["id"].as_str().unwrap().to_owned();
    // Moved to develop: refused while the other review compares that.
    let refused = cli(client.clone(), &["reviews", "base", &wrong, "develop"]).await;
    assert!(!refused.status.success());
    assert!(
        String::from_utf8_lossy(&refused.stderr).contains("compares that already"),
        "{}",
        String::from_utf8_lossy(&refused.stderr)
    );
    // The other one goes (no comment of the person's in it); then it moves.
    json(cli(client.clone(), &["reviews", "remove", &review]).await);
    assert_eq!(
        setup.server.get(&format!("/reviews/{part}")).await.0,
        StatusCode::NOT_FOUND
    );
    let moved = json(cli(client.clone(), &["reviews", "base", &wrong, "develop"]).await);
    assert_eq!(moved["base"], "develop");
    assert!(moved["fork"].is_string(), "{moved}");
    // The API taken in, then out again: a part goes alone.
    let added = json(
        cli(
            client.clone(),
            &["reviews", "add", &wrong, "--checkout", "api"],
        )
        .await,
    );
    let part = added["parts"][0].as_str().unwrap().to_owned();
    json(cli(client.clone(), &["reviews", "remove", &part]).await);
    assert_eq!(
        setup.get(&format!("/reviews/{wrong}")).await["parts"],
        json!([])
    );

    // Archived and back.
    let archived = json(cli(client.clone(), &["reviews", "archive", &wrong]).await);
    assert!(archived["archivedAt"].is_string());
    let back = json(cli(client.clone(), &["reviews", "unarchive", &wrong]).await);
    assert!(back["archivedAt"].is_null());

    // Holding a comment of the person's, it is theirs to delete.
    setup
        .post(
            &format!("/reviews/{wrong}/comments"),
            json!({"path":"","side":"new","startLine":0,"endLine":0,"diff":"","body":"Mine"}),
        )
        .await;
    let kept = cli(client, &["reviews", "remove", &wrong]).await;
    assert!(!kept.status.success());
    assert!(String::from_utf8_lossy(&kept.stderr).contains("Archive it instead"));
}
