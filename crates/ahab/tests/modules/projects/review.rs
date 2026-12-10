use crate::support::TestServer;
use reqwest::StatusCode;
use serde_json::{Value, json};

#[tokio::test]
async fn a_comparison_is_kept_as_a_review_with_its_comments() {
    let server = TestServer::start().await;
    server.stored_project("app").await;
    let comparison =
        json!({"name":"feature/x","base":"main","head":"feature/x","mode":"pullRequest"});
    let (status, review) = server
        .post("/projects/app/reviews", comparison.clone())
        .await;
    assert_eq!(status, StatusCode::OK, "{review}");
    let id = review["id"].as_str().unwrap().to_owned();
    assert_eq!(review["comments"], 0);
    // The same comparison again: the same review.
    let (_, again) = server
        .post("/projects/app/reviews", comparison.clone())
        .await;
    assert_eq!(again["id"], id.as_str());
    assert_eq!(again["fork"], Value::Null);
    // Where the head left the base, as seen: kept, and kept up to date.
    let mut seen = comparison.clone();
    seen["fork"] = json!("ABC1234");
    let (_, forked) = server.post("/projects/app/reviews", seen.clone()).await;
    assert_eq!(forked["fork"], "abc1234");
    seen["fork"] = json!("def5678");
    server.post("/projects/app/reviews", seen.clone()).await;
    let (_, kept) = server.post("/projects/app/reviews", comparison).await;
    assert_eq!(kept["fork"], "def5678", "kept when not given");
    seen["fork"] = json!("main^");
    assert_eq!(
        server.post("/projects/app/reviews", seen).await.0,
        StatusCode::UNPROCESSABLE_ENTITY
    );

    let comments = format!("/reviews/{id}/comments");
    let comment = json!({
        "path":"src/main.rs","side":"new","startLine":3,"endLine":5,
        "diff":"+fn main() {}","body":"Name this better","headCommit":"a".repeat(40),
    });
    let (status, written) = server.post(&comments, comment).await;
    assert_eq!(status, StatusCode::CREATED, "{written}");
    assert_eq!(written["headCommit"], "a".repeat(40));
    let bad = json!({"path":"x","side":"new","startLine":4,"endLine":2,"diff":"","body":"x"});
    assert_eq!(
        server.post(&comments, bad).await.0,
        StatusCode::UNPROCESSABLE_ENTITY
    );
    let listed = server.get("/projects/app/reviews").await.1;
    assert_eq!(listed["items"][0]["comments"], 1);
    assert_eq!(listed["items"][0]["unsent"], 1);

    let path = format!("/review-comments/{}", written["id"].as_str().unwrap());
    let (status, sent) = server.patch(&path, json!({"sentTo":"Fix the names"})).await;
    assert_eq!(status, StatusCode::OK, "{sent}");
    assert_eq!(server.get(&format!("/reviews/{id}")).await.1["unsent"], 0);
    assert_eq!(server.delete(&path).await.0, StatusCode::NO_CONTENT);
    assert!(
        server.get(&comments).await.1["items"]
            .as_array()
            .unwrap()
            .is_empty()
    );
    assert_eq!(
        server.delete(&format!("/reviews/{id}")).await.0,
        StatusCode::NO_CONTENT
    );
    assert_eq!(
        server.get(&format!("/reviews/{id}")).await.0,
        StatusCode::NOT_FOUND
    );
}

#[tokio::test]
async fn a_task_lists_its_own_and_its_sub_tasks_reviews() {
    let server = TestServer::start().await;
    server.stored_project("app").await;
    let (_, top) = server
        .post("/projects/app/tasks", json!({"title":"Feature"}))
        .await;
    let top = top["id"].as_str().unwrap().to_owned();
    let (_, sub) = server
        .post(
            "/projects/app/tasks",
            json!({"title":"Part","parentId":top}),
        )
        .await;
    let sub = sub["id"].as_str().unwrap().to_owned();
    let (_, review) = server
        .post(
            "/projects/app/reviews",
            json!({"name":"part","base":"main","head":"part","mode":"pullRequest"}),
        )
        .await;
    let review = review["id"].as_str().unwrap().to_owned();
    let link = format!("/tasks/{sub}/reviews/{review}");
    assert_eq!(server.put(&link, json!({})).await.0, StatusCode::NO_CONTENT);
    let listed = server.get(&format!("/tasks/{top}/reviews")).await.1;
    assert_eq!(listed["items"][0]["taskId"], sub.as_str());
    assert_eq!(listed["items"][0]["head"], "part");
    assert_eq!(listed["items"][0]["reviewId"], review.as_str());

    // Another project's review is refused.
    server.stored_project("other").await;
    let (_, foreign) = server
        .post(
            "/projects/other/reviews",
            json!({"name":"x","base":"main","mode":"direct"}),
        )
        .await;
    let (status, _) = server
        .put(
            &format!("/tasks/{sub}/reviews/{}", foreign["id"].as_str().unwrap()),
            json!({}),
        )
        .await;
    assert_eq!(status, StatusCode::CONFLICT);

    assert_eq!(server.delete(&link).await.0, StatusCode::NO_CONTENT);
    assert!(
        server.get(&format!("/tasks/{top}/reviews")).await.1["items"]
            .as_array()
            .unwrap()
            .is_empty()
    );
    // Unlinked, the review is kept.
    assert_eq!(
        server.get(&format!("/reviews/{review}")).await.0,
        StatusCode::OK
    );
}
