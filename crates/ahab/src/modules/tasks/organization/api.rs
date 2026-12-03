use serde::{Deserialize, Serialize};
use utoipa::ToSchema;
use uuid::Uuid;

#[derive(Debug, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct TaskModule {
    pub id: Uuid,
    pub name: String,
    pub description: String,
}

#[derive(Debug, Deserialize, ToSchema)]
pub struct TaskModuleInput {
    pub name: String,
    #[serde(default)]
    pub description: String,
}

#[derive(Debug, Deserialize, Serialize, ToSchema)]
pub struct TaskLabelGroup {
    pub id: Uuid,
    pub name: String,
}

#[derive(Debug, Deserialize, ToSchema)]
pub struct TaskGroupInput {
    pub name: String,
}

#[derive(Debug, Deserialize, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct TaskLabel {
    pub id: Uuid,
    pub name: String,
    pub group_id: Option<Uuid>,
    pub icon: String,
}

#[derive(Debug, Deserialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct TaskLabelInput {
    pub name: String,
    pub group_id: Option<Uuid>,
    pub icon: Option<String>,
}

#[derive(Debug, Deserialize, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct TaskLabelCatalog {
    pub type_group_id: Uuid,
    pub groups: Vec<TaskLabelGroup>,
    pub labels: Vec<TaskLabel>,
}

#[derive(Debug, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct TaskAssignment {
    pub task_id: Uuid,
    pub module_id: Option<Uuid>,
    pub label_ids: Vec<Uuid>,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct TaskOrganization {
    pub modules: Vec<TaskModule>,
    pub assignments: Vec<TaskAssignment>,
}

#[derive(Debug, Deserialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct SetTaskModule {
    pub revision: Option<i64>,
    pub module_id: Option<Uuid>,
}

#[derive(Debug, Deserialize, ToSchema)]
pub struct SetTaskLabel {
    pub revision: Option<i64>,
    pub selected: bool,
}

/// The order of a project's Modules: every one of them, once.
#[derive(Debug, Deserialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct TaskModuleOrder {
    pub module_ids: Vec<Uuid>,
}
