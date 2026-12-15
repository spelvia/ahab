//! Ahab archiving sessions by itself: after `autoArchiveDays` days without
//! activity (the server's, or a project's over it), never pinned or busy
//! ones, and marked as archived automatically until brought back.

use ahab::modules::sessions::chat::model::{Chat, ChatState, ChatStatus};
use ahab::modules::sessions::chat::store::ChatRepository;
use ahab::modules::sessions::session::model::{Session, SessionKind};
use ahab::modules::sessions::session::store::{DbSessionRepository, SessionRepository};
use ahab::modules::sessions::terminal::model::{Terminal, TerminalState};
use ahab::modules::sessions::terminal::store::{DbTerminalRepository, TerminalRepository};
use ahab::shared::time::Clock;
use reqwest::{Method, StatusCode};
use serde_json::{Value, json};
use time::Duration;
use uuid::Uuid;

use crate::support::TestServer;

/// A session in `project`, last worked in `days` days ago.
async fn session(server: &TestServer, project: &str, title: &str, days: i64) -> Session {
    let at = server.clock.now() - Duration::days(days);
    let session = Session {
        id: Uuid::now_v7(),
        project_id: project.parse().unwrap(),
        kind: SessionKind::Chat,
        title: title.to_owned(),
        folder_id: None,
        pinned_at: None,
        archived_at: None,
        auto_archived: false,
        created_at: at,
        updated_at: at,
        position: None,
    };
    DbSessionRepository::new(server.db())
        .insert(&session)
        .await
        .unwrap();
    session
}

/// A live chat in `session`, last active then too.
async fn chat(server: &TestServer, session: &Session, status: ChatStatus) -> Chat {
    let machine = server
        .state
        .projects
        .get(session.project_id)
        .await
        .unwrap()
        .machine_id;
    let chat = Chat {
        id: Uuid::now_v7(),
        session_id: session.id,
        project_id: session.project_id,
        machine_id: machine,
        agent: "codex".to_owned(),
        native_id: None,
        model: None,
        effort: None,
        mode: None,
        title: session.title.clone(),
        state: ChatState::Live,
        status,
        unrestricted: false,
        current_turn: None,
        open_requests: Vec::new(),
        close_reason: None,
        created_at: session.updated_at,
        updated_at: session.updated_at,
        closed_at: None,
        active_at: Some(session.updated_at),
        side_work: false,
    };
    server.chats().insert(&chat).await.unwrap();
    chat
}

async fn get(server: &TestServer, session: &Session) -> Value {
    let (status, body) = server.get(&format!("/sessions/{}", session.id)).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    body
}

async fn set_days(server: &TestServer, project: Option<&str>, days: i64) {
    let path = project.map_or_else(
        || "/settings/sessions".to_owned(),
        |project| format!("/settings/sessions?project={project}"),
    );
    let (status, body) = server
        .call(
            Method::PATCH,
            &path,
            Some(json!({ "autoArchiveDays": days })),
        )
        .await;
    assert_eq!(status, StatusCode::OK, "{body}");
}

#[tokio::test]
async fn old_sessions_are_archived_unless_pinned_or_busy() {
    let server = TestServer::start().await;
    let project = server.stored_project("app").await;

    let (status, settings) = server.get("/settings/sessions").await;
    assert_eq!(status, StatusCode::OK, "{settings}");
    assert_eq!(settings["values"]["autoArchiveDays"], 7);

    let old = session(&server, &project, "Old", 8).await;
    let recent = session(&server, &project, "Recent", 6).await;
    let pinned = session(&server, &project, "Pinned", 30).await;
    let mut pin = pinned.clone();
    pin.pinned_at = Some(server.clock.now());
    DbSessionRepository::new(server.db())
        .update(&pin)
        .await
        .unwrap();
    let working = session(&server, &project, "Working", 30).await;
    chat(&server, &working, ChatStatus::Working).await;
    let waiting = session(&server, &project, "Waiting", 30).await;
    let mut asking = chat(&server, &waiting, ChatStatus::Idle).await;
    asking.open_requests = vec![json!({ "id": "r1" })];
    server.chats().update(&asking).await.unwrap();
    let shell = session(&server, &project, "Shell", 30).await;
    DbTerminalRepository::new(server.db())
        .insert(&Terminal {
            id: Uuid::now_v7(),
            session_id: shell.id,
            project_id: shell.project_id,
            machine_id: asking.machine_id,
            command: None,
            state: TerminalState::Running,
            exit_code: None,
            cols: 80,
            rows: 24,
            title: None,
            label: None,
            plugin: None,
            context: None,
            hooked_by: Vec::new(),
            created_at: shell.updated_at,
            updated_at: shell.updated_at,
        })
        .await
        .unwrap();
    // Idle but left alone: archived, its chat ended.
    let idle = session(&server, &project, "Idle", 9).await;
    let idle_chat = chat(&server, &idle, ChatStatus::Idle).await;

    assert_eq!(server.state.archiving.sweep().await.unwrap(), 2);
    for archived in [&old, &idle] {
        let body = get(&server, archived).await;
        assert!(body["archivedAt"].is_string(), "{body}");
        assert_eq!(body["autoArchived"], true, "{body}");
    }
    for kept in [&recent, &pinned, &working, &waiting, &shell] {
        let body = get(&server, kept).await;
        assert!(body["archivedAt"].is_null(), "{}: {body}", kept.title);
        assert!(body.get("autoArchived").is_none(), "{body}");
    }
    let ended = server.chats().get(idle_chat.id).await.unwrap().unwrap();
    assert_eq!(ended.state, ChatState::Closed);

    // Nothing more to do.
    assert_eq!(server.state.archiving.sweep().await.unwrap(), 0);

    // Brought back, it is no longer marked; archived by hand, it never was.
    let (status, back) = server
        .post(&format!("/sessions/{}/unarchive", old.id), json!({}))
        .await;
    assert_eq!(status, StatusCode::OK, "{back}");
    assert!(back["archivedAt"].is_null());
    assert!(back.get("autoArchived").is_none(), "{back}");
    let (status, by_hand) = server
        .post(&format!("/sessions/{}/archive", recent.id), json!({}))
        .await;
    assert_eq!(status, StatusCode::OK, "{by_hand}");
    assert!(by_hand["archivedAt"].is_string());
    assert!(by_hand.get("autoArchived").is_none(), "{by_hand}");
}

#[tokio::test]
async fn the_server_and_each_project_set_how_long() {
    let server = TestServer::start().await;
    let off = server.stored_project("off").await;
    let patient = server.stored_project("patient").await;
    let usual = server.stored_project("usual").await;

    // 0 turns it off, for the server…
    set_days(&server, None, 0).await;
    let anywhere = session(&server, &usual, "Anywhere", 100).await;
    assert_eq!(server.state.archiving.sweep().await.unwrap(), 0);
    assert!(get(&server, &anywhere).await["archivedAt"].is_null());

    // …or for one project, over the server's.
    set_days(&server, None, 3).await;
    set_days(&server, Some(&off), 0).await;
    set_days(&server, Some(&patient), 30).await;
    let never = session(&server, &off, "Never", 100).await;
    let not_yet = session(&server, &patient, "Not yet", 10).await;
    let long_gone = session(&server, &patient, "Long gone", 31).await;
    let usual_old = session(&server, &usual, "Four days", 4).await;

    assert_eq!(server.state.archiving.sweep().await.unwrap(), 3);
    assert!(get(&server, &never).await["archivedAt"].is_null());
    assert!(get(&server, &not_yet).await["archivedAt"].is_null());
    for archived in [&long_gone, &usual_old, &anywhere] {
        assert_eq!(get(&server, archived).await["autoArchived"], true);
    }

    // What does not fit is refused.
    let (status, refused) = server
        .call(
            Method::PATCH,
            "/settings/sessions",
            Some(json!({ "autoArchiveDays": -1 })),
        )
        .await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY, "{refused}");
}

#[tokio::test]
async fn bringing_a_session_back_or_unpinning_it_counts_as_activity() {
    let server = TestServer::start().await;
    let project = server.stored_project("app").await;
    let back = session(&server, &project, "Back", 30).await;
    let pinned = session(&server, &project, "Pinned", 30).await;
    let (status, body) = server
        .patch(
            &format!("/sessions/{}", pinned.id),
            json!({ "pinned": true }),
        )
        .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(server.state.archiving.sweep().await.unwrap(), 1);
    assert_eq!(get(&server, &back).await["autoArchived"], true);

    // Brought back and unpinned: not archived again by the next sweep…
    let (status, body) = server
        .post(&format!("/sessions/{}/unarchive", back.id), json!({}))
        .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    let (status, body) = server
        .patch(
            &format!("/sessions/{}", pinned.id),
            json!({ "pinned": false }),
        )
        .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    server.clock.advance(Duration::days(6));
    assert_eq!(server.state.archiving.sweep().await.unwrap(), 0);
    assert!(get(&server, &back).await["archivedAt"].is_null());
    assert!(get(&server, &pinned).await["archivedAt"].is_null());

    // …only once left alone that long again.
    server.clock.advance(Duration::days(2));
    assert_eq!(server.state.archiving.sweep().await.unwrap(), 2);
}

#[tokio::test]
async fn a_session_taken_up_again_meanwhile_is_left_alone() {
    let server = TestServer::start().await;
    let project = server.stored_project("app").await;
    let old = session(&server, &project, "Old", 30).await;
    // Its agent started working after the sweep judged it.
    chat(&server, &old, ChatStatus::Working).await;
    assert!(
        !server
            .state
            .archiving
            .archive_if_due(old.id, 7)
            .await
            .unwrap()
    );
    assert!(get(&server, &old).await["archivedAt"].is_null());
    // Unlike a session still left alone.
    let idle = session(&server, &project, "Idle", 30).await;
    assert!(
        server
            .state
            .archiving
            .archive_if_due(idle.id, 7)
            .await
            .unwrap()
    );
    assert_eq!(get(&server, &idle).await["autoArchived"], true);
}
