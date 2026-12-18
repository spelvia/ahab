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

#[tokio::test]
async fn a_review_has_a_summary_questions_and_replies() {
    let server = TestServer::start().await;
    server.stored_project("app").await;
    let (_, review) = server
        .post(
            "/projects/app/reviews",
            json!({"name":"feature/x","base":"main","head":"feature/x","mode":"pullRequest"}),
        )
        .await;
    let id = review["id"].as_str().unwrap().to_owned();
    assert_eq!(review["summary"], Value::Null);
    assert_eq!(review["chat"], Value::Null);

    // A summary, written and cleared.
    let path = format!("/reviews/{id}");
    let (status, summarised) = server
        .patch(&path, json!({"summary":"  # What\n\nIt renames.  "}))
        .await;
    assert_eq!(status, StatusCode::OK, "{summarised}");
    assert_eq!(summarised["summary"]["body"], "# What\n\nIt renames.");
    assert_eq!(summarised["name"], "feature/x", "the name stays");
    let listed = server.get("/projects/app/reviews").await.1;
    assert_eq!(
        listed["items"][0]["summary"]["body"],
        "# What\n\nIt renames."
    );
    let (_, cleared) = server.patch(&path, json!({"summary":""})).await;
    assert_eq!(cleared["summary"], Value::Null);
    // A chat that does not exist is refused.
    let missing = uuid::Uuid::now_v7();
    let (status, _) = server
        .patch(
            &path,
            json!({"chat":{"sessionId":missing,"chatId":missing}}),
        )
        .await;
    assert_eq!(status, StatusCode::NOT_FOUND);

    // A question on the review as a whole: no file, no lines, no diff.
    let comments = format!("/reviews/{id}/comments");
    let (status, question) = server
        .post(
            &comments,
            json!({"path":"","side":"new","startLine":7,"endLine":9,"diff":"+x",
                   "body":"How does the cache stay fresh?","kind":"question"}),
        )
        .await;
    assert_eq!(status, StatusCode::CREATED, "{question}");
    assert_eq!(question["kind"], "question");
    assert_eq!(question["path"], "");
    assert_eq!(question["startLine"], 0);
    assert_eq!(question["diff"], "");
    // A question is for the review's agent: never one to send.
    let counted = server.get(&path).await.1;
    assert_eq!(counted["comments"], 1);
    assert_eq!(counted["unsent"], 0);
    assert_eq!(counted["questions"], 1);
    // On lines, a review comment by default.
    let (_, remark) = server
        .post(
            &comments,
            json!({"path":"a.rs","side":"new","startLine":1,"endLine":1,"diff":"+a","body":"Rename"}),
        )
        .await;
    assert_eq!(remark["kind"], "review");
    let bad = json!({"path":"","side":"new","startLine":0,"endLine":0,"diff":"","body":"x","kind":"praise"});
    assert_eq!(
        server.post(&comments, bad).await.0,
        StatusCode::UNPROCESSABLE_ENTITY
    );

    // Replies, in order, kept with their comment.
    let question_id = question["id"].as_str().unwrap();
    let replies = format!("/review-comments/{question_id}/replies");
    let (status, reply) = server
        .post(&replies, json!({"body":"It is cleared on write."}))
        .await;
    assert_eq!(status, StatusCode::CREATED, "{reply}");
    assert_eq!(reply["author"], "person");
    server.post(&replies, json!({"body":"Thanks"})).await;
    let listed = server.get(&comments).await.1;
    let first = &listed["items"][0];
    assert_eq!(first["replies"].as_array().unwrap().len(), 2);
    assert_eq!(first["replies"][0]["body"], "It is cleared on write.");
    assert_eq!(listed["items"][1]["replies"], json!([]));
    // A person's reply does not answer it; only the agent's does.
    assert_eq!(server.get(&path).await.1["questions"], 1);
    assert_eq!(
        server
            .delete(&format!(
                "/review-replies/{}",
                reply["id"].as_str().unwrap()
            ))
            .await
            .0,
        StatusCode::NO_CONTENT
    );
    assert_eq!(
        server.get(&comments).await.1["items"][0]["replies"]
            .as_array()
            .unwrap()
            .len(),
        1
    );
    // A comment's replies go with it.
    assert_eq!(
        server
            .delete(&format!("/review-comments/{question_id}"))
            .await
            .0,
        StatusCode::NO_CONTENT
    );
    assert_eq!(
        server.post(&replies, json!({"body":"Late"})).await.0,
        StatusCode::NOT_FOUND
    );
}

#[tokio::test]
async fn a_review_takes_in_other_repositories_as_its_parts() {
    let server = TestServer::start().await;
    server.stored_project("app").await;
    let (_, review) = server
        .post(
            "/projects/app/reviews",
            json!({"name":"feature/x","base":"main","head":"feature/x","mode":"pullRequest"}),
        )
        .await;
    let id = review["id"].as_str().unwrap().to_owned();
    assert_eq!(review["parts"], json!([]));
    assert_eq!(review["partOf"], Value::Null);

    // Another repository's comparison becomes its part: a review of its own.
    let api = json!({"repository":"api","name":"feature/x","base":"main",
                     "head":"feature/x","mode":"pullRequest"});
    let parts = format!("/reviews/{id}/parts");
    let (status, joined) = server.post(&parts, api.clone()).await;
    assert_eq!(status, StatusCode::OK, "{joined}");
    let part = joined["parts"][0].as_str().unwrap().to_owned();
    let (_, shown) = server.get(&format!("/reviews/{part}")).await;
    assert_eq!(shown["repository"], "api");
    assert_eq!(shown["partOf"], id.as_str());
    // Started again on its own, it is the same review, still a part.
    let (_, again) = server.post("/projects/app/reviews", api.clone()).await;
    assert_eq!(again["id"], part.as_str());
    assert_eq!(again["partOf"], id.as_str());
    // Asked twice: taken in once.
    let (_, twice) = server.post(&parts, api).await;
    assert_eq!(twice["parts"].as_array().unwrap().len(), 1);

    // In order; one per repository; never the review's own.
    let web = json!({"repository":"web","name":"main","base":"main","mode":"pullRequest"});
    let (_, joined) = server.post(&parts, web).await;
    assert_eq!(joined["parts"].as_array().unwrap().len(), 2);
    assert_eq!(joined["parts"][0], part.as_str());
    let other_api = json!({"repository":"api","name":"fix","base":"main","head":"fix",
                           "mode":"pullRequest"});
    assert_eq!(
        server.post(&parts, other_api).await.0,
        StatusCode::UNPROCESSABLE_ENTITY
    );
    let own = json!({"name":"fix","base":"main","head":"fix","mode":"pullRequest"});
    assert_eq!(
        server.post(&parts, own).await.0,
        StatusCode::UNPROCESSABLE_ENTITY
    );
    // A part holds none of its own.
    let deeper = json!({"repository":"lib","name":"x","base":"main","head":"x",
                        "mode":"pullRequest"});
    assert_eq!(
        server
            .post(&format!("/reviews/{part}/parts"), deeper)
            .await
            .0,
        StatusCode::UNPROCESSABLE_ENTITY
    );
    let listed = server.get("/projects/app/reviews").await.1;
    let mine = listed["items"]
        .as_array()
        .unwrap()
        .iter()
        .find(|item| item["id"] == id.as_str())
        .unwrap();
    assert_eq!(mine["parts"].as_array().unwrap().len(), 2);

    // A part comes out of it with its own removal; the review goes with its parts.
    let web_part = joined["parts"][1].as_str().unwrap().to_owned();
    assert_eq!(
        server.delete(&format!("/reviews/{web_part}")).await.0,
        StatusCode::NO_CONTENT
    );
    assert_eq!(
        server.get(&format!("/reviews/{id}")).await.1["parts"],
        json!([part])
    );
    assert_eq!(
        server.delete(&format!("/reviews/{id}")).await.0,
        StatusCode::NO_CONTENT
    );
    assert_eq!(
        server.get(&format!("/reviews/{part}")).await.0,
        StatusCode::NOT_FOUND
    );
    assert_eq!(
        server.get("/projects/app/reviews").await.1["items"],
        json!([])
    );
}

#[tokio::test]
async fn a_review_lets_go_of_its_own_repository() {
    let server = TestServer::start().await;
    server.stored_project("app").await;
    let (_, review) = server
        .post(
            "/projects/app/reviews",
            json!({"name":"feature/x","base":"main","head":"feature/x","mode":"pullRequest"}),
        )
        .await;
    let id = review["id"].as_str().unwrap().to_owned();
    let own = format!("/reviews/{id}/repository");
    // Alone, nothing takes its place: deleting it is the way.
    assert_eq!(
        server.delete(&own).await.0,
        StatusCode::UNPROCESSABLE_ENTITY
    );
    server
        .patch(&format!("/reviews/{id}"), json!({"summary":"# Both"}))
        .await;
    let comment = |body: &str| {
        json!({"path":"src/main.rs","side":"new","startLine":1,"endLine":1,
               "diff":"+x","body":body})
    };
    server
        .post(&format!("/reviews/{id}/comments"), comment("Own"))
        .await;
    let parts = format!("/reviews/{id}/parts");
    let (_, joined) = server
        .post(
            &parts,
            json!({"repository":"api","name":"fix","base":"main","head":"fix",
                   "mode":"pullRequest"}),
        )
        .await;
    let api = joined["parts"][0].as_str().unwrap().to_owned();
    server
        .post(&format!("/reviews/{api}/comments"), comment("Api"))
        .await;
    let (_, joined) = server
        .post(
            &parts,
            json!({"repository":"web","name":"main","base":"main","mode":"pullRequest"}),
        )
        .await;
    let web = joined["parts"][1].as_str().unwrap().to_owned();

    // Its first part takes its place, comments and all; the review keeps its
    // ID, summary and other parts.
    let (status, now) = server.delete(&own).await;
    assert_eq!(status, StatusCode::OK, "{now}");
    assert_eq!(now["id"], id.as_str());
    assert_eq!(now["repository"], "api");
    assert_eq!(now["head"], "fix");
    assert_eq!(now["summary"]["body"], "# Both");
    assert_eq!(now["parts"], json!([web]));
    let left = server.get(&format!("/reviews/{id}/comments")).await.1;
    let bodies: Vec<_> = left["items"]
        .as_array()
        .unwrap()
        .iter()
        .map(|item| item["body"].clone())
        .collect();
    assert_eq!(bodies, vec![json!("Api")]);
    assert_eq!(
        server.get(&format!("/reviews/{api}")).await.0,
        StatusCode::NOT_FOUND
    );
    // The comparison it left is free to review again.
    let (status, _) = server
        .post(
            "/projects/app/reviews",
            json!({"name":"feature/x","base":"main","head":"feature/x","mode":"pullRequest"}),
        )
        .await;
    assert_eq!(status, StatusCode::OK);
    // A part has no own repository to let go of: its removal takes it out.
    assert_eq!(
        server.delete(&format!("/reviews/{web}/repository")).await.0,
        StatusCode::UNPROCESSABLE_ENTITY
    );
    let kinds = server.get(&format!("/reviews/{id}/events")).await.1;
    let last = kinds["items"].as_array().unwrap().last().unwrap().clone();
    assert_eq!(last["kind"], "part");
    assert_eq!(last["data"]["removed"], "");
}

#[tokio::test]
async fn reviews_switched_off_are_refused() {
    let server = TestServer::start().await;
    server.stored_project("app").await;
    let start = json!({"name":"x","base":"main","head":"x","mode":"pullRequest"});
    let (_, review) = server.post("/projects/app/reviews", start.clone()).await;
    let id = review["id"].as_str().unwrap().to_owned();
    server
        .put("/features/reviews", json!({"enabled": false}))
        .await;
    for path in ["/projects/app/reviews".to_owned(), format!("/reviews/{id}")] {
        let (status, problem) = server.get(&path).await;
        assert_eq!(status, StatusCode::FORBIDDEN, "{path} {problem}");
        assert_eq!(problem["code"], "feature_disabled");
        assert_eq!(
            problem["detail"],
            "Reviews is disabled in Settings → Features."
        );
    }
    assert_eq!(
        server.post("/projects/app/reviews", start).await.0,
        StatusCode::FORBIDDEN
    );
    // Back on, as they were.
    server
        .put("/features/reviews", json!({"enabled": true}))
        .await;
    assert_eq!(
        server.get(&format!("/reviews/{id}")).await.0,
        StatusCode::OK
    );
}

#[tokio::test]
async fn a_review_keeps_its_activity() {
    let server = TestServer::start().await;
    server.stored_project("app").await;
    let (_, review) = server
        .post(
            "/projects/app/reviews",
            json!({"name":"feature/x","base":"main","head":"feature/x","mode":"pullRequest"}),
        )
        .await;
    let id = review["id"].as_str().unwrap().to_owned();
    let events = format!("/reviews/{id}/events");
    assert_eq!(server.get(&events).await.1["items"], json!([]));

    let path = format!("/reviews/{id}");
    server.patch(&path, json!({"summary":"# Intro"})).await;
    // The same summary again is nothing new.
    server.patch(&path, json!({"summary":"# Intro"})).await;
    server.patch(&path, json!({"name":"feature/y"})).await;
    let (status, _) = server.patch(&path, json!({"base":"develop"})).await;
    assert_eq!(status, StatusCode::OK);
    let (status, moved) = server.patch(&path, json!({"head":"feature/z"})).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(moved["head"], "feature/z");
    let api = json!({"repository":"api","name":"feature/x","base":"main",
                     "head":"feature/x","mode":"pullRequest"});
    let (_, joined) = server.post(&format!("/reviews/{id}/parts"), api).await;
    let part = joined["parts"][0].as_str().unwrap().to_owned();
    // What happens to a part shows in the whole review's activity.
    server
        .patch(&format!("/reviews/{part}"), json!({"base":"develop"}))
        .await;
    let (_, comment) = server
        .post(
            &format!("/reviews/{id}/comments"),
            json!({"path":"","side":"new","startLine":0,"endLine":0,"diff":"","body":"Tidy"}),
        )
        .await;
    let comment = comment["id"].as_str().unwrap().to_owned();
    let sent = format!("/review-comments/{comment}");
    server.patch(&sent, json!({"sentTo":"Agent"})).await;
    // Sent once: sent again, it is not noted twice.
    server.patch(&sent, json!({"sentTo":"Agent"})).await;
    server
        .post(&format!("/reviews/{id}/archive"), json!({}))
        .await;
    server
        .post(&format!("/reviews/{id}/unarchive"), json!({}))
        .await;

    let (status, listed) = server.get(&events).await;
    assert_eq!(status, StatusCode::OK, "{listed}");
    let items = listed["items"].as_array().unwrap();
    let kinds: Vec<&str> = items.iter().map(|e| e["kind"].as_str().unwrap()).collect();
    assert_eq!(
        kinds,
        [
            "summary",
            "renamed",
            "base",
            "head",
            "part",
            "base",
            "sent",
            "archived",
            "unarchived"
        ]
    );
    assert_eq!(items[0]["data"], json!({"written": true}));
    assert_eq!(items[0]["actor"], "person");
    assert_eq!(
        items[1]["data"],
        json!({"from":"feature/x","to":"feature/y"})
    );
    assert_eq!(items[2]["data"], json!({"from":"main","to":"develop"}));
    assert_eq!(
        items[3]["data"],
        json!({"from":"feature/x","to":"feature/z"})
    );
    assert_eq!(items[4]["data"], json!({"added":"api","review":part}));
    assert_eq!(items[5]["reviewId"], part.as_str());
    assert_eq!(items[6]["data"], json!({"comment":comment,"to":"Agent"}));

    // A part taken out shows on the review it was in.
    server.delete(&format!("/reviews/{part}")).await;
    let (_, listed) = server.get(&events).await;
    let last = listed["items"].as_array().unwrap().last().unwrap().clone();
    assert_eq!(last["kind"], "part");
    assert_eq!(last["data"], json!({"removed":"api","review":part}));
}

/// Starts a review of `head` (in `repository`, if given), its last activity
/// `days_ago` days back.
async fn old_review(
    server: &TestServer,
    head: &str,
    repository: Option<&str>,
    days_ago: i64,
) -> String {
    let mut comparison = json!({"name":head,"base":"main","head":head,"mode":"pullRequest"});
    if let Some(repository) = repository {
        comparison["repository"] = json!(repository);
    }
    let (_, review) = server.post("/projects/app/reviews", comparison).await;
    let id = review["id"].as_str().unwrap().to_owned();
    set_activity(server, &id, days_ago).await;
    id
}

async fn set_activity(server: &TestServer, id: &str, days_ago: i64) {
    let at = ahab::shared::time::Clock::now(&server.clock) - time::Duration::days(days_ago);
    sqlx::query("UPDATE reviews SET updated_at=$1 WHERE id=$2")
        .bind(ahab::shared::time::to_unix_micros(at))
        .bind(id)
        .execute(&server.db())
        .await
        .unwrap();
}

#[tokio::test]
async fn reviews_left_alone_are_archived_until_taken_up_again() {
    let server = TestServer::start().await;
    server.stored_project("app").await;
    let (status, body) = server
        .patch("/settings/reviews", json!({ "autoArchiveDays": 7 }))
        .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    let old = old_review(&server, "old", None, 30).await;
    let recent = old_review(&server, "recent", None, 2).await;
    // Comments to send, or a question unanswered: kept, however old.
    let unsent = old_review(&server, "unsent", None, 0).await;
    let comment = json!({"path":"","side":"new","startLine":0,"endLine":0,"diff":"","body":"Look"});
    server
        .post(&format!("/reviews/{unsent}/comments"), comment)
        .await;
    set_activity(&server, &unsent, 30).await;
    // Across repositories: a part's activity counts, and they go together.
    let whole = old_review(&server, "whole", None, 30).await;
    let (_, joined) = server
        .post(
            &format!("/reviews/{whole}/parts"),
            json!({"repository":"api","name":"whole","base":"main","head":"whole","mode":"pullRequest"}),
        )
        .await;
    let part = joined["parts"][0].as_str().unwrap().to_owned();
    set_activity(&server, &whole, 30).await;
    set_activity(&server, &part, 3).await;

    assert_eq!(server.state.reviews.sweep().await.unwrap(), 1);
    let review = |id: String| {
        let server = &server;
        async move { server.get(&format!("/reviews/{id}")).await.1 }
    };
    let archived = review(old.clone()).await;
    assert!(archived["archivedAt"].is_string(), "{archived}");
    assert_eq!(archived["autoArchived"], true);
    for kept in [&recent, &unsent, &whole, &part] {
        assert!(review(kept.clone()).await["archivedAt"].is_null(), "{kept}");
    }
    assert_eq!(server.state.reviews.sweep().await.unwrap(), 0);

    // New activity brings it back: a comment on it.
    let comment =
        json!({"path":"","side":"new","startLine":0,"endLine":0,"diff":"","body":"Again"});
    let (status, _) = server
        .post(&format!("/reviews/{old}/comments"), comment)
        .await;
    assert_eq!(status, StatusCode::CREATED);
    assert!(review(old.clone()).await["archivedAt"].is_null());

    // By hand: a part takes its whole review along, and either brings both back.
    let (status, by_hand) = server
        .post(&format!("/reviews/{part}/archive"), json!({}))
        .await;
    assert_eq!(status, StatusCode::OK, "{by_hand}");
    assert!(by_hand["archivedAt"].is_string());
    assert!(by_hand.get("autoArchived").is_none(), "{by_hand}");
    assert!(review(whole.clone()).await["archivedAt"].is_string());
    let (status, back) = server
        .post(&format!("/reviews/{whole}/unarchive"), json!({}))
        .await;
    assert_eq!(status, StatusCode::OK, "{back}");
    assert!(back["archivedAt"].is_null());
    assert!(review(part.clone()).await["archivedAt"].is_null());

    // Opening it again (starting its comparison) leaves it where it is.
    server
        .post(&format!("/reviews/{recent}/archive"), json!({}))
        .await;
    old_review(&server, "recent", None, 2).await;
    assert!(review(recent).await["archivedAt"].is_string());
}

#[tokio::test]
async fn a_review_started_from_a_task_takes_its_title() {
    let server = TestServer::start().await;
    server.stored_project("app").await;
    // Started from its branch: named after it.
    let branch = json!({"name":"feature/x","base":"main","head":"feature/x","mode":"pullRequest"});
    let (_, review) = server.post("/projects/app/reviews", branch).await;
    let id = review["id"].as_str().unwrap().to_owned();
    assert_eq!(review["name"], "feature/x");
    // Started again from its task: renamed after the task, and noted.
    let titled = json!({"name":"Sign in with a passkey","base":"main","head":"feature/x",
                        "mode":"pullRequest"});
    let (status, renamed) = server.post("/projects/app/reviews", titled.clone()).await;
    assert_eq!(status, StatusCode::OK, "{renamed}");
    assert_eq!(renamed["id"], id.as_str());
    assert_eq!(renamed["name"], "Sign in with a passkey");
    let (_, events) = server.get(&format!("/reviews/{id}/events")).await;
    assert_eq!(events["items"][0]["kind"], "renamed");
    assert_eq!(
        events["items"][0]["data"],
        json!({"from": "feature/x", "to": "Sign in with a passkey"})
    );
    // A name someone chose stays.
    server
        .patch(&format!("/reviews/{id}"), json!({"name":"Passkeys"}))
        .await;
    let (_, kept) = server.post("/projects/app/reviews", titled).await;
    assert_eq!(kept["name"], "Passkeys");
}
