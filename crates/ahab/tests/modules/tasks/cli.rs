//! Exercise the actual CLI and stdio transport against one isolated server.
use std::process::Stdio;
use std::time::Duration;

use serde_json::{Value, json};
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader, Lines};
use tokio::process::{ChildStdin, ChildStdout, Command};

use crate::support::TestServer;

async fn write(input: &mut ChildStdin, value: Value) {
    input
        .write_all(format!("{value}\n").as_bytes())
        .await
        .unwrap();
    input.flush().await.unwrap();
}

async fn reply(output: &mut Lines<BufReader<ChildStdout>>, id: i32) -> Value {
    tokio::time::timeout(Duration::from_secs(5), async {
        loop {
            let line = output.next_line().await.unwrap().unwrap();
            let msg: Value = serde_json::from_str(&line).unwrap();
            if msg["id"] == id {
                assert!(msg.get("error").is_none(), "{msg}");
                return msg["result"].clone();
            }
        }
    })
    .await
    .unwrap()
}

async fn raw_reply(output: &mut Lines<BufReader<ChildStdout>>, id: i32) -> Value {
    tokio::time::timeout(Duration::from_secs(5), async {
        loop {
            let line = output.next_line().await.unwrap().unwrap();
            let msg: Value = serde_json::from_str(&line).unwrap();
            if msg["id"] == id {
                return msg;
            }
        }
    })
    .await
    .unwrap()
}

#[tokio::test]
async fn the_cli_and_stdio_tools_share_state_and_honour_the_feature_switch() {
    let server = TestServer::start().await;
    let project = server.stored_project("app").await;
    let command = || {
        let mut command = Command::new(env!("CARGO_BIN_EXE_ahab"));
        command
            .env_remove("AHAB_CHAT")
            .env("AHAB_SERVER", &server.url)
            .env("AHAB_PROJECT", &project)
            .env("AHAB_TOKEN", &server.credential)
            .kill_on_drop(true);
        command
    };
    let created = command()
        .args(["--json", "tasks", "create", "Review import"])
        .output()
        .await
        .unwrap();
    assert!(
        created.status.success(),
        "{}",
        String::from_utf8_lossy(&created.stderr)
    );
    let task: Value = serde_json::from_slice(&created.stdout).unwrap();
    let mut mcp = command()
        .arg("mcp")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .spawn()
        .unwrap();
    let mut input = mcp.stdin.take().unwrap();
    let mut output = BufReader::new(mcp.stdout.take().unwrap()).lines();
    write(&mut input,json!({"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-11-25","capabilities":{},"clientInfo":{"name":"ahab-test","version":"1"}}})).await;
    let hello = reply(&mut output, 1).await;
    assert!(hello["capabilities"]["tools"].is_object());
    write(
        &mut input,
        json!({"jsonrpc":"2.0","method":"notifications/initialized"}),
    )
    .await;
    write(&mut input,json!({"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"get","arguments":{"task":"#1"}}})).await;
    let got = reply(&mut output, 2).await;
    let record: Value = serde_json::from_str(got["content"][0]["text"].as_str().unwrap()).unwrap();
    // Over MCP a task is what an agent needs of it: no IDs or sort keys.
    assert_eq!(record["number"], task["number"]);
    assert_eq!(record["title"], "Review import");
    assert_eq!(record["revision"], task["revision"]);
    assert!(record.get("id").is_none() && record.get("sortKey").is_none());
    let criterion = command()
        .args([
            "--json",
            "tasks",
            "checklist",
            "1",
            "add",
            "--text",
            "Review duplicates",
            "--revision",
            "1",
        ])
        .output()
        .await
        .unwrap();
    assert!(
        criterion.status.success(),
        "{}",
        String::from_utf8_lossy(&criterion.stderr)
    );
    // "Done when" is deprecated: add makes a sub-task, the rest fail.
    let sub: Value = serde_json::from_slice(&criterion.stdout).unwrap();
    assert_eq!(sub["parentId"], task["id"]);
    assert_eq!(sub["title"], "Review duplicates");
    write(&mut input,json!({"jsonrpc":"2.0","id":9,"method":"tools/call","params":{"name":"checklist","arguments":{"task":"1","action":"check","item":sub["id"],"revision":2}}})).await;
    let refused = raw_reply(&mut output, 9).await;
    assert!(
        refused["error"]["message"]
            .as_str()
            .is_some_and(|message| message.contains("sub-task")),
        "{refused}"
    );
    let (status, problem) = server
        .put("/features/tasks", json!({"enabled":false}))
        .await;
    assert!(status.is_success(), "{problem}");
    write(
        &mut input,
        json!({"jsonrpc":"2.0","id":3,"method":"tools/list","params":{}}),
    )
    .await;
    assert_eq!(reply(&mut output, 3).await["tools"], json!([]));
    drop(input);
    tokio::time::timeout(Duration::from_secs(5), mcp.wait())
        .await
        .unwrap()
        .unwrap();
}

#[tokio::test]
async fn the_cli_and_stdio_tools_plan_with_cycles() {
    let server = TestServer::start().await;
    let project = server.stored_project("app").await;
    let run = |args: &'static [&'static str]| {
        let mut command = Command::new(env!("CARGO_BIN_EXE_ahab"));
        command
            .env_remove("AHAB_CHAT")
            .env("AHAB_SERVER", &server.url)
            .env("AHAB_PROJECT", &project)
            .env("AHAB_TOKEN", &server.credential)
            .arg("--json")
            .arg("tasks")
            .args(args)
            .kill_on_drop(true);
        async move {
            let output = command.output().await.unwrap();
            assert!(
                output.status.success(),
                "{args:?}: {}",
                String::from_utf8_lossy(&output.stderr)
            );
            serde_json::from_slice::<Value>(&output.stdout).unwrap()
        }
    };
    let release = run(&["cycle-create", "Release 0.2"]).await;
    assert_eq!(release["state"], "open");
    let next = run(&["cycle-create", "Next"]).await;
    let task = run(&["create", "Ship it", "--cycle", "release 0.2"]).await;
    assert_eq!(task["cycleId"], release["id"]);
    let moved = run(&["move", "1", "--cycle", "backlog"]).await;
    assert!(moved["cycleId"].is_null());
    let moved = run(&["move", "1", "inProgress", "--cycle", "Release 0.2"]).await;
    assert_eq!(moved["cycleId"], release["id"]);
    assert_eq!(moved["status"], "inProgress");
    let edited = run(&["edit", "1", "--cycle", "Next"]).await;
    assert_eq!(edited["cycleId"], next["id"]);
    run(&["edit", "1", "--cycle", "Release 0.2"]).await;
    let renamed = run(&["cycle-rename", "Release 0.2", "Release 0.3"]).await;
    assert_eq!(renamed["name"], "Release 0.3");
    let completed = run(&["cycle-complete", "Release 0.3", "--to", "Next"]).await;
    assert_eq!(completed["state"], "completed");
    let cycles = run(&["cycles"]).await;
    assert_eq!(cycles["items"][1]["taskCount"], 1);
    let task = run(&["get", "1"]).await;
    assert_eq!(task["cycleId"], next["id"]);

    // Without --to, unfinished tasks go to the next open cycle after it.
    let later = run(&["cycle-create", "Later"]).await;
    run(&["cycle-complete", "Next"]).await;
    let task = run(&["get", "1"]).await;
    assert_eq!(task["cycleId"], later["id"]);
    // With no other open cycle, to the Backlog.
    run(&["cycle-complete", "Later"]).await;
    let task = run(&["get", "1"]).await;
    assert!(task["cycleId"].is_null());

    // The human list names each task's cycle.
    let soon = run(&["cycle-create", "Soon"]).await;
    run(&["create", "Plan it", "--cycle", "Soon"]).await;
    assert!(soon["id"].is_string());
    let listed = Command::new(env!("CARGO_BIN_EXE_ahab"))
        .env_remove("AHAB_CHAT")
        .env("AHAB_SERVER", &server.url)
        .env("AHAB_PROJECT", &project)
        .env("AHAB_TOKEN", &server.credential)
        .args(["tasks", "list"])
        .output()
        .await
        .unwrap();
    assert!(listed.status.success());
    let listed = String::from_utf8(listed.stdout).unwrap();
    assert!(
        listed.contains("#1  inProgress  Backlog  Ship it"),
        "{listed}"
    );
    assert!(listed.contains("#2  todo  Soon  Plan it"), "{listed}");
}

#[tokio::test]
async fn the_cli_moves_tasks_under_others_and_deletes_subtrees() {
    let server = TestServer::start().await;
    let project = server.stored_project("app").await;
    let command = |args: &[&str]| {
        let mut command = Command::new(env!("CARGO_BIN_EXE_ahab"));
        command
            .env_remove("AHAB_CHAT")
            .env("AHAB_SERVER", &server.url)
            .env("AHAB_PROJECT", &project)
            .env("AHAB_TOKEN", &server.credential)
            .arg("tasks")
            .args(args)
            .kill_on_drop(true);
        command
    };
    let run = |args: &'static [&'static str]| {
        let mut command = command(args);
        command.arg("--json");
        async move {
            let output = command.output().await.unwrap();
            assert!(
                output.status.success(),
                "{args:?}: {}",
                String::from_utf8_lossy(&output.stderr)
            );
            serde_json::from_slice::<Value>(&output.stdout).unwrap()
        }
    };
    let sprint = run(&["cycle-create", "Sprint"]).await;
    let parent = run(&["create", "Parent", "--cycle", "Sprint"]).await;
    let child = run(&["create", "Child", "--parent", "#1"]).await;
    assert_eq!(child["parentId"], parent["id"]);
    // A sub-task takes its parent's cycle; --cycle still wins.
    assert_eq!(child["cycleId"], sprint["id"]);
    let elsewhere = run(&["create", "Elsewhere", "--parent", "1", "--cycle", "backlog"]).await;
    assert!(elsewhere["cycleId"].is_null());
    let other = run(&["create", "Other"]).await;

    let moved = run(&["edit", "1", "--parent", "4"]).await;
    assert_eq!(moved["parentId"], other["id"]);
    let refused = command(&["edit", "4", "--parent", "#2", "--json"])
        .output()
        .await
        .unwrap();
    assert!(!refused.status.success());
    let top = run(&["edit", "1", "--parent", "none"]).await;
    assert!(top["parentId"].is_null());

    // The human view lists sub-tasks.
    let shown = command(&["get", "1"]).output().await.unwrap();
    let shown = String::from_utf8(shown.stdout).unwrap();
    assert!(shown.contains("[ ] #2 Child"), "{shown}");

    // Deleting without the flag leaves the sub-tasks; with it, they go too.
    run(&["delete", "1", "--with-subtasks"]).await;
    let (_, list) = server.get("/projects/app/tasks").await;
    let titles: Vec<&str> = list["items"]
        .as_array()
        .unwrap()
        .iter()
        .map(|task| task["title"].as_str().unwrap())
        .collect();
    assert_eq!(titles, ["Other"]);
    run(&["delete", "4"]).await;
}
