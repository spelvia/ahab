//! What can be done with tasks: listing a project's, finding one by ID or
//! number, and creating them at the end of their status.

use std::sync::Arc;

use serde_json::json;
use uuid::Uuid;

use crate::modules::projects::ProjectService;
use crate::modules::tasks::cycle::model::{CURRENT, Cycle, CycleState};
use crate::modules::tasks::cycle::store::{CycleRepository, TaskMove};
use crate::modules::tasks::task::model::{
    self, Actor, DEFAULT_TYPE, Priority, Task, TaskStatus, key_between,
};
use crate::modules::tasks::task::store::{NewEvent, Placement, TaskRepository};
use crate::shared::error::ServiceError;
use crate::shared::time::Clock;

pub struct TaskService {
    repo: Arc<dyn TaskRepository>,
    cycles: Arc<dyn CycleRepository>,
    projects: Arc<ProjectService>,
    clock: Arc<dyn Clock>,
}

fn cycle_not_found() -> ServiceError {
    ServiceError::NotFound {
        code: "task_cycle_not_found",
        message: "There is no such cycle in this project.".to_owned(),
    }
}

fn cycle_completed() -> ServiceError {
    ServiceError::Conflict {
        code: "task_cycle_completed",
        message: "This cycle is completed. Reopen it before adding tasks to it.".to_owned(),
    }
}

/// A task in a completed cycle: read-only until the cycle is reopened or
/// the task is moved out of it.
fn task_in_completed_cycle() -> ServiceError {
    ServiceError::Conflict {
        code: "task_cycle_completed",
        message: "This task's cycle is completed. Reopen the cycle, or move the task out of it, \
                  before changing the task."
            .to_owned(),
    }
}

/// Where a write puts a task: `cycleId` wins over the deprecated `onBoard`.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub enum CycleChoice {
    #[default]
    Keep,
    /// A cycle, or none: the Backlog.
    Cycle(Option<Uuid>),
    /// `onBoard`: true keeps a task's cycle or puts it in the open cycle
    /// used most recently ("Current", made if there is none); false is the
    /// Backlog.
    OnBoard(bool),
}

impl CycleChoice {
    pub fn from_fields(cycle_id: Option<Option<Uuid>>, on_board: Option<bool>) -> Self {
        match (cycle_id, on_board) {
            (Some(cycle), _) => Self::Cycle(cycle),
            (None, Some(on)) => Self::OnBoard(on),
            (None, None) => Self::Keep,
        }
    }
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
    /// The Backlog unless given.
    pub cycle: Option<CycleChoice>,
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
        cycles: Arc<dyn CycleRepository>,
        projects: Arc<ProjectService>,
        clock: Arc<dyn Clock>,
    ) -> Self {
        Self {
            repo,
            cycles,
            projects,
            clock,
        }
    }

    /// A project's cycle, open or completed.
    pub async fn cycle(&self, project: Uuid, id: Uuid) -> Result<Cycle, ServiceError> {
        self.cycles
            .get(id)
            .await?
            .filter(|cycle| cycle.project_id == project)
            .ok_or_else(cycle_not_found)
    }

    /// Whether `cycle` is a completed cycle (the Backlog and a cycle gone
    /// since are not).
    async fn is_completed(&self, cycle: Option<Uuid>) -> Result<bool, ServiceError> {
        Ok(match cycle {
            Some(id) => self
                .cycles
                .get(id)
                .await?
                .is_some_and(|cycle| cycle.state == CycleState::Completed),
            None => false,
        })
    }

    /// Refuses a change to a task whose cycle is completed: such a task is
    /// read-only until its cycle is reopened (moving it out goes through
    /// [`TaskService::patch`]).
    pub async fn ensure_editable(&self, task: &Task) -> Result<(), ServiceError> {
        if self.is_completed(task.cycle_id).await? {
            return Err(task_in_completed_cycle());
        }
        Ok(())
    }

    /// The cycle a write puts a task in, from the one it is in now.
    async fn place(
        &self,
        project: Uuid,
        current: Option<Uuid>,
        choice: CycleChoice,
    ) -> Result<Option<Uuid>, ServiceError> {
        match choice {
            CycleChoice::Keep => Ok(current),
            CycleChoice::Cycle(None) | CycleChoice::OnBoard(false) => Ok(None),
            CycleChoice::Cycle(Some(id)) => {
                if Some(id) != current && self.cycle(project, id).await?.state != CycleState::Open {
                    return Err(cycle_completed());
                }
                Ok(Some(id))
            }
            CycleChoice::OnBoard(true) if current.is_some() => Ok(current),
            CycleChoice::OnBoard(true) => {
                if let Some(cycle) = self.cycles.most_recent_open(project).await? {
                    return Ok(Some(cycle.id));
                }
                let last = self
                    .cycles
                    .list(project)
                    .await?
                    .last()
                    .map(|summary| summary.cycle.sort_key.clone());
                let now = self.clock.now();
                let cycle = Cycle {
                    id: Uuid::now_v7(),
                    project_id: project,
                    name: CURRENT.to_owned(),
                    description: String::new(),
                    state: CycleState::Open,
                    sort_key: key_between(last.as_deref(), None),
                    created_at: now,
                    updated_at: now,
                    completed_at: None,
                    used_at: now,
                };
                self.cycles.insert(&cycle).await?;
                Ok(Some(cycle.id))
            }
        }
    }

    /// What the activity says about a move to `cycle`: its ID and name as
    /// they were (null for the Backlog).
    async fn cycle_note(&self, cycle: Option<Uuid>) -> Result<serde_json::Value, ServiceError> {
        let name = match cycle {
            Some(id) => self.cycles.get(id).await?.map(|cycle| cycle.name),
            None => None,
        };
        Ok(json!({ "id": cycle, "name": name }))
    }

    /// A cycle's tasks, deleted ones too.
    pub async fn in_cycle(&self, cycle: Uuid) -> Result<Vec<Task>, ServiceError> {
        Ok(self.repo.in_cycle(cycle).await?)
    }

    /// A task moving to another cycle (or the Backlog) as part of
    /// completing or deleting its cycle: the task as it will be and the
    /// event that records it, undoable like any edit.
    pub fn cycle_move(&self, task: &Task, to: Option<&Cycle>, actor: Actor) -> TaskMove {
        let before = json!(Snapshot::from(task));
        let mut moved = task.clone();
        moved.cycle_id = to.map(|cycle| cycle.id);
        moved.revision += 1;
        moved.updated_at = self.clock.now();
        let event = NewEvent {
            kind: "edited",
            actor,
            data: json!({
                "before": before,
                "fields": ["cycleId"],
                "cycle": { "id": moved.cycle_id, "name": to.map(|cycle| cycle.name.clone()) },
            }),
            at: moved.updated_at,
        };
        TaskMove { task: moved, event }
    }

    /// Tells the project's watchers that its tasks or cycles changed.
    pub fn announce_project(&self, project: Uuid) {
        self.projects
            .bus()
            .publish("tasks.changed", json!({ "project": project }));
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
        let cycle_id = self
            .place(
                project.id,
                None,
                new.cycle.unwrap_or(CycleChoice::Cycle(None)),
            )
            .await?;
        let now = self.clock.now();
        let mut task = Task {
            id: Uuid::now_v7(),
            project_id: project.id,
            number: 0,
            parent_id: new.parent,
            cycle_id,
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
    pub cycle: CycleChoice,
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
    /// Absent in events written before cycles.
    #[serde(default, deserialize_with = "present")]
    #[expect(
        clippy::option_option,
        reason = "absent (unchanged) differs from null (the Backlog)"
    )]
    cycle_id: Option<Option<Uuid>>,
    sort_key: String,
    deleted: bool,
}

/// A field that is there, even as null; absence is the default (`None`).
#[expect(
    clippy::option_option,
    reason = "absent (unchanged) differs from null (the Backlog)"
)]
fn present<'de, D: serde::Deserializer<'de>>(
    deserializer: D,
) -> Result<Option<Option<Uuid>>, D::Error> {
    <Option<Uuid> as serde::Deserialize>::deserialize(deserializer).map(Some)
}

impl From<&Task> for Snapshot {
    fn from(task: &Task) -> Self {
        Self {
            criteria: Some(task.criteria.clone()),
            title: task.title.clone(),
            description: task.description.clone(),
            status: task.status.as_str().into(),
            priority: task.priority.as_str().into(),
            cycle_id: Some(task.cycle_id),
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
        let mut data = json!({"before":before,"fields":fields});
        if old.cycle_id != task.cycle_id {
            data["cycle"] = self.cycle_note(task.cycle_id).await?;
        }
        let event = NewEvent {
            kind,
            actor,
            data,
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
        task.cycle_id = self
            .place(old.project_id, old.cycle_id, patch.cycle)
            .await?;
        if let Some(deleted) = patch.deleted {
            task.deleted_at = deleted.then(|| self.clock.now());
        }
        // A task in a completed cycle is read-only; the one change it takes
        // is moving out (to an open cycle or the Backlog), on its own. Fields
        // are compared by value, so a field sent with the value it already
        // has (or `onBoard: true`, which keeps the cycle) is no change: such
        // a patch is a no-op, not a refusal. Reordering within the cycle is
        // a change.
        if self.is_completed(old.cycle_id).await? {
            let moved_out = task.cycle_id != old.cycle_id;
            let other_change = task.title != old.title
                || task.description != old.description
                || task.status != old.status
                || task.priority != old.priority
                || task.criteria != old.criteria
                || task.deleted_at.is_some() != old.deleted_at.is_some();
            let reordered = !moved_out && (patch.before_id.is_some() || patch.at_end);
            if other_change || reordered {
                return Err(task_in_completed_cycle());
            }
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
        self.ensure_editable(&old).await?;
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
        if let Some(cycle) = prior.cycle_id {
            // A completed cycle takes no task back until it is reopened.
            if cycle != old.cycle_id && self.is_completed(cycle).await? {
                return Err(cycle_completed());
            }
            // A cycle deleted since goes back to the Backlog.
            task.cycle_id = match cycle {
                Some(id) => self
                    .cycles
                    .get(id)
                    .await?
                    .filter(|found| found.project_id == old.project_id)
                    .map(|found| found.id),
                None => None,
            };
        }
        task.deleted_at = prior.deleted.then(|| self.clock.now());
        let place = if old.sort_key == task.sort_key && old.status == task.status {
            Placement::Keep
        } else {
            Placement::Restore
        };
        self.save_change(&old, task, "undone", actor, place).await
    }
}
