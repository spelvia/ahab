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

#[tokio::test]
async fn the_deprecated_on_board_flag_maps_to_cycles_and_changes_are_reversible() {
    let server = TestServer::start().await;
    server.stored_project("app").await;
    let task = create(&server, json!({"title":"Unscheduled", "onBoard":false})).await;
    let id = task["id"].as_str().unwrap();
    let path = format!("/tasks/{id}");
    assert_eq!(task["onBoard"], false);
    assert!(task["cycleId"].is_null());
    let (status, added) = server
        .patch(
            &path,
            json!({"revision":1,"onBoard":true,"status":"inProgress"}),
        )
        .await;
    assert_eq!(status, StatusCode::OK, "{added}");
    assert_eq!(added["onBoard"], true);
    // With no open cycle, "on the board" made one named Current.
    let (_, cycles) = server.get("/projects/app/task-cycles").await;
    assert_eq!(cycles["items"][0]["name"], "Current");
    assert_eq!(added["cycleId"], cycles["items"][0]["id"]);
    let (status, stale) = server
        .patch(&path, json!({"revision":1,"description":"lost change"}))
        .await;
    assert_eq!(status, StatusCode::CONFLICT, "{stale}");
    let (_, removed) = server
        .patch(&path, json!({"revision":2,"onBoard":false}))
        .await;
    assert_eq!(removed["status"], "inProgress");
    let (_, history) = server.get(&format!("{path}/history")).await;
    assert_eq!(history[0]["fields"], json!(["cycleId"]));
    assert_eq!(history[0]["cycle"], json!({"id":null,"name":null}));
    assert_eq!(history[1]["cycle"]["name"], "Current");
    let (_, undone) = server
        .post(&format!("{path}/undo"), json!({"revision":3}))
        .await;
    assert_eq!(undone["onBoard"], true);
    assert_eq!(undone["cycleId"], added["cycleId"]);
    let (_, deleted) = server
        .patch(&path, json!({"revision":4,"deleted":true}))
        .await;
    assert!(deleted["deletedAt"].is_string());
    let (_, list) = server.get("/projects/app/tasks").await;
    assert_eq!(list["items"], json!([]));
    let (_, trash) = server.get("/projects/app/deleted-tasks").await;
    assert_eq!(trash["items"][0]["id"], id);
    let (_, restored) = server
        .patch(&path, json!({"revision":5,"deleted":false}))
        .await;
    assert!(restored["deletedAt"].is_null());
    assert_eq!(restored["status"], "inProgress");
}

#[tokio::test]
async fn moves_require_a_sibling_in_the_destination_status() {
    let server = TestServer::start().await;
    server.stored_project("app").await;
    let first = create(&server, json!({"title":"First"})).await;
    let second = create(&server, json!({"title":"Second"})).await;
    let path = format!("/tasks/{}", second["id"].as_str().unwrap());
    let (status, _) = server
        .patch(
            &path,
            json!({"revision":1,"status":"done","beforeId":first["id"]}),
        )
        .await;
    assert_eq!(status, StatusCode::CONFLICT);
    let (status, moved) = server
        .patch(&path, json!({"revision":1,"beforeId":first["id"]}))
        .await;
    assert_eq!(status, StatusCode::OK, "{moved}");
    assert!(moved["sortKey"].as_str().unwrap() < first["sortKey"].as_str().unwrap());
}

#[tokio::test]
async fn checklist_items_keep_their_ids_and_support_conflict_checked_undo() {
    let server = TestServer::start().await;
    server.stored_project("app").await;
    let task = create(&server, json!({"title":"Import acceptance"})).await;
    let path = format!("/tasks/{}", task["id"].as_str().unwrap());
    let edit = |revision: i64, criterion: Value| {
        server.patch(&path, json!({"revision":revision,"criterion":criterion}))
    };
    let (status, problem) = edit(1, json!({"action":"add","text":"  "})).await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY, "{problem}");
    let (status, added) = edit(1, json!({"action":"add","text":"Imports deduplicate"})).await;
    assert_eq!(status, StatusCode::OK, "{added}");
    let item = &added["criteria"][0]["id"];
    assert!(item.is_string());
    let (status, checked) = edit(2, json!({"action":"check","item":item})).await;
    assert_eq!(status, StatusCode::OK, "{checked}");
    assert_eq!(checked["criteria"][0]["done"], true);
    let (status, _) = edit(2, json!({"action":"remove","item":item})).await;
    assert_eq!(status, StatusCode::CONFLICT);
    let (_, renamed) = edit(
        3,
        json!({"action":"edit","item":item,"text":"Retries keep earlier edits"}),
    )
    .await;
    assert_eq!(renamed["criteria"][0]["id"], *item);
    let (_, removed) = edit(4, json!({"action":"remove","item":item})).await;
    assert_eq!(removed["criteria"], json!([]));
    let (status, restored) = server
        .post(&format!("{path}/undo"), json!({"revision":5}))
        .await;
    assert_eq!(status, StatusCode::OK, "{restored}");
    assert_eq!(restored["criteria"], renamed["criteria"]);
    let (_, history) = server.get(&format!("{path}/history")).await;
    assert_eq!(history[0]["fields"], json!(["criteria"]));
    let (_, read) = server.get(&path).await;
    assert_eq!(read["criteria"], renamed["criteria"]);
}
