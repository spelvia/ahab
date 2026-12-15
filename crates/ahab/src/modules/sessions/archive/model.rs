//! When Ahab archives a session by itself: after the sessions setting
//! `autoArchiveDays` days without activity, unless it is pinned or busy.

use time::{Duration, OffsetDateTime};

use crate::modules::sessions::chat::model::Chat;
use crate::modules::sessions::session::model::{self, Session, SessionState};
use crate::modules::sessions::terminal::model::{Terminal, TerminalState};

/// The settings section that holds [`DAYS`].
pub const SECTION: &str = "sessions";
/// How many days without activity before a session is archived (0: never).
pub const DAYS: &str = "autoArchiveDays";

/// When the session was last worked in: [`model::last_active`], or a
/// terminal opened in it (as the API's `activeAt`).
pub fn active_at(session: &Session, chats: &[Chat], terminals: &[Terminal]) -> OffsetDateTime {
    terminals
        .iter()
        .map(|terminal| terminal.created_at)
        .fold(model::last_active(session, chats), OffsetDateTime::max)
}

/// Whether archiving would stop an agent or a terminal at work: a chat
/// working (its subagents or background tasks too) or waiting for an
/// answer, or a terminal running (as the web app's `isBusy`).
pub fn busy(chats: &[Chat], terminals: &[Terminal]) -> bool {
    terminals
        .iter()
        .any(|terminal| terminal.state == TerminalState::Running)
        || matches!(
            model::state(chats),
            SessionState::Working | SessionState::NeedsYou
        )
}

/// Whether Ahab archives the session now: it is not archived, pinned or
/// busy, and nothing happened in it for `days` days (0: never).
pub fn due(
    session: &Session,
    chats: &[Chat],
    terminals: &[Terminal],
    now: OffsetDateTime,
    days: i64,
) -> bool {
    days > 0
        && session.archived_at.is_none()
        && session.pinned_at.is_none()
        && !busy(chats, terminals)
        && now - active_at(session, chats, terminals) > Duration::days(days)
}

#[cfg(test)]
mod tests {
    use time::macros::datetime;
    use uuid::Uuid;

    use super::*;
    use crate::modules::sessions::chat::model::{ChatState, ChatStatus};
    use crate::modules::sessions::session::model::SessionKind;

    const NOW: OffsetDateTime = datetime!(2026-12-14 12:00 UTC);

    fn session(days_ago: i64) -> Session {
        let at = NOW - Duration::days(days_ago);
        Session {
            id: Uuid::now_v7(),
            project_id: Uuid::now_v7(),
            kind: SessionKind::Chat,
            title: "s".into(),
            folder_id: None,
            pinned_at: None,
            archived_at: None,
            auto_archived: false,
            created_at: at,
            updated_at: at,
            position: None,
        }
    }

    fn chat(status: ChatStatus, days_ago: i64) -> Chat {
        let at = NOW - Duration::days(days_ago);
        Chat {
            id: Uuid::now_v7(),
            session_id: Uuid::now_v7(),
            project_id: Uuid::now_v7(),
            machine_id: Uuid::now_v7(),
            agent: "codex".into(),
            native_id: None,
            model: None,
            effort: None,
            mode: None,
            title: "c".into(),
            state: ChatState::Live,
            status,
            unrestricted: false,
            current_turn: None,
            open_requests: Vec::new(),
            close_reason: None,
            created_at: at,
            updated_at: at,
            closed_at: None,
            active_at: Some(at),
            side_work: false,
        }
    }

    #[test]
    fn only_sessions_left_alone_long_enough_are_due() {
        assert!(due(&session(8), &[], &[], NOW, 7));
        assert!(!due(&session(6), &[], &[], NOW, 7));
        // 0 turns it off.
        assert!(!due(&session(400), &[], &[], NOW, 0));
        // A recent chat turn counts as activity.
        assert!(!due(&session(8), &[chat(ChatStatus::Idle, 1)], &[], NOW, 7));
        assert!(due(&session(8), &[chat(ChatStatus::Idle, 8)], &[], NOW, 7));
    }

    #[test]
    fn pinned_archived_and_busy_sessions_are_never_due() {
        let mut pinned = session(30);
        pinned.pinned_at = Some(NOW);
        assert!(!due(&pinned, &[], &[], NOW, 7));
        let mut archived = session(30);
        archived.archived_at = Some(NOW);
        assert!(!due(&archived, &[], &[], NOW, 7));
        assert!(!due(
            &session(30),
            &[chat(ChatStatus::Working, 30)],
            &[],
            NOW,
            7
        ));
        let mut waiting = chat(ChatStatus::Idle, 30);
        waiting.open_requests = vec![serde_json::json!({ "id": "r" })];
        assert!(!due(&session(30), &[waiting], &[], NOW, 7));
        // Its turn over, its subagents or background tasks at work.
        let mut background = chat(ChatStatus::Idle, 30);
        background.side_work = true;
        assert!(!due(&session(30), &[background], &[], NOW, 7));
    }
}
