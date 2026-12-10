use crate::support::TestServer;
use reqwest::StatusCode;
use serde_json::json;

#[tokio::test]
async fn issue_imports_preserve_local_changes_and_deduplicate_concurrent_retries() {
    let server = TestServer::start().await;
    server.stored_project("app").await;
    let input = json!({"provider":"github","content":json!([{"title":"Build","body":"First","state":"CLOSED","url":"https://code.example/o/r/issues/15"}]).to_string()});
    let path = "/projects/app/issue-imports";
    let (a, b) = tokio::join!(server.post(path, input.clone()), server.post(path, input));
    assert_eq!(a.0, StatusCode::OK, "{}", a.1);
    assert_eq!(b.0, StatusCode::OK, "{}", b.1);
    assert_eq!(
        a.1["created"].as_u64().unwrap() + b.1["created"].as_u64().unwrap(),
        1
    );
    let list = server.get("/projects/app/tasks").await.1;
    let task = &list["items"][0];
    assert_eq!(task["status"], "done");
    assert_eq!(task["onBoard"], false);
    assert_eq!(task["number"], 1);
    let id = task["id"].as_str().unwrap();
    let refs = format!("/tasks/{id}/references");
    assert_eq!(server.get(&refs).await.1["source"]["provider"], "github");
    for link in [
        json!({"kind":"branch","target":"feature/import","repository":"ui"}),
        json!({"kind":"branch","target":"feature/import","repository":"ui"}),
        json!({"kind":"pullRequest","target":"https://code.example/o/r/-/merge_requests/12"}),
    ] {
        assert_eq!(server.post(&refs, link).await.0, StatusCode::NO_CONTENT);
    }
    for link in [
        json!({"kind":"pullRequest","target":"https://user:token@code.example/o/r/pull/42"}),
        json!({"kind":"pullRequest","target":"javascript:void(0)"}),
        json!({"kind":"branch","target":"foo..bar"}),
        json!({"kind":"branch","target":"some","repository":"../elsewhere"}),
    ] {
        assert_eq!(
            server.post(&refs, link).await.0,
            StatusCode::UNPROCESSABLE_ENTITY
        );
    }
    let links = server.get(&refs).await.1["links"]
        .as_array()
        .unwrap()
        .clone();
    assert_eq!(links.len(), 2);
    assert_eq!(
        server
            .delete(&format!("{refs}/{}", links[0]["id"].as_str().unwrap()))
            .await
            .0,
        StatusCode::NO_CONTENT
    );
    assert_eq!(
        server.get(&refs).await.1["links"].as_array().unwrap().len(),
        1
    );
    let revision = server.get(&format!("/tasks/{id}")).await.1["revision"]
        .as_i64()
        .unwrap();
    let (status, body) = server
        .post(&format!("/tasks/{id}/undo"), json!({"revision":revision}))
        .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(
        server.get(&refs).await.1["links"].as_array().unwrap().len(),
        2
    );
    let (status,result)=server.post(path,json!({"provider":"gitlab","content":"Title,Description,State,URL\r\nGitLab issue,\"Why,\nnow\",Open,https://gitlab.example/g/p/-/issues/7\r\n"})).await;
    assert_eq!(status, StatusCode::OK, "{result}");
    assert_eq!(result["created"], 1);
    let (status,result)=server.post(path,json!({"provider":"jira","site":"https://tracker.example/jira/","content":"Summary,Issue key,Status\nJira issue,AHAB-16,In Review\n"})).await;
    assert_eq!(status, StatusCode::OK, "{result}");
    let (status,_)=server.post(path,json!({"provider":"jira","site":"https://tracker.example","content":"Summary,Issue key\nWould create,AHAB-91\nInvalid,../bad"})).await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);
    let list = server.get("/projects/app/tasks").await.1;
    assert_eq!(list["items"].as_array().unwrap().len(), 3);
    assert!(
        list["items"]
            .as_array()
            .unwrap()
            .iter()
            .any(|t| t["description"] == "Why,\nnow")
    );
    let jira = list["items"]
        .as_array()
        .unwrap()
        .iter()
        .find(|t| t["title"] == "Jira issue")
        .unwrap();
    assert_eq!(jira["status"], "inReview");
    assert_eq!(
        server
            .get(&format!(
                "/tasks/{}/references",
                jira["id"].as_str().unwrap()
            ))
            .await
            .1["source"]["url"],
        "https://tracker.example/jira/browse/AHAB-16"
    );
}

#[tokio::test]
async fn a_task_links_any_issue_by_its_address() {
    let server = TestServer::start().await;
    server.stored_project("app").await;
    let (_, task) = server
        .post("/projects/app/tasks", json!({"title":"Linked"}))
        .await;
    let refs = format!("/tasks/{}/references", task["id"].as_str().unwrap());
    let jira = json!({"kind":"url","target":"https://tracker.example/browse/AHAB-16/"});
    assert_eq!(server.post(&refs, jira).await.0, StatusCode::NO_CONTENT);
    let bad = json!({"kind":"url","target":"javascript:void(0)"});
    assert_eq!(
        server.post(&refs, bad).await.0,
        StatusCode::UNPROCESSABLE_ENTITY
    );
    let links = server.get(&refs).await.1["links"].clone();
    assert_eq!(links[0]["kind"], "url");
    assert_eq!(links[0]["target"], "https://tracker.example/browse/AHAB-16");
}

#[tokio::test]
async fn a_task_lists_its_own_and_its_sub_tasks_branches_and_commits() {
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
    // A branch on the project's own folder, and a worktree's for the sub-task.
    for (task, link) in [
        (&top, json!({"kind":"branch","target":"feature/tasks"})),
        (
            &sub,
            json!({"kind":"branch","target":"feature/part","repository":"wt-part"}),
        ),
    ] {
        let (status, _) = server
            .post(&format!("/tasks/{task}/references"), link)
            .await;
        assert_eq!(status, StatusCode::NO_CONTENT);
    }
    let branches = server.get(&format!("/tasks/{top}/branches")).await.1;
    assert_eq!(branches["items"][0]["branch"], "feature/tasks");
    assert_eq!(branches["items"][0]["taskId"], top.as_str());
    assert_eq!(branches["items"][1]["branch"], "feature/part");
    assert_eq!(branches["items"][1]["repository"], "wt-part");
    assert_eq!(branches["items"][1]["taskId"], sub.as_str());
    let own = server.get(&format!("/tasks/{sub}/branches")).await.1;
    assert_eq!(own["items"].as_array().unwrap().len(), 1);

    // Commits: oldest first, each once; linking again keeps their place.
    let (a, b) = ("a".repeat(40), "B".repeat(40));
    let commits = format!("/tasks/{sub}/commits");
    let body = json!({"repository":"wt-part","commits":[
        {"sha":a,"summary":"First\nmore"},
        {"sha":b,"summary":"Second"},
        {"sha":a,"summary":"First"},
    ]});
    assert_eq!(server.post(&commits, body).await.0, StatusCode::NO_CONTENT);
    let again = json!({"commits":[{"sha":b,"summary":"Second"}]});
    assert_eq!(server.post(&commits, again).await.0, StatusCode::NO_CONTENT);
    let listed = server.get(&format!("/tasks/{top}/commits")).await.1;
    let items = listed["items"].as_array().unwrap();
    assert_eq!(items.len(), 2);
    assert_eq!(items[0]["sha"], a);
    assert_eq!(items[0]["summary"], "First");
    assert_eq!(items[0]["repository"], "wt-part");
    assert_eq!(items[0]["taskId"], sub.as_str());
    assert_eq!(items[0]["linkedBy"]["kind"], "person");
    assert_eq!(items[1]["sha"], b.to_lowercase());

    let bad = json!({"commits":[{"sha":"abc123","summary":"Short"}]});
    assert_eq!(
        server.post(&commits, bad).await.0,
        StatusCode::UNPROCESSABLE_ENTITY
    );
    let outside = json!({"repository":"../elsewhere","commits":[{"sha":a,"summary":"x"}]});
    assert_eq!(
        server.post(&commits, outside).await.0,
        StatusCode::UNPROCESSABLE_ENTITY
    );
    assert_eq!(
        server.delete(&format!("{commits}/{a}")).await.0,
        StatusCode::NO_CONTENT
    );
    let left = server.get(&commits).await.1;
    assert_eq!(left["items"].as_array().unwrap().len(), 1);
}
