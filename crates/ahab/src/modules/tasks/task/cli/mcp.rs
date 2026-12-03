//! The same task operations exposed over an MCP stdio connection. Its
//! project and credential are chosen by the launcher, never by tool input.
use super::{Client, Exit, TaskCommand, execute, output, urlencode};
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
            "title" => json!({"type":"string","minLength":1,"maxLength":200}),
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
        task_tool("list", "List project tasks.", &[], &[]),
        task_tool(
            "get",
            "Read one task and its current revision.",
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
            Ok(_) => task_tools(self.session.is_some()),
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
        let command = parse_command(
            &request.name,
            request.arguments.unwrap_or_default(),
            self.session.as_deref(),
        )?;
        let result = match execute(&self.client, &self.project, command).await {
            Ok(answer) => CallToolResult::structured(answer),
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
