//! `ahab tasks cycles …`: a project's cycles, listed, made, renamed and
//! completed.
use super::api::{CycleDto, CycleListDto, CycleStateDto};
use crate::cli::client::{Client, urlencode};
use crate::cli::{exit::Exit, output};
use clap::Subcommand;
use reqwest::Method;
use serde_json::{Value, json};
use uuid::Uuid;

#[derive(Debug, Subcommand, serde::Deserialize)]
#[serde(tag = "operation", rename_all = "snake_case", deny_unknown_fields)]
pub enum CycleCommand {
    /// List this project's cycles, open and completed (the default).
    List,
    /// Make an open cycle, after the others.
    Create {
        name: String,
        #[arg(long)]
        description: Option<String>,
    },
    /// Rename a cycle (by name or ID).
    Rename { cycle: String, name: String },
    /// Complete an open cycle. Unfinished tasks go to --to (another open
    /// cycle, or `backlog`); by default to the next open cycle after it, else
    /// the first other open cycle, else the Backlog. Done ones stay.
    Complete {
        cycle: String,
        #[arg(long)]
        to: Option<String>,
    },
}

impl CycleCommand {
    pub fn validate(&self) -> Result<(), &'static str> {
        match self {
            Self::Create { name, .. } | Self::Rename { name, .. }
                if name.trim().is_empty() || name.trim().chars().count() > 100 =>
            {
                Err("Use a cycle name between 1 and 100 characters.")
            }
            _ => Ok(()),
        }
    }

    /// Whether it only reads (and so has no place in a batch).
    pub fn reads(&self) -> bool {
        matches!(self, Self::List)
    }
}

/// The Backlog's name for --cycle and --to.
pub const BACKLOG: &str = "backlog";

pub fn cycles_path(project: &str) -> String {
    format!("/api/v1/projects/{}/task-cycles", urlencode(project))
}

/// A cycle by name (any case) or ID; `backlog` is none.
pub async fn resolve_cycle(
    client: &Client,
    project: &str,
    reference: &str,
) -> Result<Option<CycleDto>, Exit> {
    let reference = reference.trim();
    if reference.eq_ignore_ascii_case(BACKLOG) {
        return Ok(None);
    }
    let list: CycleListDto = client.parse(client.get(&cycles_path(project)).await?)?;
    let id = reference.parse::<Uuid>().ok();
    let wanted = reference.to_lowercase();
    let mut found = list
        .items
        .into_iter()
        .filter(|cycle| Some(cycle.id) == id || cycle.name.to_lowercase() == wanted);
    match (found.next(), found.next()) {
        (Some(cycle), None) => Ok(Some(cycle)),
        (Some(_), Some(_)) => Err(output::failure(
            client.json(),
            Exit::Rejected,
            "More than one cycle has that name",
            "Use the cycle's ID; ahab tasks cycles list shows them.",
        )),
        (None, _) => Err(output::failure(
            client.json(),
            Exit::Rejected,
            "Cycle not found",
            reference,
        )),
    }
}

/// Where a completed cycle's unfinished tasks go unless told, as in the web
/// app: the next open cycle after it, else the first other open cycle, else
/// the Backlog (none).
fn next_open(cycles: &[CycleDto], cycle: Uuid) -> Option<Uuid> {
    let open = |other: &&CycleDto| other.state == CycleStateDto::Open && other.id != cycle;
    let after = cycles
        .iter()
        .position(|other| other.id == cycle)
        .map_or(0, |index| index + 1);
    cycles[after..]
        .iter()
        .find(open)
        .or_else(|| cycles.iter().find(open))
        .map(|other| other.id)
}

/// Each cycle's name by ID, for the task list.
pub async fn cycle_names(
    client: &Client,
    project: &str,
) -> Result<std::collections::HashMap<Uuid, String>, Exit> {
    let list: CycleListDto = client.parse(client.get(&cycles_path(project)).await?)?;
    Ok(list
        .items
        .into_iter()
        .map(|cycle| (cycle.id, cycle.name))
        .collect())
}

fn cycle_line(cycle: &CycleDto) -> String {
    format!(
        "{}  {}  {}/{} done",
        cycle.name,
        match cycle.state {
            CycleStateDto::Open => "open",
            CycleStateDto::Completed => "completed",
        },
        cycle.done_count,
        cycle.task_count
    )
}

fn backlog_is_fixed(client: &Client) -> Exit {
    output::failure(
        client.json(),
        Exit::Rejected,
        "The Backlog is not a cycle",
        "It can't be renamed or completed.",
    )
}

pub async fn execute(client: &Client, project: &str, command: CycleCommand) -> Result<Value, Exit> {
    Ok(match command {
        CycleCommand::List => client.get(&cycles_path(project)).await?,
        CycleCommand::Create { name, description } => {
            client
                .send(
                    Method::POST,
                    &cycles_path(project),
                    Some(json!({"name":name,"description":description})),
                )
                .await?
        }
        CycleCommand::Rename { cycle, name } => {
            let cycle = resolve_cycle(client, project, &cycle)
                .await?
                .ok_or_else(|| backlog_is_fixed(client))?;
            client
                .send(
                    Method::PATCH,
                    &format!("/api/v1/task-cycles/{}", cycle.id),
                    Some(json!({"name":name})),
                )
                .await?
        }
        CycleCommand::Complete { cycle, to } => {
            let cycle = resolve_cycle(client, project, &cycle)
                .await?
                .ok_or_else(|| backlog_is_fixed(client))?;
            let destination = if let Some(reference) = to {
                resolve_cycle(client, project, &reference)
                    .await?
                    .map(|cycle| cycle.id)
            } else {
                let list: CycleListDto = client.parse(client.get(&cycles_path(project)).await?)?;
                next_open(&list.items, cycle.id)
            };
            client
                .send(
                    Method::POST,
                    &format!("/api/v1/task-cycles/{}/complete", cycle.id),
                    Some(json!({"destinationId":destination})),
                )
                .await?
        }
    })
}

/// Prints a cycle command's answer: the list, or the one cycle.
pub fn print(client: &Client, answer: &Value) -> Result<(), Exit> {
    if answer.get("items").is_some() {
        let list: CycleListDto = client.parse(answer.clone())?;
        output::print(client.json(), answer, || {
            list.items
                .iter()
                .map(cycle_line)
                .collect::<Vec<_>>()
                .join("\n")
        });
    } else {
        let cycle: CycleDto = client.parse(answer.clone())?;
        output::print(client.json(), answer, || cycle_line(&cycle));
    }
    Ok(())
}
