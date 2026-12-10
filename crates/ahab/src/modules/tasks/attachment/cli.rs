//! `ahab tasks attachments …`: the files kept with a task (images and
//! documents its description shows), listed, added from disk, or saved to
//! disk to open.
use std::path::PathBuf;

use clap::Subcommand;
use reqwest::Method;
use serde_json::{Value, json};
use uuid::Uuid;

use crate::cli::client::{Client, urlencode};
use crate::cli::{exit::Exit, output};
use crate::modules::tasks::task::cli::resolve_task;

#[derive(Debug, Subcommand)]
pub enum AttachmentCommand {
    /// List a task's attachments.
    List { task: String },
    /// Attach files to a task; prints the markdown that shows each in the
    /// description (add it with `ahab tasks edit --description`).
    Add {
        task: String,
        #[arg(required = true)]
        files: Vec<PathBuf>,
    },
    /// Save an attachment to disk, to open it: by its ID, its name, or the
    /// address the description links (`/api/v1/tasks/…/attachments/…`).
    Get {
        task: String,
        attachment: String,
        /// Where to save it; default: its name, in this folder.
        #[arg(long, short)]
        output: Option<PathBuf>,
    },
}

fn refused(json: bool, title: &str, detail: &str) -> Exit {
    output::failure(json, Exit::Usage, title, detail)
}

/// The attachment `reference` names among `items`: an ID, an address
/// holding one, or a name.
fn find<'a>(items: &'a [Value], reference: &str) -> Option<&'a Value> {
    // In an address, the attachment's ID is the segment after `attachments`.
    let id = match reference.split_once("/attachments/") {
        Some((_, rest)) => rest
            .split('/')
            .next()
            .and_then(|part| part.parse::<Uuid>().ok()),
        None => reference.parse::<Uuid>().ok(),
    };
    items.iter().find(|item| match id {
        Some(id) => item["id"].as_str() == Some(id.to_string().as_str()),
        None => item["name"].as_str() == Some(reference),
    })
}

pub async fn execute(
    client: &Client,
    project: &str,
    command: AttachmentCommand,
) -> Result<Value, Exit> {
    match command {
        AttachmentCommand::List { task } => {
            let task = resolve_task(client, project, &task).await?;
            let mut answer = client
                .get(&format!("/api/v1/tasks/{}/attachments", task.id))
                .await?;
            answer["number"] = json!(task.number);
            Ok(answer)
        }
        AttachmentCommand::Add { task, files } => {
            let task = resolve_task(client, project, &task).await?;
            let mut items = Vec::new();
            for file in files {
                let bytes = tokio::fs::read(&file).await.map_err(|error| {
                    refused(
                        client.json(),
                        "Cannot read the file",
                        &format!("{}: {error}", file.display()),
                    )
                })?;
                let name = file.file_name().map_or_else(
                    || "file".to_owned(),
                    |name| name.to_string_lossy().into_owned(),
                );
                items.push(
                    client
                        .send_bytes(
                            Method::POST,
                            &format!(
                                "/api/v1/tasks/{}/attachments?name={}",
                                task.id,
                                urlencode(&name)
                            ),
                            bytes,
                        )
                        .await?,
                );
            }
            Ok(json!({ "number": task.number, "added": items }))
        }
        AttachmentCommand::Get {
            task,
            attachment,
            output: path,
        } => {
            let task = resolve_task(client, project, &task).await?;
            let list = client
                .get(&format!("/api/v1/tasks/{}/attachments", task.id))
                .await?;
            let items = list["items"].as_array().cloned().unwrap_or_default();
            let found = find(&items, &attachment).ok_or_else(|| {
                refused(
                    client.json(),
                    "No such attachment",
                    &format!(
                        "#{} has no attachment {attachment}; `ahab tasks attachments list {}` lists them.",
                        task.number, task.number
                    ),
                )
            })?;
            let url = found["url"].as_str().unwrap_or_default();
            let bytes = client.get_bytes(url).await?;
            let name = found["name"].as_str().unwrap_or("file");
            let path = path.unwrap_or_else(|| PathBuf::from(name));
            tokio::fs::write(&path, &bytes).await.map_err(|error| {
                refused(
                    client.json(),
                    "Cannot save the file",
                    &format!("{}: {error}", path.display()),
                )
            })?;
            let saved = std::path::absolute(&path).unwrap_or(path);
            Ok(json!({ "attachment": found, "saved": saved.display().to_string() }))
        }
    }
}

fn line(item: &Value) -> String {
    let size = item["size"].as_i64().unwrap_or_default();
    let size = if size >= 1024 * 1024 {
        format!(
            "{}.{} MiB",
            size / (1024 * 1024),
            size % (1024 * 1024) * 10 / (1024 * 1024)
        )
    } else if size >= 1024 {
        format!("{} KiB", size / 1024)
    } else {
        format!("{size} B")
    };
    format!(
        "{}  {}  {size}  {}",
        item["id"].as_str().unwrap_or_default(),
        item["name"].as_str().unwrap_or_default(),
        item["contentType"].as_str().unwrap_or_default(),
    )
}

pub fn print(client: &Client, answer: &Value) -> Result<(), Exit> {
    output::print(client.json(), answer, || {
        if let Some(items) = answer["items"].as_array() {
            if items.is_empty() {
                return format!("No attachments on #{}.", answer["number"]);
            }
            return items.iter().map(line).collect::<Vec<_>>().join("\n");
        }
        if let Some(added) = answer["added"].as_array() {
            return added
                .iter()
                .map(|item| item["markdown"].as_str().unwrap_or_default().to_owned())
                .collect::<Vec<_>>()
                .join("\n");
        }
        format!("Saved to {}", answer["saved"].as_str().unwrap_or_default())
    });
    Ok(())
}
