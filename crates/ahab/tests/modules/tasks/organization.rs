//! Task organization stays project-scoped while labels are shared across projects.
use crate::support::TestServer;
use reqwest::StatusCode;
use serde_json::{Value, json};

async fn add(server: &TestServer, path: &str, data: Value) -> String {
    let (status, result) = server.post(path, data).await;
    assert_eq!(status, StatusCode::OK, "{result}");
    result.as_str().unwrap().into()
}
#[tokio::test]
async fn task_organization_has_exclusive_types_revision_checked_undo_and_feature_gate() {
    let server = TestServer::start().await;
    server.stored_project("app").await;
    server.stored_project("other").await;
    let module = add(
        &server,
        "/projects/app/task-modules",
        json!({"name":"Importer"}),
    )
    .await;
    let catalog = server.get("/task-label-catalog").await.1;
    let group = &catalog["typeGroupId"];
    assert_eq!(catalog["labels"], json!([]));
    let bug = add(
        &server,
        "/task-labels",
        json!({"name":"Bug","groupId":group,"icon":"bug"}),
    )
    .await;
    let research = add(
        &server,
        "/task-labels",
        json!({"name":"Research","groupId":group}),
    )
    .await;
    let (status, task) = server
        .post(
            "/projects/app/tasks",
            json!({"title":"Build","typeLabelId":bug,"moduleId":module,"onBoard":false}),
        )
        .await;
    assert_eq!(status, StatusCode::CREATED, "{task}");
    let id = task["id"].as_str().unwrap();
    assert_eq!(
        server
            .put(
                &format!("/tasks/{id}/labels/{research}"),
                json!({"selected":true,"revision":1})
            )
            .await
            .0,
        StatusCode::NO_CONTENT
    );
    let list = server.get("/projects/app/task-organization").await.1;
    assert_eq!(
        list["assignments"][0],
        json!({"taskId":id,"moduleId":module,"labelIds":[research]})
    );
    assert_eq!(
        server.get("/projects/other/task-organization").await.1,
        json!({"assignments":[],"modules":[]})
    );
    assert!(
        !server
            .post(
                "/projects/other/tasks",
                json!({"title":"Rejected","moduleId":module})
            )
            .await
            .0
            .is_success()
    );
    assert_eq!(
        server.get("/projects/other/tasks").await.1["items"],
        json!([])
    );
    assert_eq!(
        server
            .put(
                &format!("/tasks/{id}/module"),
                json!({"moduleId":null,"revision":1})
            )
            .await
            .0,
        StatusCode::CONFLICT
    );
    let (status, restored) = server
        .post(&format!("/tasks/{id}/undo"), json!({"revision":2}))
        .await;
    assert_eq!(status, StatusCode::OK, "{restored}");
    assert_eq!(
        server.get("/projects/app/task-organization").await.1["assignments"][0]["labelIds"],
        json!([bug])
    );
    assert_eq!(
        server
            .delete(&format!("/projects/app/task-modules/{module}"))
            .await
            .0,
        StatusCode::NO_CONTENT
    );
    assert_eq!(
        server
            .put("/features/tasks", json!({"enabled":false}))
            .await
            .0,
        StatusCode::OK
    );
    for path in [
        "/task-label-catalog",
        "/projects/app/task-organization",
        "/projects/app/tasks",
    ] {
        let (status, problem) = server.get(path).await;
        assert_eq!(status, StatusCode::FORBIDDEN, "{path} {problem}");
        assert_eq!(problem["code"], "feature_disabled");
    }
    assert_eq!(
        server
            .put("/features/tasks", json!({"enabled":true}))
            .await
            .0,
        StatusCode::OK
    );
    assert_eq!(
        server.get("/projects/app/tasks").await.1["items"][0]["id"],
        id
    );
    assert!(
        server.get("/projects/app/task-organization").await.1["assignments"][0]["moduleId"]
            .is_null()
    );
}

#[tokio::test]
async fn task_label_definitions_preserve_assignments_when_a_group_is_deleted() {
    let server = TestServer::start().await;
    server.stored_project("app").await;
    let group = add(&server, "/task-label-groups", json!({"name":"Area"})).await;
    let label = add(
        &server,
        "/task-labels",
        json!({"name":"Frontend","groupId":group}),
    )
    .await;
    let (_, task) = server
        .post("/projects/app/tasks", json!({"title":"Test"}))
        .await;
    let id = task["id"].as_str().unwrap();
    assert_eq!(
        server
            .put(
                &format!("/tasks/{id}/labels/{label}"),
                json!({"selected":true})
            )
            .await
            .0,
        StatusCode::NO_CONTENT
    );
    assert_eq!(
        server
            .delete(&format!("/task-label-groups/{group}"))
            .await
            .0,
        StatusCode::NO_CONTENT
    );
    let catalog = server.get("/task-label-catalog").await.1;
    assert!(catalog["labels"][0]["groupId"].is_null());
    assert_eq!(
        server.get("/projects/app/task-organization").await.1["assignments"][0]["labelIds"],
        json!([label])
    );
    let type_group = catalog["typeGroupId"].as_str().unwrap();
    assert_eq!(
        server
            .delete(&format!("/task-label-groups/{type_group}"))
            .await
            .0,
        StatusCode::CONFLICT
    );
    assert_eq!(
        server
            .put(
                &format!("/task-labels/{label}"),
                json!({"name":"Moved","groupId":type_group})
            )
            .await
            .0,
        StatusCode::CONFLICT
    );
    assert_eq!(
        server
            .post("/task-labels", json!({"name":"frontend"}))
            .await
            .0,
        StatusCode::CONFLICT
    );
}

#[tokio::test]
async fn modules_keep_the_order_they_are_given() {
    let server = TestServer::start().await;
    server.stored_project("app").await;
    let mut ids = Vec::new();
    for name in ["Alpha", "Beta", "Gamma"] {
        ids.push(
            add(
                &server,
                "/projects/app/task-modules",
                json!({ "name": name }),
            )
            .await,
        );
    }
    let names = || async {
        server.get("/projects/app/task-organization").await.1["modules"]
            .as_array()
            .unwrap()
            .iter()
            .map(|module| module["name"].as_str().unwrap().to_owned())
            .collect::<Vec<_>>()
    };
    assert_eq!(names().await, ["Alpha", "Beta", "Gamma"]);
    let (status, _) = server
        .put(
            "/projects/app/task-module-order",
            json!({ "moduleIds": [ids[2], ids[0], ids[1]] }),
        )
        .await;
    assert_eq!(status, StatusCode::NO_CONTENT);
    assert_eq!(names().await, ["Gamma", "Alpha", "Beta"]);
    // A new one goes after the ordered ones; a partial order is refused.
    add(
        &server,
        "/projects/app/task-modules",
        json!({ "name": "Aardvark" }),
    )
    .await;
    assert_eq!(names().await, ["Gamma", "Alpha", "Beta", "Aardvark"]);
    let (status, refused) = server
        .put(
            "/projects/app/task-module-order",
            json!({ "moduleIds": [ids[0]] }),
        )
        .await;
    assert_eq!(status, StatusCode::CONFLICT, "{refused}");
}
