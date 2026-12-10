//! `ahab tasks batch`: several task operations in one call, in order, each
//! as `{"op": …, …its arguments}`. A group's operation is named like its
//! command: `cycles.create`, `labels.add`, `sessions.link`.
use super::{Client, CycleCommand, Exit, LabelCommand, SessionCommand, TaskCommand, execute};
use serde_json::{Map, Value, json};

/// The most steps one batch runs.
const BATCH_MAX: usize = 200;
/// Arguments naming a task, and those naming a cycle: in a batch, `$N` in
/// them stands for what step `N` (from 1) created or changed.
const TASK_REFERENCES: &[&str] = &["task", "parent", "before"];
const CYCLE_REFERENCES: &[&str] = &["cycle", "to"];
/// What a batch cannot run: what only reads, and itself.
const NOT_IN_BATCH: &[&str] = &["list", "batch"];

/// A batch's step: its operation and arguments.
type Step = (String, Map<String, Value>);

/// Each step's operation and arguments, every one checked (its `$N`
/// references pointing at an earlier step) before any runs.
fn batch_steps(steps: &[Value], session: Option<&str>) -> Result<Vec<Step>, String> {
    if steps.is_empty() || steps.len() > BATCH_MAX {
        return Err(format!("Give between 1 and {BATCH_MAX} steps."));
    }
    let mut checked = Vec::with_capacity(steps.len());
    for (at, step) in (1..).zip(steps) {
        let Some(fields) = step.as_object() else {
            return Err(format!("Step {at}: give {{\"op\", …arguments}}."));
        };
        let Some(op) = fields.get("op").and_then(Value::as_str) else {
            return Err(format!("Step {at}: name its op."));
        };
        if NOT_IN_BATCH.contains(&op) {
            return Err(format!("Step {at}: {op} cannot run in a batch."));
        }
        let mut arguments = fields.clone();
        arguments.remove("op");
        // Checked with stand-ins for what earlier steps will give.
        let mut trial = arguments.clone();
        substitute(&mut trial, at, |_, task| {
            Some(if task { "1" } else { "backlog" }.to_owned())
        })?;
        parse_command(op, trial, session).map_err(|error| format!("Step {at} ({op}): {error}"))?;
        checked.push((op.to_owned(), arguments));
    }
    Ok(checked)
}

/// Replaces each `$N` in step `at`'s references with what `earlier` gives
/// for step `N` (whether it names a task).
fn substitute(
    arguments: &mut Map<String, Value>,
    at: usize,
    earlier: impl Fn(usize, bool) -> Option<String>,
) -> Result<(), String> {
    for (field, value) in arguments.iter_mut() {
        let task = TASK_REFERENCES.contains(&field.as_str());
        if !task && !CYCLE_REFERENCES.contains(&field.as_str()) {
            continue;
        }
        let Some(text) = value.as_str() else {
            continue;
        };
        let Some(step) = text.strip_prefix('$').and_then(|n| n.parse::<usize>().ok()) else {
            continue;
        };
        if step == 0 || step >= at {
            return Err(format!(
                "Step {at}: {field} {text} names a step that does not run before it."
            ));
        }
        let Some(found) = earlier(step, task) else {
            return Err(format!(
                "Step {at}: step {step} gave no {} for {field}.",
                if task { "task" } else { "cycle" }
            ));
        };
        *value = Value::String(found);
    }
    Ok(())
}

/// One step as the command it runs. A misspelled argument is refused, not
/// ignored: ignoring it would change other fields while the caller believes
/// its whole edit landed.
fn parse_command(
    op: &str,
    mut args: Map<String, Value>,
    session: Option<&str>,
) -> Result<TaskCommand, String> {
    if let Some((field, _)) = args.iter().find(|(_, value)| value.is_null()) {
        return Err(format!("Argument {field} cannot be null."));
    }
    let (group, operation) = op.split_once('.').unwrap_or(("", op));
    if group == "sessions"
        && !args.contains_key("session")
        && let Some(id) = session
    {
        args.insert("session".into(), json!(id));
    }
    args.insert("operation".into(), json!(operation));
    let args = Value::Object(args);
    let parsed = |error: serde_json::Error| error.to_string();
    let command = match group {
        "" => serde_json::from_value::<TaskCommand>(args).map_err(parsed)?,
        "cycles" => TaskCommand::Cycles {
            command: Some(serde_json::from_value::<CycleCommand>(args).map_err(parsed)?),
        },
        "labels" => TaskCommand::Labels {
            command: Some(serde_json::from_value::<LabelCommand>(args).map_err(parsed)?),
        },
        "sessions" => TaskCommand::Sessions {
            command: serde_json::from_value::<SessionCommand>(args).map_err(parsed)?,
        },
        _ => return Err(format!("Unknown op {op}.")),
    };
    let reads = match &command {
        TaskCommand::Cycles {
            command: Some(command),
        } => command.reads(),
        TaskCommand::Labels {
            command: Some(command),
        } => command.reads(),
        TaskCommand::Sessions { command } => command.reads(),
        _ => false,
    };
    if reads {
        return Err(format!("{op} only reads; it cannot run in a batch."));
    }
    command.validate().map_err(str::to_owned)?;
    Ok(command)
}

/// What a step's answer shows of a task: its number, title, status and
/// revision (for guarded edits), and its priority when set.
fn brief(task: &Value) -> Value {
    let mut out = Map::new();
    for field in ["number", "title", "status", "revision"] {
        if let Some(value) = task.get(field) {
            out.insert(field.into(), value.clone());
        }
    }
    if let Some(priority) = task.get("priority").filter(|priority| *priority != "none") {
        out.insert("priority".into(), priority.clone());
    }
    Value::Object(out)
}

fn request_error(status: Exit) -> &'static str {
    match status {
        Exit::Rejected => {
            "The task request was rejected. Read the latest task revision and check the requested values."
        }
        Exit::NotAllowed => "This credential cannot perform the requested task operation.",
        Exit::Temporary => {
            "The server is temporarily unavailable. Check whether the change landed before retrying."
        }
        Exit::Usage => "Check the Ahab project, credential and task arguments.",
        Exit::Other | Exit::Success => {
            "The server could not complete the task request. Verify the project and task reference."
        }
    }
}

/// Runs a batch's steps in order, stopping at the first that fails: what
/// each that ran answered, and which failed. `Err`: the steps are not
/// valid, and none ran.
pub(super) async fn batch(
    client: &Client,
    project: &str,
    session: Option<&str>,
    steps: &[Value],
) -> Result<Value, String> {
    let steps = batch_steps(steps, session)?;
    let total = steps.len();
    let mut answers: Vec<Value> = Vec::with_capacity(total);
    let mut results = Vec::with_capacity(total);
    let mut failed = Value::Null;
    for (at, (op, mut arguments)) in (1..).zip(steps) {
        let found = substitute(&mut arguments, at, |step, task| {
            let answer = answers.get(step - 1)?;
            let value = if task {
                answer.get("number").or_else(|| answer.get("id"))
            } else {
                answer.get("id")
            }?;
            Some(match value {
                Value::String(text) => text.clone(),
                other => other.to_string(),
            })
        });
        let outcome = match found {
            Err(error) => Err(error),
            Ok(()) => match parse_command(&op, arguments, session) {
                Err(error) => Err(error),
                Ok(command) => execute(client, project, command)
                    .await
                    .map_err(|status| request_error(status).to_owned()),
            },
        };
        match outcome {
            Ok(answer) => {
                let shown = if answer.get("number").is_some() && answer.get("revision").is_some() {
                    brief(&answer)
                } else {
                    answer.clone()
                };
                results.push(json!({"step": at, "op": op, "result": shown}));
                answers.push(answer);
            }
            Err(error) => {
                failed = json!({"step": at, "op": op, "error": error});
                break;
            }
        }
    }
    let completed = results.len();
    Ok(json!({
        "steps": total,
        "completed": completed,
        "results": results,
        "failed": failed,
        "notRun": total - completed - usize::from(!failed.is_null()),
    }))
}

#[cfg(test)]
mod tests {
    use super::*;
    fn parse(op: &str, args: Value, session: Option<&str>) -> Result<TaskCommand, String> {
        parse_command(op, args.as_object().cloned().unwrap_or_default(), session)
    }
    fn steps(value: Value) -> Vec<Value> {
        value.as_array().cloned().unwrap_or_default()
    }

    #[test]
    fn steps_reject_unknown_fields_invalid_types_and_empty_edits() {
        assert!(parse("delete", json!({"task":"1","revisionNumber":2}), None).is_err());
        assert!(parse("edit", json!({"task":"1","description":null}), None).is_err());
        assert!(parse("edit", json!({"task":"1","revision":2}), None).is_err());
        assert!(parse("move", json!({"task":"1","status":"unknown"}), None).is_err());
        assert!(parse("delete", json!({"task":"1","revision":false}), None).is_err());
        assert!(parse("delete", json!({"task":"1","revision":0}), None).is_err());
        assert!(parse("create", json!({"title":"  "}), None).is_err());
        assert!(parse("unpublished", json!({}), None).is_err());
        assert!(parse("edit", json!({"task":"1","parent":"none"}), None).is_ok());
        assert!(parse("delete", json!({"task":"1","with_subtasks":true}), None).is_ok());
        assert!(
            parse(
                "edit",
                json!({"task":"1","title":"Updated","revision":2}),
                None
            )
            .is_ok()
        );
        let refused = parse(
            "checklist",
            json!({"task":"1","action":"check","item":"0190f5a2-1111-7000-8000-000000000000"}),
            None,
        );
        assert!(refused.is_err_and(|message| message.contains("sub-task")));
    }

    #[test]
    fn batch_steps_are_all_checked_before_any_runs() {
        let made = batch_steps(
            &steps(json!([
                {"op": "create", "title": "Parent"},
                {"op": "create", "title": "Child", "parent": "$1"},
                {"op": "move", "task": "$2", "status": "inReview"},
                {"op": "edit", "task": "7", "cycle": "0.1.0rc3"},
            ])),
            None,
        );
        assert_eq!(made.map(|steps| steps.len()), Ok(4));
        // A reference to itself, or to a later step.
        assert!(
            batch_steps(
                &steps(json!([{"op": "move", "task": "$1", "status": "done"}])),
                None
            )
            .is_err()
        );
        // One bad step stops them all, naming it.
        let refused = batch_steps(
            &steps(json!([
                {"op": "create", "title": "Fine"},
                {"op": "move", "task": "1", "status": "nowhere"},
            ])),
            None,
        );
        assert!(refused.is_err_and(|error| error.starts_with("Step 2 (move)")));
        assert!(batch_steps(&steps(json!([{"op": "list"}])), None).is_err());
        assert!(batch_steps(&steps(json!([{"op": "batch"}])), None).is_err());
        assert!(batch_steps(&[], None).is_err());
    }

    #[test]
    fn session_links_default_to_the_calling_session() {
        let id = "0190f5a2-1111-7000-8000-000000000000";
        assert!(parse("sessions.link", json!({"task":"1"}), None).is_err());
        assert!(matches!(
            parse("sessions.link", json!({"task":"1"}), Some(id)),
            Ok(TaskCommand::Sessions { command: SessionCommand::Link { session, .. } })
                if session.to_string() == id
        ));
        assert!(matches!(
            parse("sessions.unlink", json!({"task":"1"}), Some(id)),
            Ok(TaskCommand::Sessions {
                command: SessionCommand::Unlink { .. }
            })
        ));
        assert!(
            parse(
                "sessions.link",
                json!({"task":"1","session":"bad"}),
                Some(id)
            )
            .is_err()
        );
    }

    #[test]
    fn groups_run_by_their_command_names() {
        assert!(parse("cycles.create", json!({"name":"0.3"}), None).is_ok());
        assert!(parse("cycles.create", json!({"name":"  "}), None).is_err());
        assert!(
            parse(
                "cycles.complete",
                json!({"cycle":"0.2","to":"backlog"}),
                None
            )
            .is_ok()
        );
        assert!(parse("labels.add", json!({"task":"1","name":"Bug"}), None).is_ok());
        assert!(
            parse(
                "labels.remove",
                json!({"task":"1","name":"Bug","remove":true}),
                None
            )
            .is_err()
        );
        // Reads, unknown groups and the old flat names are refused.
        assert!(parse("cycles.list", json!({}), None).is_err());
        assert!(parse("labels.list", json!({}), None).is_err());
        assert!(parse("sessions.list", json!({"task":"1"}), None).is_err());
        assert!(parse("cycle_create", json!({"name":"0.3"}), None).is_err());
        assert!(parse("label", json!({"task":"1","name":"Bug"}), None).is_err());
        assert!(parse("link", json!({"task":"1"}), None).is_err());
        assert!(parse("widgets.add", json!({}), None).is_err());
    }
}
