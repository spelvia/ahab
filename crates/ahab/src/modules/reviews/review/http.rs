use super::api::{
    ReviewCommentDto, ReviewCommentInput, ReviewCommentList, ReviewCommentPatch, ReviewDto,
    ReviewEventList, ReviewInput, ReviewList, ReviewPatch, ReviewReplyDto, ReviewReplyInput,
};
use super::model::Actor;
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
    path = "/api/v1/projects/{project}/reviews",
    tag = "reviews.review",
    params(("project" = String, Path)),
    responses((status = 200, description = "The project's reviews, the latest changed first", body = ReviewList))
)]
pub async fn list_reviews(
    State(state): State<AppState>,
    PathParams(project): PathParams<String>,
) -> Result<Json<ReviewList>, ApiError> {
    let project = state.projects.find(&project).await?;
    let items = state.reviews.list(project.id).await?;
    Ok(Json(ReviewList {
        items: items.into_iter().map(Into::into).collect(),
    }))
}

#[utoipa::path(
    post,
    path = "/api/v1/projects/{project}/reviews",
    tag = "reviews.review",
    params(("project" = String, Path)),
    request_body = ReviewInput,
    responses(
        (status = 200, description = "The comparison's review: kept from before, or started", body = ReviewDto),
        (status = 422, description = "Invalid comparison", body = Problem),
    )
)]
pub async fn start_review(
    State(state): State<AppState>,
    caller: Caller,
    PathParams(project): PathParams<String>,
    JsonBody(body): JsonBody<ReviewInput>,
) -> Result<Json<ReviewDto>, ApiError> {
    let project = state.projects.find(&project).await?;
    Ok(Json(
        state
            .reviews
            .start(project.id, body, Actor::of(caller.task_session()))
            .await?
            .into(),
    ))
}

#[utoipa::path(
    get,
    path = "/api/v1/reviews/{id}",
    tag = "reviews.review",
    params(("id" = Uuid, Path)),
    responses(
        (status = 200, description = "The review", body = ReviewDto),
        (status = 404, description = "`review_not_found`", body = Problem),
    )
)]
pub async fn get_review(
    State(state): State<AppState>,
    PathParams(id): PathParams<Uuid>,
) -> Result<Json<ReviewDto>, ApiError> {
    Ok(Json(state.reviews.get(id).await?.into()))
}

#[utoipa::path(
    patch,
    path = "/api/v1/reviews/{id}",
    tag = "reviews.review",
    params(("id" = Uuid, Path)),
    request_body = ReviewPatch,
    responses(
        (status = 200, description = "Changed: its name, summary, chat, base or head", body = ReviewDto),
        (status = 404, description = "`review_not_found`, `chat_not_found`", body = Problem),
        (status = 409, description = "`review_exists`: another review compares that base already", body = Problem),
        (status = 422, description = "`validation_failed`", body = Problem),
    )
)]
pub async fn patch_review(
    State(state): State<AppState>,
    caller: Caller,
    PathParams(id): PathParams<Uuid>,
    JsonBody(body): JsonBody<ReviewPatch>,
) -> Result<Json<ReviewDto>, ApiError> {
    let actor = Actor::of(caller.task_session());
    Ok(Json(state.reviews.change(id, body, actor).await?.into()))
}

#[utoipa::path(
    post,
    path = "/api/v1/reviews/{id}/parts",
    tag = "reviews.review",
    params(("id" = Uuid, Path)),
    request_body = ReviewInput,
    responses(
        (status = 200, description = "The review, with the comparison of another repository as its last part (kept from before, or started)", body = ReviewDto),
        (status = 404, description = "`review_not_found`", body = Problem),
        (status = 422, description = "`validation_failed`: the repository is in it already, or it is a part itself", body = Problem),
    )
)]
pub async fn add_review_part(
    State(state): State<AppState>,
    caller: Caller,
    PathParams(id): PathParams<Uuid>,
    JsonBody(body): JsonBody<ReviewInput>,
) -> Result<Json<ReviewDto>, ApiError> {
    let actor = Actor::of(caller.task_session());
    Ok(Json(state.reviews.add_part(id, body, actor).await?.into()))
}

/// Archives a review: listed apart until brought back, by hand or by new
/// activity on it. A review across several repositories goes with its parts.
#[utoipa::path(
    post,
    path = "/api/v1/reviews/{id}/archive",
    tag = "reviews.review",
    params(("id" = Uuid, Path)),
    responses(
        (status = 200, description = "The review", body = ReviewDto),
        (status = 404, description = "`review_not_found`", body = Problem, content_type = "application/problem+json"),
    )
)]
pub async fn archive_review(
    State(state): State<AppState>,
    caller: Caller,
    PathParams(id): PathParams<Uuid>,
) -> Result<Json<ReviewDto>, ApiError> {
    let actor = Actor::of(caller.task_session());
    Ok(Json(state.reviews.archive(id, actor).await?.into()))
}

/// Brings an archived review back to the list, with its parts.
#[utoipa::path(
    post,
    path = "/api/v1/reviews/{id}/unarchive",
    tag = "reviews.review",
    params(("id" = Uuid, Path)),
    responses(
        (status = 200, description = "The review", body = ReviewDto),
        (status = 404, description = "`review_not_found`", body = Problem, content_type = "application/problem+json"),
    )
)]
pub async fn unarchive_review(
    State(state): State<AppState>,
    caller: Caller,
    PathParams(id): PathParams<Uuid>,
) -> Result<Json<ReviewDto>, ApiError> {
    let actor = Actor::of(caller.task_session());
    Ok(Json(state.reviews.unarchive(id, actor).await?.into()))
}

#[utoipa::path(
    delete,
    path = "/api/v1/reviews/{id}",
    tag = "reviews.review",
    params(("id" = Uuid, Path)),
    responses(
        (status = 204, description = "Deleted, with its comments (and its parts, for a review across several repositories); a part is taken out of its review"),
        (status = 403, description = "`review_has_comments`: an agent may not delete a whole review holding the person's comments", body = Problem),
    )
)]
pub async fn delete_review(
    State(state): State<AppState>,
    caller: Caller,
    PathParams(id): PathParams<Uuid>,
) -> Result<StatusCode, ApiError> {
    state
        .reviews
        .delete(id, Actor::of(caller.task_session()))
        .await?;
    Ok(StatusCode::NO_CONTENT)
}

/// Takes a review's own repository out of it, with that repository's
/// comments: its first other repository takes its place, and the review keeps
/// its name, summary, chat, activity and other repositories.
#[utoipa::path(
    delete,
    path = "/api/v1/reviews/{id}/repository",
    tag = "reviews.review",
    params(("id" = Uuid, Path)),
    responses(
        (status = 200, description = "The review, now of its first other repository", body = ReviewDto),
        (status = 403, description = "`review_has_comments`: an agent may not drop the person's comments", body = Problem, content_type = "application/problem+json"),
        (status = 404, description = "`review_not_found`", body = Problem, content_type = "application/problem+json"),
        (status = 422, description = "`validation_failed`: the review has no other repository, or is a part itself", body = Problem, content_type = "application/problem+json"),
    )
)]
pub async fn take_out_review_repository(
    State(state): State<AppState>,
    caller: Caller,
    PathParams(id): PathParams<Uuid>,
) -> Result<Json<ReviewDto>, ApiError> {
    let actor = Actor::of(caller.task_session());
    Ok(Json(state.reviews.take_out_own(id, actor).await?.into()))
}

/// What happened to a review besides its comments and replies (and to its
/// parts), for its activity.
#[utoipa::path(
    get,
    path = "/api/v1/reviews/{id}/events",
    tag = "reviews.review",
    params(("id" = Uuid, Path)),
    responses(
        (status = 200, description = "In the order they happened", body = ReviewEventList),
        (status = 404, description = "`review_not_found`", body = Problem),
    )
)]
pub async fn review_events(
    State(state): State<AppState>,
    PathParams(id): PathParams<Uuid>,
) -> Result<Json<ReviewEventList>, ApiError> {
    let items = state.reviews.events(id).await?;
    Ok(Json(ReviewEventList {
        items: items.into_iter().map(Into::into).collect(),
    }))
}

#[utoipa::path(
    get,
    path = "/api/v1/reviews/{id}/comments",
    tag = "reviews.review",
    params(("id" = Uuid, Path)),
    responses((status = 200, description = "The review's comments, in the order written", body = ReviewCommentList))
)]
pub async fn review_comments(
    State(state): State<AppState>,
    PathParams(id): PathParams<Uuid>,
) -> Result<Json<ReviewCommentList>, ApiError> {
    let items = state.reviews.comments(id).await?;
    Ok(Json(ReviewCommentList {
        items: items.into_iter().map(Into::into).collect(),
    }))
}

#[utoipa::path(
    post,
    path = "/api/v1/reviews/{id}/comments",
    tag = "reviews.review",
    params(("id" = Uuid, Path)),
    request_body = ReviewCommentInput,
    responses(
        (status = 201, description = "Written", body = ReviewCommentDto),
        (status = 422, description = "Invalid comment", body = Problem),
    )
)]
pub async fn add_review_comment(
    State(state): State<AppState>,
    caller: Caller,
    PathParams(id): PathParams<Uuid>,
    JsonBody(body): JsonBody<ReviewCommentInput>,
) -> Result<(StatusCode, Json<ReviewCommentDto>), ApiError> {
    let comment = state
        .reviews
        .add_comment(id, body, caller.task_session())
        .await?;
    Ok((StatusCode::CREATED, Json(comment.into())))
}

#[utoipa::path(
    patch,
    path = "/api/v1/review-comments/{id}",
    tag = "reviews.review",
    params(("id" = Uuid, Path)),
    request_body = ReviewCommentPatch,
    responses(
        (status = 200, description = "Changed", body = ReviewCommentDto),
        (status = 404, description = "`review_comment_not_found`", body = Problem),
    )
)]
pub async fn patch_review_comment(
    State(state): State<AppState>,
    caller: Caller,
    PathParams(id): PathParams<Uuid>,
    JsonBody(body): JsonBody<ReviewCommentPatch>,
) -> Result<Json<ReviewCommentDto>, ApiError> {
    let actor = Actor::of(caller.task_session());
    Ok(Json(
        state.reviews.change_comment(id, body, actor).await?.into(),
    ))
}

#[utoipa::path(
    delete,
    path = "/api/v1/review-comments/{id}",
    tag = "reviews.review",
    params(("id" = Uuid, Path)),
    responses((status = 204, description = "Deleted"))
)]
pub async fn delete_review_comment(
    State(state): State<AppState>,
    PathParams(id): PathParams<Uuid>,
) -> Result<StatusCode, ApiError> {
    state.reviews.delete_comment(id).await?;
    Ok(StatusCode::NO_CONTENT)
}

/// Replies to a comment: an agent's reply (from its session's credential)
/// is marked as the agent's.
#[utoipa::path(
    post,
    path = "/api/v1/review-comments/{id}/replies",
    tag = "reviews.review",
    params(("id" = Uuid, Path)),
    request_body = ReviewReplyInput,
    responses(
        (status = 201, description = "The reply", body = ReviewReplyDto),
        (status = 404, description = "`review_comment_not_found`", body = Problem),
        (status = 422, description = "`validation_failed`", body = Problem),
    )
)]
pub async fn add_review_reply(
    State(state): State<AppState>,
    caller: Caller,
    PathParams(id): PathParams<Uuid>,
    JsonBody(body): JsonBody<ReviewReplyInput>,
) -> Result<(StatusCode, Json<ReviewReplyDto>), ApiError> {
    let reply = state
        .reviews
        .reply(id, &body.body, caller.task_session())
        .await?;
    Ok((StatusCode::CREATED, Json(reply.into())))
}

#[utoipa::path(
    delete,
    path = "/api/v1/review-replies/{id}",
    tag = "reviews.review",
    params(("id" = Uuid, Path)),
    responses(
        (status = 204, description = "Deleted"),
        (status = 404, description = "`review_reply_not_found`", body = Problem),
    )
)]
pub async fn delete_review_reply(
    State(state): State<AppState>,
    PathParams(id): PathParams<Uuid>,
) -> Result<StatusCode, ApiError> {
    state.reviews.delete_reply(id).await?;
    Ok(StatusCode::NO_CONTENT)
}

pub fn routes() -> OpenApiRouter<AppState> {
    OpenApiRouter::new()
        .routes(routes!(list_reviews, start_review))
        .routes(routes!(get_review, patch_review, delete_review))
        .routes(routes!(add_review_part))
        .routes(routes!(take_out_review_repository))
        .routes(routes!(archive_review))
        .routes(routes!(unarchive_review))
        .routes(routes!(review_events))
        .routes(routes!(review_comments, add_review_comment))
        .routes(routes!(patch_review_comment, delete_review_comment))
        .routes(routes!(add_review_reply))
        .routes(routes!(delete_review_reply))
}
