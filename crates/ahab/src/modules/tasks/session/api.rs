use serde::Serialize;
use time::OffsetDateTime;
use utoipa::ToSchema;
use uuid::Uuid;

use crate::modules::sessions::TaskPurpose;

#[derive(Debug, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct TaskSessionLink {
    pub task_id: Uuid,
    pub session_id: Uuid,
    /// Why it is linked: work on the task, or refining it.
    pub purpose: TaskSessionPurpose,
    /// True on the task the session was started from. Absent on the
    /// others, and on links made before Ahab recorded it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub origin: Option<bool>,
    /// When it was linked; absent on links made before Ahab recorded it.
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        with = "crate::shared::time::rfc3339::option"
    )]
    pub linked_at: Option<OffsetDateTime>,
}

/// Why a session is linked to a task.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub enum TaskSessionPurpose {
    Work,
    Refine,
}

impl From<TaskPurpose> for TaskSessionPurpose {
    fn from(purpose: TaskPurpose) -> Self {
        match purpose {
            TaskPurpose::Work => Self::Work,
            TaskPurpose::Refine => Self::Refine,
        }
    }
}
