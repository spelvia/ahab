//! Updating Ahab everywhere: the API's request and response types.

use serde::{Deserialize, Serialize};
use time::OffsetDateTime;
use utoipa::ToSchema;
use uuid::Uuid;

use crate::modules::machines::update::model::Channel;

/// Every installation of Ahab this server knows, and their updates.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "camelCase")]
#[schema(as = AhabUpdates)]
pub struct UpdatesDto {
    /// The newest release, as this server's computer sees it.
    pub newest: Option<String>,
    /// Its release page.
    pub newest_url: Option<String>,
    /// Why releases could not be read, if they could not.
    pub check_failed: Option<String>,
    /// The channel of a machine that did not choose one (the server's
    /// `[update] channel`).
    #[serde(default = "ChannelDto::fallback")]
    pub default_channel: ChannelDto,
    pub installations: Vec<InstallationDto>,
}

/// Which releases a machine is updated to.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "camelCase")]
#[schema(as = UpdateChannel)]
pub enum ChannelDto {
    /// Releases only.
    Stable,
    /// Release candidates (and other pre-releases) too.
    PreRelease,
}

impl ChannelDto {
    fn fallback() -> Self {
        Self::Stable
    }
}

impl From<Channel> for ChannelDto {
    fn from(channel: Channel) -> Self {
        match channel {
            Channel::Stable => Self::Stable,
            Channel::PreRelease => Self::PreRelease,
        }
    }
}

impl From<ChannelDto> for Channel {
    fn from(channel: ChannelDto) -> Self {
        match channel {
            ChannelDto::Stable => Self::Stable,
            ChannelDto::PreRelease => Self::PreRelease,
        }
    }
}

/// A machine's channel to set.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "camelCase")]
#[schema(as = SetUpdateChannel)]
pub struct ChannelRequest {
    /// None follows the server's `[update] channel`.
    pub channel: Option<ChannelDto>,
}

/// What an installation of Ahab runs.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "camelCase")]
#[schema(as = InstallationRole)]
pub enum RoleDto {
    /// The server and this computer's daemon, in one process.
    ServerAndMachine,
    /// The server only.
    Server,
    /// A machine joined to the server: a daemon only.
    Machine,
}

/// How an installation can be updated.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "camelCase")]
#[schema(as = InstallationHow)]
pub enum HowDto {
    /// From here: Update.
    Here,
    /// By running `command` on it (too old to update itself, or not run as
    /// a service).
    Command,
    /// When it is online again.
    Offline,
    UpToDate,
    /// The newest release is unknown.
    Unknown,
}

/// Where an update is.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "camelCase")]
#[schema(as = InstallationUpdateState)]
pub enum RunStateDto {
    Running,
    Done,
    Failed,
}

/// Where a running update is.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "camelCase")]
#[schema(as = InstallationUpdateStep)]
pub enum RunStepDto {
    /// The server gets the release for a machine.
    Preparing,
    Downloading,
    /// Checking its SHA-256, and that the new binary starts.
    Verifying,
    Installing,
    /// Restarting, and waiting for the new version to answer.
    Restarting,
    /// A step a newer Ahab reports.
    #[serde(other)]
    Unknown,
}

impl RunStepDto {
    /// The step an `update.json` state names (`downloading`…), if it runs.
    pub fn of_state(state: &str) -> Option<Self> {
        match state {
            "downloading" => Some(Self::Downloading),
            "verifying" => Some(Self::Verifying),
            "installing" => Some(Self::Installing),
            "restarting" => Some(Self::Restarting),
            _ => None,
        }
    }
}

/// An installation's update, running or lately finished.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "camelCase")]
#[schema(as = InstallationUpdate)]
pub struct RunDto {
    pub state: RunStateDto,
    pub to: String,
    /// What it does now, or what went wrong.
    pub message: Option<String>,
    /// While it runs: its step…
    #[serde(default)]
    pub step: Option<RunStepDto>,
    /// …and, downloading, the bytes so far and of how many.
    #[serde(default)]
    pub downloaded: Option<u64>,
    #[serde(default)]
    pub total: Option<u64>,
    #[serde(with = "crate::shared::time::rfc3339")]
    pub at: OffsetDateTime,
}

/// One computer running Ahab.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "camelCase")]
#[schema(as = Installation)]
pub struct InstallationDto {
    /// The machine, for machines (and the server's own daemon).
    pub machine_id: Option<Uuid>,
    pub name: String,
    pub role: RoleDto,
    pub version: Option<String>,
    pub online: bool,
    /// The release it would be updated to, when one is newer.
    pub target: Option<String>,
    /// That release's notes (Markdown) and page, when they are known.
    #[serde(default)]
    pub target_notes: Option<String>,
    #[serde(default)]
    pub target_url: Option<String>,
    /// Which releases it is updated to…
    #[serde(default = "ChannelDto::fallback")]
    pub channel: ChannelDto,
    /// …and whether it chose that, or follows the server's.
    #[serde(default)]
    pub channel_chosen: bool,
    pub how: HowDto,
    /// What to run instead, with `how: command`.
    pub command: Option<String>,
    pub run: Option<RunDto>,
}

/// What Update all started.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "camelCase")]
#[schema(as = UpdateAllStarted)]
pub struct UpdateAllDto {
    /// Whether the server updates first (the machines follow once it runs
    /// the new version).
    pub server: bool,
    /// The machines that started updating now.
    pub machines: Vec<Uuid>,
}
