//! The daemon's side of importing: reading the sessions an agent stores on
//! this machine, and their history, without loading them.

use std::path::Path;

use crate::modules::machines::harness;
use crate::modules::sessions::chat::api::AddedLaunch;
use crate::modules::sessions::chat::daemon::{ChatHost, stubb_error, turn_events};
use crate::modules::sessions::import::api::{
    StoredEvent, StoredSession, StoredSessions, StoredTurns,
};
use crate::shared::error::{DaemonError, fail};

/// At most this many of an agent's sessions in one folder are listed.
const MAX_SESSIONS: usize = 5000;

/// A page of history is cut after this much JSON, well under what one
/// message to the server may hold.
const PAGE_BYTES: usize = 8 << 20;

/// Turns read from the agent at a time.
const TURNS_AT_ONCE: u32 = 20;

/// `agent`'s sessions whose folder is `cwd`, newest first. An added agent
/// that cannot list its sessions answers `supported: false`.
pub async fn stored_sessions(
    host: &ChatHost,
    agent: &str,
    added: Option<&AddedLaunch>,
    cwd: &Path,
) -> Result<StoredSessions, DaemonError> {
    if harness(agent).is_none() && added.is_none() {
        return Ok(StoredSessions::default());
    }
    let (provider, _) = host.provider_for(agent, added).await?;
    let mut sessions = Vec::new();
    let mut cursor = None;
    let mut truncated = false;
    loop {
        let page = match provider
            .list_sessions(stubb::session::Query {
                cwd: Some(cwd.to_path_buf()),
                limit: Some(200),
                cursor,
            })
            .await
        {
            Ok(page) => page,
            Err(stubb::Error::Unsupported { .. }) => return Ok(StoredSessions::default()),
            Err(error) => return Err(stubb_error(&error)),
        };
        sessions.extend(
            page.sessions
                .into_iter()
                // The query asks for exactly this folder; an agent may
                // still answer with others.
                .filter(|summary| summary.cwd == cwd)
                .map(stored),
        );
        cursor = page.next_cursor;
        if sessions.len() >= MAX_SESSIONS {
            truncated = cursor.is_some() || sessions.len() > MAX_SESSIONS;
            sessions.truncate(MAX_SESSIONS);
            break;
        }
        if cursor.is_none() {
            break;
        }
    }
    Ok(StoredSessions {
        supported: true,
        // Known for an added agent only now that it was asked.
        history: provider.capabilities().list_turns,
        sessions,
        truncated,
    })
}

fn stored(summary: stubb::session::Summary) -> StoredSession {
    StoredSession {
        id: summary.id,
        title: summary.title.filter(|title| !title.trim().is_empty()),
        preview: summary.preview,
        model: summary.model,
        effort: summary.effort,
        created_at: summary.created_at,
        updated_at: summary.updated_at,
        active: summary.status == stubb::session::Status::Active,
    }
}

/// A page of `native`'s history as chat events, oldest first, from
/// `cursor`. The session must belong to `cwd`.
pub async fn stored_turns(
    host: &ChatHost,
    agent: &str,
    added: Option<&AddedLaunch>,
    native: &str,
    cwd: &Path,
    cursor: Option<String>,
) -> Result<StoredTurns, DaemonError> {
    let (provider, _) = host.provider_for(agent, added).await?;
    if cursor.is_none() {
        let summary = provider
            .read_session(native)
            .await
            .map_err(|error| match error {
                stubb::Error::SessionNotFound { .. } => {
                    fail("not_found", "The agent no longer has this session.")
                }
                other => stubb_error(&other),
            })?;
        if summary.cwd != cwd {
            return Err(fail(
                "project_mismatch",
                "The session belongs to another folder.",
            ));
        }
    }
    let mut events = Vec::new();
    let mut size = 0;
    let mut cursor = cursor;
    loop {
        let page = provider
            .list_turns(
                native,
                stubb::turn::Query {
                    limit: Some(TURNS_AT_ONCE),
                    cursor: cursor.clone(),
                },
            )
            .await
            .map_err(|error| stubb_error(&error))?;
        for turn in page.turns {
            let at = turn.started_at.or(turn.completed_at);
            for event in turn_events(turn) {
                let event = serde_json::to_value(event)
                    .map_err(|error| fail("agent_error", error.to_string()))?;
                size += event.to_string().len();
                events.push(StoredEvent { at, event });
            }
        }
        cursor = page.next_cursor;
        if cursor.is_none() || size >= PAGE_BYTES {
            break;
        }
    }
    Ok(StoredTurns {
        events,
        next_cursor: cursor,
    })
}
