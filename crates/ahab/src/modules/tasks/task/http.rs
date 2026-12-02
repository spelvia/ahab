//! `/api/v1/projects/{project}/tasks` and `/api/v1/tasks/{id}`: a project's
//! tasks, creating them, and one task.

use axum::Json;
use axum::extract::State;
use axum::http::StatusCode;
use utoipa_axum::router::OpenApiRouter;
use utoipa_axum::routes;
use uuid::Uuid;

use crate::modules::tasks::task::api::{CreateTaskDto, TaskDto, TaskListDto};
use crate::modules::tasks::task::model::Actor;
use crate::modules::tasks::task::service::NewTask;
use crate::server::error::{ApiError, Problem};
use crate::server::extract::{Caller, JsonBody, PathParams};
use crate::server::state::AppState;

/// Who is asking, as the tasks record it.
fn actor(caller: &Caller) -> Actor {
    Actor::Person(caller.client().map(|client| client.id))
}

/// A project's tasks that are not deleted, by status and in each status's
/// order.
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

/// Adds a task to a project, at the end of its status.
#[utoipa::path(
    post,
    path = "/api/v1/projects/{project}/tasks",
    tag = "tasks.task",
    params(("project" = String, Path, description = "The project's name or ID")),
    request_body = CreateTaskDto,
    responses(
        (status = 201, description = "The task", body = TaskDto),
        (status = 404, description = "`project_not_found`, `task_parent_not_found`", body = Problem, content_type = "application/problem+json"),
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
    let task = state
        .tasks
        .create(
            project.id,
            NewTask {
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
        .routes(routes!(get_task))
}
