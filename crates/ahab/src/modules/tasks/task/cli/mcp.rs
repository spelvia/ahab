//! The same task operations exposed over an MCP stdio connection. Its
//! project and credential are chosen by the launcher, never by tool input.
use super::{Client, Exit, TITLE_MAX, TaskCommand, cycle_names, execute, output, urlencode};
use rmcp::model::{
    CallToolRequestParams, CallToolResponse, CallToolResult, ContentBlock, ListToolsResult,
    PaginatedRequestParams, ServerCapabilities, ServerConfig, Tool,
};
use rmcp::service::RequestContext;
use rmcp::{ErrorData, RoleServer, ServerHandler, ServiceExt};
use serde_json::{Map, Value, json};

struct TasksServer {
    client: Client,
    project: String,
    session: Option<String>,
}

fn task_tool(
    name: &'static str,
    description: &'static str,
    required: &[&str],
    optional: &[&str],
) -> Tool {
    let mut properties = Map::new();
    for field in required.iter().chain(optional) {
        let schema = match *field {
            "status" if name == "list" => {
                json!({"type":"string","enum":["todo","inProgress","inReview","done"],"description":"Only tasks in this status"})
            }
            "cycle" if name == "list" => {
                json!({"type":"string","minLength":1,"description":"Only tasks in this cycle (name or UUID), or backlog"})
            }
            "action" => {
                json!({"type":"string","enum":["add","edit","check","uncheck","remove"],"description":"Only add still works (it creates a sub-task); the others fail"})
            }
            "item" => {
                json!({"type":"string","format":"uuid","description":"Checklist item ID returned by get"})
            }
            "text" => json!({"type":"string","minLength":1,"maxLength":1000}),
            "remove" => {
                json!({"type":"boolean","description":"Remove this label instead of assigning it"})
            }
            "name" if name.starts_with("cycle") => {
                json!({"type":"string","minLength":1,"maxLength":100,"description":"The cycle's name"})
            }
            "name" => {
                json!({"type":"string","minLength":1,"description":"Existing label name from labels"})
            }
            "session" => json!({"type":"string","format":"uuid","description":"Ahab session UUID"}),
            "title" => json!({"type":"string","minLength":1,"maxLength":TITLE_MAX}),
            "description" => json!({"type":"string","maxLength":100_000}),
            "on_board" => {
                json!({"type":"boolean","description":"Deprecated: use cycle. True puts the task in the open cycle used most recently"})
            }
            "cycle" => {
                json!({"type":"string","minLength":1,"description":"An open cycle's name or UUID, or backlog"})
            }
            "to" => {
                json!({"type":"string","minLength":1,"description":"Where unfinished tasks go: another open cycle's name or UUID, or backlog. By default the next open cycle after this one, else the first other open cycle, else the Backlog"})
            }
            "revision" => json!({"type":"integer","minimum":1}),
            "status" => json!({"type":"string","enum":["todo","inProgress","inReview","done"]}),
            "priority" => json!({"type":"string","enum":["none","low","medium","high","urgent"]}),
            "parent" if name == "list" => {
                json!({"type":"string","minLength":1,"description":"Only the sub-tasks of this task (number or UUID), or none for top-level tasks"})
            }
            "search" => {
                json!({"type":"string","minLength":1,"description":"Only tasks whose title holds this text (any case)"})
            }
            "parent" if name == "edit" => {
                json!({"type":"string","minLength":1,"description":"The new parent: a project task number or UUID, or none to make it top-level. Not the task itself or one of its sub-tasks"})
            }
            "parent" => {
                json!({"type":"string","description":"Project task number or UUID of the parent. The sub-task goes in the parent's cycle unless cycle is given"})
            }
            "with_subtasks" => {
                json!({"type":"boolean","description":"Also delete its sub-tasks at every depth (restorable together). Default false: only this task"})
            }
            "task" | "before" => {
                json!({"type":"string","description":"Project task number or UUID"})
            }
            _ => json!({"type":"string"}),
        };
        properties.insert((*field).to_string(), schema);
    }
    let schema = Map::from_iter([
        ("type".into(), json!("object")),
        ("properties".into(), Value::Object(properties)),
        ("required".into(), json!(required)),
        ("additionalProperties".into(), json!(false)),
    ]);
    Tool::new(name, description, schema)
}

fn task_tools(has_session: bool) -> Vec<Tool> {
    vec![
        task_tool(
            "list",
            "List project tasks, each as its number, title, status, revision, priority (when set), parent's number and cycle; the options narrow it.",
            &[],
            &["status", "cycle", "parent", "search"],
        ),
        task_tool(
            "get",
            "Read one task: its fields, description, current revision and sub-tasks.",
            &["task"],
            &[],
        ),
        task_tool(
            "create",
            "Create a task or sub-task.",
            &["title"],
            &["description", "parent", "cycle", "on_board"],
        ),
        task_tool(
            "edit",
            "Update task fields, or move it under another task (parent; none makes it top-level). Pass the revision from your last read.",
            &["task"],
            &[
                "title",
                "description",
                "priority",
                "cycle",
                "on_board",
                "parent",
                "revision",
            ],
        ),
        task_tool(
            "move",
            "Move or reorder a task within a status, and/or move it to a cycle or the Backlog.",
            &["task"],
            &["status", "before", "cycle", "revision"],
        ),
        task_tool(
            "cycles",
            "List the project's cycles (open and completed) with their done and total task counts.",
            &[],
            &[],
        ),
        task_tool(
            "cycle_create",
            "Make an open cycle after the others.",
            &["name"],
            &["description"],
        ),
        task_tool("cycle_rename", "Rename a cycle.", &["cycle", "name"], &[]),
        task_tool(
            "cycle_complete",
            "Complete an open cycle. Unfinished tasks move to another open cycle or the Backlog (by default the next open cycle after it, else the first other open cycle, else the Backlog); done tasks stay.",
            &["cycle"],
            &["to"],
        ),
        task_tool(
            "labels",
            "List available labels and their groups.",
            &[],
            &[],
        ),
        task_tool(
            "label",
            "Set or remove a label by name. Setting a grouped label replaces the task's previous choice in that group.",
            &["task", "name"],
            &["remove", "revision"],
        ),
        task_tool(
            "checklist",
            "Deprecated: Done when items are sub-tasks now. Add (with text) creates a sub-task, like create with parent. Edit, check, uncheck and remove fail: change the sub-task with edit, move or delete instead.",
            &["task", "action"],
            &["item", "text", "revision"],
        ),
        task_tool(
            "delete",
            "Soft-delete a task; with with_subtasks, its sub-tasks too.",
            &["task"],
            &["with_subtasks", "revision"],
        ),
        task_tool(
            "link",
            "Link the current session to a task.",
            if has_session {
                &["task"]
            } else {
                &["task", "session"]
            },
            if has_session { &["session"] } else { &[] },
        ),
    ]
}

/// The most steps one batch runs.
const BATCH_MAX: usize = 200;
/// Arguments naming a task, and those naming a cycle: in a batch, `$N` in
/// them stands for what step `N` (from 1) created or changed.
const TASK_REFERENCES: &[&str] = &["task", "parent", "before"];
const CYCLE_REFERENCES: &[&str] = &["cycle", "to"];
/// What a batch cannot run: what only reads, and itself.
const NOT_IN_BATCH: &[&str] = &["list", "cycles", "labels", "batch"];

/// The tool that runs several others in one call.
fn batch_tool(has_session: bool) -> Tool {
    let tools: Vec<String> = task_tools(has_session)
        .iter()
        .map(|tool| tool.name.to_string())
        .filter(|name| !NOT_IN_BATCH.contains(&name.as_str()))
        .collect();
    let schema = json!({
        "type": "object",
        "properties": {
            "steps": {
                "type": "array",
                "minItems": 1,
                "maxItems": BATCH_MAX,
                "items": {
                    "type": "object",
                    "properties": {
                        "tool": {"type": "string", "enum": tools},
                        "arguments": {"type": "object", "description": "What that tool takes"}
                    },
                    "required": ["tool"],
                    "additionalProperties": false
                }
            }
        },
        "required": ["steps"],
        "additionalProperties": false
    });
    let schema = match schema {
        Value::Object(schema) => schema,
        _ => Map::new(),
    };
    Tool::new(
        "batch",
        "Run several task operations in one call, in order: create, edit, move, label, delete, \
         link, get and the cycle ones, each as {tool, arguments} with what that tool takes. In \
         task, parent or before, \"$N\" stands for the task step N (from 1) created or changed; \
         in cycle or to, the cycle it made. Every step is checked before any runs; they stop at \
         the first that fails, and the answer says which ran.",
        schema,
    )
}

/// A batch's step: a tool's name and its arguments.
type Step = (String, Map<String, Value>);

/// Each step's tool and arguments, every one checked (its `$N` references
/// pointing at an earlier step) before any runs.
fn batch_steps(steps: &[Value], session: Option<&str>) -> Result<Vec<Step>, String> {
    if steps.is_empty() || steps.len() > BATCH_MAX {
        return Err(format!("Give between 1 and {BATCH_MAX} steps."));
    }
    let mut checked = Vec::with_capacity(steps.len());
    for (at, step) in (1..).zip(steps) {
        let Some(fields) = step.as_object() else {
            return Err(format!("Step {at}: give {{\"tool\", \"arguments\"}}."));
        };
        if let Some(field) = fields
            .keys()
            .find(|key| *key != "tool" && *key != "arguments")
        {
            return Err(format!("Step {at}: unknown field {field}."));
        }
        let Some(tool) = fields.get("tool").and_then(Value::as_str) else {
            return Err(format!("Step {at}: name its tool."));
        };
        if NOT_IN_BATCH.contains(&tool) {
            return Err(format!("Step {at}: {tool} cannot run in a batch."));
        }
        let arguments = match fields.get("arguments") {
            None => Map::new(),
            Some(Value::Object(arguments)) => arguments.clone(),
            Some(_) => return Err(format!("Step {at}: its arguments are an object.")),
        };
        // Checked with stand-ins for what earlier steps will give.
        let mut trial = arguments.clone();
        substitute(&mut trial, at, |_, task| {
            Some(if task { "1" } else { "backlog" }.to_owned())
        })?;
        parse_command(tool, trial, session)
            .map_err(|error| format!("Step {at} ({tool}): {}", error.message))?;
        checked.push((tool.to_owned(), arguments));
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
    for (at, (tool, mut arguments)) in (1..).zip(steps) {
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
            Ok(()) => match parse_command(&tool, arguments, session) {
                Err(error) => Err(error.message.to_string()),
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
                results.push(json!({"step": at, "tool": tool, "result": shown}));
                answers.push(answer);
            }
            Err(error) => {
                failed = json!({"step": at, "tool": tool, "error": error});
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

/// What an agent needs of a task: its number, title, status and revision
/// (for guarded edits), and its priority when set. The API's whole task
/// (IDs, sort keys, who made it and when) costs several times the tokens.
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

/// Each task's number, by ID.
fn numbers(tasks: &[Value]) -> std::collections::HashMap<&str, &Value> {
    tasks
        .iter()
        .filter_map(|task| Some((task["id"].as_str()?, task.get("number")?)))
        .collect()
}

/// An answer as an agent needs it: tasks [`brief`], a list's with their
/// parent's number and cycle, a task read with its description and
/// sub-tasks; cycles as their name, state and counts. Others as they are.
async fn compact(client: &Client, project: &str, tool: &str, answer: Value) -> Value {
    let collection = format!("/api/v1/projects/{}/tasks", urlencode(project));
    match tool {
        "list" => {
            let tasks = answer["items"].as_array().cloned().unwrap_or_default();
            // The parents of tasks a filter left out are numbered too.
            let all = client
                .get(&collection)
                .await
                .ok()
                .and_then(|list| list["items"].as_array().cloned())
                .unwrap_or_default();
            let numbers = numbers(&all);
            let cycles = cycle_names(client, project).await.unwrap_or_default();
            let tasks: Vec<Value> = tasks
                .iter()
                .map(|task| {
                    let mut out = brief(task);
                    if let Some(parent) = task["parentId"].as_str().and_then(|id| numbers.get(id)) {
                        out["parent"] = (*parent).clone();
                    }
                    out["cycle"] = json!(
                        task["cycleId"]
                            .as_str()
                            .and_then(|id| id.parse().ok())
                            .and_then(|id| cycles.get(&id))
                            .map_or("backlog", String::as_str)
                    );
                    out
                })
                .collect();
            json!({ "tasks": tasks })
        }
        "get" => {
            let mut out = brief(&answer);
            if let Some(description) = answer["description"]
                .as_str()
                .filter(|text| !text.is_empty())
            {
                out["description"] = json!(description);
            }
            let all = client
                .get(&collection)
                .await
                .ok()
                .and_then(|list| list["items"].as_array().cloned())
                .unwrap_or_default();
            if let Some(parent) = answer["parentId"]
                .as_str()
                .and_then(|id| numbers(&all).get(id).copied())
            {
                out["parent"] = parent.clone();
            }
            let subtasks: Vec<Value> = all
                .iter()
                .filter(|task| task["parentId"] == answer["id"] && !answer["id"].is_null())
                .map(brief)
                .collect();
            if !subtasks.is_empty() {
                out["subtasks"] = json!(subtasks);
            }
            out
        }
        "cycles" => json!({
            "cycles": answer["items"].as_array().into_iter().flatten().map(|cycle| json!({
                "name": cycle["name"],
                "state": cycle["state"],
                "done": cycle["doneCount"],
                "total": cycle["taskCount"],
            })).collect::<Vec<_>>()
        }),
        _ if answer.get("number").is_some() && answer.get("revision").is_some() => brief(&answer),
        _ => answer,
    }
}

/// An answer as one line of JSON text. Not also as structured content:
/// that sends it twice, and agents read the text.
fn as_text(answer: &Value) -> ContentBlock {
    ContentBlock::text(answer.to_string())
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

/// Validate against the same argument definitions advertised by tools/list.
/// In particular, silently ignoring a misspelled field on a mutation could
/// change another field while leaving the agent convinced its full edit landed.
fn parse_command(
    name: &str,
    mut args: Map<String, Value>,
    session: Option<&str>,
) -> Result<TaskCommand, ErrorData> {
    let tool = task_tools(session.is_some())
        .into_iter()
        .find(|t| t.name.as_ref() == name)
        .ok_or_else(|| ErrorData::invalid_params("Unknown task tool.", None))?;
    let properties = &tool.input_schema["properties"];
    for (field, value) in &args {
        if properties.get(field).is_none() {
            return Err(ErrorData::invalid_params(
                format!("Unknown argument {field}."),
                None,
            ));
        }
        // A missing optional field has a default. Explicit null is outside
        // the advertised schema, and must not silently erase the caller's choice.
        if value.is_null() {
            return Err(ErrorData::invalid_params(
                format!("Argument {field} cannot be null."),
                None,
            ));
        }
    }
    if name == "link"
        && !args.contains_key("session")
        && let Some(id) = session
    {
        args.insert("session".into(), json!(id));
    }
    args.insert("operation".into(), json!(name));
    let command: TaskCommand = serde_json::from_value(Value::Object(args))
        .map_err(|error| ErrorData::invalid_params(error.to_string(), None))?;
    command
        .validate()
        .map_err(|e| ErrorData::invalid_params(e, None))?;
    Ok(command)
}

impl ServerHandler for TasksServer {
    fn get_info(&self) -> ServerConfig {
        ServerConfig::new(ServerCapabilities::builder().enable_tools().build())
    }
    async fn list_tools(
        &self,
        _request: Option<PaginatedRequestParams>,
        _context: RequestContext<RoleServer>,
    ) -> Result<ListToolsResult, ErrorData> {
        let tools = match self
            .client
            .get(&format!(
                "/api/v1/projects/{}/tasks",
                urlencode(&self.project)
            ))
            .await
        {
            Ok(_) => {
                let mut tools = task_tools(self.session.is_some());
                tools.push(batch_tool(self.session.is_some()));
                tools
            }
            Err(Exit::NotAllowed) => Vec::new(),
            Err(status) => return Err(ErrorData::internal_error(request_error(status), None)),
        };
        Ok(ListToolsResult {
            tools,
            ..Default::default()
        })
    }
    async fn call_tool(
        &self,
        request: CallToolRequestParams,
        _context: RequestContext<RoleServer>,
    ) -> Result<CallToolResponse, ErrorData> {
        if request.name == "batch" {
            let mut arguments = request.arguments.unwrap_or_default();
            if let Some(field) = arguments.keys().find(|key| *key != "steps") {
                return Err(ErrorData::invalid_params(
                    format!("Unknown argument {field}."),
                    None,
                ));
            }
            let Some(Value::Array(steps)) = arguments.remove("steps") else {
                return Err(ErrorData::invalid_params("Give the steps as a list.", None));
            };
            let answer = batch(&self.client, &self.project, self.session.as_deref(), &steps)
                .await
                .map_err(|error| ErrorData::invalid_params(error, None))?;
            let result = if answer["failed"].is_null() {
                CallToolResult::success(vec![as_text(&answer)])
            } else {
                CallToolResult::error(vec![as_text(&answer)])
            };
            return Ok(result.into());
        }
        let command = parse_command(
            &request.name,
            request.arguments.unwrap_or_default(),
            self.session.as_deref(),
        )?;
        let result = match execute(&self.client, &self.project, command).await {
            Ok(answer) => CallToolResult::success(vec![as_text(
                &compact(&self.client, &self.project, &request.name, answer).await,
            )]),
            Err(status) => CallToolResult::error(vec![ContentBlock::text(request_error(status))]),
        };
        Ok(result.into())
    }
}

pub async fn serve(client: Client, project: String) -> Result<(), Exit> {
    let server = TasksServer {
        client,
        project,
        session: std::env::var("AHAB_SESSION").ok(),
    }
    .serve(rmcp::transport::stdio())
    .await
    .map_err(|error| output::failure(true, Exit::Other, "Cannot start MCP", &error.to_string()))?;
    server
        .waiting()
        .await
        .map_err(|error| output::failure(true, Exit::Other, "MCP stopped", &error.to_string()))?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    fn parse(name: &str, args: Value, session: Option<&str>) -> Result<TaskCommand, ErrorData> {
        parse_command(name, args.as_object().cloned().unwrap_or_default(), session)
    }
    #[test]
    fn malformed_task_tools_reject_unknown_fields_invalid_types_and_empty_edits() {
        assert!(parse("delete", json!({"task":"1","revisionNumber":2}), None).is_err());
        assert!(parse("list", json!({"project":"other-project"}), None).is_err());
        assert!(parse("edit", json!({"task":"1","description":null}), None).is_err());
        assert!(parse("edit", json!({"task":"1","revision":2}), None).is_err());
        assert!(parse("move", json!({"task":"1","status":"unknown"}), None).is_err());
        assert!(parse("delete", json!({"task":"1","revision":false}), None).is_err());
        assert!(parse("delete", json!({"task":"1","revision":0}), None).is_err());
        assert!(parse("create", json!({"title":"  "}), None).is_err());
        assert!(parse("unpublished", json!({}), None).is_err());
        assert!(parse("edit", json!({"task":"1","parent":"none"}), None).is_ok());
        assert!(parse("delete", json!({"task":"1","with_subtasks":true}), None).is_ok());
        let refused = parse(
            "checklist",
            json!({"task":"1","action":"check","item":"0190f5a2-1111-7000-8000-000000000000"}),
            None,
        )
        .err()
        .map(|error| error.message.to_string());
        assert!(refused.is_some_and(|message| message.contains("sub-task")));
        assert!(
            parse(
                "checklist",
                json!({"task":"1","action":"add","text":"Works"}),
                None
            )
            .is_ok()
        );
        assert!(
            parse(
                "edit",
                json!({"task":"1","title":"Updated","revision":2}),
                None
            )
            .is_ok()
        );
    }
    #[test]
    fn batch_steps_are_all_checked_before_any_runs() {
        let steps = |value: Value| value.as_array().cloned().unwrap_or_default();
        let made = batch_steps(
            &steps(json!([
                {"tool": "create", "arguments": {"title": "Parent"}},
                {"tool": "create", "arguments": {"title": "Child", "parent": "$1"}},
                {"tool": "move", "arguments": {"task": "$2", "status": "inReview"}},
                {"tool": "edit", "arguments": {"task": "7", "cycle": "0.1.0rc3"}},
            ])),
            None,
        );
        assert_eq!(made.map(|steps| steps.len()), Ok(4));
        // A reference to itself, or to a later step.
        assert!(
            batch_steps(
                &steps(json!([{"tool": "move", "arguments": {"task": "$1", "status": "done"}}])),
                None
            )
            .is_err()
        );
        // One bad step stops them all, naming it.
        let refused = batch_steps(
            &steps(json!([
                {"tool": "create", "arguments": {"title": "Fine"}},
                {"tool": "move", "arguments": {"task": "1", "status": "nowhere"}},
            ])),
            None,
        );
        assert!(refused.is_err_and(|error| error.starts_with("Step 2 (move)")));
        assert!(batch_steps(&steps(json!([{"tool": "list"}])), None).is_err());
        assert!(batch_steps(&steps(json!([{"tool": "batch"}])), None).is_err());
        assert!(batch_steps(&[], None).is_err());
    }

    #[test]
    fn link_defaults_to_launcher_session_only_when_available() {
        let id = "0190f5a2-1111-7000-8000-000000000000";
        assert!(parse("link", json!({"task":"1"}), None).is_err());
        assert!(
            matches!(parse("link",json!({"task":"1"}),Some(id)),Ok(TaskCommand::Link{session,..}) if session.to_string()==id)
        );
        assert!(parse("link", json!({"task":"1","session":"bad"}), Some(id)).is_err());
        let schema = task_tools(false)
            .into_iter()
            .find(|t| t.name == "link")
            .map(|tool| tool.input_schema["required"].clone());
        assert_eq!(schema, Some(json!(["task", "session"])));
    }
}
