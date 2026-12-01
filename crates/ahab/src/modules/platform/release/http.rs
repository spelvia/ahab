//! `/api/v1/releases`: the notes of the Ahab this server runs and every
//! version before it.

use axum::Json;
use axum::extract::State;
use axum::http::{StatusCode, header};
use axum::response::IntoResponse;
use utoipa_axum::router::OpenApiRouter;
use utoipa_axum::routes;

use crate::modules::platform::release::api::{
    InstallStartedDto, InstallStatusDto, ReleaseNotesDto, ReleaseNotesListDto,
};
use crate::modules::platform::release::model;
use crate::server::error::{ApiError, Problem};
use crate::server::extract::PathParams;
use crate::server::state::AppState;

/// What changed in each version up to this one: its release notes, the
/// newest first.
#[utoipa::path(
    get,
    path = "/api/v1/releases",
    tag = "platform.release",
    responses((status = 200, description = "The release notes", body = ReleaseNotesListDto))
)]
pub async fn list_releases() -> Json<ReleaseNotesListDto> {
    let current = env!("CARGO_PKG_VERSION");
    Json(ReleaseNotesListDto {
        items: model::releases()
            .into_iter()
            .map(|release| ReleaseNotesDto {
                current: release.version.to_string() == current,
                version: release.version.to_string(),
                notes: release.notes,
            })
            .collect(),
    })
}

/// Whether this server can update itself from the web app, and how its
/// last update went.
#[utoipa::path(
    get,
    path = "/api/v1/updates/ahab/install",
    tag = "platform.release",
    responses((status = 200, description = "Whether it can, and the last update", body = InstallStatusDto))
)]
pub async fn install_status(State(state): State<AppState>) -> Json<InstallStatusDto> {
    Json(state.installs.status())
}

/// Installs the newest Ahab release on the server's computer and restarts
/// Ahab there, in the background; the old version comes back when the new
/// one does not start. Follow it with `GET /api/v1/updates/ahab/install`.
#[utoipa::path(
    post,
    path = "/api/v1/updates/ahab/install",
    tag = "platform.release",
    responses(
        (status = 202, description = "The update started", body = InstallStartedDto),
        (status = 409, description = "`update_running`, `update_unmanaged`: Ahab runs outside a systemd user service", body = Problem, content_type = "application/problem+json"),
    )
)]
pub async fn install_update(
    State(state): State<AppState>,
) -> Result<(StatusCode, Json<InstallStartedDto>), ApiError> {
    Ok((StatusCode::ACCEPTED, Json(state.installs.start(None)?)))
}

/// A release archive, downloaded once by the server and checked against its
/// SHA-256: where machines download their updates from (with their own
/// credential), so they need no way out but to their server.
#[utoipa::path(
    get,
    path = "/api/v1/updates/ahab/archives/{version}/{name}",
    tag = "platform.release",
    params(
        ("version" = String, Path, description = "The release, such as `0.1.0-rc.3`"),
        ("name" = String, Path, description = "The archive, such as `ahab-linux-x86_64.tar.gz`"),
    ),
    responses(
        (status = 200, description = "The archive", content_type = "application/gzip"),
        (status = 404, description = "`release_not_found`", body = Problem, content_type = "application/problem+json"),
        (status = 409, description = "`checksum_mismatch`, `update_check_off`", body = Problem, content_type = "application/problem+json"),
    )
)]
pub async fn release_archive(
    State(state): State<AppState>,
    PathParams((version, name)): PathParams<(String, String)>,
) -> Result<impl IntoResponse, ApiError> {
    let (path, sha256) = state.installs.archive(&version, &name).await?;
    let bytes = tokio::fs::read(&path).await.map_err(|error| {
        ApiError::from(crate::shared::error::ServiceError::Internal(
            error.to_string(),
        ))
    })?;
    Ok((
        [
            (header::CONTENT_TYPE, "application/gzip".to_owned()),
            (header::HeaderName::from_static("x-ahab-sha256"), sha256),
        ],
        bytes,
    ))
}

pub fn routes() -> OpenApiRouter<AppState> {
    OpenApiRouter::new()
        .routes(routes!(list_releases))
        .routes(routes!(install_status, install_update))
        .routes(routes!(release_archive))
}
