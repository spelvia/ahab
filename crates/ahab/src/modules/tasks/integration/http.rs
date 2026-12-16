use super::api::{
    ReviewContributors, TaskBranches, TaskCommits, TaskCommitsInput, TaskExternalLinkInput,
    TaskImportResult, TaskIssueImport, TaskReferences, TaskReviews,
};
use crate::modules::tasks::task::http::actor;
use crate::server::{
    error::{ApiError, Problem},
    extract::{Caller, JsonBody, PathParams},
    state::AppState,
};
use axum::{Json, extract::State, http::StatusCode};
use utoipa_axum::{router::OpenApiRouter, routes};
use uuid::Uuid;

#[utoipa::path(
    get,
    path = "/api/v1/tasks/{id}/references",
    tag = "tasks.integration",
    params(("id" = Uuid,Path)),
    responses(
        (status = 200, description = "Branches, code reviews and source issue", body = TaskReferences),
    )
)]
pub async fn task_references(
    State(state): State<AppState>,
    PathParams(id): PathParams<Uuid>,
) -> Result<Json<TaskReferences>, ApiError> {
    Ok(Json(state.task_references.list(id).await?))
}
#[utoipa::path(
    post,
    path = "/api/v1/tasks/{id}/references",
    tag = "tasks.integration",
    params(("id" = Uuid,Path)),
    request_body = TaskExternalLinkInput,
    responses(
        (status = 204, description = "Linked"),
        (status = 422, description = "Invalid branch or review URL", body = Problem),
        (status = 409, description = "`task_cycle_completed`: the task's cycle is completed", body = Problem, content_type = "application/problem+json"),
    )
)]
pub async fn add_task_reference(
    State(state): State<AppState>,
    caller: Caller,
    PathParams(id): PathParams<Uuid>,
    JsonBody(body): JsonBody<TaskExternalLinkInput>,
) -> Result<StatusCode, ApiError> {
    state.task_references.add(id, body, actor(&caller)).await?;
    Ok(StatusCode::NO_CONTENT)
}
#[utoipa::path(
    delete,
    path = "/api/v1/tasks/{id}/references/{link}",
    tag = "tasks.integration",
    params(("id" = Uuid,Path),("link" = Uuid,Path)),
    responses(
        (status = 204, description = "Unlinked"),
        (status = 409, description = "`task_cycle_completed`: the task's cycle is completed", body = Problem, content_type = "application/problem+json"),
    )
)]
pub async fn remove_task_reference(
    State(state): State<AppState>,
    caller: Caller,
    PathParams((id, link)): PathParams<(Uuid, Uuid)>,
) -> Result<StatusCode, ApiError> {
    state
        .task_references
        .remove(id, link, actor(&caller))
        .await?;
    Ok(StatusCode::NO_CONTENT)
}
#[utoipa::path(
    post,
    path = "/api/v1/projects/{project}/issue-imports",
    tag = "tasks.integration",
    params(("project" = String,Path)),
    request_body = TaskIssueImport,
    responses(
        (status = 200, description = "Issue import counts", body = TaskImportResult),
        (status = 422, description = "Invalid export", body = Problem),
    )
)]
pub async fn import_task_issues(
    State(state): State<AppState>,
    caller: Caller,
    PathParams(project): PathParams<String>,
    JsonBody(body): JsonBody<TaskIssueImport>,
) -> Result<Json<TaskImportResult>, ApiError> {
    let project = state.projects.find(&project).await?;
    Ok(Json(
        state
            .task_references
            .import(project.id, body, actor(&caller))
            .await?,
    ))
}
#[utoipa::path(
    get,
    path = "/api/v1/tasks/{id}/branches",
    tag = "tasks.integration",
    params(("id" = Uuid,Path)),
    responses(
        (status = 200, description = "The branches linked to the task and the tasks under it", body = TaskBranches),
    )
)]
pub async fn task_branches(
    State(state): State<AppState>,
    PathParams(id): PathParams<Uuid>,
) -> Result<Json<TaskBranches>, ApiError> {
    Ok(Json(state.task_references.branches(id).await?))
}
#[utoipa::path(
    get,
    path = "/api/v1/tasks/{id}/commits",
    tag = "tasks.integration",
    params(("id" = Uuid,Path)),
    responses(
        (status = 200, description = "The commits linked to the task and the tasks under it", body = TaskCommits),
    )
)]
pub async fn task_commits(
    State(state): State<AppState>,
    PathParams(id): PathParams<Uuid>,
) -> Result<Json<TaskCommits>, ApiError> {
    Ok(Json(state.task_references.commits(id).await?))
}
#[utoipa::path(
    post,
    path = "/api/v1/tasks/{id}/commits",
    tag = "tasks.integration",
    params(("id" = Uuid,Path)),
    request_body = TaskCommitsInput,
    responses(
        (status = 204, description = "Linked (those already linked keep their place)"),
        (status = 422, description = "Invalid commit hash or checkout", body = Problem),
        (status = 409, description = "`task_cycle_completed`: the task's cycle is completed", body = Problem, content_type = "application/problem+json"),
    )
)]
pub async fn link_task_commits(
    State(state): State<AppState>,
    caller: Caller,
    PathParams(id): PathParams<Uuid>,
    JsonBody(body): JsonBody<TaskCommitsInput>,
) -> Result<StatusCode, ApiError> {
    state
        .task_references
        .link_commits(id, body, actor(&caller))
        .await?;
    Ok(StatusCode::NO_CONTENT)
}
#[utoipa::path(
    delete,
    path = "/api/v1/tasks/{id}/commits/{sha}",
    tag = "tasks.integration",
    params(("id" = Uuid,Path),("sha" = String,Path)),
    responses(
        (status = 204, description = "Unlinked"),
        (status = 422, description = "Invalid commit hash", body = Problem),
        (status = 409, description = "`task_cycle_completed`: the task's cycle is completed", body = Problem, content_type = "application/problem+json"),
    )
)]
pub async fn unlink_task_commit(
    State(state): State<AppState>,
    PathParams((id, sha)): PathParams<(Uuid, String)>,
) -> Result<StatusCode, ApiError> {
    state.task_references.unlink_commit(id, &sha).await?;
    Ok(StatusCode::NO_CONTENT)
}
#[utoipa::path(
    get,
    path = "/api/v1/tasks/{id}/reviews",
    tag = "tasks.integration",
    params(("id" = Uuid,Path)),
    responses(
        (status = 200, description = "The reviews linked to the task and the tasks under it", body = TaskReviews),
    )
)]
pub async fn task_reviews(
    State(state): State<AppState>,
    PathParams(id): PathParams<Uuid>,
) -> Result<Json<TaskReviews>, ApiError> {
    Ok(Json(state.task_references.reviews(id).await?))
}
#[utoipa::path(
    put,
    path = "/api/v1/tasks/{id}/reviews/{review}",
    tag = "tasks.integration",
    params(("id" = Uuid,Path),("review" = Uuid,Path)),
    responses(
        (status = 204, description = "Linked"),
        (status = 409, description = "`review_in_another_project` or `task_cycle_completed`", body = Problem, content_type = "application/problem+json"),
    )
)]
pub async fn link_task_review(
    State(state): State<AppState>,
    PathParams((id, review)): PathParams<(Uuid, Uuid)>,
) -> Result<StatusCode, ApiError> {
    state.task_references.link_review(id, review).await?;
    Ok(StatusCode::NO_CONTENT)
}
#[utoipa::path(
    delete,
    path = "/api/v1/tasks/{id}/reviews/{review}",
    tag = "tasks.integration",
    params(("id" = Uuid,Path),("review" = Uuid,Path)),
    responses((status = 204, description = "Unlinked; the review is kept"))
)]
pub async fn unlink_task_review(
    State(state): State<AppState>,
    PathParams((id, review)): PathParams<(Uuid, Uuid)>,
) -> Result<StatusCode, ApiError> {
    state.task_references.unlink_review(id, review).await?;
    Ok(StatusCode::NO_CONTENT)
}
#[utoipa::path(
    get,
    path = "/api/v1/reviews/{id}/contributors",
    tag = "tasks.integration",
    params(("id" = Uuid,Path)),
    responses(
        (status = 200, description = "The agent sessions behind the review's changes: those that worked on the tasks it is linked to, with the branches and commits they linked", body = ReviewContributors),
        (status = 404, description = "`review_not_found`", body = Problem, content_type = "application/problem+json"),
    )
)]
pub async fn review_contributors(
    State(state): State<AppState>,
    PathParams(id): PathParams<Uuid>,
) -> Result<Json<ReviewContributors>, ApiError> {
    Ok(Json(state.task_references.review_contributors(id).await?))
}
pub fn routes() -> OpenApiRouter<AppState> {
    OpenApiRouter::new()
        .routes(routes!(task_references, add_task_reference))
        .routes(routes!(remove_task_reference))
        .routes(routes!(task_branches))
        .routes(routes!(task_commits, link_task_commits))
        .routes(routes!(unlink_task_commit))
        .routes(routes!(task_reviews))
        .routes(routes!(link_task_review, unlink_task_review))
        .routes(routes!(import_task_issues))
        .routes(routes!(review_contributors))
}
