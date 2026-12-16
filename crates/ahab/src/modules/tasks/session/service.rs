use super::api::TaskSessionLink;
use super::store::{LinkAction, LinkRepository, SessionChange};
use crate::modules::projects::ProjectService;
use crate::modules::sessions::{SessionService, SessionStartOrigin, TaskPurpose};
use crate::modules::tasks::TaskService;
use crate::modules::tasks::{Actor, Task};
use crate::shared::error::ServiceError;
use crate::shared::time::{Clock, to_unix_micros};
use serde_json::json;
use std::sync::Arc;
use uuid::Uuid;

pub struct TaskLinks {
    repo: Arc<dyn LinkRepository>,
    tasks: Arc<TaskService>,
    projects: Arc<ProjectService>,
    sessions: Arc<SessionService>,
    clock: Arc<dyn Clock>,
}

impl TaskLinks {
    pub fn new(
        repo: Arc<dyn LinkRepository>,
        tasks: Arc<TaskService>,
        projects: Arc<ProjectService>,
        sessions: Arc<SessionService>,
        clock: Arc<dyn Clock>,
    ) -> Self {
        Self {
            repo,
            tasks,
            projects,
            sessions,
            clock,
        }
    }

    pub async fn list(&self, project: Uuid) -> Result<Vec<TaskSessionLink>, ServiceError> {
        Ok(self.repo.list(project).await?)
    }

    async fn started(&self, id: Uuid, session: Uuid) -> Result<(), ServiceError> {
        let task = self.tasks.get(id).await?;
        if task.status == crate::modules::tasks::TaskStatus::Todo && task.deleted_at.is_none() {
            self.tasks
                .patch(
                    id,
                    crate::modules::tasks::task::service::TaskPatch {
                        revision: task.revision,
                        status: Some(crate::modules::tasks::TaskStatus::InProgress),
                        ..Default::default()
                    },
                    crate::modules::tasks::Actor::Session(session),
                )
                .await?;
        }
        Ok(())
    }

    async fn prepare_start(
        &self,
        task: Uuid,
        session: Uuid,
        purpose: TaskPurpose,
    ) -> Result<(), ServiceError> {
        self.repo
            .prepare_start(task, session, purpose, to_unix_micros(self.clock.now()))
            .await
    }

    async fn confirm_start(&self, id: Uuid, session: Uuid) -> Result<(), ServiceError> {
        let task = self.tasks.get(id).await?;
        self.repo
            .change(
                &task,
                task.revision,
                LinkAction::ConfirmStart(session),
                Actor::Session(session),
                to_unix_micros(self.clock.now()),
            )
            .await?;
        self.notify(&task);
        Ok(())
    }

    async fn check_task(&self, task: Uuid, project: Uuid) -> Result<(), ServiceError> {
        let found = self.tasks.get(task).await?;
        if found.project_id != project || found.deleted_at.is_some() {
            return Err(ServiceError::NotFound {
                code: "task_not_found",
                message: "There is no such task in this project.".into(),
            });
        }
        self.tasks.ensure_editable(&found).await
    }

    pub async fn set(
        &self,
        task: Uuid,
        session: Uuid,
        linked: bool,
        actor: Actor,
    ) -> Result<(), ServiceError> {
        let project = self.sessions.get(session).await?.project_id;
        self.check_task(task, project).await?;
        let current = self.tasks.get(task).await?;
        self.repo
            .change(
                &current,
                current.revision,
                LinkAction::Set(SessionChange { session, linked }),
                actor,
                to_unix_micros(self.clock.now()),
            )
            .await?;
        self.notify(&current);
        Ok(())
    }

    pub async fn try_undo(
        &self,
        task: &Task,
        revision: i64,
        actor: Actor,
    ) -> Result<bool, ServiceError> {
        if task.deleted_at.is_some() {
            return Ok(false);
        }
        let changed = self
            .repo
            .change(
                task,
                revision,
                LinkAction::Undo,
                actor,
                to_unix_micros(self.clock.now()),
            )
            .await?;
        if changed {
            self.notify(task);
        }
        Ok(changed)
    }

    fn notify(&self, task: &Task) {
        self.projects.bus().publish(
            "tasks.changed",
            json!({"project":task.project_id,"task":task.id}),
        );
    }
}

#[async_trait::async_trait]
impl SessionStartOrigin for TaskLinks {
    async fn validate(&self, id: Uuid, project: Uuid) -> Result<(), ServiceError> {
        self.check_task(id, project).await
    }
    async fn attach(
        &self,
        id: Uuid,
        session: Uuid,
        purpose: TaskPurpose,
    ) -> Result<(), ServiceError> {
        self.prepare_start(id, session, purpose).await
    }
    async fn finish(
        &self,
        id: Uuid,
        session: Uuid,
        mark_started: bool,
    ) -> Result<(), ServiceError> {
        self.confirm_start(id, session).await?;
        if mark_started {
            self.started(id, session).await?;
        }
        Ok(())
    }
}
