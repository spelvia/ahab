//! The cycles API's request and response types.

use serde::{Deserialize, Serialize};
use time::OffsetDateTime;
use utoipa::ToSchema;
use uuid::Uuid;

use crate::modules::tasks::cycle::model::{CycleState, CycleSummary};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "camelCase")]
#[schema(as = TaskCycleState)]
pub enum CycleStateDto {
    Open,
    Completed,
}

/// A named group of a project's tasks for "when we'll do it". Completed
/// cycles keep their done tasks as a record.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "camelCase")]
#[schema(as = TaskCycle)]
pub struct CycleDto {
    pub id: Uuid,
    pub project_id: Uuid,
    #[schema(example = "Release 0.2")]
    pub name: String,
    pub description: String,
    pub state: CycleStateDto,
    /// Its place among the project's cycles: cycles sort by this key as text.
    pub sort_key: String,
    /// Its tasks that are not deleted.
    pub task_count: i64,
    /// Of those, the done ones.
    pub done_count: i64,
    #[serde(with = "crate::shared::time::rfc3339")]
    pub created_at: OffsetDateTime,
    #[serde(with = "crate::shared::time::rfc3339")]
    pub updated_at: OffsetDateTime,
    #[serde(default, with = "crate::shared::time::rfc3339::option")]
    pub completed_at: Option<OffsetDateTime>,
}

impl From<&CycleSummary> for CycleDto {
    fn from(summary: &CycleSummary) -> Self {
        let cycle = &summary.cycle;
        Self {
            id: cycle.id,
            project_id: cycle.project_id,
            name: cycle.name.clone(),
            description: cycle.description.clone(),
            state: match cycle.state {
                CycleState::Open => CycleStateDto::Open,
                CycleState::Completed => CycleStateDto::Completed,
            },
            sort_key: cycle.sort_key.clone(),
            task_count: summary.tasks,
            done_count: summary.done,
            created_at: cycle.created_at,
            updated_at: cycle.updated_at,
            completed_at: cycle.completed_at,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, ToSchema)]
#[schema(as = TaskCycleList)]
pub struct CycleListDto {
    /// In the project's order.
    pub items: Vec<CycleDto>,
}

/// A new cycle, open, after the project's others.
#[derive(Debug, Clone, Deserialize, Serialize, ToSchema)]
#[schema(as = CreateTaskCycle)]
pub struct CreateCycleDto {
    #[schema(example = "Release 0.2")]
    pub name: String,
    #[serde(default)]
    pub description: Option<String>,
}

/// A change to a cycle: its name, description or place.
#[derive(Debug, Clone, Default, Deserialize, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
#[schema(as = TaskCyclePatch)]
pub struct CyclePatchDto {
    pub name: Option<String>,
    pub description: Option<String>,
    /// Moves it just before this cycle of the same project.
    pub before_id: Option<Uuid>,
    /// Moves it after the project's other cycles.
    pub at_end: Option<bool>,
}

/// Completing a cycle: where its unfinished tasks go. Done tasks stay.
#[derive(Debug, Clone, Default, Deserialize, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
#[schema(as = CompleteTaskCycle)]
pub struct CompleteCycleDto {
    /// Another open cycle of the project; absent or null: the Backlog.
    #[serde(default)]
    pub destination_id: Option<Uuid>,
}
