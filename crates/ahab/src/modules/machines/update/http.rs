//! `/api/v1/updates`: every computer running Ahab and its update, from one
//! place.

use axum::Json;
use axum::extract::State;
use axum::http::StatusCode;
use utoipa_axum::router::OpenApiRouter;
use utoipa_axum::routes;
use uuid::Uuid;

use crate::modules::machines::update::api::{ChannelRequest, RunDto, UpdateAllDto, UpdatesDto};
use crate::server::error::{ApiError, Problem};
use crate::server::extract::PathParams;
use crate::server::state::AppState;

/// Every computer running Ahab (the server's, then each machine), its
/// version, the release it would be updated to and how, and its update.
#[utoipa::path(
    get,
    path = "/api/v1/updates",
    tag = "machines.update",
    responses((status = 200, description = "The installations", body = UpdatesDto))
)]
pub async fn list_updates(State(state): State<AppState>) -> Result<Json<UpdatesDto>, ApiError> {
    Ok(Json(state.updates.overview().await?))
}

/// Updates a machine to the newest release, in the background: the server
/// downloads and checks the archive, the machine installs it and restarts,
/// and goes back to its version when the new one does not start.
#[utoipa::path(
    post,
    path = "/api/v1/updates/machines/{id}",
    tag = "machines.update",
    params(("id" = Uuid, Path, description = "The machine's ID")),
    responses(
        (status = 202, description = "Its update started", body = RunDto),
        (status = 404, description = "`machine_not_found`, `release_not_found`", body = Problem, content_type = "application/problem+json"),
        (status = 409, description = "`machine_outdated`, `update_running`, `up_to_date`, `update_unmanaged`", body = Problem, content_type = "application/problem+json"),
        (status = 503, description = "`machine_offline`", body = Problem, content_type = "application/problem+json"),
    )
)]
pub async fn update_machine(
    State(state): State<AppState>,
    PathParams(id): PathParams<Uuid>,
) -> Result<(StatusCode, Json<RunDto>), ApiError> {
    Ok((
        StatusCode::ACCEPTED,
        Json(state.updates.update_machine(id).await?),
    ))
}

/// Updates everything that can be updated from here: the server first when
/// it is behind (its machines follow once it runs the new version), else
/// every machine.
#[utoipa::path(
    post,
    path = "/api/v1/updates/all",
    tag = "machines.update",
    responses(
        (status = 202, description = "What started", body = UpdateAllDto),
        (status = 409, description = "`update_running`", body = Problem, content_type = "application/problem+json"),
    )
)]
pub async fn update_all(
    State(state): State<AppState>,
) -> Result<(StatusCode, Json<UpdateAllDto>), ApiError> {
    Ok((
        StatusCode::ACCEPTED,
        Json(state.updates.update_all().await?),
    ))
}

/// Sets which releases a machine is updated to: `stable` (releases only)
/// or `preRelease` (release candidates too); none follows the server's
/// `[update] channel`.
#[utoipa::path(
    put,
    path = "/api/v1/updates/machines/{id}/channel",
    tag = "machines.update",
    params(("id" = Uuid, Path, description = "The machine's ID")),
    request_body = ChannelRequest,
    responses(
        (status = 204, description = "Its channel is set"),
        (status = 404, description = "`machine_not_found`", body = Problem, content_type = "application/problem+json"),
    )
)]
pub async fn set_update_channel(
    State(state): State<AppState>,
    PathParams(id): PathParams<Uuid>,
    Json(request): Json<ChannelRequest>,
) -> Result<StatusCode, ApiError> {
    state
        .updates
        .set_channel(id, request.channel.map(Into::into))
        .await?;
    Ok(StatusCode::NO_CONTENT)
}

pub fn routes() -> OpenApiRouter<AppState> {
    OpenApiRouter::new()
        .routes(routes!(list_updates))
        .routes(routes!(update_machine))
        .routes(routes!(update_all))
        .routes(routes!(set_update_channel))
}
