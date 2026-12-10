//! Scriptable project task operations. The project defaults to a chat's environment.
use super::api::{TaskDto, TaskListDto};
use super::model::TITLE_MAX;
use crate::cli::client::{Client, urlencode};
use crate::cli::{exit::Exit, output};
use crate::modules::tasks::cycle::api::{CycleDto, CycleListDto, CycleStateDto};
use crate::modules::tasks::organization::api::TaskLabelCatalog;
use clap::{Args, Subcommand};
use reqwest::Method;
use serde_json::{Value, json};
use uuid::Uuid;

#[derive(Debug, Args)]
pub struct TasksArgs {
    /// A project name or ID. Set automatically in Ahab agent sessions.
    #[arg(long, env = "AHAB_PROJECT", global = true)]
    project: Option<String>,
    #[command(subcommand)]
    command: Option<TaskCommand>,
}

#[derive(Debug, Clone, Copy, clap::ValueEnum, serde::Deserialize)]
#[serde(rename_all = "lowercase")]
enum ChecklistAction {
    Add,
    Edit,
    Check,
    Uncheck,
    Remove,
}

/// Why a checklist action other than `add` no longer works.
const CHECKLIST_DEPRECATED: &str = "\"Done when\" items are sub-tasks now, so this action is \
     no longer supported. Change the sub-task itself: its status with `ahab tasks move <#n> \
     <status>`, its title with `ahab tasks edit <#n> --title`, or delete it with `ahab tasks \
     delete <#n>`. `add` still works: it creates a sub-task (as `ahab tasks create --parent`).";

impl ChecklistAction {
    /// The new sub-task's text: only `add` is left.
    fn text(self, item: Option<Uuid>, text: Option<&str>) -> Result<String, &'static str> {
        match (self, item, text) {
            (Self::Add, None, Some(text)) => {
                if text.trim().is_empty() || text.trim().chars().count() > 1000 {
                    Err("Use between 1 and 1000 characters for the checklist item.")
                } else {
                    Ok(text.to_owned())
                }
            }
            (Self::Add, ..) => Err("Add takes --text only."),
            _ => Err(CHECKLIST_DEPRECATED),
        }
    }
}

#[derive(Debug, Subcommand, serde::Deserialize)]
#[serde(tag = "operation", rename_all = "snake_case", deny_unknown_fields)]
enum TaskCommand {
    /// List this project's tasks, including the Backlog; the options narrow it.
    List {
        /// Only tasks in this status: todo, inProgress, inReview or done.
        #[arg(long)]
        #[serde(default)]
        status: Option<String>,
        /// Only tasks in this cycle (its name or ID), or `backlog`.
        #[arg(long)]
        #[serde(default)]
        cycle: Option<String>,
        /// Only the sub-tasks of this task (number or ID), or `none` for top-level tasks.
        #[arg(long)]
        #[serde(default)]
        parent: Option<String>,
        /// Only tasks whose title holds this text (any case).
        #[arg(long)]
        #[serde(default)]
        search: Option<String>,
    },
    /// Read a task by project number or UUID.
    Get { task: String },
    /// Capture work, in the Backlog unless --cycle names an open cycle. A
    /// sub-task (--parent) goes in its parent's cycle unless --cycle says.
    Create {
        title: String,
        #[arg(long)]
        description: Option<String>,
        #[arg(long)]
        parent: Option<String>,
        /// An open cycle's name or ID; the Backlog when not given.
        #[arg(long)]
        cycle: Option<String>,
        /// Deprecated: use --cycle. Puts it in the open cycle used most recently.
        #[arg(long, hide = true)]
        #[serde(default)]
        on_board: bool,
    },
    /// Change selected fields. --revision guards against changes since a previous read.
    Edit {
        task: String,
        #[arg(long)]
        revision: Option<i64>,
        #[arg(long)]
        title: Option<String>,
        #[arg(long)]
        description: Option<String>,
        #[arg(long)]
        priority: Option<String>,
        /// An open cycle's name or ID, or `backlog`.
        #[arg(long)]
        cycle: Option<String>,
        /// Deprecated: use --cycle.
        #[arg(long, hide = true)]
        on_board: Option<bool>,
        /// Move it under another task (number or ID), or `none` to make it
        /// top-level.
        #[arg(long)]
        parent: Option<String>,
    },
    /// Move to todo, inProgress, inReview or done, and/or to a cycle.
    Move {
        task: String,
        status: Option<String>,
        #[arg(long)]
        before: Option<String>,
        /// An open cycle's name or ID, or `backlog`.
        #[arg(long)]
        cycle: Option<String>,
        #[arg(long)]
        revision: Option<i64>,
    },
    /// List this project's cycles, open and completed.
    Cycles,
    /// Make an open cycle, after the others.
    CycleCreate {
        name: String,
        #[arg(long)]
        description: Option<String>,
    },
    /// Rename a cycle (by name or ID).
    CycleRename { cycle: String, name: String },
    /// Complete an open cycle. Unfinished tasks go to --to (another open
    /// cycle, or `backlog`); by default to the next open cycle after it, else
    /// the first other open cycle, else the Backlog. Done ones stay.
    CycleComplete {
        cycle: String,
        #[arg(long)]
        to: Option<String>,
    },
    /// Deprecated: “Done when” items are sub-tasks now. `add` creates a
    /// sub-task (use `create --parent`); the other actions fail.
    #[command(hide = true)]
    Checklist {
        task: String,
        action: ChecklistAction,
        #[arg(long)]
        item: Option<Uuid>,
        #[arg(long)]
        text: Option<String>,
        #[arg(long)]
        revision: Option<i64>,
    },
    /// Soft-delete a task; it can be restored for a while.
    Delete {
        task: String,
        /// Also delete its sub-tasks, at every depth. Without it, they stay.
        #[arg(long)]
        #[serde(default)]
        with_subtasks: bool,
        #[arg(long)]
        revision: Option<i64>,
    },
    /// List the available server-wide labels, including Type choices.
    Labels,
    /// Assign an existing label by name. A group permits one choice at a time.
    Label {
        task: String,
        name: String,
        #[arg(long)]
        #[serde(default)]
        remove: bool,
        #[arg(long)]
        revision: Option<i64>,
    },
    /// Link a session; defaults to the calling agent's session.
    Link {
        task: String,
        #[arg(long, env = "AHAB_SESSION")]
        session: Uuid,
    },
    /// Run several operations in one go, in order: a JSON list of steps,
    /// each an op and its arguments, `[{"op": "create", "title": "…"},
    /// {"op": "move", "task": "$1", "status": "inReview"}]`, where `$N` in
    /// task, parent or before is the task step N made (in cycle or to, its
    /// cycle). Every step is checked first; they stop at the first that fails.
    #[serde(skip)]
    Batch {
        /// The steps' JSON file, or `-` for standard input.
        file: std::path::PathBuf,
    },
}

/// What a title too long or empty is told.
const TITLE_RANGE: &str = "Use a title between 1 and 500 characters.";
const _: () = assert!(TITLE_MAX == 500, "TITLE_RANGE names the limit");

impl TaskCommand {
    /// Validate the same command invariants for the shell and MCP entry points.
    fn validate(&self) -> Result<(), &'static str> {
        match self {
            Self::Create { title, .. }
            | Self::Edit {
                title: Some(title), ..
            } if title.trim().is_empty() || title.chars().count() > TITLE_MAX => Err(TITLE_RANGE),
            Self::Edit {
                title: None,
                description: None,
                priority: None,
                cycle: None,
                on_board: None,
                parent: None,
                ..
            } => Err("Choose at least one field to edit."),
            Self::Move {
                status: None,
                cycle: None,
                ..
            } => Err("Choose a status, a cycle, or both."),
            Self::Move {
                status: None,
                before: Some(_),
                ..
            } => Err("Moving before another task needs a status."),
            Self::CycleCreate { name, .. } | Self::CycleRename { name, .. }
                if name.trim().is_empty() || name.trim().chars().count() > 100 =>
            {
                Err("Use a cycle name between 1 and 100 characters.")
            }
            Self::Edit {
                priority: Some(priority),
                ..
            } if !["none", "low", "medium", "high", "urgent"].contains(&priority.as_str()) => {
                Err("Unknown priority. Choose none, low, medium, high or urgent.")
            }
            Self::Move {
                status: Some(status),
                ..
            }
            | Self::List {
                status: Some(status),
                ..
            } if !super::model::TaskStatus::ALL
                .iter()
                .any(|known| known.as_str() == status) =>
            {
                Err("Unknown status. Choose todo, inProgress, inReview or done.")
            }
            Self::Edit {
                revision: Some(revision),
                ..
            }
            | Self::Move {
                revision: Some(revision),
                ..
            }
            | Self::Label {
                revision: Some(revision),
                ..
            }
            | Self::Checklist {
                revision: Some(revision),
                ..
            }
            | Self::Delete {
                revision: Some(revision),
                ..
            } if *revision < 1 => Err("Use a positive task revision."),
            Self::Checklist {
                action, item, text, ..
            } => action.text(*item, text.as_deref()).map(|_| ()),
            Self::Label { name, .. } if name.trim().is_empty() => {
                Err("Enter an existing label name.")
            }
            _ => Ok(()),
        }
    }
}

async fn resolve(client: &Client, collection: &str, reference: &str) -> Result<TaskDto, Exit> {
    let list: TaskListDto = client.parse(client.get(collection).await?)?;
    let number = reference
        .strip_prefix('#')
        .unwrap_or(reference)
        .parse::<i64>()
        .ok();
    let id = reference.parse::<Uuid>().ok();
    list.items
        .into_iter()
        .find(|task| Some(task.number) == number || Some(task.id) == id)
        .ok_or_else(|| output::failure(client.json(), Exit::Rejected, "Task not found", reference))
}

/// The Backlog's name for --cycle and --to.
const BACKLOG: &str = "backlog";

/// "No parent" for --parent: top-level.
const NONE: &str = "none";

/// A cycle by name (any case) or ID; `backlog` is none.
async fn resolve_cycle(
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
            "Use the cycle's ID; ahab tasks cycles lists them.",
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
async fn default_destination(
    client: &Client,
    project: &str,
    cycle: Uuid,
) -> Result<Option<Uuid>, Exit> {
    let list: CycleListDto = client.parse(client.get(&cycles_path(project)).await?)?;
    Ok(next_open(&list.items, cycle))
}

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
async fn cycle_names(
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

fn cycles_path(project: &str) -> String {
    format!("/api/v1/projects/{}/task-cycles", urlencode(project))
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

async fn patch(
    client: &Client,
    task: &TaskDto,
    revision: Option<i64>,
    mut changes: Value,
) -> Result<Value, Exit> {
    changes["revision"] = json!(revision.unwrap_or(task.revision));
    client
        .send(
            Method::PATCH,
            &format!("/api/v1/tasks/{}", task.id),
            Some(changes),
        )
        .await
}

/// `ahab tasks batch`: the steps from `file` (`-`: standard input), each
/// that ran on a line, and the one that failed.
async fn run_batch(client: &Client, project: &str, file: &std::path::Path) -> Result<(), Exit> {
    let usage = |detail: &str| output::failure(client.json(), Exit::Usage, "Invalid batch", detail);
    let text = if file.as_os_str() == "-" {
        std::io::read_to_string(std::io::stdin()).map_err(|error| usage(&error.to_string()))?
    } else {
        std::fs::read_to_string(file).map_err(|error| usage(&error.to_string()))?
    };
    let steps: Vec<Value> = serde_json::from_str(&text)
        .map_err(|error| usage(&format!("The steps are a JSON list: {error}")))?;
    let session = std::env::var("AHAB_SESSION").ok();
    let answer = batch::batch(client, project, session.as_deref(), &steps)
        .await
        .map_err(|error| usage(&error))?;
    output::print(client.json(), &answer, || {
        let mut lines: Vec<String> = answer["results"]
            .as_array()
            .into_iter()
            .flatten()
            .map(|done| {
                let result = &done["result"];
                let what = match (result.get("number"), result.get("title")) {
                    (Some(number), Some(Value::String(title))) => format!("#{number}  {title}"),
                    _ => result
                        .get("name")
                        .and_then(Value::as_str)
                        .unwrap_or_default()
                        .to_owned(),
                };
                format!(
                    "{}. {}  {what}",
                    done["step"],
                    done["op"].as_str().unwrap_or_default()
                )
            })
            .collect();
        if let Some(error) = answer["failed"]["error"].as_str() {
            lines.push(format!(
                "{}. {} failed: {error} ({} not run)",
                answer["failed"]["step"],
                answer["failed"]["op"].as_str().unwrap_or_default(),
                answer["notRun"]
            ));
        }
        lines.join("\n")
    });
    if answer["failed"].is_null() {
        Ok(())
    } else {
        Err(Exit::Rejected)
    }
}

pub async fn run(client: &Client, args: TasksArgs) -> Result<(), Exit> {
    let project = args.project.ok_or_else(|| {
        output::failure(
            client.json(),
            Exit::Usage,
            "Choose a project",
            "Use --project or set AHAB_PROJECT.",
        )
    })?;
    let command = args.command.unwrap_or(TaskCommand::List {
        status: None,
        cycle: None,
        parent: None,
        search: None,
    });
    if let TaskCommand::Batch { file } = &command {
        return run_batch(client, &project, file).await;
    }
    command.validate().map_err(|detail| {
        output::failure(client.json(), Exit::Usage, "Invalid task command", detail)
    })?;
    let cycles = matches!(command, TaskCommand::Cycles);
    let listing = matches!(command, TaskCommand::List { .. });
    let checklist = matches!(command, TaskCommand::Checklist { .. });
    let getting = matches!(command, TaskCommand::Get { .. });
    let answer = execute(client, &project, command).await?;
    // The human list names each task's cycle.
    let names = if listing && !client.json() {
        cycle_names(client, &project).await?
    } else {
        std::collections::HashMap::new()
    };
    // The human view of a task names its parent and lists its sub-tasks.
    let family = if getting && !client.json() {
        let list: TaskListDto = client.parse(
            client
                .get(&format!("/api/v1/projects/{}/tasks", urlencode(&project)))
                .await?,
        )?;
        list.items
    } else {
        Vec::new()
    };
    if checklist {
        let task: TaskDto = client.parse(answer.clone())?;
        output::print(client.json(), &answer, || {
            format!(
                "Created as sub-task #{}: {}. (\"Done when\" is deprecated: use \
                 `ahab tasks create --parent`.)",
                task.number, task.title
            )
        });
    } else if cycles {
        let list: CycleListDto = client.parse(answer.clone())?;
        output::print(client.json(), &answer, || {
            list.items
                .iter()
                .map(cycle_line)
                .collect::<Vec<_>>()
                .join("\n")
        });
    } else if answer.get("taskCount").is_some() {
        let cycle: CycleDto = client.parse(answer.clone())?;
        output::print(client.json(), &answer, || cycle_line(&cycle));
    } else if answer.get("items").is_some() {
        let list: TaskListDto = client.parse(answer.clone())?;
        output::print(client.json(), &answer, || {
            list.items
                .iter()
                .map(|task| {
                    let status = super::model::TaskStatus::from(task.status).as_str();
                    if listing {
                        let cycle = task
                            .cycle_id
                            .and_then(|id| names.get(&id))
                            .map_or("Backlog", String::as_str);
                        format!("#{}  {status}  {cycle}  {}", task.number, task.title)
                    } else {
                        format!("#{}  {status}  {}", task.number, task.title)
                    }
                })
                .collect::<Vec<_>>()
                .join("\n")
        });
    } else if answer.get("labels").is_some() {
        let catalog: TaskLabelCatalog = client.parse(answer.clone())?;
        output::print(client.json(), &answer, || {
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
    } else if let Some(label) = answer.get("label") {
        output::print(client.json(), &answer, || {
            format!(
                "{} {} on #{}.",
                if answer["selected"] == true {
                    "Set"
                } else {
                    "Removed"
                },
                label.as_str().unwrap_or_default(),
                answer["number"]
            )
        });
    } else if let Some(session) = answer.get("sessionId") {
        output::print(client.json(), &answer, || {
            format!("Linked task {} to session {session}.", answer["taskId"])
        });
    } else {
        let task: TaskDto = client.parse(answer.clone())?;
        output::print(client.json(), &answer, || {
            let status = super::model::TaskStatus::from(task.status).as_str();
            let mut lines = vec![
                format!("#{}  {status}  {}", task.number, task.title),
                format!("Revision {}", task.revision),
                task.description,
            ];
            if let Some(parent) = task
                .parent_id
                .and_then(|id| family.iter().find(|other| other.id == id))
            {
                lines.push(format!("Sub-task of #{}  {}", parent.number, parent.title));
            }
            let children: Vec<&TaskDto> = family
                .iter()
                .filter(|other| other.parent_id == Some(task.id))
                .collect();
            if !children.is_empty() {
                lines.push("Sub-tasks".into());
            }
            for child in children {
                let done =
                    super::model::TaskStatus::from(child.status) == super::model::TaskStatus::Done;
                lines.push(format!(
                    "[{}] #{} {}",
                    if done { "x" } else { " " },
                    child.number,
                    child.title
                ));
            }
            lines.join("\n")
        });
    }
    Ok(())
}

async fn execute(client: &Client, project: &str, command: TaskCommand) -> Result<Value, Exit> {
    let collection = format!("/api/v1/projects/{}/tasks", urlencode(project));
    let answer = match command {
        TaskCommand::List {
            status,
            cycle,
            parent,
            search,
        } => {
            let mut list = client.get(&collection).await?;
            // Each filter as the ID (or status) a task must have; `Some(None)`: none.
            let cycle = match cycle {
                Some(reference) => Some(
                    resolve_cycle(client, project, &reference)
                        .await?
                        .map(|cycle| cycle.id.to_string()),
                ),
                None => None,
            };
            let parent = match parent {
                Some(reference) if reference.trim().eq_ignore_ascii_case(NONE) => Some(None),
                Some(reference) => Some(Some(
                    resolve(client, &collection, &reference)
                        .await?
                        .id
                        .to_string(),
                )),
                None => None,
            };
            let search = search.map(|text| text.to_lowercase());
            let id = |task: &Value, field: &str| task[field].as_str().map(str::to_owned);
            if let Some(Value::Array(items)) = list.get_mut("items") {
                items.retain(|task| {
                    status
                        .as_deref()
                        .is_none_or(|status| task["status"] == status)
                        && cycle
                            .as_ref()
                            .is_none_or(|cycle| id(task, "cycleId") == *cycle)
                        && parent
                            .as_ref()
                            .is_none_or(|parent| id(task, "parentId") == *parent)
                        && search.as_deref().is_none_or(|search| {
                            task["title"]
                                .as_str()
                                .is_some_and(|title| title.to_lowercase().contains(search))
                        })
                });
            }
            list
        }
        TaskCommand::Labels => client.get("/api/v1/task-label-catalog").await?,
        TaskCommand::Label {
            task,
            name,
            remove,
            revision,
        } => {
            let task = resolve(client, &collection, &task).await?;
            let catalog: TaskLabelCatalog =
                client.parse(client.get("/api/v1/task-label-catalog").await?)?;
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
                        "Run ahab tasks labels to see configured names.",
                    )
                })?;
            client
                .send(
                    Method::PUT,
                    &format!("/api/v1/tasks/{}/labels/{}", task.id, label.id),
                    Some(json!({"selected":!remove,"revision":revision.unwrap_or(task.revision)})),
                )
                .await?;
            json!({"taskId":task.id,"number":task.number,"labelId":label.id,"label":label.name,"selected":!remove})
        }
        TaskCommand::Get { task } => {
            let task = resolve(client, &collection, &task).await?;
            client.get(&format!("/api/v1/tasks/{}", task.id)).await?
        }
        TaskCommand::Create {
            title,
            description,
            parent,
            cycle,
            on_board,
        } => {
            let parent = match parent {
                Some(reference) => Some(resolve(client, &collection, &reference).await?.id),
                None => None,
            };
            let mut body = json!({"title":title,"description":description,"parentId":parent});
            if let Some(reference) = cycle {
                body["cycleId"] = json!(
                    resolve_cycle(client, project, &reference)
                        .await?
                        .map(|cycle| cycle.id)
                );
            } else if on_board {
                body["onBoard"] = json!(true);
            }
            client.send(Method::POST, &collection, Some(body)).await?
        }
        TaskCommand::Edit {
            task,
            title,
            description,
            priority,
            cycle,
            on_board,
            parent,
            revision,
        } => {
            let task = resolve(client, &collection, &task).await?;
            let mut changes = json!({"title":title,"description":description,"priority":priority,"onBoard":on_board});
            if let Some(reference) = parent {
                changes["parentId"] = if reference.trim().eq_ignore_ascii_case(NONE) {
                    Value::Null
                } else {
                    json!(resolve(client, &collection, &reference).await?.id)
                };
            }
            if let Some(reference) = cycle {
                changes["cycleId"] = json!(
                    resolve_cycle(client, project, &reference)
                        .await?
                        .map(|cycle| cycle.id)
                );
            }
            patch(client, &task, revision, changes).await?
        }
        TaskCommand::Move {
            task,
            status,
            before,
            cycle,
            revision,
        } => {
            let task = resolve(client, &collection, &task).await?;
            let before = match before {
                Some(reference) => Some(resolve(client, &collection, &reference).await?.id),
                None => None,
            };
            let mut changes = json!({"status":status});
            if status.is_some() {
                changes["beforeId"] = json!(before);
                changes["atEnd"] = json!(before.is_none());
            }
            if let Some(reference) = cycle {
                changes["cycleId"] = json!(
                    resolve_cycle(client, project, &reference)
                        .await?
                        .map(|cycle| cycle.id)
                );
            }
            patch(client, &task, revision, changes).await?
        }
        TaskCommand::Cycles => client.get(&cycles_path(project)).await?,
        TaskCommand::CycleCreate { name, description } => {
            client
                .send(
                    Method::POST,
                    &cycles_path(project),
                    Some(json!({"name":name,"description":description})),
                )
                .await?
        }
        TaskCommand::CycleRename { cycle, name } => {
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
        TaskCommand::CycleComplete { cycle, to } => {
            let cycle = resolve_cycle(client, project, &cycle)
                .await?
                .ok_or_else(|| backlog_is_fixed(client))?;
            let destination = match to {
                Some(reference) => resolve_cycle(client, project, &reference)
                    .await?
                    .map(|cycle| cycle.id),
                None => default_destination(client, project, cycle.id).await?,
            };
            client
                .send(
                    Method::POST,
                    &format!("/api/v1/task-cycles/{}/complete", cycle.id),
                    Some(json!({"destinationId":destination})),
                )
                .await?
        }
        TaskCommand::Checklist {
            task,
            action,
            item,
            text,
            revision,
        } => {
            let _ = revision;
            let text = action.text(item, text.as_deref()).map_err(|detail| {
                output::failure(
                    client.json(),
                    Exit::Usage,
                    "Invalid checklist change",
                    detail,
                )
            })?;
            let task = resolve(client, &collection, &task).await?;
            let (title, description) = super::model::criterion_task(&text).map_err(|_| {
                output::failure(
                    client.json(),
                    Exit::Usage,
                    "Invalid checklist change",
                    "Use between 1 and 1000 characters for the checklist item.",
                )
            })?;
            client
                .send(
                    Method::POST,
                    &collection,
                    Some(json!({"title":title,"description":description,"parentId":task.id})),
                )
                .await?
        }
        TaskCommand::Delete {
            task,
            with_subtasks,
            revision,
        } => {
            let task = resolve(client, &collection, &task).await?;
            let mut changes = json!({"deleted":true});
            if with_subtasks {
                changes["withSubtasks"] = json!(true);
            }
            patch(client, &task, revision, changes).await?
        }
        // Run by `run_batch`, never here.
        TaskCommand::Batch { .. } => return Err(Exit::Usage),
        TaskCommand::Link { task, session } => {
            let task = resolve(client, &collection, &task).await?;
            client
                .send(
                    Method::PUT,
                    &format!("/api/v1/tasks/{}/sessions/{session}", task.id),
                    None,
                )
                .await?;
            json!({"taskId":task.id,"sessionId":session})
        }
    };
    Ok(answer)
}

fn backlog_is_fixed(client: &Client) -> Exit {
    output::failure(
        client.json(),
        Exit::Rejected,
        "The Backlog is not a cycle",
        "It can't be renamed or completed.",
    )
}

mod batch;
