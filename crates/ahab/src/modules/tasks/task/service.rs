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
use crate::modules::tasks::task::store::{Change, NewEvent, Placement, TaskRepository};
use crate::shared::error::{FieldError, ServiceError};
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

fn parent_not_found() -> ServiceError {
    ServiceError::NotFound {
        code: "task_parent_not_found",
        message: "The parent task is not in this project.".to_owned(),
    }
}

fn parent_deleted() -> ServiceError {
    ServiceError::NotFound {
        code: "task_parent_not_found",
        message: "The parent task is deleted. Restore it first, or choose another parent."
            .to_owned(),
    }
}

/// A task put under itself or one of its own sub-tasks.
fn parent_cycle() -> ServiceError {
    ServiceError::Conflict {
        code: "task_parent_cycle",
        message: "A task can't go under itself or one of its own sub-tasks.".to_owned(),
    }
}

fn parent_cycle_completed() -> ServiceError {
    ServiceError::Conflict {
        code: "task_cycle_completed",
        message: "The parent task's cycle is completed. Reopen the cycle, or give the sub-task \
                  another cycle (or the Backlog)."
            .to_owned(),
    }
}

/// A sub-task's cycle changed apart from its parent's: sub-tasks are always
/// in their parent's cycle.
fn subtask_cycle(number: i64, parent: i64) -> ServiceError {
    ServiceError::Conflict {
        code: "task_subtask_cycle",
        message: format!(
            "#{number} is a sub-task of #{parent}, so it is in #{parent}'s cycle. Move #{parent} \
             (its sub-tasks go with it), or make #{number} top-level first."
        ),
    }
}

fn cycle_with_deletion() -> ServiceError {
    ServiceError::Invalid(vec![FieldError::new(
        "cycleId",
        "Move the task to another cycle apart from deleting or restoring it.",
    )])
}

/// Sub-tasks to delete or restore with a task that are in a completed cycle.
fn subtasks_in_completed_cycle(count: usize) -> ServiceError {
    ServiceError::Conflict {
        code: "task_cycle_completed",
        message: format!(
            "{count} of its sub-tasks {} in a completed cycle. Reopen the cycle, or leave the \
             sub-tasks out.",
            if count == 1 { "is" } else { "are" }
        ),
    }
}

/// A "done when" action other than `add`: items are sub-tasks now.
fn criteria_deprecated() -> ServiceError {
    ServiceError::Invalid(vec![FieldError::new(
        "criterion",
        "\"Done when\" items are sub-tasks now, so this checklist action is no longer \
         supported. Change the sub-task itself: its status (PATCH status, or `ahab tasks move`), \
         its title (PATCH title, or `ahab tasks edit --title`), or delete it (PATCH deleted, or \
         `ahab tasks delete`). `add` still works: it creates a sub-task.",
    )])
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
    /// The parent's cycle for a sub-task, else the Backlog, unless given.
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

    /// A project's tasks that are not deleted, in their one order.
    pub async fn list(&self, project: Uuid) -> Result<Vec<Task>, ServiceError> {
        Ok(self.repo.list_for_project(project).await?)
    }

    fn announce(&self, task: &Task) {
        self.projects.bus().publish(
            "tasks.changed",
            json!({ "project": task.project_id, "task": task.id }),
        );
    }

    /// A new task at the end of its project's order.
    pub async fn create(
        &self,
        project: Uuid,
        new: NewTask<'_>,
        actor: Actor,
    ) -> Result<Task, ServiceError> {
        let project = self.projects.get(project).await?;
        let title = model::title(new.title)?;
        let description = model::description(new.description.unwrap_or(""))?;
        let parent = match new.parent {
            Some(parent) => {
                let found = self
                    .repo
                    .get(parent)
                    .await?
                    .filter(|parent| parent.project_id == project.id)
                    .ok_or_else(parent_not_found)?;
                if found.deleted_at.is_some() {
                    return Err(parent_deleted());
                }
                Some(found)
            }
            None => None,
        };
        let status = new.status.unwrap_or(TaskStatus::Todo);
        // A sub-task is always in its parent's cycle.
        let cycle_id = match (new.cycle.unwrap_or_default(), &parent) {
            (choice, Some(parent)) => {
                if self.is_completed(parent.cycle_id).await? {
                    return Err(parent_cycle_completed());
                }
                if let CycleChoice::Cycle(asked) = choice
                    && asked != parent.cycle_id
                {
                    return Err(ServiceError::Conflict {
                        code: "task_subtask_cycle",
                        message: format!(
                            "A sub-task of #{} is in its cycle. Leave the cycle out, or create a \
                             top-level task.",
                            parent.number
                        ),
                    });
                }
                parent.cycle_id
            }
            (choice, None) => self.place(project.id, None, choice).await?,
        };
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
            priority: new.priority.unwrap_or(Priority::Medium),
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
    /// Deprecated: only `add` works, making a sub-task.
    pub criterion: Option<model::CriterionChange>,
    /// A new parent, or none: top-level.
    pub parent: Option<Option<Uuid>>,
    /// With `deleted`: its sub-tasks too.
    pub with_subtasks: bool,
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
    /// Written before "done when" items became sub-tasks; never restored.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    criteria: Option<Vec<model::Criterion>>,
    /// Absent in events written before tasks could move to another parent.
    #[serde(default, deserialize_with = "present")]
    #[expect(
        clippy::option_option,
        reason = "absent (unchanged) differs from null (top-level)"
    )]
    parent_id: Option<Option<Uuid>>,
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
            criteria: None,
            parent_id: Some(task.parent_id),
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

    /// The change from `old` to `task` with its event, or none when nothing
    /// changes. `extra` is merged into the event's data.
    async fn prepare(
        &self,
        old: &Task,
        mut task: Task,
        kind: &'static str,
        actor: Actor,
        place: Placement,
        extra: serde_json::Value,
    ) -> Result<Option<Change>, ServiceError> {
        let before = json!(Snapshot::from(old));
        let after = json!(Snapshot::from(&task));
        if before == after && place == Placement::Keep {
            return Ok(None);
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
        if let (Some(data), Some(extra)) = (data.as_object_mut(), extra.as_object()) {
            data.extend(extra.clone());
        }
        let event = NewEvent {
            kind,
            actor,
            data,
            at: task.updated_at,
        };
        Ok(Some(Change { task, event, place }))
    }

    /// Saves the changes together and tells the project's watchers; the
    /// first change's task is returned (or `fallback` when nothing changed).
    async fn commit(&self, mut changes: Vec<Change>, fallback: Task) -> Result<Task, ServiceError> {
        if changes.is_empty() {
            return Ok(fallback);
        }
        let saved = if changes.len() == 1 {
            let change = &mut changes[0];
            self.repo
                .save(&mut change.task, &change.event, change.place)
                .await?
        } else {
            self.repo.save_all(&mut changes).await?
        };
        if !saved {
            return Err(stale());
        }
        for change in &changes {
            self.announce(&change.task);
        }
        Ok(changes.swap_remove(0).task)
    }

    async fn save_change(
        &self,
        old: &Task,
        task: Task,
        kind: &'static str,
        actor: Actor,
        place: Placement,
    ) -> Result<Task, ServiceError> {
        let change = self
            .prepare(old, task.clone(), kind, actor, place, json!({}))
            .await?;
        self.commit(change.into_iter().collect(), task).await
    }

    /// Refuses `parent` as `task`'s parent: missing, in another project,
    /// deleted, or the task itself or one of its own sub-tasks.
    async fn check_parent(&self, task: &Task, parent: Uuid) -> Result<(), ServiceError> {
        if parent == task.id {
            return Err(parent_cycle());
        }
        let found = self
            .repo
            .get(parent)
            .await?
            .filter(|found| found.project_id == task.project_id)
            .ok_or_else(parent_not_found)?;
        if found.deleted_at.is_some() {
            return Err(parent_deleted());
        }
        let mut seen = std::collections::HashSet::new();
        let mut next = found.parent_id;
        while let Some(id) = next {
            if id == task.id {
                return Err(parent_cycle());
            }
            if !seen.insert(id) {
                break;
            }
            next = self.repo.get(id).await?.and_then(|above| above.parent_id);
        }
        Ok(())
    }

    /// Whether `parent` is (still) a deleted task, or gone.
    async fn parent_gone(
        &self,
        parent: Option<Uuid>,
        also_restored: &[Uuid],
    ) -> Result<bool, ServiceError> {
        let Some(parent) = parent else {
            return Ok(false);
        };
        if also_restored.contains(&parent) {
            return Ok(false);
        }
        Ok(self
            .repo
            .get(parent)
            .await?
            .is_none_or(|found| found.deleted_at.is_some()))
    }

    /// Keeps `task` in its parent's cycle: a new parent brings its cycle along,
    /// and a sub-task's cycle doesn't change on its own. `strict` refuses a
    /// write that asks for another cycle; Undo is not strict, and follows the
    /// parent as it is now.
    async fn follow_parent(
        &self,
        old: &Task,
        task: &mut Task,
        strict: bool,
    ) -> Result<(), ServiceError> {
        let Some(parent_id) = task.parent_id else {
            return Ok(());
        };
        let parent = self.get(parent_id).await?;
        if task.parent_id != old.parent_id {
            if strict && task.cycle_id != old.cycle_id && task.cycle_id != parent.cycle_id {
                return Err(subtask_cycle(task.number, parent.number));
            }
            if parent.cycle_id != old.cycle_id && self.is_completed(parent.cycle_id).await? {
                return Err(parent_cycle_completed());
            }
            task.cycle_id = parent.cycle_id;
        } else if task.cycle_id != old.cycle_id {
            if strict {
                return Err(subtask_cycle(task.number, parent.number));
            }
            task.cycle_id = parent.cycle_id;
        }
        Ok(())
    }

    /// When `task` changes cycle, its sub-tasks at every depth (deleted ones
    /// too, for when they come back) go with it, as one batch.
    async fn cycle_subtree(
        &self,
        old: &Task,
        task: &Task,
        actor: Actor,
    ) -> Result<Vec<Change>, ServiceError> {
        if task.cycle_id == old.cycle_id {
            return Ok(Vec::new());
        }
        let batch = Uuid::now_v7();
        let mut changes = Vec::new();
        for below in self.descendants(old).await? {
            if below.cycle_id == task.cycle_id {
                continue;
            }
            let mut moved = below.clone();
            moved.cycle_id = task.cycle_id;
            let extra = json!({ "batch": batch, "with": task.id });
            if let Some(change) = self
                .prepare(&below, moved, "edited", actor, Placement::Keep, extra)
                .await?
            {
                changes.push(change);
            }
        }
        Ok(changes)
    }

    /// Saves `task`'s change with its sub-tasks', when its cycle moved them.
    async fn save_tree(
        &self,
        old: &Task,
        task: Task,
        kind: &'static str,
        actor: Actor,
        place: Placement,
    ) -> Result<Task, ServiceError> {
        let others = self.cycle_subtree(old, &task, actor).await?;
        if others.is_empty() {
            return self.save_change(old, task, kind, actor, place).await;
        }
        let extra = json!({ "movedSubtasks": others.len() });
        let root = self
            .prepare(old, task.clone(), kind, actor, place, extra)
            .await?;
        self.commit(root.into_iter().chain(others).collect(), task)
            .await
    }

    /// `root` and the tasks under it that are not deleted, in the tree's
    /// order: each task, then its sub-tasks in the one order.
    pub async fn tree(&self, root: &Task) -> Result<Vec<Task>, ServiceError> {
        let mut children: std::collections::HashMap<Uuid, Vec<Task>> =
            std::collections::HashMap::new();
        for task in self.repo.list_for_project(root.project_id).await? {
            if let Some(parent) = task.parent_id {
                children.entry(parent).or_default().push(task);
            }
        }
        for siblings in children.values_mut() {
            siblings.sort_by(|a, b| {
                a.sort_key
                    .as_bytes()
                    .cmp(b.sort_key.as_bytes())
                    .then(a.number.cmp(&b.number))
            });
        }
        let mut found = Vec::new();
        let mut seen = std::collections::HashSet::new();
        let mut stack = vec![root.clone()];
        while let Some(task) = stack.pop() {
            if !seen.insert(task.id) {
                continue;
            }
            stack.extend(
                children
                    .remove(&task.id)
                    .unwrap_or_default()
                    .into_iter()
                    .rev(),
            );
            found.push(task);
        }
        Ok(found)
    }

    /// Every task under `root`, at any depth, deleted or not, nearest first.
    async fn descendants(&self, root: &Task) -> Result<Vec<Task>, ServiceError> {
        let mut all = self.repo.list_for_project(root.project_id).await?;
        all.extend(self.repo.deleted(root.project_id).await?);
        let mut children: std::collections::HashMap<Uuid, Vec<Task>> =
            std::collections::HashMap::new();
        for task in all {
            if let Some(parent) = task.parent_id {
                children.entry(parent).or_default().push(task);
            }
        }
        let mut found = Vec::new();
        let mut seen = std::collections::HashSet::from([root.id]);
        let mut queue = std::collections::VecDeque::from([root.id]);
        while let Some(id) = queue.pop_front() {
            for child in children.remove(&id).unwrap_or_default() {
                if seen.insert(child.id) {
                    queue.push_back(child.id);
                    found.push(child);
                }
            }
        }
        Ok(found)
    }

    /// Deleting `root`'s sub-tasks (those not deleted yet) with it, as
    /// batch `batch`.
    async fn delete_subtree(
        &self,
        root: &Task,
        batch: Uuid,
        actor: Actor,
    ) -> Result<Vec<Change>, ServiceError> {
        let targets: Vec<Task> = self
            .descendants(root)
            .await?
            .into_iter()
            .filter(|task| task.deleted_at.is_none())
            .collect();
        self.subtree_changes(targets, true, batch, root.id, actor)
            .await
    }

    /// Restoring the sub-tasks deleted with `root` in batch `batch`.
    async fn restore_subtree(
        &self,
        root: &Task,
        batch: Uuid,
        actor: Actor,
    ) -> Result<Vec<Change>, ServiceError> {
        let mut targets = Vec::new();
        for task in self.descendants(root).await? {
            if task.deleted_at.is_none() {
                continue;
            }
            let last = self.repo.history(task.id).await?.into_iter().next();
            if last.is_some_and(|event| event_batch(&event.data) == Some(batch)) {
                targets.push(task);
            }
        }
        self.subtree_changes(targets, false, batch, root.id, actor)
            .await
    }

    async fn subtree_changes(
        &self,
        targets: Vec<Task>,
        delete: bool,
        batch: Uuid,
        root: Uuid,
        actor: Actor,
    ) -> Result<Vec<Change>, ServiceError> {
        let mut locked = 0;
        for task in &targets {
            if self.is_completed(task.cycle_id).await? {
                locked += 1;
            }
        }
        if locked > 0 {
            return Err(subtasks_in_completed_cycle(locked));
        }
        let restored: Vec<Uuid> = targets.iter().map(|task| task.id).chain([root]).collect();
        let now = self.clock.now();
        let mut changes = Vec::new();
        for old in targets {
            let mut task = old.clone();
            task.deleted_at = delete.then_some(now);
            if !delete && self.parent_gone(task.parent_id, &restored).await? {
                task.parent_id = None;
            }
            let kind = if delete { "deleted" } else { "restored" };
            let extra = json!({ "batch": batch, "with": root });
            if let Some(change) = self
                .prepare(&old, task, kind, actor, Placement::Keep, extra)
                .await?
            {
                changes.push(change);
            }
        }
        Ok(changes)
    }

    /// The batch a deleted task was deleted in, from its last event.
    async fn deletion_batch(&self, task: &Task) -> Result<Option<Uuid>, ServiceError> {
        Ok(self
            .repo
            .history(task.id)
            .await?
            .into_iter()
            .next()
            .and_then(|event| event_batch(&event.data)))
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
        // Deprecated "done when" writes: `add` makes a sub-task, after the
        // rest of the patch; the other actions are refused.
        let new_subtask = match patch.criterion {
            None => None,
            Some(model::CriterionChange::Add { text }) => Some(model::criterion_task(&text)?),
            Some(_) => return Err(criteria_deprecated()),
        };
        let mut task = old.clone();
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
        if let Some(parent) = patch.parent {
            if parent != old.parent_id
                && let Some(parent) = parent
            {
                self.check_parent(&old, parent).await?;
            }
            task.parent_id = parent;
        }
        task.cycle_id = self
            .place(old.project_id, old.cycle_id, patch.cycle)
            .await?;
        self.follow_parent(&old, &mut task, true).await?;
        if let Some(deleted) = patch.deleted {
            task.deleted_at = deleted.then(|| self.clock.now());
        }
        let restoring = old.deleted_at.is_some() && task.deleted_at.is_none();
        let deleting = old.deleted_at.is_none() && task.deleted_at.is_some();
        // A sub-task restored while its parent stays deleted is top-level.
        if restoring && self.parent_gone(task.parent_id, &[]).await? {
            task.parent_id = None;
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
                || task.parent_id != old.parent_id
                || new_subtask.is_some()
                || task.deleted_at.is_some() != old.deleted_at.is_some();
            let reordered = !moved_out && (patch.before_id.is_some() || patch.at_end);
            if other_change || reordered {
                return Err(task_in_completed_cycle());
            }
        }
        let place = if let Some(id) = patch.before_id {
            Placement::Before(id)
        } else if patch.at_end {
            // A status change keeps the task's place in the one order.
            Placement::End
        } else {
            Placement::Keep
        };
        let kind = match patch.deleted {
            Some(true) => "deleted",
            Some(false) => "restored",
            None => "edited",
        };
        let subtree = patch.with_subtasks && (deleting || restoring);
        if (deleting || restoring) && task.cycle_id != old.cycle_id {
            return Err(cycle_with_deletion());
        }
        let saved = if subtree {
            let (batch, others) = if deleting {
                let batch = Uuid::now_v7();
                (batch, self.delete_subtree(&old, batch, actor).await?)
            } else {
                match self.deletion_batch(&old).await? {
                    Some(batch) => (batch, self.restore_subtree(&old, batch, actor).await?),
                    None => (Uuid::now_v7(), Vec::new()),
                }
            };
            let extra = json!({ "batch": batch, "withSubtasks": true, "subtasks": others.len() });
            let root = self
                .prepare(&old, task.clone(), kind, actor, place, extra)
                .await?;
            self.commit(root.into_iter().chain(others).collect(), task)
                .await?
        } else {
            self.save_tree(&old, task, kind, actor, place).await?
        };
        if let Some((title, description)) = new_subtask {
            self.create_subtask(&saved, &title, &description, actor)
                .await?;
        }
        Ok(saved)
    }

    /// A sub-task of `parent`, in its cycle (from a deprecated "done when"
    /// item).
    async fn create_subtask(
        &self,
        parent: &Task,
        title: &str,
        description: &str,
        actor: Actor,
    ) -> Result<Task, ServiceError> {
        self.create(
            parent.project_id,
            NewTask {
                title,
                description: Some(description),
                parent: Some(parent.id),
                ..NewTask::default()
            },
            actor,
        )
        .await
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
        // "Done when" items in older events are sub-tasks now: never brought back.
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
        if let Some(parent) = prior.parent_id
            && parent != old.parent_id
        {
            // A parent deleted or gone since leaves the task top-level.
            task.parent_id = match parent {
                Some(parent) if self.parent_gone(Some(parent), &[]).await? => None,
                Some(parent) => {
                    self.check_parent(&old, parent).await?;
                    Some(parent)
                }
                None => None,
            };
        }
        self.follow_parent(&old, &mut task, false).await?;
        task.deleted_at = prior.deleted.then(|| self.clock.now());
        let restoring = old.deleted_at.is_some() && task.deleted_at.is_none();
        let deleting = old.deleted_at.is_none() && task.deleted_at.is_some();
        if restoring && self.parent_gone(task.parent_id, &[]).await? {
            task.parent_id = None;
        }
        let place = if old.sort_key == task.sort_key && old.status == task.status {
            Placement::Keep
        } else {
            Placement::Restore
        };
        let subtree = event.data.get("withSubtasks") == Some(&json!(true));
        if subtree && (restoring || deleting) {
            let (batch, others) = if restoring {
                let batch = event_batch(&event.data).unwrap_or_else(Uuid::now_v7);
                (batch, self.restore_subtree(&old, batch, actor).await?)
            } else {
                let batch = Uuid::now_v7();
                (batch, self.delete_subtree(&old, batch, actor).await?)
            };
            let extra = json!({ "batch": batch, "withSubtasks": true, "subtasks": others.len() });
            let root = self
                .prepare(&old, task.clone(), "undone", actor, place, extra)
                .await?;
            return self
                .commit(root.into_iter().chain(others).collect(), task)
                .await;
        }
        if (restoring || deleting) && task.cycle_id != old.cycle_id {
            return Err(cycle_with_deletion());
        }
        self.save_tree(&old, task, "undone", actor, place).await
    }
}

/// The batch an event deleted or restored tasks in, if any.
fn event_batch(data: &serde_json::Value) -> Option<Uuid> {
    data.get("batch")
        .and_then(serde_json::Value::as_str)
        .and_then(|text| text.parse().ok())
}
