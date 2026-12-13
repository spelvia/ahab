use super::{
    api::{
        TaskBranches, TaskCommits, TaskCommitsInput, TaskExternalLink, TaskExternalLinkInput,
        TaskImportResult, TaskIssueImport, TaskReferences, TaskReview, TaskReviews,
    },
    model::{commit_sha, parse, validated_commits, validated_link},
    store::{ChangeResult, LinkChange, ReferenceRepository},
};
use crate::modules::{
    projects::ProjectService,
    reviews::ReviewService,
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
    reviews: Arc<ReviewService>,
    clock: Arc<dyn Clock>,
}
impl ReferenceService {
    pub fn new(
        repo: Arc<dyn ReferenceRepository>,
        tasks: Arc<TaskService>,
        projects: Arc<ProjectService>,
        reviews: Arc<ReviewService>,
        clock: Arc<dyn Clock>,
    ) -> Self {
        Self {
            repo,
            tasks,
            projects,
            reviews,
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
    /// The ids of `id`'s task and those under it, in the tree's order.
    async fn tree(&self, id: Uuid) -> Result<Vec<Uuid>, ServiceError> {
        let task = self.task(id).await?;
        Ok(self
            .tasks
            .tree(&task)
            .await?
            .into_iter()
            .map(|task| task.id)
            .collect())
    }
    /// The branches linked to a task and to the tasks under it.
    pub async fn branches(&self, id: Uuid) -> Result<TaskBranches, ServiceError> {
        let tree = self.tree(id).await?;
        Ok(TaskBranches {
            items: self.repo.branches(&tree).await?,
        })
    }
    /// The commits linked to a task and to the tasks under it.
    pub async fn commits(&self, id: Uuid) -> Result<TaskCommits, ServiceError> {
        let tree = self.tree(id).await?;
        Ok(TaskCommits {
            items: self.repo.commits(&tree).await?,
        })
    }
    /// Links commits to a task; answers how many were new.
    pub async fn link_commits(
        &self,
        id: Uuid,
        input: TaskCommitsInput,
        actor: Actor,
    ) -> Result<usize, ServiceError> {
        let task = self.task(id).await?;
        self.tasks.ensure_editable(&task).await?;
        let links = validated_commits(input)?;
        let added = self
            .repo
            .add_commits(
                id,
                links.repository.as_deref(),
                &links.commits,
                actor,
                self.clock.now(),
            )
            .await?;
        if added > 0 {
            self.announce(&task);
        }
        Ok(added)
    }
    /// Unlinks a commit from a task (nothing to do when it is not linked).
    pub async fn unlink_commit(&self, id: Uuid, sha: &str) -> Result<(), ServiceError> {
        let task = self.task(id).await?;
        self.tasks.ensure_editable(&task).await?;
        if self.repo.remove_commit(id, &commit_sha(sha)?).await? {
            self.announce(&task);
        }
        Ok(())
    }
    /// The reviews linked to a task and to the tasks under it.
    pub async fn reviews(&self, id: Uuid) -> Result<TaskReviews, ServiceError> {
        let tree = self.tree(id).await?;
        let mut items = Vec::new();
        for (task, review) in self.repo.reviews(&tree).await? {
            items.push(TaskReview::new(task, self.reviews.get(review).await?));
        }
        Ok(TaskReviews { items })
    }
    /// Links a review of the task's project to it.
    pub async fn link_review(&self, id: Uuid, review: Uuid) -> Result<(), ServiceError> {
        let task = self.task(id).await?;
        self.tasks.ensure_editable(&task).await?;
        let found = self.reviews.get(review).await?;
        if found.project_id != task.project_id {
            return Err(ServiceError::Conflict {
                code: "review_in_another_project",
                message: "That review is of another project.".into(),
            });
        }
        if self.repo.link_review(id, review, self.clock.now()).await? {
            self.announce(&task);
        }
        Ok(())
    }
    /// Unlinks a review from a task (the review is kept).
    pub async fn unlink_review(&self, id: Uuid, review: Uuid) -> Result<(), ServiceError> {
        let task = self.task(id).await?;
        self.tasks.ensure_editable(&task).await?;
        if self.repo.unlink_review(id, review).await? {
            self.announce(&task);
        }
        Ok(())
    }
    /// Tells the task's watchers its references changed.
    fn announce(&self, task: &Task) {
        self.projects.bus().publish(
            "tasks.references",
            json!({"project":task.project_id,"task":task.id}),
        );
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
