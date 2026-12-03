use super::api::TaskSessionLink;
use crate::modules::tasks::task::http::actor;
use crate::server::{
    error::ApiError,
    extract::{Caller, PathParams},
    state::AppState,
};
use axum::{Json, extract::State, http::StatusCode};
use utoipa_axum::{router::OpenApiRouter, routes};
use uuid::Uuid;

#[utoipa::path(
    get,
    path = "/api/v1/projects/{project}/task-sessions",
    tag = "tasks.session",
    params(("project" = String,Path)),
    responses(
        (status = 200, description = "Project task and session links", body = Vec<TaskSessionLink>),
    )
)]
async fn task_session_links(
    State(state): State<AppState>,
    PathParams(project): PathParams<String>,
) -> Result<Json<Vec<TaskSessionLink>>, ApiError> {
    let project = state.projects.find(&project).await?;
    Ok(Json(state.task_links.list(project.id).await?))
}
#[utoipa::path(
    put,
    path = "/api/v1/tasks/{id}/sessions/{session}",
    tag = "tasks.session",
    params(("id" = Uuid,Path),("session" = Uuid,Path)),
    responses(
        (status = 204, description = "Updated session link"),
        (status = 409, description = "`task_cycle_completed`: the task's cycle is completed", body = crate::server::error::Problem),
    )
)]
async fn link_task_session(
    State(state): State<AppState>,
    caller: Caller,
    PathParams((task, session)): PathParams<(Uuid, Uuid)>,
) -> Result<StatusCode, ApiError> {
    state
        .task_links
        .set(task, session, true, actor(&caller))
        .await?;
    Ok(StatusCode::NO_CONTENT)
}
#[utoipa::path(
    delete,
    path = "/api/v1/tasks/{id}/sessions/{session}",
    tag = "tasks.session",
    params(("id" = Uuid,Path),("session" = Uuid,Path)),
    responses(
        (status = 204, description = "Updated session link"),
        (status = 409, description = "`task_cycle_completed`: the task's cycle is completed", body = crate::server::error::Problem),
    )
)]
async fn unlink_task_session(
    State(state): State<AppState>,
    caller: Caller,
    PathParams((task, session)): PathParams<(Uuid, Uuid)>,
) -> Result<StatusCode, ApiError> {
    state
        .task_links
        .set(task, session, false, actor(&caller))
        .await?;
    Ok(StatusCode::NO_CONTENT)
}
pub fn routes() -> OpenApiRouter<AppState> {
    OpenApiRouter::new()
        .routes(routes!(task_session_links))
        .routes(routes!(link_task_session, unlink_task_session))
}
