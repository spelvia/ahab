//! What can be done with tasks: listing a project's, finding one by ID or
//! number, and creating them at the end of their status.

use std::sync::Arc;

use serde_json::json;
use uuid::Uuid;

use crate::modules::projects::ProjectService;
use crate::modules::tasks::task::model::{self, Actor, DEFAULT_TYPE, Priority, Task, TaskStatus};
use crate::modules::tasks::task::store::{NewEvent, Placement, TaskRepository};
use crate::shared::error::ServiceError;
use crate::shared::time::Clock;

pub struct TaskService {
    repo: Arc<dyn TaskRepository>,
    projects: Arc<ProjectService>,
    clock: Arc<dyn Clock>,
}

fn not_found() -> ServiceError {
    ServiceError::NotFound {
        code: "task_not_found",
        message: "There is no such task.".to_owned(),
    }
}

/// A new task; only the title is required.
#[derive(Debug, Default)]
pub struct NewTask<'a> {
    pub module_id: Option<Uuid>,
    pub type_label_id: Option<Uuid>,
    pub on_board: Option<bool>,
    pub title: &'a str,
    pub description: Option<&'a str>,
    /// To Do unless given.
    pub status: Option<TaskStatus>,
    /// Makes it a sub-task of this task, in the same project.
    pub parent: Option<Uuid>,
    pub priority: Option<Priority>,
}

impl TaskService {
    pub fn new(
        repo: Arc<dyn TaskRepository>,
        projects: Arc<ProjectService>,
        clock: Arc<dyn Clock>,
    ) -> Self {
        Self {
            repo,
            projects,
            clock,
        }
    }

    /// A task, deleted or not.
    pub async fn get(&self, id: Uuid) -> Result<Task, ServiceError> {
        self.repo.get(id).await?.ok_or_else(not_found)
    }

    /// A project's task by its ID or number (`42` or `#42`).
    pub async fn find(&self, project: Uuid, reference: &str) -> Result<Task, ServiceError> {
        let reference = reference.trim();
        let found = if let Ok(id) = reference.parse::<Uuid>() {
            self.repo.get(id).await?
        } else if let Ok(number) = reference.trim_start_matches('#').parse::<i64>() {
            self.repo.by_number(project, number).await?
        } else {
            None
        };
        found
            .filter(|task| task.project_id == project)
            .ok_or_else(not_found)
    }

    /// A project's tasks that are not deleted, in each status's order.
    pub async fn list(&self, project: Uuid) -> Result<Vec<Task>, ServiceError> {
        Ok(self.repo.list_for_project(project).await?)
    }

    fn announce(&self, task: &Task) {
        self.projects.bus().publish(
            "tasks.changed",
            json!({ "project": task.project_id, "task": task.id }),
        );
    }

    /// A new task at the end of its status.
    pub async fn create(
        &self,
        project: Uuid,
        new: NewTask<'_>,
        actor: Actor,
    ) -> Result<Task, ServiceError> {
        let project = self.projects.get(project).await?;
        let title = model::title(new.title)?;
        let description = model::description(new.description.unwrap_or(""))?;
        if let Some(parent) = new.parent {
            let found = self.repo.get(parent).await?;
            if found
                .is_none_or(|parent| parent.project_id != project.id || parent.deleted_at.is_some())
            {
                return Err(ServiceError::NotFound {
                    code: "task_parent_not_found",
                    message: "The parent task is not in this project.".to_owned(),
                });
            }
        }
        let status = new.status.unwrap_or(TaskStatus::Todo);
        let now = self.clock.now();
        let mut task = Task {
            on_board: new.on_board.unwrap_or(true),
            id: Uuid::now_v7(),
            project_id: project.id,
            number: 0,
            parent_id: new.parent,
            title,
            description,
            criteria: Vec::new(),
            status,
            type_id: DEFAULT_TYPE.to_owned(),
            priority: new.priority.unwrap_or(Priority::None),
            sort_key: String::new(),
            revision: 1,
            created_by: actor,
            created_at: now,
            updated_at: now,
            deleted_at: None,
        };
        let event = NewEvent {
            kind: "created",
            actor,
            data: json!({ "status": status.as_str() }),
            at: now,
        };
        self.repo
            .insert(&mut task, &event, new.module_id, new.type_label_id)
            .await?;
        self.announce(&task);
        Ok(task)
    }
}

#[derive(Default)]
pub struct TaskPatch {
    pub criterion: Option<model::CriterionChange>,
    pub revision: i64,
    pub title: Option<String>,
    pub description: Option<String>,
    pub status: Option<TaskStatus>,
    pub priority: Option<Priority>,
    pub on_board: Option<bool>,
    pub deleted: Option<bool>,
    pub before_id: Option<Uuid>,
    pub at_end: bool,
}

fn stale() -> ServiceError {
    ServiceError::Conflict {
        code: "task_revision_conflict",
        message: "The task has changed. Check its latest values before trying again.".into(),
    }
}

#[derive(serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct Snapshot {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    criteria: Option<Vec<model::Criterion>>,
    title: String,
    description: String,
    status: String,
    priority: String,
    on_board: bool,
    sort_key: String,
    deleted: bool,
}

impl From<&Task> for Snapshot {
    fn from(task: &Task) -> Self {
        Self {
            criteria: Some(task.criteria.clone()),
            title: task.title.clone(),
            description: task.description.clone(),
            status: task.status.as_str().into(),
            priority: task.priority.as_str().into(),
            on_board: task.on_board,
            sort_key: task.sort_key.clone(),
            deleted: task.deleted_at.is_some(),
        }
    }
}

impl TaskService {
    pub async fn deleted(&self, project: Uuid) -> Result<Vec<Task>, ServiceError> {
        Ok(self.repo.deleted(project).await?)
    }

    pub async fn history(
        &self,
        id: Uuid,
    ) -> Result<Vec<crate::modules::tasks::task::store::History>, ServiceError> {
        self.get(id).await?;
        Ok(self.repo.history(id).await?)
    }

    async fn save_change(
        &self,
        old: &Task,
        mut task: Task,
        kind: &'static str,
        actor: Actor,
        place: Placement,
    ) -> Result<Task, ServiceError> {
        let before = json!(Snapshot::from(old));
        let after = json!(Snapshot::from(&task));
        if before == after && place == Placement::Keep {
            return Ok(task);
        }
        let mut fields: Vec<_> = before
            .as_object()
            .into_iter()
            .flatten()
            .filter(|(k, v)| after.get(*k) != Some(*v))
            .map(|(k, _)| k.clone())
            .collect();
        if matches!(place, Placement::Before(_) | Placement::End)
            && !fields.iter().any(|field| field == "sortKey")
        {
            fields.push("sortKey".into());
        }
        task.revision += 1;
        task.updated_at = self.clock.now();
        let event = NewEvent {
            kind,
            actor,
            data: json!({"before":before,"fields":fields}),
            at: task.updated_at,
        };
        if !self.repo.save(&mut task, &event, place).await? {
            return Err(stale());
        }
        self.announce(&task);
        Ok(task)
    }

    pub async fn patch(
        &self,
        id: Uuid,
        patch: TaskPatch,
        actor: Actor,
    ) -> Result<Task, ServiceError> {
        let old = self.get(id).await?;
        if old.revision != patch.revision {
            return Err(stale());
        }
        if old.deleted_at.is_some() && patch.deleted != Some(false) {
            return Err(not_found());
        }
        let mut task = old.clone();
        if let Some(change) = patch.criterion {
            change.apply(&mut task.criteria)?;
        }
        if let Some(title) = patch.title {
            task.title = model::title(&title)?;
        }
        if let Some(description) = patch.description {
            task.description = model::description(&description)?;
        }
        if let Some(status) = patch.status {
            task.status = status;
        }
        if let Some(priority) = patch.priority {
            task.priority = priority;
        }
        if let Some(on_board) = patch.on_board {
            task.on_board = on_board;
        }
        if let Some(deleted) = patch.deleted {
            task.deleted_at = deleted.then(|| self.clock.now());
        }
        let place = if let Some(id) = patch.before_id {
            Placement::Before(id)
        } else if patch.at_end || task.status != old.status {
            Placement::End
        } else {
            Placement::Keep
        };
        let kind = match patch.deleted {
            Some(true) => "deleted",
            Some(false) => "restored",
            None => "edited",
        };
        self.save_change(&old, task, kind, actor, place).await
    }

    pub async fn undo(&self, id: Uuid, revision: i64, actor: Actor) -> Result<Task, ServiceError> {
        let old = self.get(id).await?;
        if old.revision != revision {
            return Err(stale());
        }
        let event = self
            .repo
            .history(id)
            .await?
            .into_iter()
            .next()
            .ok_or_else(stale)?;
        if event.seq != revision {
            return Err(stale());
        }
        if event.kind == "created" {
            let mut task = old.clone();
            task.deleted_at = Some(self.clock.now());
            return self
                .save_change(&old, task, "undone", actor, Placement::Keep)
                .await;
        }
        let before = event
            .data
            .get("before")
            .ok_or_else(|| ServiceError::Conflict {
                code: "task_undo_unavailable",
                message: "This change cannot be undone.".into(),
            })?;
        let prior: Snapshot = serde_json::from_value(before.clone())
            .map_err(|e| ServiceError::Internal(e.to_string()))?;
        let mut task = old.clone();
        if let Some(criteria) = prior.criteria {
            task.criteria = criteria;
        }
        task.title = prior.title;
        task.description = prior.description;
        task.priority = Priority::parse(&prior.priority);
        task.status = TaskStatus::parse(&prior.status);
        task.sort_key = prior.sort_key;
        task.on_board = prior.on_board;
        task.deleted_at = prior.deleted.then(|| self.clock.now());
        let place = if old.sort_key == task.sort_key && old.status == task.status {
            Placement::Keep
        } else {
            Placement::Restore
        };
        self.save_change(&old, task, "undone", actor, place).await
    }
}
