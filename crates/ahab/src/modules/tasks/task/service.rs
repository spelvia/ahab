//! What can be done with tasks: listing a project's, finding one by ID or
//! number, and creating them at the end of their status.

use std::sync::Arc;

use serde_json::json;
use uuid::Uuid;

use crate::modules::projects::ProjectService;
use crate::modules::tasks::task::model::{
    self, Actor, DEFAULT_TYPE, Priority, Task, TaskStatus, key_between,
};
use crate::modules::tasks::task::store::{NewEvent, TaskRepository};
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
        let last = self.repo.last_key(project.id, status).await?;
        let now = self.clock.now();
        let mut task = Task {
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
            sort_key: key_between(last.as_deref(), None),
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
        self.repo.insert(&mut task, &event).await?;
        self.announce(&task);
        Ok(task)
    }
}
