//! Tasks on a project's board: created at the end of their status, numbered
//! per project, listed in order, and found again.

use reqwest::StatusCode;
use serde_json::{Value, json};

use crate::support::TestServer;

async fn create(server: &TestServer, body: Value) -> Value {
    let (status, made) = server.post("/projects/app/tasks", body).await;
    assert_eq!(status, StatusCode::CREATED, "{made}");
    made
}

#[tokio::test]
async fn tasks_are_numbered_and_listed_in_their_status_order() {
    let server = TestServer::start().await;
    server.stored_project("app").await;

    let first = create(&server, json!({ "title": "  Fix the\n flaky test " })).await;
    assert_eq!(first["number"], 1);
    assert_eq!(first["title"], "Fix the flaky test");
    assert_eq!(first["status"], "todo");
    assert_eq!(first["typeId"], "task");
    assert_eq!(first["priority"], "none");
    assert_eq!(first["revision"], 1);
    assert_eq!(first["createdBy"]["kind"], "person");
    assert_eq!(first["criteria"], json!([]));

    let second = create(&server, json!({ "title": "Second", "description": "Why" })).await;
    let review = create(
        &server,
        json!({ "title": "Check it", "status": "inReview", "priority": "high" }),
    )
    .await;
    assert_eq!(second["number"], 2);
    assert_eq!(review["number"], 3);
    assert_eq!(review["priority"], "high");
    assert!(first["sortKey"].as_str() < second["sortKey"].as_str());

    let (status, list) = server.get("/projects/app/tasks").await;
    assert_eq!(status, StatusCode::OK, "{list}");
    let titles: Vec<&str> = list["items"]
        .as_array()
        .unwrap()
        .iter()
        .map(|task| task["title"].as_str().unwrap())
        .collect();
    // The board's order: To Do first; within a status, keys compared as bytes
    // ("V" before "l"), whatever the database's collation says.
    assert_eq!(titles, ["Fix the flaky test", "Second", "Check it"]);

    let id = second["id"].as_str().unwrap();
    let (status, found) = server.get(&format!("/tasks/{id}")).await;
    assert_eq!(status, StatusCode::OK, "{found}");
    assert_eq!(found["description"], "Why");
}

#[tokio::test]
async fn sub_tasks_stay_in_their_parents_project() {
    let server = TestServer::start().await;
    server.stored_project("app").await;
    server.stored_project("other").await;
    let parent = create(&server, json!({ "title": "Parent" })).await;
    let child = create(
        &server,
        json!({ "title": "Child", "parentId": parent["id"] }),
    )
    .await;
    assert_eq!(child["parentId"], parent["id"]);

    let (status, refused) = server
        .post(
            "/projects/other/tasks",
            json!({ "title": "Elsewhere", "parentId": parent["id"] }),
        )
        .await;
    assert_eq!(status, StatusCode::NOT_FOUND, "{refused}");
    assert_eq!(refused["code"], "task_parent_not_found");

    // Numbers are per project.
    let (_, other) = server
        .post("/projects/other/tasks", json!({ "title": "First there" }))
        .await;
    assert_eq!(other["number"], 1);
}

#[tokio::test]
async fn a_task_needs_a_title_and_a_known_project() {
    let server = TestServer::start().await;
    server.stored_project("app").await;
    let (status, refused) = server
        .post("/projects/app/tasks", json!({ "title": "  " }))
        .await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY, "{refused}");
    assert_eq!(refused["code"], "validation_failed");

    let (status, refused) = server
        .post("/projects/nowhere/tasks", json!({ "title": "x" }))
        .await;
    assert_eq!(status, StatusCode::NOT_FOUND, "{refused}");

    let (status, refused) = server
        .get("/tasks/0190f5a2-1111-7000-8000-000000000000")
        .await;
    assert_eq!(status, StatusCode::NOT_FOUND, "{refused}");
    assert_eq!(refused["code"], "task_not_found");
}
