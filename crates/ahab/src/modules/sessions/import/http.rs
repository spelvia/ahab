//! `/api/v1/projects/{project}/sessions/import`: the sessions coding agents
//! keep in a project's folder, and importing them into Ahab.

use axum::Json;
use axum::extract::State;
use axum::http::StatusCode;
use utoipa_axum::router::OpenApiRouter;
use utoipa_axum::routes;
use uuid::Uuid;

use crate::modules::sessions::import::api::{
    ImportJobDto, ImportSessionsDto, ImportableDto, ImportableQuery, StoredTurnsDto,
    StoredTurnsQuery,
};
use crate::server::error::{ApiError, Problem};
use crate::server::extract::{JsonBody, PathParams, QueryParams};
use crate::server::state::AppState;

/// Each ready agent's sessions in the project's folder, a page at a time,
/// in the asked order, with those already in Ahab marked. The list is read
/// from the agents once and kept for a few minutes; `refresh` reads it again.
#[utoipa::path(
    get,
    path = "/api/v1/projects/{project}/sessions/import",
    tag = "sessions.import",
    params(
        ("project" = String, Path, description = "The project's name or ID"),
        ImportableQuery,
    ),
    responses(
        (status = 200, description = "The agents' sessions", body = ImportableDto),
        (status = 404, description = "`project_not_found`, `folder_missing`", body = Problem, content_type = "application/problem+json"),
        (status = 409, description = "`machine_outdated`", body = Problem, content_type = "application/problem+json"),
        (status = 422, description = "`validation_failed`", body = Problem, content_type = "application/problem+json"),
        (status = 503, description = "`machine_offline`", body = Problem, content_type = "application/problem+json"),
    )
)]
pub async fn list_importable_sessions(
    State(state): State<AppState>,
    PathParams(project): PathParams<String>,
    QueryParams(query): QueryParams<ImportableQuery>,
) -> Result<Json<ImportableDto>, ApiError> {
    let project = state.projects.find(&project).await?;
    Ok(Json(state.imports.importable(project.id, &query).await?))
}

/// Starts importing sessions into the project, in the background: each
/// becomes an ended session with its history, which continues the agent's
/// own session when written to. Those already in Ahab are left out.
#[utoipa::path(
    post,
    path = "/api/v1/projects/{project}/sessions/import",
    tag = "sessions.import",
    params(("project" = String, Path, description = "The project's name or ID")),
    request_body = ImportSessionsDto,
    responses(
        (status = 202, description = "The import, started", body = ImportJobDto),
        (status = 404, description = "`project_not_found`, `folder_missing`", body = Problem, content_type = "application/problem+json"),
        (status = 409, description = "`import_running`, `machine_outdated`", body = Problem, content_type = "application/problem+json"),
        (status = 422, description = "`validation_failed`", body = Problem, content_type = "application/problem+json"),
        (status = 503, description = "`machine_offline`", body = Problem, content_type = "application/problem+json"),
    )
)]
pub async fn import_sessions(
    State(state): State<AppState>,
    PathParams(project): PathParams<String>,
    JsonBody(body): JsonBody<ImportSessionsDto>,
) -> Result<(StatusCode, Json<ImportJobDto>), ApiError> {
    let project = state.projects.find(&project).await?;
    let job = state.imports.import(project.id, &body).await?;
    Ok((StatusCode::ACCEPTED, Json(job)))
}

/// How far an import got: while it runs, and for an hour after.
#[utoipa::path(
    get,
    path = "/api/v1/projects/{project}/sessions/import/{id}",
    tag = "sessions.import",
    params(
        ("project" = String, Path, description = "The project's name or ID"),
        ("id" = Uuid, Path, description = "The import's ID"),
    ),
    responses(
        (status = 200, description = "The import", body = ImportJobDto),
        (status = 404, description = "`project_not_found`, `import_not_found`", body = Problem, content_type = "application/problem+json"),
    )
)]
pub async fn get_import(
    State(state): State<AppState>,
    PathParams((project, id)): PathParams<(String, Uuid)>,
) -> Result<Json<ImportJobDto>, ApiError> {
    let project = state.projects.find(&project).await?;
    Ok(Json(state.imports.job(project.id, id)?))
}

/// A page of one of an agent's stored sessions in the project's folder, as
/// the chat events importing it would keep: to look at it first.
#[utoipa::path(
    get,
    path = "/api/v1/projects/{project}/agent-sessions/{agent}/{id}/turns",
    tag = "sessions.import",
    params(
        ("project" = String, Path, description = "The project's name or ID"),
        ("agent" = String, Path, description = "`claude-code`, `codex` or `pi`"),
        ("id" = String, Path, description = "The agent's own ID for the session"),
        StoredTurnsQuery,
    ),
    responses(
        (status = 200, description = "A page of its history", body = StoredTurnsDto),
        (status = 404, description = "`project_not_found`, `agent_session_not_found`", body = Problem, content_type = "application/problem+json"),
        (status = 409, description = "`machine_outdated`, `machine_request_failed`", body = Problem, content_type = "application/problem+json"),
        (status = 503, description = "`machine_offline`", body = Problem, content_type = "application/problem+json"),
    )
)]
pub async fn list_agent_session_turns(
    State(state): State<AppState>,
    PathParams((project, agent, id)): PathParams<(String, String, String)>,
    QueryParams(query): QueryParams<StoredTurnsQuery>,
) -> Result<Json<StoredTurnsDto>, ApiError> {
    let project = state.projects.find(&project).await?;
    Ok(Json(
        state
            .imports
            .turns(project.id, &agent, &id, query.cursor.as_deref())
            .await?,
    ))
}

pub fn routes() -> OpenApiRouter<AppState> {
    OpenApiRouter::new()
        .routes(routes!(list_importable_sessions, import_sessions))
        .routes(routes!(get_import))
        .routes(routes!(list_agent_session_turns))
}
