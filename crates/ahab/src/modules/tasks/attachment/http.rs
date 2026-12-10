//! `/api/v1/tasks/{id}/attachments`: files kept with a task, shown in its
//! description.

use axum::Json;
use axum::body::Bytes;
use axum::extract::{DefaultBodyLimit, State};
use axum::http::{HeaderValue, StatusCode, header};
use axum::response::IntoResponse;
use utoipa_axum::router::OpenApiRouter;
use utoipa_axum::routes;
use uuid::Uuid;

use crate::modules::tasks::attachment::api::{AttachmentUpload, TaskAttachment, TaskAttachments};
use crate::modules::tasks::attachment::model::{self, MAX_BYTES};
use crate::modules::tasks::task::http::actor;
use crate::server::error::{ApiError, Problem};
use crate::server::extract::{Caller, PathParams, QueryParams};
use crate::server::state::AppState;

/// A task's attachments, oldest first.
#[utoipa::path(
    get,
    path = "/api/v1/tasks/{id}/attachments",
    tag = "tasks.attachment",
    params(("id" = Uuid, Path, description = "The task's ID")),
    responses(
        (status = 200, description = "Its attachments", body = TaskAttachments),
        (status = 404, description = "`task_not_found`", body = Problem, content_type = "application/problem+json"),
    )
)]
pub async fn task_attachments(
    State(state): State<AppState>,
    PathParams(id): PathParams<Uuid>,
) -> Result<Json<TaskAttachments>, ApiError> {
    let items = state.task_attachments.list(id).await?;
    Ok(Json(TaskAttachments {
        items: items.into_iter().map(TaskAttachment::from).collect(),
    }))
}

/// Keeps a file with a task, on the server. The body is the file's bytes (at
/// most 25 MiB); the answer has the markdown that shows it in the
/// description.
#[utoipa::path(
    post,
    path = "/api/v1/tasks/{id}/attachments",
    tag = "tasks.attachment",
    params(("id" = Uuid, Path, description = "The task's ID"), AttachmentUpload),
    request_body(content = Vec<u8>, content_type = "application/octet-stream"),
    responses(
        (status = 201, description = "Kept", body = TaskAttachment),
        (status = 404, description = "`task_not_found`", body = Problem, content_type = "application/problem+json"),
        (status = 409, description = "`task_cycle_completed`: the task's cycle is completed", body = Problem, content_type = "application/problem+json"),
        (status = 413, description = "Larger than 25 MiB"),
        (status = 422, description = "`validation_failed`", body = Problem, content_type = "application/problem+json"),
    )
)]
pub async fn add_task_attachment(
    State(state): State<AppState>,
    caller: Caller,
    PathParams(id): PathParams<Uuid>,
    QueryParams(query): QueryParams<AttachmentUpload>,
    body: Bytes,
) -> Result<(StatusCode, Json<TaskAttachment>), ApiError> {
    let attachment = state
        .task_attachments
        .add(id, &query.name, &body, actor(&caller))
        .await?;
    Ok((StatusCode::CREATED, Json(attachment.into())))
}

/// An attachment's bytes. The name in the path is for people; the ID finds it.
#[utoipa::path(
    get,
    path = "/api/v1/tasks/{id}/attachments/{attachment}/{name}",
    tag = "tasks.attachment",
    params(
        ("id" = Uuid, Path, description = "The task's ID"),
        ("attachment" = Uuid, Path, description = "The attachment's ID"),
        ("name" = String, Path, description = "Its file name"),
    ),
    responses(
        (status = 200, description = "The file", content_type = "application/octet-stream"),
        (status = 404, description = "`task_attachment_not_found`", body = Problem, content_type = "application/problem+json"),
    )
)]
pub async fn task_attachment_file(
    State(state): State<AppState>,
    PathParams((id, attachment, _name)): PathParams<(Uuid, Uuid, String)>,
) -> Result<impl IntoResponse, ApiError> {
    let (attachment, bytes) = state.task_attachments.read(id, attachment).await?;
    let disposition = if model::shows_inline(&attachment.content_type) {
        HeaderValue::from_static("inline")
    } else {
        HeaderValue::from_static("attachment")
    };
    let content_type = HeaderValue::from_str(&attachment.content_type)
        .unwrap_or(HeaderValue::from_static("application/octet-stream"));
    Ok((
        [
            (header::CONTENT_TYPE, content_type),
            // An attachment never changes; a new file is a new attachment.
            (
                header::CACHE_CONTROL,
                HeaderValue::from_static("private, max-age=31536000, immutable"),
            ),
            (
                header::X_CONTENT_TYPE_OPTIONS,
                HeaderValue::from_static("nosniff"),
            ),
            (header::CONTENT_DISPOSITION, disposition),
        ],
        bytes,
    ))
}

/// Removes an attachment and its file.
#[utoipa::path(
    delete,
    path = "/api/v1/tasks/{id}/attachments/{attachment}",
    tag = "tasks.attachment",
    params(
        ("id" = Uuid, Path, description = "The task's ID"),
        ("attachment" = Uuid, Path, description = "The attachment's ID"),
    ),
    responses(
        (status = 204, description = "Removed"),
        (status = 404, description = "`task_attachment_not_found`", body = Problem, content_type = "application/problem+json"),
        (status = 409, description = "`task_cycle_completed`: the task's cycle is completed", body = Problem, content_type = "application/problem+json"),
    )
)]
pub async fn delete_task_attachment(
    State(state): State<AppState>,
    PathParams((id, attachment)): PathParams<(Uuid, Uuid)>,
) -> Result<StatusCode, ApiError> {
    state.task_attachments.delete(id, attachment).await?;
    Ok(StatusCode::NO_CONTENT)
}

pub fn routes() -> OpenApiRouter<AppState> {
    OpenApiRouter::new()
        .routes(routes!(task_attachments, add_task_attachment))
        .routes(routes!(task_attachment_file))
        .routes(routes!(delete_task_attachment))
        // Room for the largest attachment.
        .layer(DefaultBodyLimit::max(MAX_BYTES + 64 * 1024))
}
