use serde::Serialize;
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
