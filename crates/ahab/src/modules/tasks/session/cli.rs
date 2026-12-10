//! `ahab tasks sessions …`: the agent sessions linked to a task.
use crate::cli::client::{Client, urlencode};
use crate::cli::{exit::Exit, output};
use crate::modules::tasks::task::cli::resolve_task;
use clap::Subcommand;
use reqwest::Method;
use serde_json::{Value, json};
use uuid::Uuid;

#[derive(Debug, Subcommand, serde::Deserialize)]
#[serde(tag = "operation", rename_all = "snake_case", deny_unknown_fields)]
pub enum SessionCommand {
    /// List the sessions linked to a task: working on it, or refining it.
    List { task: String },
    /// Link a session to a task; defaults to the calling agent's session.
    Link {
        task: String,
        #[arg(long, env = "AHAB_SESSION")]
        session: Uuid,
    },
    /// Unlink a session from a task; defaults to the calling agent's session.
    Unlink {
        task: String,
        #[arg(long, env = "AHAB_SESSION")]
        session: Uuid,
    },
}

impl SessionCommand {
    pub fn reads(&self) -> bool {
        matches!(self, Self::List { .. })
    }
}

pub async fn execute(
    client: &Client,
    project: &str,
    command: SessionCommand,
) -> Result<Value, Exit> {
    let (task, session, linked) = match command {
        SessionCommand::List { task } => {
            let task = resolve_task(client, project, &task).await?;
            let links = client
                .get(&format!(
                    "/api/v1/projects/{}/task-sessions",
                    urlencode(project)
                ))
                .await?;
            let id = task.id.to_string();
            let items: Vec<&Value> = links
                .as_array()
                .into_iter()
                .flatten()
                .filter(|link| link["taskId"].as_str() == Some(id.as_str()))
                .collect();
            return Ok(json!({ "taskId": task.id, "number": task.number, "items": items }));
        }
        SessionCommand::Link { task, session } => (task, session, true),
        SessionCommand::Unlink { task, session } => (task, session, false),
    };
    let task = resolve_task(client, project, &task).await?;
    client
        .send(
            if linked { Method::PUT } else { Method::DELETE },
            &format!("/api/v1/tasks/{}/sessions/{session}", task.id),
            None,
        )
        .await?;
    Ok(json!({
        "taskId": task.id,
        "number": task.number,
        "sessionId": session,
        "linked": linked,
    }))
}

/// Prints a session command's answer: a task's sessions, or what changed.
pub fn print(client: &Client, answer: &Value) -> Result<(), Exit> {
    if let Some(Value::Array(links)) = answer.get("items") {
        output::print(client.json(), answer, || {
            if links.is_empty() {
                return format!("No sessions linked to #{}.", answer["number"]);
            }
            links
                .iter()
                .map(|link| {
                    let purpose = if link["purpose"] == "refine" {
                        "refining"
                    } else {
                        "working"
                    };
                    format!(
                        "{}  {purpose}",
                        link["sessionId"].as_str().unwrap_or_default()
                    )
                })
                .collect::<Vec<_>>()
                .join("\n")
        });
    } else {
        output::print(client.json(), answer, || {
            format!(
                "{} session {} {} #{}.",
                if answer["linked"] == true {
                    "Linked"
                } else {
                    "Unlinked"
                },
                answer["sessionId"].as_str().unwrap_or_default(),
                if answer["linked"] == true {
                    "to"
                } else {
                    "from"
                },
                answer["number"]
            )
        });
    }
    Ok(())
}
