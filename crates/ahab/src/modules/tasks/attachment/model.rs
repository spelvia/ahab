//! Attachment rules: sizes, where a file is kept, and how a description
//! shows it.

use time::OffsetDateTime;
use uuid::Uuid;

use crate::modules::tasks::task::model::Actor;

/// The largest attachment, in bytes.
pub const MAX_BYTES: usize = 25 * 1024 * 1024;

/// A file attached to a task.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Attachment {
    pub id: Uuid,
    pub task_id: Uuid,
    pub name: String,
    pub content_type: String,
    /// In bytes.
    pub size: i64,
    /// Where its bytes are, relative to the task attachments folder.
    pub path: String,
    pub added_by: Actor,
    pub created_at: OffsetDateTime,
}

/// Where an attachment's bytes go, relative to the task attachments
/// folder: one folder per task, the file named by its ID (never by the
/// name it came with).
pub fn storage_path(task: Uuid, id: Uuid) -> String {
    format!("{task}/{id}")
}

/// A stored path is the task's and the attachment's IDs, nothing else.
pub fn is_storage_path(path: &str) -> bool {
    matches!(
        path.split_once('/'),
        Some((task, id)) if task.parse::<Uuid>().is_ok() && id.parse::<Uuid>().is_ok()
    )
}

/// A name as a URL path segment: unreserved characters kept, the rest
/// percent-encoded.
fn segment(name: &str) -> String {
    let mut encoded = String::with_capacity(name.len());
    for byte in name.bytes() {
        if byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'.' | b'_' | b'~') {
            encoded.push(char::from(byte));
        } else {
            encoded.push_str(&format!("%{byte:02X}"));
        }
    }
    encoded
}

/// Its address on the server, as a description links it.
pub fn url(attachment: &Attachment) -> String {
    format!(
        "/api/v1/tasks/{}/attachments/{}/{}",
        attachment.task_id,
        attachment.id,
        segment(&attachment.name)
    )
}

/// Whether it shows as an image.
pub fn is_image(attachment: &Attachment) -> bool {
    attachment.content_type.starts_with("image/")
}

/// The markdown that shows it in a description: an image, or a link to the
/// file.
pub fn markdown(attachment: &Attachment) -> String {
    let label: String = attachment
        .name
        .chars()
        .map(|c| if matches!(c, '[' | ']') { '_' } else { c })
        .collect();
    if is_image(attachment) {
        format!("![{label}]({})", url(attachment))
    } else {
        format!("[{label}]({})", url(attachment))
    }
}

/// Whether a browser may show it in place (images, PDFs, text); other
/// files are downloaded.
pub fn shows_inline(content_type: &str) -> bool {
    content_type.starts_with("image/")
        || content_type == "application/pdf"
        || content_type.starts_with("text/plain")
}

#[cfg(test)]
mod tests {
    use super::*;
    use time::macros::datetime;

    fn attachment(name: &str, content_type: &str) -> Attachment {
        Attachment {
            id: Uuid::nil(),
            task_id: Uuid::max(),
            name: name.into(),
            content_type: content_type.into(),
            size: 1,
            path: String::new(),
            added_by: Actor::Person(None),
            created_at: datetime!(2026-12-10 9:00 UTC),
        }
    }

    #[test]
    fn descriptions_show_images_and_link_other_files() {
        assert_eq!(
            markdown(&attachment("my shot.png", "image/png")),
            "![my shot.png](/api/v1/tasks/ffffffff-ffff-ffff-ffff-ffffffffffff/attachments/00000000-0000-0000-0000-000000000000/my%20shot.png)"
        );
        assert!(
            markdown(&attachment("[spec].pdf", "application/pdf")).starts_with("[_spec_.pdf](")
        );
    }

    #[test]
    fn stored_paths_are_ids_only() {
        let path = storage_path(Uuid::max(), Uuid::nil());
        assert!(is_storage_path(&path));
        assert!(!is_storage_path("../etc/passwd"));
        assert!(!is_storage_path(&format!("{}/../x", Uuid::nil())));
    }

    #[test]
    fn only_safe_types_show_in_place() {
        assert!(shows_inline("image/png"));
        assert!(shows_inline("text/plain; charset=utf-8"));
        assert!(!shows_inline("application/octet-stream"));
    }
}
