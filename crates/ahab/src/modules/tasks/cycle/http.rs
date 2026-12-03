//! `/api/v1/projects/{project}/task-cycles` and `/api/v1/task-cycles/{id}`:
//! a project's cycles, making them, and one cycle.

use axum::Json;
use axum::extract::State;
use axum::http::StatusCode;
use utoipa_axum::router::OpenApiRouter;
use utoipa_axum::routes;
use uuid::Uuid;

use crate::modules::tasks::cycle::api::{
    CompleteCycleDto, CreateCycleDto, CycleDto, CycleListDto, CyclePatchDto,
};
use crate::modules::tasks::cycle::service::CyclePatch;
use crate::modules::tasks::task::http::actor;
use crate::server::error::{ApiError, Problem};
use crate::server::extract::{Caller, JsonBody, PathParams};
use crate::server::state::AppState;

/// A project's cycles, open and completed, in order, with their task counts.
#[utoipa::path(
    get,
    path = "/api/v1/projects/{project}/task-cycles",
    tag = "tasks.cycle",
    params(("project" = String, Path, description = "The project's name or ID")),
    responses(
        (status = 200, description = "The cycles", body = CycleListDto),
        (status = 404, description = "`project_not_found`", body = Problem, content_type = "application/problem+json"),
    )
)]
pub async fn list_task_cycles(
    State(state): State<AppState>,
    PathParams(project): PathParams<String>,
) -> Result<Json<CycleListDto>, ApiError> {
    let project = state.projects.find(&project).await?;
    let cycles = state.task_cycles.list(project.id).await?;
    Ok(Json(CycleListDto {
        items: cycles.iter().map(CycleDto::from).collect(),
    }))
}

/// Adds an open cycle to a project, after its others.
#[utoipa::path(
    post,
    path = "/api/v1/projects/{project}/task-cycles",
    tag = "tasks.cycle",
    params(("project" = String, Path, description = "The project's name or ID")),
    request_body = CreateCycleDto,
    responses(
        (status = 201, description = "The cycle", body = CycleDto),
        (status = 404, description = "`project_not_found`", body = Problem, content_type = "application/problem+json"),
        (status = 422, description = "`validation_failed`", body = Problem, content_type = "application/problem+json"),
    )
)]
pub async fn create_task_cycle(
    State(state): State<AppState>,
    PathParams(project): PathParams<String>,
    JsonBody(body): JsonBody<CreateCycleDto>,
) -> Result<(StatusCode, Json<CycleDto>), ApiError> {
    let project = state.projects.find(&project).await?;
    let cycle = state
        .task_cycles
        .create(project.id, &body.name, body.description.as_deref())
        .await?;
    Ok((StatusCode::CREATED, Json(CycleDto::from(&cycle))))
}

/// Renames, describes or moves a cycle among its project's others.
#[utoipa::path(
    patch,
    path = "/api/v1/task-cycles/{id}",
    tag = "tasks.cycle",
    params(("id" = Uuid, Path, description = "The cycle's ID")),
    request_body = CyclePatchDto,
    responses(
        (status = 200, description = "The cycle", body = CycleDto),
        (status = 404, description = "`task_cycle_not_found`", body = Problem, content_type = "application/problem+json"),
        (status = 422, description = "`validation_failed`", body = Problem, content_type = "application/problem+json"),
    )
)]
pub async fn patch_task_cycle(
    State(state): State<AppState>,
    PathParams(id): PathParams<Uuid>,
    JsonBody(body): JsonBody<CyclePatchDto>,
) -> Result<Json<CycleDto>, ApiError> {
    let cycle = state
        .task_cycles
        .patch(
            id,
            CyclePatch {
                name: body.name,
                description: body.description,
                before_id: body.before_id,
                at_end: body.at_end.unwrap_or(false),
            },
        )
        .await?;
    Ok(Json(CycleDto::from(&cycle)))
}

/// Deletes a cycle. All its tasks, done ones too, go to the Backlog.
#[utoipa::path(
    delete,
    path = "/api/v1/task-cycles/{id}",
    tag = "tasks.cycle",
    params(("id" = Uuid, Path, description = "The cycle's ID")),
    responses(
        (status = 204, description = "Deleted"),
        (status = 404, description = "`task_cycle_not_found`", body = Problem, content_type = "application/problem+json"),
        (status = 409, description = "`task_cycle_changed`", body = Problem, content_type = "application/problem+json"),
    )
)]
pub async fn delete_task_cycle(
    State(state): State<AppState>,
    caller: Caller,
    PathParams(id): PathParams<Uuid>,
) -> Result<StatusCode, ApiError> {
    state.task_cycles.delete(id, actor(&caller)).await?;
    Ok(StatusCode::NO_CONTENT)
}

/// Completes an open cycle. Its unfinished tasks move to another open
/// cycle or the Backlog; done tasks stay with it as its record.
#[utoipa::path(
    post,
    path = "/api/v1/task-cycles/{id}/complete",
    tag = "tasks.cycle",
    params(("id" = Uuid, Path, description = "The cycle's ID")),
    request_body = CompleteCycleDto,
    responses(
        (status = 200, description = "The cycle", body = CycleDto),
        (status = 404, description = "`task_cycle_not_found`", body = Problem, content_type = "application/problem+json"),
        (status = 409, description = "`task_cycle_completed`, `task_cycle_changed`", body = Problem, content_type = "application/problem+json"),
        (status = 422, description = "`validation_failed`", body = Problem, content_type = "application/problem+json"),
    )
)]
pub async fn complete_task_cycle(
    State(state): State<AppState>,
    caller: Caller,
    PathParams(id): PathParams<Uuid>,
    JsonBody(body): JsonBody<CompleteCycleDto>,
) -> Result<Json<CycleDto>, ApiError> {
    let cycle = state
        .task_cycles
        .complete(id, body.destination_id, actor(&caller))
        .await?;
    Ok(Json(CycleDto::from(&cycle)))
}

/// Opens a completed cycle again.
#[utoipa::path(
    post,
    path = "/api/v1/task-cycles/{id}/reopen",
    tag = "tasks.cycle",
    params(("id" = Uuid, Path, description = "The cycle's ID")),
    responses(
        (status = 200, description = "The cycle", body = CycleDto),
        (status = 404, description = "`task_cycle_not_found`", body = Problem, content_type = "application/problem+json"),
    )
)]
pub async fn reopen_task_cycle(
    State(state): State<AppState>,
    PathParams(id): PathParams<Uuid>,
) -> Result<Json<CycleDto>, ApiError> {
    Ok(Json(CycleDto::from(&state.task_cycles.reopen(id).await?)))
}

pub fn routes() -> OpenApiRouter<AppState> {
    OpenApiRouter::new()
        .routes(routes!(list_task_cycles, create_task_cycle))
        .routes(routes!(patch_task_cycle, delete_task_cycle))
        .routes(routes!(complete_task_cycle))
        .routes(routes!(reopen_task_cycle))
}
