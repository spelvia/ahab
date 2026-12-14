//! Archiving sessions: their live chats and running terminals end first,
//! whether someone archives one by hand or Ahab does after a while without
//! activity.

use std::collections::HashMap;
use std::sync::Arc;
use std::time::Duration;

use uuid::Uuid;

use crate::modules::platform::CoreSettingService;
use crate::modules::projects::{ProjectService, ProjectState};
use crate::modules::sessions::archive::model;
use crate::modules::sessions::chat::service::ChatService;
use crate::modules::sessions::session::model::Session;
use crate::modules::sessions::session::service::SessionService;
use crate::modules::sessions::terminal::model::Terminal;
use crate::modules::sessions::terminal::service::TerminalService;
use crate::shared::error::ServiceError;
use crate::shared::time::Clock;

/// How long after the server starts the first sweep runs.
const FIRST_SWEEP: Duration = Duration::from_mins(1);
/// How often sessions are swept after that.
const SWEEP_EVERY: Duration = Duration::from_hours(1);

pub struct ArchiveService {
    sessions: Arc<SessionService>,
    chats: Arc<ChatService>,
    terminals: Arc<TerminalService>,
    projects: Arc<ProjectService>,
    settings: Arc<CoreSettingService>,
    clock: Arc<dyn Clock>,
}

impl ArchiveService {
    pub fn new(
        sessions: Arc<SessionService>,
        chats: Arc<ChatService>,
        terminals: Arc<TerminalService>,
        projects: Arc<ProjectService>,
        settings: Arc<CoreSettingService>,
        clock: Arc<dyn Clock>,
    ) -> Self {
        Self {
            sessions,
            chats,
            terminals,
            projects,
            settings,
            clock,
        }
    }

    /// Archives a session: its live chats and running terminals end, and it
    /// is listed apart; its history is kept. `automatic` when Ahab does it
    /// by itself.
    pub async fn archive(&self, id: Uuid, automatic: bool) -> Result<Session, ServiceError> {
        self.sessions.get(id).await?;
        self.chats.end_session(id).await?;
        self.terminals.end_session(id).await?;
        self.sessions.archive(id, automatic).await
    }

    /// Archives every active project's sessions that are due (see
    /// [`model::due`]), each project by its own `autoArchiveDays`. How
    /// many were archived. A project that cannot be swept is skipped.
    pub async fn sweep(&self) -> Result<usize, ServiceError> {
        let mut archived = 0;
        for project in self.projects.list(ProjectState::Active).await? {
            match self.sweep_project(project.id).await {
                Ok(count) => archived += count,
                Err(error) => {
                    tracing::warn!(project = %project.id, %error, "cannot archive a project's old sessions");
                }
            }
        }
        Ok(archived)
    }

    async fn sweep_project(&self, project: Uuid) -> Result<usize, ServiceError> {
        let days = self
            .settings
            .get(model::SECTION, Some(project))
            .await?
            .effective
            .get(model::DAYS)
            .and_then(serde_json::Value::as_i64)
            .unwrap_or(0);
        if days <= 0 {
            return Ok(0);
        }
        let mut terminals: HashMap<Uuid, Vec<Terminal>> = HashMap::new();
        for terminal in self.terminals.of_project(project).await? {
            terminals
                .entry(terminal.session_id)
                .or_default()
                .push(terminal);
        }
        let now = self.clock.now();
        let mut archived = 0;
        for (session, chats) in self.sessions.list(project).await? {
            let theirs = terminals.get(&session.id).map_or(&[][..], Vec::as_slice);
            if model::due(&session, &chats, theirs, now, days) {
                self.archive(session.id, true).await?;
                tracing::info!(session = %session.id, %project, days, "archived a session without activity");
                archived += 1;
            }
        }
        Ok(archived)
    }

    /// Sweeps a minute after the server starts and then every hour, for as
    /// long as it runs.
    pub fn spawn_background(self: &Arc<Self>) {
        let service = Arc::clone(self);
        tokio::spawn(async move {
            let mut every =
                tokio::time::interval_at(tokio::time::Instant::now() + FIRST_SWEEP, SWEEP_EVERY);
            loop {
                every.tick().await;
                if let Err(error) = service.sweep().await {
                    tracing::warn!(%error, "cannot archive old sessions");
                }
            }
        });
    }
}
