//! `/api/v1/projects/{project}/tasks` and `/api/v1/tasks/{id}`: a project's
//! tasks, creating them, and one task.

use axum::Json;
use axum::extract::State;
use axum::http::StatusCode;
use utoipa_axum::router::OpenApiRouter;
use utoipa_axum::routes;
use uuid::Uuid;

use crate::modules::tasks::task::api::{
    ActivityChangeDto, ActivityDto, CreateTaskDto, TaskDto, TaskListDto, TaskPatchDto, UndoTaskDto,
};
use crate::modules::tasks::task::model::Actor;
use crate::modules::tasks::task::service::{CycleChoice, NewTask, TaskPatch};
use crate::server::error::{ApiError, Problem};
use crate::server::extract::{Caller, JsonBody, PathParams};
use crate::server::state::AppState;

/// Who is asking, as the tasks record it.
pub(crate) fn actor(caller: &Caller) -> Actor {
    caller
        .task_session()
        .map_or_else(|| Actor::Person(caller.client_id()), Actor::Session)
}

/// A project's tasks that are not deleted, in their one order.
#[utoipa::path(
    get,
    path = "/api/v1/projects/{project}/tasks",
    tag = "tasks.task",
    params(("project" = String, Path, description = "The project's name or ID")),
    responses(
        (status = 200, description = "The tasks", body = TaskListDto),
        (status = 404, description = "`project_not_found`", body = Problem, content_type = "application/problem+json"),
    )
)]
pub async fn list_tasks(
    State(state): State<AppState>,
    PathParams(project): PathParams<String>,
) -> Result<Json<TaskListDto>, ApiError> {
    let project = state.projects.find(&project).await?;
    let tasks = state.tasks.list(project.id).await?;
    Ok(Json(TaskListDto {
        items: tasks.iter().map(TaskDto::from).collect(),
    }))
}

/// Adds a task to a project, at the end of its order.
#[utoipa::path(
    post,
    path = "/api/v1/projects/{project}/tasks",
    tag = "tasks.task",
    params(("project" = String, Path, description = "The project's name or ID")),
    request_body = CreateTaskDto,
    responses(
        (status = 201, description = "The task", body = TaskDto),
        (status = 404, description = "`project_not_found`, `task_parent_not_found` (also when the parent is deleted), `task_cycle_not_found`", body = Problem, content_type = "application/problem+json"),
        (status = 409, description = "`task_cycle_completed`: the cycle (given, or the parent's) is completed", body = Problem, content_type = "application/problem+json"),
        (status = 422, description = "`validation_failed`", body = Problem, content_type = "application/problem+json"),
    )
)]
pub async fn create_task(
    State(state): State<AppState>,
    caller: Caller,
    PathParams(project): PathParams<String>,
    JsonBody(body): JsonBody<CreateTaskDto>,
) -> Result<(StatusCode, Json<TaskDto>), ApiError> {
    let project = state.projects.find(&project).await?;
    state
        .task_organization
        .validate_creation(project.id, body.module_id, body.type_label_id)
        .await?;
    let task = state
        .tasks
        .create(
            project.id,
            NewTask {
                module_id: body.module_id,
                type_label_id: body.type_label_id,
                // On create, a null `cycleId` beside `onBoard` is no choice.
                cycle: Some(CycleChoice::from_fields(
                    body.cycle_id
                        .filter(|cycle| cycle.is_some() || body.on_board.is_none()),
                    body.on_board,
                )),
                title: &body.title,
                description: body.description.as_deref(),
                status: body.status.map(Into::into),
                parent: body.parent_id,
                priority: body.priority.map(Into::into),
            },
            actor(&caller),
        )
        .await?;
    Ok((StatusCode::CREATED, Json(TaskDto::from(&task))))
}

/// One task, deleted or not.
#[utoipa::path(
    get,
    path = "/api/v1/tasks/{id}",
    tag = "tasks.task",
    params(("id" = Uuid, Path, description = "The task's ID")),
    responses(
        (status = 200, description = "The task", body = TaskDto),
        (status = 404, description = "`task_not_found`", body = Problem, content_type = "application/problem+json"),
    )
)]
pub async fn get_task(
    State(state): State<AppState>,
    PathParams(id): PathParams<Uuid>,
) -> Result<Json<TaskDto>, ApiError> {
    Ok(Json(TaskDto::from(&state.tasks.get(id).await?)))
}

pub fn routes() -> OpenApiRouter<AppState> {
    OpenApiRouter::new()
        .routes(routes!(list_tasks, create_task))
        .routes(routes!(get_task, patch_task))
        .routes(routes!(task_history))
        .routes(routes!(undo_task))
        .routes(routes!(deleted_tasks))
}

#[utoipa::path(
    patch,
    path = "/api/v1/tasks/{id}",
    tag = "tasks.task",
    params(("id" = Uuid,Path)),
    request_body = TaskPatchDto,
    responses(
        (status = 200, description = "Updated task", body = TaskDto),
        (status = 404, description = "`task_not_found`; `task_parent_not_found` when `parentId` names a task that is missing, in another project or deleted", body = Problem),
        (status = 409, description = "The task changed or the operation conflicts: `task_revision_conflict`; `task_parent_cycle` when `parentId` is the task itself or one of its sub-tasks; `task_cycle_completed` when the task's cycle is completed (only moving it out, on its own, is allowed; a field sent with the value it has, or `onBoard: true`, is no change), the change would put it in a completed cycle, or `withSubtasks` reaches sub-tasks in a completed cycle", body = Problem),
        (status = 422, description = "`validation_failed`; for the deprecated `criterion`, every action but `add` (field `criterion`)", body = Problem),
    )
)]
pub async fn patch_task(
    State(state): State<AppState>,
    caller: Caller,
    PathParams(id): PathParams<Uuid>,
    JsonBody(body): JsonBody<TaskPatchDto>,
) -> Result<Json<TaskDto>, ApiError> {
    let patch = TaskPatch {
        criterion: body.criterion,
        parent: body.parent_id,
        with_subtasks: body.with_subtasks.unwrap_or(false),
        revision: body.revision,
        title: body.title,
        description: body.description,
        priority: body.priority.map(Into::into),
        status: body.status.map(Into::into),
        cycle: CycleChoice::from_fields(body.cycle_id, body.on_board),
        deleted: body.deleted,
        before_id: body.before_id,
        at_end: body.at_end.unwrap_or(false),
    };
    Ok(Json(TaskDto::from(
        &state.tasks.patch(id, patch, actor(&caller)).await?,
    )))
}

#[utoipa::path(
    get,
    path = "/api/v1/tasks/{id}/history",
    tag = "tasks.task",
    params(("id" = Uuid,Path)),
    responses(
        (status = 200, description = "Activity, newest first", body = Vec<ActivityDto>),
    )
)]
pub async fn task_history(
    State(state): State<AppState>,
    PathParams(id): PathParams<Uuid>,
) -> Result<Json<Vec<ActivityDto>>, ApiError> {
    let events = state.tasks.history(id).await?;
    let task = state.tasks.get(id).await?;
    // Newest first: each change's "after" is what the next newer one found before it.
    let mut after = [
        ("status", task.status.as_str().to_owned()),
        ("priority", task.priority.as_str().to_owned()),
    ];
    Ok(Json(
        events
            .into_iter()
            .map(|event| {
                let fields: Vec<String> = event
                    .data
                    .get("fields")
                    .and_then(|v| serde_json::from_value(v.clone()).ok())
                    .unwrap_or_default();
                let mut changes = Vec::new();
                if let Some(before) = event.data.get("before") {
                    for (field, value) in &mut after {
                        let Some(from) = before.get(*field).and_then(|v| v.as_str()) else {
                            continue;
                        };
                        if fields.iter().any(|f| f == field) && from != value {
                            changes.push(ActivityChangeDto {
                                field: (*field).to_owned(),
                                from: from.to_owned(),
                                to: value.clone(),
                            });
                        }
                        from.clone_into(value);
                    }
                }
                ActivityDto {
                    revision: event.seq,
                    kind: event.kind,
                    actor: event.actor.into(),
                    at: event.at,
                    fields,
                    cycle: event
                        .data
                        .get("cycle")
                        .and_then(|v| serde_json::from_value(v.clone()).ok()),
                    changes,
                    moved_subtasks: event
                        .data
                        .get("movedSubtasks")
                        .and_then(serde_json::Value::as_i64),
                }
            })
            .collect(),
    ))
}

#[utoipa::path(
    post,
    path = "/api/v1/tasks/{id}/undo",
    tag = "tasks.task",
    params(("id" = Uuid,Path)),
    request_body = UndoTaskDto,
    responses(
        (status = 200, description = "Updated task", body = TaskDto),
        (status = 409, description = "The task changed or the operation conflicts: `task_revision_conflict`; `task_cycle_completed` when the task's cycle is completed (only moving it out, on its own, is allowed) or the change would put it in a completed cycle", body = Problem),
    )
)]
pub async fn undo_task(
    State(state): State<AppState>,
    caller: Caller,
    PathParams(id): PathParams<Uuid>,
    JsonBody(body): JsonBody<UndoTaskDto>,
) -> Result<Json<TaskDto>, ApiError> {
    let old = state.tasks.get(id).await?;
    state.tasks.ensure_editable(&old).await?;
    let actor = actor(&caller);
    if state
        .task_links
        .try_undo(&old, body.revision, actor)
        .await?
        || state
            .task_organization
            .try_undo(&old, body.revision, actor)
            .await?
        || state
            .task_references
            .try_undo(&old, body.revision, actor)
            .await?
    {
        return Ok(Json(TaskDto::from(&state.tasks.get(id).await?)));
    }
    Ok(Json(TaskDto::from(
        &state.tasks.undo(id, body.revision, actor).await?,
    )))
}

#[utoipa::path(
    get,
    path = "/api/v1/projects/{project}/deleted-tasks",
    tag = "tasks.task",
    params(("project" = String,Path)),
    responses(
        (status = 200, description = "Deleted tasks", body = TaskListDto),
    )
)]
pub async fn deleted_tasks(
    State(state): State<AppState>,
    PathParams(project): PathParams<String>,
) -> Result<Json<TaskListDto>, ApiError> {
    let project = state.projects.find(&project).await?;
    Ok(Json(TaskListDto {
        items: state
            .tasks
            .deleted(project.id)
            .await?
            .iter()
            .map(TaskDto::from)
            .collect(),
    }))
}
