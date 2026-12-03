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
    assert_eq!(record["id"], task["id"]);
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
    let task: Value = serde_json::from_slice(&criterion.stdout).unwrap();
    let item = task["criteria"][0]["id"].as_str().unwrap();
    write(&mut input,json!({"jsonrpc":"2.0","id":9,"method":"tools/call","params":{"name":"checklist","arguments":{"task":"1","action":"check","item":item,"revision":2}}})).await;
    let got = reply(&mut output, 9).await;
    let record: Value = serde_json::from_str(got["content"][0]["text"].as_str().unwrap()).unwrap();
    assert_eq!(record["criteria"][0]["done"], true);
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
