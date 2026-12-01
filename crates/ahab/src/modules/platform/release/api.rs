//! Ahab's releases: the API's response types.

use serde::{Deserialize, Serialize};
use utoipa::ToSchema;

/// One version's release notes.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "camelCase")]
#[schema(as = ReleaseNotes)]
pub struct ReleaseNotesDto {
    #[schema(example = "0.1.0-rc.2")]
    pub version: String,
    /// Markdown.
    pub notes: String,
    /// Whether it is the version this server runs.
    pub current: bool,
}

/// The notes of this version and every one before it, the newest first.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
#[schema(as = ReleaseNotesList)]
pub struct ReleaseNotesListDto {
    pub items: Vec<ReleaseNotesDto>,
}

/// Where updating Ahab on this computer is.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "camelCase")]
#[schema(as = AhabInstallState)]
pub enum InstallStateDto {
    Downloading,
    /// Checking the download's SHA-256, and that the new binary starts.
    Verifying,
    Installing,
    Restarting,
    /// The new version runs.
    Done,
    /// It stopped before anything changed.
    Failed,
    /// The new version did not start, so the old one runs again.
    RolledBack,
    /// A state a newer Ahab wrote.
    #[serde(other)]
    Unknown,
}

/// The last update of Ahab on this computer (`<data dir>/update.json`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "camelCase")]
#[schema(as = AhabInstall)]
pub struct InstallDto {
    pub state: InstallStateDto,
    #[schema(example = "0.1.0-rc.2")]
    pub from: String,
    #[schema(example = "0.1.0-rc.3")]
    pub to: String,
    /// What went wrong, or what to do next.
    #[serde(default)]
    pub message: Option<String>,
    /// While downloading: the bytes so far, and of how many (when the
    /// server said).
    #[serde(default)]
    pub downloaded: Option<u64>,
    #[serde(default)]
    pub total: Option<u64>,
    #[serde(with = "crate::shared::time::rfc3339")]
    pub at: time::OffsetDateTime,
}

/// Whether this server can update itself from the web app, and its last
/// update.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "camelCase")]
#[schema(as = AhabInstallStatus)]
pub struct InstallStatusDto {
    /// Whether Update now works here: Ahab runs as a systemd user service.
    pub can_install: bool,
    /// Why not, and what to do instead.
    pub reason: Option<String>,
    /// The last update on this computer, running or done.
    pub last: Option<InstallDto>,
}

/// An update started from the web app.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "camelCase")]
#[schema(as = AhabInstallStarted)]
pub struct InstallStartedDto {
    /// The systemd unit it runs in, for its logs.
    pub unit: String,
}

/// What a server asks a machine's daemon to install (`ahab.update`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MachineUpdateRequest {
    /// The release, such as `0.1.0-rc.3`.
    pub version: String,
    /// Where on the server its archive is, such as
    /// `/api/v1/updates/ahab/archives/0.1.0-rc.3/ahab-linux-x86_64.tar.gz`.
    pub archive: String,
    /// The archive's SHA-256, as the server checked it.
    pub sha256: String,
}
