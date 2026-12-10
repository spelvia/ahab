//! `ahab tasks labels …`: the server's labels, and a task's.
use super::api::TaskLabelCatalog;
use crate::cli::client::Client;
use crate::cli::{exit::Exit, output};
use crate::modules::tasks::task::cli::resolve_task;
use clap::Subcommand;
use reqwest::Method;
use serde_json::{Value, json};

#[derive(Debug, Subcommand, serde::Deserialize)]
#[serde(tag = "operation", rename_all = "snake_case", deny_unknown_fields)]
pub enum LabelCommand {
    /// List the available server-wide labels, including Type choices (the
    /// default).
    List,
    /// Put an existing label on a task, by name. A group permits one choice
    /// at a time, so it replaces the group's other.
    Add {
        task: String,
        name: String,
        #[arg(long)]
        revision: Option<i64>,
    },
    /// Take a label off a task, by name.
    Remove {
        task: String,
        name: String,
        #[arg(long)]
        revision: Option<i64>,
    },
}

impl LabelCommand {
    pub fn validate(&self) -> Result<(), &'static str> {
        match self {
            Self::Add { name, .. } | Self::Remove { name, .. } if name.trim().is_empty() => {
                Err("Enter an existing label name.")
            }
            Self::Add {
                revision: Some(revision),
                ..
            }
            | Self::Remove {
                revision: Some(revision),
                ..
            } if *revision < 1 => Err("Use a positive task revision."),
            _ => Ok(()),
        }
    }

    pub fn reads(&self) -> bool {
        matches!(self, Self::List)
    }
}

const CATALOG: &str = "/api/v1/task-label-catalog";

pub async fn execute(client: &Client, project: &str, command: LabelCommand) -> Result<Value, Exit> {
    let (task, name, revision, selected) = match command {
        LabelCommand::List => return client.get(CATALOG).await,
        LabelCommand::Add {
            task,
            name,
            revision,
        } => (task, name, revision, true),
        LabelCommand::Remove {
            task,
            name,
            revision,
        } => (task, name, revision, false),
    };
    let task = resolve_task(client, project, &task).await?;
    let catalog: TaskLabelCatalog = client.parse(client.get(CATALOG).await?)?;
    let value = name.trim().to_lowercase();
    let label = catalog
        .labels
        .into_iter()
        .find(|label| label.name.to_lowercase() == value)
        .ok_or_else(|| {
            output::failure(
                client.json(),
                Exit::Rejected,
                "Unknown label",
                "Run ahab tasks labels list to see configured names.",
            )
        })?;
    client
        .send(
            Method::PUT,
            &format!("/api/v1/tasks/{}/labels/{}", task.id, label.id),
            Some(json!({"selected":selected,"revision":revision.unwrap_or(task.revision)})),
        )
        .await?;
    Ok(json!({
        "taskId": task.id,
        "number": task.number,
        "labelId": label.id,
        "label": label.name,
        "selected": selected,
    }))
}

/// Prints a label command's answer: the catalog, or what changed on a task.
pub fn print(client: &Client, answer: &Value) -> Result<(), Exit> {
    if answer.get("labels").is_some() {
        let catalog: TaskLabelCatalog = client.parse(answer.clone())?;
        output::print(client.json(), answer, || {
            catalog
                .labels
                .iter()
                .map(|label| {
                    match catalog
                        .groups
                        .iter()
                        .find(|group| Some(group.id) == label.group_id)
                    {
                        Some(group) => format!("{} / {}", group.name, label.name),
                        None => label.name.clone(),
                    }
                })
                .collect::<Vec<_>>()
                .join("\n")
        });
    } else {
        output::print(client.json(), answer, || {
            format!(
                "{} {} on #{}.",
                if answer["selected"] == true {
                    "Added"
                } else {
                    "Removed"
                },
                answer["label"].as_str().unwrap_or_default(),
                answer["number"]
            )
        });
    }
    Ok(())
}
