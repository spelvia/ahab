//! Cycles: made, renamed and ordered; tasks go into them and to the
//! Backlog; completing one moves its unfinished tasks on; deleting one
//! sends its tasks to the Backlog.

use reqwest::StatusCode;
use serde_json::{Value, json};

use crate::support::TestServer;

async fn cycle(server: &TestServer, name: &str) -> Value {
    let (status, made) = server
        .post("/projects/app/task-cycles", json!({ "name": name }))
        .await;
    assert_eq!(status, StatusCode::CREATED, "{made}");
    made
}

async fn task(server: &TestServer, body: Value) -> Value {
    let (status, made) = server.post("/projects/app/tasks", body).await;
    assert_eq!(status, StatusCode::CREATED, "{made}");
    made
}

async fn names(server: &TestServer) -> Vec<String> {
    let (_, list) = server.get("/projects/app/task-cycles").await;
    list["items"]
        .as_array()
        .unwrap()
        .iter()
        .map(|cycle| cycle["name"].as_str().unwrap().to_owned())
        .collect()
}

#[tokio::test]
async fn cycles_are_made_renamed_and_ordered() {
    let server = TestServer::start().await;
    server.stored_project("app").await;
    let first = cycle(&server, "  Release\n 0.2 ").await;
    assert_eq!(first["name"], "Release 0.2");
    assert_eq!(first["state"], "open");
    assert_eq!(first["taskCount"], 0);
    let second = cycle(&server, "Sprint 4").await;
    let third = cycle(&server, "Hardening").await;
    assert_eq!(
        names(&server).await,
        ["Release 0.2", "Sprint 4", "Hardening"]
    );

    let path = |cycle: &Value| format!("/task-cycles/{}", cycle["id"].as_str().unwrap());
    let (status, moved) = server
        .patch(&path(&third), json!({ "beforeId": first["id"] }))
        .await;
    assert_eq!(status, StatusCode::OK, "{moved}");
    assert_eq!(
        names(&server).await,
        ["Hardening", "Release 0.2", "Sprint 4"]
    );
    server.patch(&path(&third), json!({ "atEnd": true })).await;
    assert_eq!(
        names(&server).await,
        ["Release 0.2", "Sprint 4", "Hardening"]
    );

    let (status, renamed) = server
        .patch(
            &path(&second),
            json!({ "name": "Sprint 5", "description": "Polish" }),
        )
        .await;
    assert_eq!(status, StatusCode::OK, "{renamed}");
    assert_eq!(renamed["description"], "Polish");
    let (status, refused) = server.patch(&path(&second), json!({ "name": " " })).await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY, "{refused}");

    let (status, missing) = server
        .patch(
            "/task-cycles/0190f5a2-1111-7000-8000-000000000000",
            json!({ "name": "x" }),
        )
        .await;
    assert_eq!(status, StatusCode::NOT_FOUND, "{missing}");
    assert_eq!(missing["code"], "task_cycle_not_found");
}

#[tokio::test]
async fn tasks_go_into_cycles_on_create_and_edit() {
    let server = TestServer::start().await;
    server.stored_project("app").await;
    server.stored_project("other").await;
    let release = cycle(&server, "Release").await;
    let backlog = task(&server, json!({ "title": "Someday" })).await;
    assert!(backlog["cycleId"].is_null());
    assert_eq!(backlog["onBoard"], false);
    let planned = task(
        &server,
        json!({ "title": "Planned", "cycleId": release["id"] }),
    )
    .await;
    assert_eq!(planned["cycleId"], release["id"]);
    assert_eq!(planned["onBoard"], true);

    // Another project's cycle is not one of this project's.
    let (status, refused) = server
        .post(
            "/projects/other/tasks",
            json!({ "title": "Elsewhere", "cycleId": release["id"] }),
        )
        .await;
    assert_eq!(status, StatusCode::NOT_FOUND, "{refused}");
    assert_eq!(refused["code"], "task_cycle_not_found");

    let path = format!("/tasks/{}", backlog["id"].as_str().unwrap());
    let (status, moved) = server
        .patch(&path, json!({ "revision": 1, "cycleId": release["id"] }))
        .await;
    assert_eq!(status, StatusCode::OK, "{moved}");
    assert_eq!(moved["cycleId"], release["id"]);
    let (_, history) = server.get(&format!("{path}/history")).await;
    assert_eq!(history[0]["fields"], json!(["cycleId"]));
    assert_eq!(
        history[0]["cycle"],
        json!({ "id": release["id"], "name": "Release" })
    );
    // An edit without cycleId leaves the cycle alone; null is the Backlog.
    let (_, kept) = server
        .patch(&path, json!({ "revision": 2, "title": "Soon" }))
        .await;
    assert_eq!(kept["cycleId"], release["id"]);
    let (_, back) = server
        .patch(&path, json!({ "revision": 3, "cycleId": null }))
        .await;
    assert!(back["cycleId"].is_null());

    // onBoard: true keeps a task's cycle, or picks the open cycle used last.
    let later = cycle(&server, "Later").await;
    let (_, used) = server
        .patch(&path, json!({ "revision": 4, "cycleId": later["id"] }))
        .await;
    assert_eq!(used["cycleId"], later["id"]);
    let fresh = task(&server, json!({ "title": "Board", "onBoard": true })).await;
    assert_eq!(fresh["cycleId"], later["id"]);
    // On create, a null cycleId is no choice; a cycle wins over onBoard.
    let both = task(
        &server,
        json!({ "title": "Both", "onBoard": true, "cycleId": null }),
    )
    .await;
    assert_eq!(both["cycleId"], later["id"]);
    let explicit = task(
        &server,
        json!({ "title": "Explicit", "onBoard": true, "cycleId": release["id"] }),
    )
    .await;
    assert_eq!(explicit["cycleId"], release["id"]);

    let (_, list) = server.get("/projects/app/task-cycles").await;
    let release_row = &list["items"][0];
    assert_eq!(release_row["taskCount"], 2);
}

#[tokio::test]
async fn completing_a_cycle_moves_unfinished_tasks_and_keeps_done_ones() {
    let server = TestServer::start().await;
    server.stored_project("app").await;
    let sprint = cycle(&server, "Sprint").await;
    let next = cycle(&server, "Next").await;
    let done = task(
        &server,
        json!({ "title": "Shipped", "status": "done", "cycleId": sprint["id"] }),
    )
    .await;
    let open = task(
        &server,
        json!({ "title": "Unfinished", "status": "inProgress", "cycleId": sprint["id"] }),
    )
    .await;
    let path = format!("/task-cycles/{}", sprint["id"].as_str().unwrap());

    let (status, refused) = server
        .post(
            &format!("{path}/complete"),
            json!({ "destinationId": sprint["id"] }),
        )
        .await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY, "{refused}");

    let (status, completed) = server
        .post(
            &format!("{path}/complete"),
            json!({ "destinationId": next["id"] }),
        )
        .await;
    assert_eq!(status, StatusCode::OK, "{completed}");
    assert_eq!(completed["state"], "completed");
    assert!(completed["completedAt"].is_string());
    assert_eq!(completed["taskCount"], 1);
    assert_eq!(completed["doneCount"], 1);

    let (_, kept) = server
        .get(&format!("/tasks/{}", done["id"].as_str().unwrap()))
        .await;
    assert_eq!(kept["cycleId"], sprint["id"]);
    let moved_path = format!("/tasks/{}", open["id"].as_str().unwrap());
    let (_, moved) = server.get(&moved_path).await;
    assert_eq!(moved["cycleId"], next["id"]);
    assert_eq!(moved["revision"], 2);
    let (_, history) = server.get(&format!("{moved_path}/history")).await;
    assert_eq!(history[0]["cycle"]["name"], "Next");

    // A completed cycle takes no new tasks until it is reopened.
    let (status, refused) = server
        .post(
            "/projects/app/tasks",
            json!({ "title": "Late", "cycleId": sprint["id"] }),
        )
        .await;
    assert_eq!(status, StatusCode::CONFLICT, "{refused}");
    assert_eq!(refused["code"], "task_cycle_completed");
    let (status, again) = server.post(&format!("{path}/complete"), json!({})).await;
    assert_eq!(status, StatusCode::CONFLICT, "{again}");
    // Nor is it where onBoard: true goes.
    let board = task(&server, json!({ "title": "Board", "onBoard": true })).await;
    assert_eq!(board["cycleId"], next["id"]);

    let (status, reopened) = server.post(&format!("{path}/reopen"), json!({})).await;
    assert_eq!(status, StatusCode::OK, "{reopened}");
    assert_eq!(reopened["state"], "open");
    assert!(reopened["completedAt"].is_null());

    // Completing to the Backlog; undoing the move puts the task back, once
    // the cycle is open again.
    let (_, back) = server
        .patch(
            &moved_path,
            json!({ "revision": 2, "cycleId": sprint["id"] }),
        )
        .await;
    assert_eq!(back["cycleId"], sprint["id"]);
    let (status, _) = server
        .post(
            &format!("{path}/complete"),
            json!({ "destinationId": null }),
        )
        .await;
    assert_eq!(status, StatusCode::OK);
    let (_, in_backlog) = server.get(&moved_path).await;
    assert!(in_backlog["cycleId"].is_null());
    let (status, refused) = server
        .post(&format!("{moved_path}/undo"), json!({ "revision": 4 }))
        .await;
    assert_eq!(status, StatusCode::CONFLICT, "{refused}");
    assert_eq!(refused["code"], "task_cycle_completed");
    server.post(&format!("{path}/reopen"), json!({})).await;
    let (status, undone) = server
        .post(&format!("{moved_path}/undo"), json!({ "revision": 4 }))
        .await;
    assert_eq!(status, StatusCode::OK, "{undone}");
    assert_eq!(undone["cycleId"], sprint["id"]);
}

#[tokio::test]
async fn a_completed_cycles_tasks_are_read_only_but_can_be_moved_out() {
    let server = TestServer::start().await;
    let project = uuid::Uuid::parse_str(&server.stored_project("app").await).unwrap();
    let sprint = cycle(&server, "Sprint").await;
    let next = cycle(&server, "Next").await;
    let (_, module) = server
        .post("/projects/app/task-modules", json!({ "name": "Importer" }))
        .await;
    let (_, label) = server.post("/task-labels", json!({ "name": "Bug" })).await;
    let done = task(
        &server,
        json!({ "title": "Shipped", "status": "done", "cycleId": sprint["id"] }),
    )
    .await;
    let id = done["id"].as_str().unwrap();
    let path = format!("/tasks/{id}");
    // A change before completing, to try undoing afterwards.
    let (status, _) = server
        .patch(&path, json!({ "revision": 1, "priority": "high" }))
        .await;
    assert_eq!(status, StatusCode::OK);
    let cycle_path = format!("/task-cycles/{}", sprint["id"].as_str().unwrap());
    let (status, _) = server
        .post(&format!("{cycle_path}/complete"), json!({}))
        .await;
    assert_eq!(status, StatusCode::OK);

    let refused = |(status, body): (StatusCode, Value)| {
        assert_eq!(status, StatusCode::CONFLICT, "{body}");
        assert_eq!(body["code"], "task_cycle_completed", "{body}");
    };
    for change in [
        json!({ "title": "Renamed" }),
        json!({ "description": "More" }),
        json!({ "status": "todo" }),
        json!({ "priority": "low" }),
        json!({ "criterion": { "action": "add", "text": "Works" } }),
        json!({ "deleted": true }),
        json!({ "atEnd": true }),
        // A no-op onBoard doesn't carry a real change through.
        json!({ "onBoard": true, "title": "Renamed" }),
        // Moving out takes no other change with it.
        json!({ "cycleId": null, "title": "Renamed" }),
    ] {
        let mut body = change.clone();
        body["revision"] = json!(2);
        refused(server.patch(&path, body).await);
    }
    refused(
        server
            .post(&format!("{path}/undo"), json!({ "revision": 2 }))
            .await,
    );
    refused(
        server
            .put(&format!("{path}/module"), json!({ "moduleId": module }))
            .await,
    );
    refused(
        server
            .put(
                &format!("{path}/labels/{}", label.as_str().unwrap()),
                json!({ "selected": true }),
            )
            .await,
    );
    refused(
        server
            .post(
                &format!("{path}/references"),
                json!({ "kind": "branch", "target": "feature/import" }),
            )
            .await,
    );
    let session = server
        .state
        .sessions
        .create(
            project,
            ahab::modules::sessions::session::model::SessionKind::Chat,
            Some("Review"),
            None,
        )
        .await
        .unwrap();
    refused(
        server
            .put(&format!("{path}/sessions/{}", session.id), json!({}))
            .await,
    );
    // What changes nothing is no change: onBoard: true (it keeps the
    // cycle), the cycle it is in, or a field's current value. Old clients
    // send onBoard with their edits.
    for no_op in [
        json!({ "onBoard": true }),
        json!({ "onBoard": true, "status": "done", "title": "Shipped" }),
        json!({ "cycleId": sprint["id"] }),
        json!({ "priority": "high", "deleted": false }),
    ] {
        let mut body = no_op.clone();
        body["revision"] = json!(2);
        let (status, same) = server.patch(&path, body).await;
        assert_eq!(status, StatusCode::OK, "{no_op}: {same}");
        assert_eq!(same["revision"], 2, "{same}");
        assert_eq!(same["cycleId"], sprint["id"], "{same}");
    }
    let (_, unchanged) = server.get(&path).await;
    assert_eq!(unchanged["revision"], 2);
    assert_eq!(unchanged["title"], "Shipped");

    // Reopening makes it editable again.
    server
        .post(&format!("{cycle_path}/reopen"), json!({}))
        .await;
    let (status, edited) = server
        .patch(&path, json!({ "revision": 2, "title": "Shipped it" }))
        .await;
    assert_eq!(status, StatusCode::OK, "{edited}");
    server
        .post(&format!("{cycle_path}/complete"), json!({}))
        .await;

    // Moving out, to an open cycle or the Backlog, is allowed on its own.
    let (status, moved) = server
        .patch(&path, json!({ "revision": 3, "cycleId": next["id"] }))
        .await;
    assert_eq!(status, StatusCode::OK, "{moved}");
    assert_eq!(moved["cycleId"], next["id"]);
    // Out of it, the task is editable; it can't go back in.
    let (status, edited) = server
        .patch(&path, json!({ "revision": 4, "status": "inReview" }))
        .await;
    assert_eq!(status, StatusCode::OK, "{edited}");
    refused(
        server
            .patch(&path, json!({ "revision": 5, "cycleId": sprint["id"] }))
            .await,
    );

    let other = task(
        &server,
        json!({ "title": "Also shipped", "status": "done", "cycleId": next["id"] }),
    )
    .await;
    let next_path = format!("/task-cycles/{}", next["id"].as_str().unwrap());
    server
        .post(&format!("{next_path}/complete"), json!({}))
        .await;
    let other_path = format!("/tasks/{}", other["id"].as_str().unwrap());
    let (status, moved) = server
        .patch(&other_path, json!({ "revision": 1, "onBoard": false }))
        .await;
    assert_eq!(status, StatusCode::OK, "{moved}");
    assert!(moved["cycleId"].is_null());
}

#[tokio::test]
async fn deleting_a_cycle_sends_its_tasks_to_the_backlog() {
    let server = TestServer::start().await;
    server.stored_project("app").await;
    let sprint = cycle(&server, "Sprint").await;
    let done = task(
        &server,
        json!({ "title": "Shipped", "status": "done", "cycleId": sprint["id"] }),
    )
    .await;
    let path = format!("/task-cycles/{}", sprint["id"].as_str().unwrap());
    let (status, _) = server.delete(&path).await;
    assert_eq!(status, StatusCode::NO_CONTENT);
    let task_path = format!("/tasks/{}", done["id"].as_str().unwrap());
    let (_, moved) = server.get(&task_path).await;
    assert!(moved["cycleId"].is_null());
    assert_eq!(moved["revision"], 2);
    assert_eq!(names(&server).await, Vec::<String>::new());
    // Undoing the move finds the cycle gone: the task stays in the Backlog.
    let (status, undone) = server
        .post(&format!("{task_path}/undo"), json!({ "revision": 2 }))
        .await;
    assert_eq!(status, StatusCode::OK, "{undone}");
    assert!(undone["cycleId"].is_null());
    let (status, _) = server.delete(&path).await;
    assert_eq!(status, StatusCode::NOT_FOUND);
}
