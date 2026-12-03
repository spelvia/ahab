//! Sub-tasks: moving a task under another (never under itself or its own
//! sub-tasks, nor across projects), undoing it, a new sub-task taking its
//! parent's cycle, deleting and restoring a whole subtree, and "done when"
//! items becoming sub-tasks.

use reqwest::StatusCode;
use serde_json::{Value, json};
use time::macros::datetime;

use ahab::modules::platform::database::store as database;
use ahab::modules::tasks::task::store::convert_criteria;

use crate::support::TestServer;

async fn create(server: &TestServer, body: Value) -> Value {
    let (status, made) = server.post("/projects/app/tasks", body).await;
    assert_eq!(status, StatusCode::CREATED, "{made}");
    made
}

fn path(task: &Value) -> String {
    format!("/tasks/{}", task["id"].as_str().unwrap())
}

async fn read(server: &TestServer, task: &Value) -> Value {
    let (status, found) = server.get(&path(task)).await;
    assert_eq!(status, StatusCode::OK, "{found}");
    found
}

async fn patch(server: &TestServer, task: &Value, mut body: Value) -> (StatusCode, Value) {
    body["revision"] = read(server, task).await["revision"].clone();
    server.patch(&path(task), body).await
}

async fn ok(server: &TestServer, task: &Value, body: Value) -> Value {
    let (status, changed) = patch(server, task, body).await;
    assert_eq!(status, StatusCode::OK, "{changed}");
    changed
}

async fn undo(server: &TestServer, task: &Value) -> Value {
    let revision = read(server, task).await["revision"].clone();
    let (status, undone) = server
        .post(
            &format!("{}/undo", path(task)),
            json!({ "revision": revision }),
        )
        .await;
    assert_eq!(status, StatusCode::OK, "{undone}");
    undone
}

async fn cycle(server: &TestServer, name: &str) -> Value {
    let (status, made) = server
        .post("/projects/app/task-cycles", json!({ "name": name }))
        .await;
    assert_eq!(status, StatusCode::CREATED, "{made}");
    made
}

async fn complete(server: &TestServer, cycle: &Value) {
    let (status, body) = server
        .post(
            &format!("/task-cycles/{}/complete", cycle["id"].as_str().unwrap()),
            json!({}),
        )
        .await;
    assert_eq!(status, StatusCode::OK, "{body}");
}

async fn live_ids(server: &TestServer) -> Vec<Value> {
    let (_, list) = server.get("/projects/app/tasks").await;
    list["items"]
        .as_array()
        .unwrap()
        .iter()
        .map(|task| task["id"].clone())
        .collect()
}

#[tokio::test]
async fn tasks_move_under_others_and_undo_puts_them_back() {
    let server = TestServer::start().await;
    server.stored_project("app").await;
    server.stored_project("other").await;
    let a = create(&server, json!({ "title": "A" })).await;
    let b = create(&server, json!({ "title": "B" })).await;
    let c = create(&server, json!({ "title": "C", "parentId": b["id"] })).await;

    let moved = ok(&server, &a, json!({ "parentId": c["id"] })).await;
    assert_eq!(moved["parentId"], c["id"]);
    let (_, history) = server.get(&format!("{}/history", path(&a))).await;
    assert_eq!(history[0]["fields"], json!(["parentId"]));

    // Never under itself or its own sub-tasks, at any depth.
    for (task, parent) in [(&b, &b), (&b, &c), (&b, &a)] {
        let (status, refused) = patch(&server, task, json!({ "parentId": parent["id"] })).await;
        assert_eq!(status, StatusCode::CONFLICT, "{refused}");
        assert_eq!(refused["code"], "task_parent_cycle");
    }

    // Not under a task of another project, a deleted one or none at all.
    let (_, elsewhere) = server
        .post("/projects/other/tasks", json!({ "title": "Elsewhere" }))
        .await;
    let gone = create(&server, json!({ "title": "Gone" })).await;
    ok(&server, &gone, json!({ "deleted": true })).await;
    for parent in [
        elsewhere["id"].clone(),
        gone["id"].clone(),
        json!("0190f5a2-1111-7000-8000-000000000000"),
    ] {
        let (status, refused) = patch(&server, &b, json!({ "parentId": parent })).await;
        assert_eq!(status, StatusCode::NOT_FOUND, "{refused}");
        assert_eq!(refused["code"], "task_parent_not_found");
    }

    // Undo puts it back where it was; null makes it top-level.
    let undone = undo(&server, &a).await;
    assert!(undone["parentId"].is_null(), "{undone}");
    let top = ok(&server, &c, json!({ "parentId": null })).await;
    assert!(top["parentId"].is_null());
    let back = undo(&server, &c).await;
    assert_eq!(back["parentId"], b["id"]);
}

#[tokio::test]
async fn a_task_in_a_completed_cycle_keeps_its_parent() {
    let server = TestServer::start().await;
    server.stored_project("app").await;
    let sprint = cycle(&server, "Sprint").await;
    let parent = create(&server, json!({ "title": "Parent" })).await;
    let other = create(&server, json!({ "title": "Other" })).await;
    let child = create(
        &server,
        json!({ "title": "Child", "status": "done", "parentId": parent["id"], "cycleId": sprint["id"] }),
    )
    .await;
    complete(&server, &sprint).await;
    let (status, refused) = patch(&server, &child, json!({ "parentId": other["id"] })).await;
    assert_eq!(status, StatusCode::CONFLICT, "{refused}");
    assert_eq!(refused["code"], "task_cycle_completed");
    // The parent it has already is no change.
    let (status, same) = patch(&server, &child, json!({ "parentId": parent["id"] })).await;
    assert_eq!(status, StatusCode::OK, "{same}");
}

#[tokio::test]
async fn a_new_sub_task_takes_its_parents_cycle() {
    let server = TestServer::start().await;
    server.stored_project("app").await;
    let sprint = cycle(&server, "Sprint").await;
    let later = cycle(&server, "Later").await;
    let parent = create(
        &server,
        json!({ "title": "Parent", "cycleId": sprint["id"] }),
    )
    .await;

    let child = create(
        &server,
        json!({ "title": "Child", "parentId": parent["id"] }),
    )
    .await;
    assert_eq!(child["cycleId"], sprint["id"]);
    let grandchild = create(
        &server,
        json!({ "title": "Deeper", "parentId": child["id"] }),
    )
    .await;
    assert_eq!(grandchild["cycleId"], sprint["id"]);
    // Given values still win: null is the Backlog.
    let backlog = create(
        &server,
        json!({ "title": "Backlog", "parentId": parent["id"], "cycleId": null }),
    )
    .await;
    assert!(backlog["cycleId"].is_null());
    let elsewhere = create(
        &server,
        json!({ "title": "Later", "parentId": parent["id"], "cycleId": later["id"] }),
    )
    .await;
    assert_eq!(elsewhere["cycleId"], later["id"]);
    // A top-level task still goes to the Backlog.
    let top = create(&server, json!({ "title": "Top" })).await;
    assert!(top["cycleId"].is_null());

    // A completed cycle takes no new sub-task, unless told where else.
    ok(&server, &parent, json!({ "status": "done" })).await;
    for task in [&child, &grandchild] {
        ok(&server, task, json!({ "status": "done" })).await;
    }
    complete(&server, &sprint).await;
    let (status, refused) = server
        .post(
            "/projects/app/tasks",
            json!({ "title": "Late", "parentId": parent["id"] }),
        )
        .await;
    assert_eq!(status, StatusCode::CONFLICT, "{refused}");
    assert_eq!(refused["code"], "task_cycle_completed");
    create(
        &server,
        json!({ "title": "Late", "parentId": parent["id"], "cycleId": null }),
    )
    .await;
}

#[tokio::test]
async fn deleting_a_subtree_and_restoring_it_together() {
    let server = TestServer::start().await;
    server.stored_project("app").await;
    let root = create(&server, json!({ "title": "Root" })).await;
    let child = create(&server, json!({ "title": "Child", "parentId": root["id"] })).await;
    let grandchild = create(
        &server,
        json!({ "title": "Grandchild", "parentId": child["id"] }),
    )
    .await;
    let earlier = create(
        &server,
        json!({ "title": "Earlier", "parentId": root["id"] }),
    )
    .await;
    let keep = create(&server, json!({ "title": "Keep" })).await;
    // Deleted on its own before: not part of the subtree's deletion.
    server.clock.advance(time::Duration::seconds(1));
    ok(&server, &earlier, json!({ "deleted": true })).await;

    server.clock.advance(time::Duration::seconds(1));
    let deleted = ok(
        &server,
        &root,
        json!({ "deleted": true, "withSubtasks": true }),
    )
    .await;
    assert!(deleted["deletedAt"].is_string());
    assert_eq!(live_ids(&server).await, [keep["id"].clone()]);

    let restored = ok(
        &server,
        &root,
        json!({ "deleted": false, "withSubtasks": true }),
    )
    .await;
    assert!(restored["deletedAt"].is_null());
    let live = live_ids(&server).await;
    for task in [&root, &child, &grandchild] {
        assert!(live.contains(&task["id"]), "{task}");
    }
    assert!(!live.contains(&earlier["id"]));
    assert_eq!(read(&server, &grandchild).await["parentId"], child["id"]);

    // Undo of a subtree's deletion restores the whole subtree.
    ok(
        &server,
        &root,
        json!({ "deleted": true, "withSubtasks": true }),
    )
    .await;
    assert_eq!(live_ids(&server).await, [keep["id"].clone()]);
    undo(&server, &root).await;
    let live = live_ids(&server).await;
    for task in [&root, &child, &grandchild] {
        assert!(live.contains(&task["id"]), "{task}");
    }

    // Without the flag, only the task goes; its sub-tasks stay.
    ok(&server, &root, json!({ "deleted": true })).await;
    let live = live_ids(&server).await;
    assert!(live.contains(&child["id"]) && !live.contains(&root["id"]));

    // A sub-task restored while its parent stays deleted is top-level.
    let back = ok(&server, &earlier, json!({ "deleted": false })).await;
    assert!(back["parentId"].is_null(), "{back}");
}

#[tokio::test]
async fn a_subtree_reaching_a_completed_cycle_is_refused() {
    let server = TestServer::start().await;
    server.stored_project("app").await;
    let sprint = cycle(&server, "Sprint").await;
    let root = create(&server, json!({ "title": "Root" })).await;
    create(
        &server,
        json!({ "title": "Shipped", "status": "done", "parentId": root["id"], "cycleId": sprint["id"] }),
    )
    .await;
    complete(&server, &sprint).await;
    let (status, refused) = patch(
        &server,
        &root,
        json!({ "deleted": true, "withSubtasks": true }),
    )
    .await;
    assert_eq!(status, StatusCode::CONFLICT, "{refused}");
    assert_eq!(refused["code"], "task_cycle_completed");
    assert!(read(&server, &root).await["deletedAt"].is_null());
    ok(&server, &root, json!({ "deleted": true })).await;
}

#[tokio::test]
async fn done_when_writes_make_sub_tasks_or_are_refused() {
    let server = TestServer::start().await;
    server.stored_project("app").await;
    let sprint = cycle(&server, "Sprint").await;
    let task = create(
        &server,
        json!({ "title": "Import", "cycleId": sprint["id"] }),
    )
    .await;
    let after = ok(
        &server,
        &task,
        json!({ "criterion": { "action": "add", "text": "Imports deduplicate" } }),
    )
    .await;
    assert_eq!(after["criteria"], json!([]));
    let (_, list) = server.get("/projects/app/tasks").await;
    let sub = list["items"]
        .as_array()
        .unwrap()
        .iter()
        .find(|row| row["parentId"] == task["id"])
        .cloned()
        .unwrap();
    assert_eq!(sub["title"], "Imports deduplicate");
    assert_eq!(sub["status"], "todo");
    assert_eq!(sub["cycleId"], sprint["id"]);

    let (status, refused) = patch(
        &server,
        &task,
        json!({ "criterion": { "action": "add", "text": " " } }),
    )
    .await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY, "{refused}");
    for change in [
        json!({ "action": "check", "item": sub["id"] }),
        json!({ "action": "uncheck", "item": sub["id"] }),
        json!({ "action": "edit", "item": sub["id"], "text": "x" }),
        json!({ "action": "remove", "item": sub["id"] }),
    ] {
        let (status, refused) = patch(&server, &task, json!({ "criterion": change })).await;
        assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY, "{refused}");
        assert_eq!(refused["errors"][0]["field"], "criterion");
        assert!(
            refused["errors"][0]["message"]
                .as_str()
                .unwrap()
                .contains("sub-task"),
            "{refused}"
        );
    }
}

/// Sets a task's "done when" items as releases before sub-tasks wrote them.
async fn seed_criteria(db: &ahab::shared::database::Db, task: &Value, items: &[(&str, bool)]) {
    let items: Vec<Value> = items
        .iter()
        .map(|(text, done)| json!({ "id": uuid::Uuid::now_v7(), "text": text, "done": done }))
        .collect();
    sqlx::query("UPDATE tasks SET criteria = $1, criteria_format = 1 WHERE id = $2")
        .bind(serde_json::to_string(&items).unwrap())
        .bind(task["id"].as_str().unwrap())
        .execute(db)
        .await
        .unwrap();
}

#[tokio::test]
async fn done_when_items_become_sub_tasks_once() {
    let server = TestServer::start().await;
    server.stored_project("app").await;
    let db = server.db();
    // The schema as it was before: no conversion marker.
    sqlx::raw_sql("DROP TABLE task_conversions")
        .execute(&db)
        .await
        .unwrap();
    sqlx::query("DELETE FROM _sqlx_migrations WHERE version = 20261203000029")
        .execute(&db)
        .await
        .unwrap();
    database::migrate(&db).await.unwrap();

    let sprint = cycle(&server, "Sprint").await;
    let task = create(
        &server,
        json!({ "title": "Import", "cycleId": sprint["id"] }),
    )
    .await;
    create(&server, json!({ "title": "Other" })).await;
    let gone = create(&server, json!({ "title": "Gone" })).await;
    ok(&server, &gone, json!({ "deleted": true })).await;
    seed_criteria(
        &db,
        &task,
        &[
            ("First", true),
            ("  Second\n one ", false),
            ("Third", false),
        ],
    )
    .await;
    seed_criteria(&db, &gone, &[("Hidden", false)]).await;
    assert_eq!(read(&server, &task).await["criteria"][0]["text"], "First");
    let revision = read(&server, &task).await["revision"].as_i64().unwrap();

    let now = datetime!(2026-12-03 9:00 UTC);
    assert_eq!(convert_criteria(&db, now).await.unwrap(), 4);

    let converted = read(&server, &task).await;
    assert_eq!(converted["criteria"], json!([]));
    assert_eq!(converted["revision"], revision + 1);
    let (_, list) = server.get("/projects/app/tasks").await;
    let subs: Vec<&Value> = list["items"]
        .as_array()
        .unwrap()
        .iter()
        .filter(|row| row["parentId"] == task["id"])
        .collect();
    let mut by_number = subs.clone();
    by_number.sort_by_key(|row| row["number"].as_i64());
    let summary: Vec<(&str, &str, i64)> = by_number
        .iter()
        .map(|row| {
            (
                row["title"].as_str().unwrap(),
                row["status"].as_str().unwrap(),
                row["number"].as_i64().unwrap(),
            )
        })
        .collect();
    // Numbered from the project's counter, in the items' order.
    assert_eq!(
        summary,
        [
            ("First", "done", 4),
            ("Second one", "todo", 5),
            ("Third", "todo", 6)
        ]
    );
    assert!(by_number.iter().all(|row| row["cycleId"] == sprint["id"]));
    // In order within their status, after the tasks already there.
    let todo: Vec<&str> = list["items"]
        .as_array()
        .unwrap()
        .iter()
        .filter(|row| row["status"] == "todo")
        .map(|row| row["title"].as_str().unwrap())
        .collect();
    assert_eq!(todo, ["Import", "Other", "Second one", "Third"]);
    // A deleted task's items are deleted with it, and come back with it.
    let (_, trash) = server.get("/projects/app/deleted-tasks").await;
    assert!(
        trash["items"]
            .as_array()
            .unwrap()
            .iter()
            .any(|row| row["title"] == "Hidden" && row["parentId"] == gone["id"])
    );
    // The project's counter moved on.
    let next = create(&server, json!({ "title": "Next" })).await;
    assert_eq!(next["number"], 8);
    // Its event can't be undone into items again.
    let (status, refused) = server
        .post(
            &format!("{}/undo", path(&task)),
            json!({ "revision": revision + 1 }),
        )
        .await;
    assert_eq!(status, StatusCode::CONFLICT, "{refused}");

    // Again: nothing, with the marker or without it.
    assert_eq!(convert_criteria(&db, now).await.unwrap(), 0);
    sqlx::query("DELETE FROM task_conversions")
        .execute(&db)
        .await
        .unwrap();
    assert_eq!(convert_criteria(&db, now).await.unwrap(), 0);
    let (_, list) = server.get("/projects/app/tasks").await;
    assert_eq!(list["items"].as_array().unwrap().len(), 6);
}
