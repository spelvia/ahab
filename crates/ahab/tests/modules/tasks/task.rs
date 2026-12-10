//! A project's tasks: created at the end of their project's one order,
//! numbered per project, listed in order, and found again.

use reqwest::StatusCode;
use serde_json::{Value, json};

use crate::support::TestServer;

async fn create(server: &TestServer, body: Value) -> Value {
    let (status, made) = server.post("/projects/app/tasks", body).await;
    assert_eq!(status, StatusCode::CREATED, "{made}");
    made
}

#[tokio::test]
async fn tasks_are_numbered_and_listed_in_one_order() {
    let server = TestServer::start().await;
    server.stored_project("app").await;

    let first = create(&server, json!({ "title": "  Fix the\n flaky test " })).await;
    assert_eq!(first["number"], 1);
    assert_eq!(first["title"], "Fix the flaky test");
    assert_eq!(first["status"], "todo");
    assert_eq!(first["typeId"], "task");
    assert_eq!(first["priority"], "medium");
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
    // One order, whatever the status: keys compared as bytes ("V" before
    // "l"), whatever the database's collation says.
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
    // A change says what the status was and became; the rest say nothing.
    assert_eq!(
        history[1]["changes"],
        json!([{"field":"status","from":"todo","to":"inProgress"}])
    );
    assert!(history[0].get("changes").is_none());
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

fn titles(list: &Value) -> Vec<&str> {
    list["items"]
        .as_array()
        .unwrap()
        .iter()
        .map(|task| task["title"].as_str().unwrap())
        .collect()
}

#[tokio::test]
async fn tasks_share_one_order_and_a_status_change_keeps_a_place() {
    let server = TestServer::start().await;
    server.stored_project("app").await;
    let first = create(&server, json!({"title":"First"})).await;
    let second = create(&server, json!({"title":"Second"})).await;
    let third = create(&server, json!({"title":"Third"})).await;
    let path = format!("/tasks/{}", second["id"].as_str().unwrap());

    // Done, and still between the others.
    let (status, done) = server
        .patch(&path, json!({"revision":1,"status":"done"}))
        .await;
    assert_eq!(status, StatusCode::OK, "{done}");
    assert_eq!(done["sortKey"], second["sortKey"]);
    let (_, list) = server.get("/projects/app/tasks").await;
    assert_eq!(titles(&list), ["First", "Second", "Third"]);

    // Before a task of another status, and to another status at once.
    let (status, moved) = server
        .patch(
            &path,
            json!({"revision":2,"status":"inReview","beforeId":first["id"]}),
        )
        .await;
    assert_eq!(status, StatusCode::OK, "{moved}");
    let (_, list) = server.get("/projects/app/tasks").await;
    assert_eq!(titles(&list), ["Second", "First", "Third"]);

    // At the end.
    let (status, _) = server
        .patch(&path, json!({"revision":3,"atEnd":true}))
        .await;
    assert_eq!(status, StatusCode::OK);
    let (_, list) = server.get("/projects/app/tasks").await;
    assert_eq!(titles(&list), ["First", "Third", "Second"]);
    assert!(third["sortKey"].as_str() < list["items"][2]["sortKey"].as_str());
}

#[tokio::test]
async fn each_status_s_order_becomes_one_order_once() {
    use ahab::modules::tasks::task::store::convert_to_one_order;
    let server = TestServer::start().await;
    server.stored_project("app").await;
    let db = server.db();
    let done = create(&server, json!({"title":"Done","status":"done"})).await;
    let todo = create(&server, json!({"title":"To do"})).await;
    let review = create(&server, json!({"title":"Review","status":"inReview"})).await;
    let later = create(&server, json!({"title":"Later"})).await;
    // As each status ordered itself: keys that interleave across statuses.
    for (task, key) in [
        (&done, "a0"),
        (&review, "a1"),
        (&todo, "a2"),
        (&later, "a3"),
    ] {
        sqlx::query("UPDATE tasks SET sort_key = $1 WHERE id = $2")
            .bind(key)
            .bind(task["id"].as_str().unwrap())
            .execute(&db)
            .await
            .unwrap();
    }
    sqlx::query("DELETE FROM task_conversions")
        .execute(&db)
        .await
        .unwrap();

    let now = time::macros::datetime!(2026-12-10 9:00 UTC);
    assert_eq!(convert_to_one_order(&db, now).await.unwrap(), 4);
    // The List's old order (by status, then each status's) is kept.
    let (_, list) = server.get("/projects/app/tasks").await;
    assert_eq!(titles(&list), ["To do", "Later", "Review", "Done"]);
    assert_eq!(convert_to_one_order(&db, now).await.unwrap(), 0);
}
