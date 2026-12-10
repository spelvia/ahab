//! The tasks API's request and response types.

use serde::{Deserialize, Serialize};
use time::OffsetDateTime;
use utoipa::ToSchema;
use uuid::Uuid;

use crate::modules::tasks::task::model::{Actor, Criterion, Priority, Task, TaskStatus};

/// Where a task is in its work: To Do, In Progress, In Review or Done.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "camelCase")]
#[schema(as = TaskStatus)]
pub enum TaskStatusDto {
    Todo,
    InProgress,
    InReview,
    Done,
}

impl From<TaskStatus> for TaskStatusDto {
    fn from(status: TaskStatus) -> Self {
        match status {
            TaskStatus::Todo => Self::Todo,
            TaskStatus::InProgress => Self::InProgress,
            TaskStatus::InReview => Self::InReview,
            TaskStatus::Done => Self::Done,
        }
    }
}

impl From<TaskStatusDto> for TaskStatus {
    fn from(status: TaskStatusDto) -> Self {
        match status {
            TaskStatusDto::Todo => Self::Todo,
            TaskStatusDto::InProgress => Self::InProgress,
            TaskStatusDto::InReview => Self::InReview,
            TaskStatusDto::Done => Self::Done,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "camelCase")]
#[schema(as = TaskPriority)]
pub enum PriorityDto {
    None,
    Low,
    Medium,
    High,
    Urgent,
}

impl From<Priority> for PriorityDto {
    fn from(priority: Priority) -> Self {
        match priority {
            Priority::None => Self::None,
            Priority::Low => Self::Low,
            Priority::Medium => Self::Medium,
            Priority::High => Self::High,
            Priority::Urgent => Self::Urgent,
        }
    }
}

impl From<PriorityDto> for Priority {
    fn from(priority: PriorityDto) -> Self {
        match priority {
            PriorityDto::None => Self::None,
            PriorityDto::Low => Self::Low,
            PriorityDto::Medium => Self::Medium,
            PriorityDto::High => Self::High,
            PriorityDto::Urgent => Self::Urgent,
        }
    }
}

/// Who did something: a person, through a paired client, or an agent in a
/// session.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "camelCase")]
#[schema(as = TaskActor)]
pub struct ActorDto {
    /// `person` or `session`; others may come later.
    #[schema(example = "person")]
    pub kind: String,
    /// The client's or the session's ID.
    pub id: Option<Uuid>,
}

impl From<Actor> for ActorDto {
    fn from(actor: Actor) -> Self {
        Self {
            kind: actor.kind().to_owned(),
            id: actor.id(),
        }
    }
}

/// Deprecated: one "done when" item. Done when items became sub-tasks.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "camelCase")]
#[schema(as = TaskCriterion)]
pub struct CriterionDto {
    pub id: Uuid,
    #[schema(example = "The join test passes 50 runs in a row")]
    pub text: String,
    pub done: bool,
}

impl From<&Criterion> for CriterionDto {
    fn from(criterion: &Criterion) -> Self {
        Self {
            id: criterion.id,
            text: criterion.text.clone(),
            done: criterion.done,
        }
    }
}

/// A piece of work in a project, in a cycle or the Backlog.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "camelCase")]
#[schema(as = Task)]
pub struct TaskDto {
    /// Deprecated: use `cycleId`. Whether the task is in a cycle (it was
    /// "on the board" before cycles).
    #[serde(default = "default_on_board")]
    #[schema(deprecated)]
    pub on_board: bool,
    /// The cycle it is in; null: the Backlog.
    #[serde(default)]
    pub cycle_id: Option<Uuid>,
    pub id: Uuid,
    pub project_id: Uuid,
    /// Per project, never reused: `#42`.
    #[schema(example = 42)]
    pub number: i64,
    /// The task it is a sub-task of.
    pub parent_id: Option<Uuid>,
    #[schema(example = "Fix the flaky join test")]
    pub title: String,
    /// Markdown.
    pub description: String,
    /// Deprecated: "Done when" items became sub-tasks (tasks whose
    /// `parentId` is this task's). Always empty.
    #[schema(deprecated)]
    pub criteria: Vec<CriterionDto>,
    pub status: TaskStatusDto,
    /// A built-in type's key (`task`, `bug`…) or a custom type's ID.
    #[schema(example = "task")]
    pub type_id: String,
    pub priority: PriorityDto,
    /// Its place in its project's one order, whatever its status or cycle:
    /// tasks sort by this key as text.
    pub sort_key: String,
    /// Raised on every change.
    pub revision: i64,
    pub created_by: ActorDto,
    #[serde(with = "crate::shared::time::rfc3339")]
    pub created_at: OffsetDateTime,
    #[serde(with = "crate::shared::time::rfc3339")]
    pub updated_at: OffsetDateTime,
    /// When it was deleted; deleted tasks can be restored for a while.
    #[serde(default, with = "crate::shared::time::rfc3339::option")]
    pub deleted_at: Option<OffsetDateTime>,
}

impl From<&Task> for TaskDto {
    fn from(task: &Task) -> Self {
        Self {
            on_board: task.cycle_id.is_some(),
            cycle_id: task.cycle_id,
            id: task.id,
            project_id: task.project_id,
            number: task.number,
            parent_id: task.parent_id,
            title: task.title.clone(),
            description: task.description.clone(),
            criteria: task.criteria.iter().map(CriterionDto::from).collect(),
            status: task.status.into(),
            type_id: task.type_id.clone(),
            priority: task.priority.into(),
            sort_key: task.sort_key.clone(),
            revision: task.revision,
            created_by: task.created_by.into(),
            created_at: task.created_at,
            updated_at: task.updated_at,
            deleted_at: task.deleted_at,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "camelCase")]
#[schema(as = TaskList)]
pub struct TaskListDto {
    /// In their one order (by `sortKey`).
    pub items: Vec<TaskDto>,
}

/// A new task; only the title is required.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "camelCase")]
#[schema(as = CreateTask)]
pub struct CreateTaskDto {
    pub module_id: Option<Uuid>,
    pub type_label_id: Option<Uuid>,
    /// The open cycle to put it in; null: the Backlog (unless `onBoard` is
    /// given). Absent: the parent's cycle for a sub-task (`parentId`), the
    /// Backlog otherwise.
    #[serde(default, deserialize_with = "present")]
    #[schema(value_type = Option<Uuid>, nullable)]
    pub cycle_id: Option<Option<Uuid>>,
    /// Deprecated: use `cycleId`. True puts the task in the open cycle used
    /// most recently ("Current", made if there is none); false or absent,
    /// the Backlog. `cycleId` wins when both are given.
    #[serde(default)]
    #[schema(deprecated)]
    pub on_board: Option<bool>,
    #[schema(example = "Fix the flaky join test")]
    pub title: String,
    /// Markdown.
    #[serde(default)]
    pub description: Option<String>,
    /// To Do unless given; the task goes at the end of it.
    #[serde(default)]
    pub status: Option<TaskStatusDto>,
    /// Makes it a sub-task of this task, in the same project. Without
    /// `cycleId`, it goes in the parent's cycle.
    #[serde(default)]
    pub parent_id: Option<Uuid>,
    /// Medium unless given.
    #[serde(default)]
    pub priority: Option<PriorityDto>,
}

fn default_on_board() -> bool {
    true
}

/// A field that is there, even as null; absence is the default (`None`).
#[expect(
    clippy::option_option,
    reason = "absent (unchanged) differs from null (the Backlog)"
)]
fn present<'de, D: serde::Deserializer<'de>>(
    deserializer: D,
) -> Result<Option<Option<Uuid>>, D::Error> {
    Option::<Uuid>::deserialize(deserializer).map(Some)
}

#[derive(Debug, Deserialize, ToSchema)]
#[serde(rename_all = "camelCase")]
#[schema(as = TaskPatch)]
pub struct TaskPatchDto {
    /// Deprecated: "Done when" items became sub-tasks. `add` creates a
    /// sub-task (in the task's cycle) and returns the task; `edit`, `check`,
    /// `uncheck` and `remove` fail with `validation_failed` (field
    /// `criterion`): change the sub-task itself instead.
    #[schema(deprecated)]
    pub criterion: Option<crate::modules::tasks::task::model::CriterionChange>,
    pub revision: i64,
    pub title: Option<String>,
    pub description: Option<String>,
    pub status: Option<TaskStatusDto>,
    pub priority: Option<PriorityDto>,
    /// The open cycle to move it to; null: the Backlog; absent: unchanged.
    #[serde(default, deserialize_with = "present")]
    #[schema(value_type = Option<Uuid>, nullable)]
    pub cycle_id: Option<Option<Uuid>>,
    /// Deprecated: use `cycleId`. True keeps the task's cycle, or puts it in
    /// the open cycle used most recently ("Current", made if there is none);
    /// false moves it to the Backlog. `cycleId` wins when both are given.
    #[schema(deprecated)]
    pub on_board: Option<bool>,
    /// The task to make it a sub-task of, in the same project; null: make
    /// it top-level; absent: unchanged. Not itself or one of its own
    /// sub-tasks (`task_parent_cycle`), and not deleted
    /// (`task_parent_not_found`).
    #[serde(default, deserialize_with = "present")]
    #[schema(value_type = Option<Uuid>, nullable)]
    pub parent_id: Option<Option<Uuid>>,
    /// True deletes the task (it can be restored for a while), false
    /// restores it. A restored sub-task whose parent is still deleted
    /// becomes top-level.
    pub deleted: Option<bool>,
    /// With `deleted: true`, also deletes its sub-tasks at every depth (those
    /// not deleted already), as one change; with `deleted: false`, also
    /// restores the sub-tasks deleted with it. Undo does the same. Ignored
    /// without `deleted`.
    #[serde(default)]
    pub with_subtasks: Option<bool>,
    /// Put it just before this task in the project's order. A status change
    /// alone keeps its place.
    pub before_id: Option<Uuid>,
    /// Put it at the end of the project's order.
    pub at_end: Option<bool>,
}

#[derive(Debug, Deserialize, ToSchema)]
#[schema(as = UndoTask)]
pub struct UndoTaskDto {
    pub revision: i64,
}

#[derive(Debug, Serialize, ToSchema)]
#[schema(as = TaskActivity)]
pub struct ActivityDto {
    pub revision: i64,
    pub kind: String,
    pub actor: ActorDto,
    #[serde(with = "crate::shared::time::rfc3339")]
    pub at: OffsetDateTime,
    pub fields: Vec<String>,
    /// The cycle a task moved to, as it was named then; absent unless the
    /// change moved it.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub cycle: Option<ActivityCycleDto>,
    /// What a change did to the status and priority: their values before
    /// and after (`inProgress`, `high`). Absent for other fields.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub changes: Vec<ActivityChangeDto>,
    /// How many of its sub-tasks moved to its cycle with it; absent when none.
    #[serde(
        default,
        rename = "movedSubtasks",
        skip_serializing_if = "Option::is_none"
    )]
    pub moved_subtasks: Option<i64>,
}

/// A field's value before and after a change.
#[derive(Debug, Serialize, Deserialize, ToSchema)]
#[schema(as = TaskActivityChange)]
pub struct ActivityChangeDto {
    /// `status` or `priority`.
    pub field: String,
    pub from: String,
    pub to: String,
}

/// Where a task moved: a cycle, or the Backlog (no ID).
#[derive(Debug, Serialize, Deserialize, ToSchema)]
#[schema(as = TaskActivityCycle)]
pub struct ActivityCycleDto {
    pub id: Option<Uuid>,
    pub name: Option<String>,
}
