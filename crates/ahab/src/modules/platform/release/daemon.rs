//! The daemon's side of updating its machine: starting `ahab update` beside
//! the daemon's own service, with the archive its server keeps.

use crate::modules::platform::release::api::{InstallStartedDto, MachineUpdateRequest};
use crate::modules::platform::release::service::{own_unit, spawn_update};
use crate::shared::error::{DaemonError, fail};

/// Starts updating this machine to `request.version`, downloading the
/// archive from `server` with this daemon's `token`; the unit it runs in.
pub fn update(
    server: &str,
    token: Option<String>,
    request: &MachineUpdateRequest,
) -> Result<InstallStartedDto, DaemonError> {
    if semver::Version::parse(&request.version).is_err() || !request.archive.starts_with("/api/v1/")
    {
        return Err(fail(
            "invalid_update",
            "Not a release this machine can install.",
        ));
    }
    let service = own_unit().ok_or_else(|| {
        fail(
            "update_unmanaged",
            "Ahab runs outside a systemd user service on this machine; run `ahab update` there.",
        )
    })?;
    let archive = format!("{}{}", server.trim_end_matches('/'), request.archive);
    let token = token.unwrap_or_default();
    let unit = spawn_update(
        &[
            "--restart-unit",
            &service,
            "--archive",
            &archive,
            "--sha256",
            &request.sha256,
            "--to",
            &request.version,
        ],
        &[("AHAB_UPDATE_TOKEN", &token)],
    )
    .map_err(|error| fail("update_failed", error.to_string()))?;
    Ok(InstallStartedDto { unit })
}
