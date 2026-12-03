use super::{
    api::{
        TaskExternalLink, TaskExternalLinkInput, TaskImportResult, TaskIssueImport, TaskReferences,
    },
    model::{parse, validated_link},
    store::{ChangeResult, LinkChange, ReferenceRepository},
};
use crate::modules::{
    projects::ProjectService,
    tasks::{Actor, Task, TaskService},
};
use crate::shared::{error::ServiceError, time::Clock};
use serde_json::json;
use std::sync::Arc;
use uuid::Uuid;
pub struct ReferenceService {
    repo: Arc<dyn ReferenceRepository>,
    tasks: Arc<TaskService>,
    projects: Arc<ProjectService>,
    clock: Arc<dyn Clock>,
}
impl ReferenceService {
    pub fn new(
        repo: Arc<dyn ReferenceRepository>,
        tasks: Arc<TaskService>,
        projects: Arc<ProjectService>,
        clock: Arc<dyn Clock>,
    ) -> Self {
        Self {
            repo,
            tasks,
            projects,
            clock,
        }
    }
    async fn task(&self, id: Uuid) -> Result<Task, ServiceError> {
        let task = self.tasks.get(id).await?;
        if task.deleted_at.is_some() {
            return Err(ServiceError::NotFound {
                code: "task_not_found",
                message: "This task is deleted.".into(),
            });
        }
        Ok(task)
    }
    pub async fn list(&self, id: Uuid) -> Result<TaskReferences, ServiceError> {
        self.task(id).await?;
        Ok(self.repo.references(id).await?)
    }
    pub async fn add(
        &self,
        id: Uuid,
        input: TaskExternalLinkInput,
        actor: Actor,
    ) -> Result<(), ServiceError> {
        let task = self.task(id).await?;
        self.tasks.ensure_editable(&task).await?;
        let link = validated_link(input)?;
        self.change(
            &task,
            task.revision,
            LinkChange::Add(TaskExternalLink {
                id: Uuid::now_v7(),
                kind: link.kind,
                target: link.target,
                repository: link.repository,
            }),
            actor,
        )
        .await?;
        Ok(())
    }
    pub async fn remove(&self, id: Uuid, link: Uuid, actor: Actor) -> Result<(), ServiceError> {
        let task = self.task(id).await?;
        self.tasks.ensure_editable(&task).await?;
        self.change(&task, task.revision, LinkChange::Remove(link), actor)
            .await?;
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
        self.change(task, revision, LinkChange::Undo, actor).await
    }
    async fn change(
        &self,
        task: &Task,
        revision: i64,
        change: LinkChange,
        actor: Actor,
    ) -> Result<bool, ServiceError> {
        match self
            .repo
            .change(task, revision, change, actor, self.clock.now())
            .await?
        {
            ChangeResult::Applied => {
                self.projects.bus().publish(
                    "tasks.references",
                    json!({"project":task.project_id,"task":task.id}),
                );
                self.projects.bus().publish(
                    "tasks.changed",
                    json!({"project":task.project_id,"task":task.id}),
                );
                Ok(true)
            }
            ChangeResult::Unrelated => Ok(false),
            ChangeResult::Stale => Err(ServiceError::Conflict {
                code: "task_revision_conflict",
                message: "This task changed. Refresh and try again.".into(),
            }),
        }
    }
    pub async fn import(
        &self,
        project: Uuid,
        input: TaskIssueImport,
        actor: Actor,
    ) -> Result<TaskImportResult, ServiceError> {
        let issues = parse(&input)?;
        let result = self
            .repo
            .import(project, &input.provider, issues, actor, self.clock.now())
            .await?;
        if result.created > 0 {
            self.projects
                .bus()
                .publish("tasks.changed", json!({"project":project}));
        }
        Ok(result)
    }
}
