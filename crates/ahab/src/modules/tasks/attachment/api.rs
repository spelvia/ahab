//! The task attachments API's types.

use serde::{Deserialize, Serialize};
use time::OffsetDateTime;
use utoipa::{IntoParams, ToSchema};
use uuid::Uuid;

use crate::modules::tasks::attachment::model::{self, Attachment};
use crate::modules::tasks::task::api::ActorDto;

/// A file attached to a task.
#[derive(Debug, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct TaskAttachment {
    pub id: Uuid,
    pub task_id: Uuid,
    #[schema(example = "screenshot.png")]
    pub name: String,
    #[schema(example = "image/png")]
    pub content_type: String,
    /// In bytes.
    pub size: i64,
    /// Where its bytes are served.
    pub url: String,
    /// What shows it in the description: an image, or a link.
    pub markdown: String,
    pub added_by: ActorDto,
    #[serde(with = "crate::shared::time::rfc3339")]
    pub created_at: OffsetDateTime,
}

impl From<Attachment> for TaskAttachment {
    fn from(attachment: Attachment) -> Self {
        Self {
            url: model::url(&attachment),
            markdown: model::markdown(&attachment),
            id: attachment.id,
            task_id: attachment.task_id,
            name: attachment.name,
            content_type: attachment.content_type,
            size: attachment.size,
            added_by: attachment.added_by.into(),
            created_at: attachment.created_at,
        }
    }
}

#[derive(Debug, Serialize, ToSchema)]
pub struct TaskAttachments {
    /// Oldest first.
    pub items: Vec<TaskAttachment>,
}

#[derive(Debug, Deserialize, IntoParams)]
#[into_params(parameter_in = Query)]
pub struct AttachmentUpload {
    /// The file's name, such as `screenshot.png`.
    pub name: String,
}
