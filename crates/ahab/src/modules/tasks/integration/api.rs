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
/// A branch linked to a task or a task under it: on a checkout of the
/// project (its own folder, or a worktree or repository inside it).
#[derive(Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct TaskBranch {
    /// The link's ID (unlink it with `DELETE /tasks/{task}/references/{id}`).
    pub id: Uuid,
    pub task_id: Uuid,
    pub branch: String,
    /// The checkout's path within the project; absent for the project's own.
    pub repository: Option<String>,
}
#[derive(Serialize, ToSchema)]
pub struct TaskBranches {
    /// The task's own first, then each task under it, in the tree's order.
    pub items: Vec<TaskBranch>,
}
#[derive(Deserialize, ToSchema)]
pub struct TaskCommitInput {
    /// The full commit hash (40 or 64 hexadecimal characters).
    pub sha: String,
    /// The commit's first line.
    pub summary: String,
}
#[derive(Deserialize, ToSchema)]
pub struct TaskCommitsInput {
    /// The checkout's path within the project; empty or absent for the project's own.
    pub repository: Option<String>,
    /// Oldest first; one already linked keeps its place.
    pub commits: Vec<TaskCommitInput>,
}
/// A commit linked to a task or a task under it.
#[derive(Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct TaskCommit {
    pub task_id: Uuid,
    pub sha: String,
    pub summary: String,
    pub repository: Option<String>,
    pub linked_by: crate::modules::tasks::task::api::ActorDto,
    #[serde(with = "crate::shared::time::rfc3339")]
    pub linked_at: time::OffsetDateTime,
}
#[derive(Serialize, ToSchema)]
pub struct TaskCommits {
    /// The task's own first, then each task under it, in the tree's order;
    /// each task's in the order they were linked.
    pub items: Vec<TaskCommit>,
}
