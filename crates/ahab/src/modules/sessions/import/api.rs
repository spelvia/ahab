//! Importing an agent's stored sessions: the API's request and response
//! types, and what the server and the daemon send each other.

use serde::{Deserialize, Serialize};
use serde_json::Value;
use time::OffsetDateTime;
use utoipa::{IntoParams, ToSchema};
use uuid::Uuid;

use crate::modules::sessions::chat::api::AddedLaunch;
use crate::modules::sessions::import::model::{Order, SortKey};

/// What the server asks a daemon for: an agent's stored sessions in a
/// project's folder (`chats.stored`).
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StoredSessionsRequest {
    pub project: Uuid,
    pub agent: String,
    /// How an added agent starts.
    #[serde(default)]
    pub added: Option<AddedLaunch>,
}

/// An agent's stored sessions in a project's folder, from its daemon.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StoredSessions {
    /// Whether the agent's sessions can be listed at all.
    pub supported: bool,
    /// Whether their history can be read, so it comes along.
    #[serde(default)]
    pub history: bool,
    #[serde(default)]
    pub sessions: Vec<StoredSession>,
    /// Whether there were more than the daemon lists.
    #[serde(default)]
    pub truncated: bool,
}

/// One stored session, as the agent keeps it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StoredSession {
    /// The agent's own ID for it.
    pub id: String,
    #[serde(default)]
    pub title: Option<String>,
    /// Its first message, when it has no title.
    #[serde(default)]
    pub preview: String,
    #[serde(default)]
    pub model: Option<String>,
    #[serde(default)]
    pub effort: Option<String>,
    /// Seconds since the Unix epoch.
    pub created_at: i64,
    pub updated_at: i64,
    /// Whether another program has it open now.
    #[serde(default)]
    pub active: bool,
}

/// What the server asks a daemon for: a page of a stored session's history
/// as chat events (`chats.storedTurns`).
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StoredTurnsRequest {
    pub project: Uuid,
    pub agent: String,
    pub native_id: String,
    #[serde(default)]
    pub cursor: Option<String>,
    /// How an added agent starts.
    #[serde(default)]
    pub added: Option<AddedLaunch>,
}

/// A page of a stored session's history.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StoredTurns {
    pub events: Vec<StoredEvent>,
    #[serde(default)]
    pub next_cursor: Option<String>,
}

/// A chat event from a stored session, with when it happened (seconds
/// since the Unix epoch) when the agent recorded it.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StoredEvent {
    #[serde(default)]
    pub at: Option<i64>,
    pub event: Value,
}

/// Which page of which agent's sessions to show, in what order.
#[derive(Debug, Default, Deserialize, IntoParams)]
#[serde(rename_all = "camelCase")]
#[into_params(parameter_in = Query)]
pub struct ImportableQuery {
    /// Only this agent's sessions; every agent's when not given.
    pub agent: Option<String>,
    /// `updated` (the default), `created` or `title`.
    #[param(inline)]
    pub sort: Option<SortKey>,
    /// `desc` (the default) or `asc`.
    #[param(inline)]
    pub order: Option<Order>,
    /// How many of each agent's sessions to skip.
    pub offset: Option<u32>,
    /// How many of each agent's sessions to show: 25 by default, at most 200.
    pub limit: Option<u32>,
    /// List the sessions again instead of using the list Ahab read in the
    /// last few minutes.
    #[serde(default)]
    pub refresh: bool,
    /// Only the sessions not in Ahab yet; `total` counts only them too.
    #[serde(default)]
    pub pending: bool,
}

/// Each agent's sessions that could be imported into a project.
#[derive(Debug, Clone, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "camelCase")]
#[schema(as = ImportableSessions)]
pub struct ImportableDto {
    pub agents: Vec<ImportableAgentDto>,
    /// When the agents' sessions were read.
    #[serde(with = "crate::shared::time::rfc3339")]
    pub listed_at: OffsetDateTime,
}

/// Whether an agent's sessions could be listed.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "camelCase")]
#[schema(as = ImportAgentState)]
pub enum ImportAgentStateDto {
    Available,
    /// Ahab cannot import this agent's sessions.
    Unsupported,
    /// Listing them failed; see `error`.
    Failed,
}

/// One agent's sessions, a page of them.
#[derive(Debug, Clone, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "camelCase")]
#[schema(as = ImportableAgent)]
pub struct ImportableAgentDto {
    /// `claude-code`, `codex`, `pi`, or an added agent.
    pub agent: String,
    /// Its name, for agents that bring their own.
    pub label: Option<String>,
    pub state: ImportAgentStateDto,
    /// Whether the sessions' history comes along.
    pub history: bool,
    /// How many sessions it has in the project's folder (with `pending`,
    /// how many of them are not in Ahab yet).
    pub total: u32,
    /// How many of them are not in Ahab yet.
    pub importable: u32,
    /// Whether it has more than Ahab lists.
    pub truncated: bool,
    /// Where this page starts.
    pub offset: u32,
    pub sessions: Vec<ImportableSessionDto>,
    pub error: Option<String>,
}

/// A session an agent keeps.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "camelCase")]
#[schema(as = ImportableSession)]
pub struct ImportableSessionDto {
    /// The agent's own ID for it.
    pub id: String,
    /// What to call it: its title, else its first message's first line; the
    /// title it gets when imported.
    pub name: String,
    pub title: Option<String>,
    /// Its first message.
    pub preview: String,
    pub model: Option<String>,
    #[serde(with = "crate::shared::time::rfc3339")]
    pub created_at: OffsetDateTime,
    #[serde(with = "crate::shared::time::rfc3339")]
    pub updated_at: OffsetDateTime,
    /// The Ahab session that has it already: imported, or started in Ahab.
    pub session_id: Option<Uuid>,
    /// Whether another program has it open now.
    pub active: bool,
}

/// Which of an agent's sessions to import: all of them but `except`, or
/// those in `ids`.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "camelCase")]
#[schema(as = ImportSelection)]
pub struct ImportSelectionDto {
    pub agent: String,
    #[serde(default)]
    pub all: bool,
    /// With `all`: the ones to leave out.
    #[serde(default)]
    pub except: Vec<String>,
    /// Without `all`: the ones to import.
    #[serde(default)]
    pub ids: Vec<String>,
}

/// Sessions to import into a project. Those already in Ahab are skipped.
#[derive(Debug, Clone, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "camelCase")]
#[schema(as = ImportSessions)]
pub struct ImportSessionsDto {
    pub agents: Vec<ImportSelectionDto>,
}

/// A session that could not be imported.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "camelCase")]
#[schema(as = ImportFailure)]
pub struct ImportFailureDto {
    pub agent: String,
    /// The agent's own ID for it.
    pub id: String,
    pub message: String,
}

/// An import running in the background, and how far it got.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "camelCase")]
#[schema(as = ImportJob)]
pub struct ImportJobDto {
    pub id: Uuid,
    pub project_id: Uuid,
    /// How many sessions it imports.
    pub total: u32,
    /// How many it imported so far.
    pub imported: u32,
    /// The sessions it made so far.
    #[serde(default)]
    pub sessions: Vec<ImportedSessionDto>,
    pub failed: Vec<ImportFailureDto>,
    pub finished: bool,
}

/// A session an import made from one of the agent's.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "camelCase")]
#[schema(as = ImportedSession)]
pub struct ImportedSessionDto {
    pub agent: String,
    /// The agent's own ID for it.
    pub id: String,
    /// The Ahab session holding it now.
    pub session_id: Uuid,
}

/// Where a page of a stored session's history starts.
#[derive(Debug, Default, Deserialize, IntoParams)]
#[serde(rename_all = "camelCase")]
#[into_params(parameter_in = Query)]
pub struct StoredTurnsQuery {
    /// From a previous page's `nextCursor`; its start when not given.
    pub cursor: Option<String>,
}

/// A page of one of the agent's stored sessions, as the chat events an
/// import would keep, oldest first.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "camelCase")]
#[schema(as = AgentSessionTurns)]
pub struct StoredTurnsDto {
    pub events: Vec<StoredEventDto>,
    /// Where the next page starts; none after the last.
    pub next_cursor: Option<String>,
}

/// One chat event of a stored session.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "camelCase")]
#[schema(as = AgentSessionEvent)]
pub struct StoredEventDto {
    #[schema(value_type = Object)]
    pub event: Value,
    #[serde(with = "crate::shared::time::rfc3339")]
    pub created_at: OffsetDateTime,
}
