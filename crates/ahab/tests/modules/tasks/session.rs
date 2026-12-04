use crate::support::TestServer;
use ahab::modules::sessions::session::model::SessionKind;
use reqwest::{Method, StatusCode};
use serde_json::json;
use uuid::Uuid;

#[tokio::test]
async fn session_links_are_project_scoped_idempotent_and_undoable() {
    let server = TestServer::start().await;
    let project = Uuid::parse_str(&server.stored_project("app").await).unwrap();
    let other = Uuid::parse_str(&server.stored_project("other").await).unwrap();
    let session = server
        .state
        .sessions
        .create(project, SessionKind::Chat, Some("Review"), None)
        .await
        .unwrap();
    let foreign = server
        .state
        .sessions
        .create(other, SessionKind::Chat, Some("Foreign"), None)
        .await
        .unwrap();
    let (_, task) = server
        .post(
            "/projects/app/tasks",
            json!({"title":"Review implementation"}),
        )
        .await;
    let id = task["id"].as_str().unwrap();
    let url = format!("/tasks/{id}/sessions/{}", session.id);
    let (status, problem) = server
        .call(
            Method::PUT,
            &format!("/tasks/{id}/sessions/{}", foreign.id),
            None,
        )
        .await;
    assert_eq!(status, StatusCode::NOT_FOUND, "{problem}");
    for _ in 0..2 {
        let (status, body) = server.call(Method::PUT, &url, None).await;
        assert_eq!(status, StatusCode::NO_CONTENT, "{body}");
    }
    let (_, links) = server.get("/projects/app/task-sessions").await;
    assert_eq!(links[0]["sessionId"], session.id.to_string());
    assert_eq!(links[0]["purpose"], "work");
    let (_, log) = server.get(&format!("/tasks/{id}/history")).await;
    assert_eq!(log[0]["revision"], 2);
    assert_eq!(log[0]["kind"], "linked");
    let (status, restored) = server
        .post(&format!("/tasks/{id}/undo"), json!({"revision":2}))
        .await;
    assert_eq!(status, StatusCode::OK, "{restored}");
    let (_, links) = server.get("/projects/app/task-sessions").await;
    assert_eq!(links, json!([]));
    let (status, restored) = server
        .post(&format!("/tasks/{id}/undo"), json!({"revision":3}))
        .await;
    assert_eq!(status, StatusCode::OK, "{restored}");
    let (status, body) = server.call(Method::DELETE, &url, None).await;
    assert_eq!(status, StatusCode::NO_CONTENT, "{body}");
    let (_, log) = server.get(&format!("/tasks/{id}/history")).await;
    assert_eq!(log[0]["kind"], "unlinked");
}

#[tokio::test]
async fn refused_session_start_leaves_the_task_change_history_intact() {
    let server = TestServer::start().await;
    server.stored_project("app").await;
    let (_, task) = server
        .post("/projects/app/tasks", json!({"title":"Start me"}))
        .await;
    let id = task["id"].as_str().unwrap();
    let (status, body) = server
        .post(
            "/projects/app/sessions",
            json!({"taskId":id,"chat":{"agent":"missing","message":"Start"}}),
        )
        .await;
    assert!(
        status.is_client_error() || status.is_server_error(),
        "{body}"
    );
    let (_, links) = server.get("/projects/app/task-sessions").await;
    assert_eq!(links, json!([]));
    let (_, log) = server.get(&format!("/tasks/{id}/history")).await;
    assert_eq!(log.as_array().unwrap().len(), 1);
}
