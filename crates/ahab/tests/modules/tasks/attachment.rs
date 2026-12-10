use crate::support::TestServer;
use reqwest::{StatusCode, header};
use serde_json::{Value, json};

async fn upload(server: &TestServer, task: &str, name: &str, bytes: &[u8]) -> (StatusCode, Value) {
    let response = server
        .http()
        .post(format!(
            "{}/api/v1/tasks/{task}/attachments?name={name}",
            server.url
        ))
        .header(header::CONTENT_TYPE, "application/octet-stream")
        .body(bytes.to_vec())
        .send()
        .await
        .unwrap();
    let status = response.status();
    (status, response.json().await.unwrap_or(Value::Null))
}

#[tokio::test]
async fn attachments_are_kept_on_the_server_and_served_back() {
    let server = TestServer::start().await;
    server.stored_project("app").await;
    let (_, task) = server
        .post("/projects/app/tasks", json!({"title": "Shot"}))
        .await;
    let id = task["id"].as_str().unwrap();

    let (status, image) = upload(&server, id, "my%20shot.png", b"\x89PNG fake").await;
    assert_eq!(status, StatusCode::CREATED, "{image}");
    assert_eq!(image["name"], "my shot.png");
    assert_eq!(image["contentType"], "image/png");
    assert_eq!(image["size"], 9);
    assert_eq!(image["addedBy"]["kind"], "person");
    let url = image["url"].as_str().unwrap();
    assert!(url.ends_with("/my%20shot.png"), "{url}");
    assert_eq!(image["markdown"], format!("![my shot.png]({url})"));

    let (_, script) = upload(&server, id, "../run.sh", b"echo hi").await;
    assert_eq!(script["name"], "run.sh");
    assert!(
        script["markdown"]
            .as_str()
            .unwrap()
            .starts_with("[run.sh](")
    );

    // The bytes come back as they went in; an image shows in place, other
    // files download.
    let response = server
        .http()
        .get(format!("{}{url}", server.url))
        .send()
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::OK);
    assert_eq!(response.headers()[header::CONTENT_TYPE], "image/png");
    assert_eq!(response.headers()[header::CONTENT_DISPOSITION], "inline");
    assert_eq!(
        response.headers()[header::X_CONTENT_TYPE_OPTIONS],
        "nosniff"
    );
    assert_eq!(&response.bytes().await.unwrap()[..], b"\x89PNG fake");
    let response = server
        .http()
        .get(format!("{}{}", server.url, script["url"].as_str().unwrap()))
        .send()
        .await
        .unwrap();
    assert_eq!(
        response.headers()[header::CONTENT_DISPOSITION],
        "attachment"
    );

    let (_, list) = server.get(&format!("/tasks/{id}/attachments")).await;
    assert_eq!(list["items"].as_array().unwrap().len(), 2);
    assert_eq!(list["items"][0]["id"], image["id"]);

    // Kept on disk, under the task, named by ID.
    let stored: String = sqlx::query_scalar("SELECT path FROM task_attachments WHERE id=$1")
        .bind(image["id"].as_str().unwrap())
        .fetch_one(&server.db())
        .await
        .unwrap();
    assert_eq!(stored, format!("{id}/{}", image["id"].as_str().unwrap()));

    // Another task's ID does not reach it.
    let (_, other) = server
        .post("/projects/app/tasks", json!({"title": "Other"}))
        .await;
    let elsewhere = url.replace(id, other["id"].as_str().unwrap());
    let response = server
        .http()
        .get(format!("{}{elsewhere}", server.url))
        .send()
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::NOT_FOUND);

    // Empty files are refused.
    assert_eq!(
        upload(&server, id, "empty.txt", b"").await.0,
        StatusCode::UNPROCESSABLE_ENTITY
    );

    // Removed, it is gone from the list and the disk.
    let (status, _) = server
        .delete(&format!(
            "/tasks/{id}/attachments/{}",
            image["id"].as_str().unwrap()
        ))
        .await;
    assert_eq!(status, StatusCode::NO_CONTENT);
    let response = server
        .http()
        .get(format!("{}{url}", server.url))
        .send()
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::NOT_FOUND);
    let (_, list) = server.get(&format!("/tasks/{id}/attachments")).await;
    assert_eq!(list["items"].as_array().unwrap().len(), 1);
}
