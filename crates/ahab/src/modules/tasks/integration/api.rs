use serde::{Deserialize, Serialize};
use utoipa::ToSchema;
use uuid::Uuid;
#[derive(Deserialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct TaskIssueImport {
    /// github (JSON), gitlab (CSV), or jira (CSV).
    pub provider: String,
    pub content: String,
    /// Base URL of Jira, including its context path, for exports without issue URLs.
    pub site: Option<String>,
}
#[derive(Serialize, ToSchema)]
pub struct TaskImportResult {
    pub created: usize,
    pub skipped: usize,
}
#[derive(Deserialize, ToSchema)]
pub struct TaskExternalLinkInput {
    /// branch, pullRequest or url (an issue or item by its address).
    pub kind: String,
    pub target: String,
    /// Project-relative checkout path; empty for the project root.
    pub repository: Option<String>,
}
#[derive(Serialize, Deserialize, ToSchema)]
pub struct TaskExternalLink {
    pub id: Uuid,
    pub kind: String,
    pub target: String,
    pub repository: Option<String>,
}
#[derive(Serialize, ToSchema)]
pub struct TaskIssueSource {
    pub provider: String,
    pub url: String,
}
#[derive(Serialize, ToSchema)]
pub struct TaskReferences {
    pub links: Vec<TaskExternalLink>,
    pub source: Option<TaskIssueSource>,
}
