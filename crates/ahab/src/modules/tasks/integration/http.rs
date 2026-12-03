use super::api::{TaskExternalLinkInput, TaskImportResult, TaskIssueImport, TaskReferences};
use crate::modules::tasks::task::http::actor;
use crate::server::{
    error::{ApiError, Problem},
    extract::{Caller, JsonBody, PathParams},
    state::AppState,
};
use axum::{Json, extract::State, http::StatusCode};
use utoipa_axum::{router::OpenApiRouter, routes};
use uuid::Uuid;

#[utoipa::path(
    get,
    path = "/api/v1/tasks/{id}/references",
    tag = "tasks.integration",
    params(("id" = Uuid,Path)),
    responses(
        (status = 200, description = "Branches, code reviews and source issue", body = TaskReferences),
    )
)]
pub async fn task_references(
    State(state): State<AppState>,
    PathParams(id): PathParams<Uuid>,
) -> Result<Json<TaskReferences>, ApiError> {
    Ok(Json(state.task_references.list(id).await?))
}
#[utoipa::path(
    post,
    path = "/api/v1/tasks/{id}/references",
    tag = "tasks.integration",
    params(("id" = Uuid,Path)),
    request_body = TaskExternalLinkInput,
    responses(
        (status = 204, description = "Linked"),
        (status = 422, description = "Invalid branch or review URL", body = Problem),
        (status = 409, description = "`task_cycle_completed`: the task's cycle is completed", body = Problem, content_type = "application/problem+json"),
    )
)]
pub async fn add_task_reference(
    State(state): State<AppState>,
    caller: Caller,
    PathParams(id): PathParams<Uuid>,
    JsonBody(body): JsonBody<TaskExternalLinkInput>,
) -> Result<StatusCode, ApiError> {
    state.task_references.add(id, body, actor(&caller)).await?;
    Ok(StatusCode::NO_CONTENT)
}
#[utoipa::path(
    delete,
    path = "/api/v1/tasks/{id}/references/{link}",
    tag = "tasks.integration",
    params(("id" = Uuid,Path),("link" = Uuid,Path)),
    responses(
        (status = 204, description = "Unlinked"),
        (status = 409, description = "`task_cycle_completed`: the task's cycle is completed", body = Problem, content_type = "application/problem+json"),
    )
)]
pub async fn remove_task_reference(
    State(state): State<AppState>,
    caller: Caller,
    PathParams((id, link)): PathParams<(Uuid, Uuid)>,
) -> Result<StatusCode, ApiError> {
    state
        .task_references
        .remove(id, link, actor(&caller))
        .await?;
    Ok(StatusCode::NO_CONTENT)
}
#[utoipa::path(
    post,
    path = "/api/v1/projects/{project}/issue-imports",
    tag = "tasks.integration",
    params(("project" = String,Path)),
    request_body = TaskIssueImport,
    responses(
        (status = 200, description = "Issue import counts", body = TaskImportResult),
        (status = 422, description = "Invalid export", body = Problem),
    )
)]
pub async fn import_task_issues(
    State(state): State<AppState>,
    caller: Caller,
    PathParams(project): PathParams<String>,
    JsonBody(body): JsonBody<TaskIssueImport>,
) -> Result<Json<TaskImportResult>, ApiError> {
    let project = state.projects.find(&project).await?;
    Ok(Json(
        state
            .task_references
            .import(project.id, body, actor(&caller))
            .await?,
    ))
}
pub fn routes() -> OpenApiRouter<AppState> {
    OpenApiRouter::new()
        .routes(routes!(task_references, add_task_reference))
        .routes(routes!(remove_task_reference))
        .routes(routes!(import_task_issues))
}
