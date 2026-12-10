//! Attaching files to tasks: the bytes on the server's disk, a row in the
//! database pointing at them.

use std::path::PathBuf;
use std::sync::{Arc, OnceLock};

use uuid::Uuid;

use crate::modules::sessions::{attachment_content_type, safe_attachment_name};
use crate::modules::tasks::attachment::model::{self, Attachment, MAX_BYTES};
use crate::modules::tasks::attachment::store::AttachmentRepository;
use crate::modules::tasks::task::model::Actor;
use crate::modules::tasks::task::service::TaskService;
use crate::shared::error::{FieldError, ServiceError};
use crate::shared::time::Clock;

fn not_found() -> ServiceError {
    ServiceError::NotFound {
        code: "task_attachment_not_found",
        message: "There is no such attachment on this task.".into(),
    }
}

fn unavailable() -> ServiceError {
    ServiceError::Internal("the task attachments folder is not configured".into())
}

pub struct TaskAttachmentService {
    repo: Arc<dyn AttachmentRepository>,
    tasks: Arc<TaskService>,
    clock: Arc<dyn Clock>,
    folder: OnceLock<PathBuf>,
}

impl TaskAttachmentService {
    pub fn new(
        repo: Arc<dyn AttachmentRepository>,
        tasks: Arc<TaskService>,
        clock: Arc<dyn Clock>,
    ) -> Self {
        Self {
            repo,
            tasks,
            clock,
            folder: OnceLock::new(),
        }
    }

    /// Where attachments are kept: a folder in the server's data folder.
    pub fn configure(&self, folder: PathBuf) {
        let _ = self.folder.set(folder);
    }

    fn file(&self, attachment: &Attachment) -> Result<PathBuf, ServiceError> {
        if !model::is_storage_path(&attachment.path) {
            return Err(ServiceError::Internal(format!(
                "attachment {} has an unexpected path",
                attachment.id
            )));
        }
        Ok(self
            .folder
            .get()
            .ok_or_else(unavailable)?
            .join(&attachment.path))
    }

    /// A task's attachments, oldest first.
    pub async fn list(&self, task: Uuid) -> Result<Vec<Attachment>, ServiceError> {
        self.tasks.get(task).await?;
        Ok(self.repo.list(task).await?)
    }

    /// One of a task's attachments.
    pub async fn get(&self, task: Uuid, id: Uuid) -> Result<Attachment, ServiceError> {
        self.repo
            .get(id)
            .await?
            .filter(|attachment| attachment.task_id == task)
            .ok_or_else(not_found)
    }

    /// Keeps a file for a task.
    pub async fn add(
        &self,
        task: Uuid,
        name: &str,
        bytes: &[u8],
        actor: Actor,
    ) -> Result<Attachment, ServiceError> {
        let found = self.tasks.get(task).await?;
        self.tasks.ensure_editable(&found).await?;
        if bytes.is_empty() {
            return Err(ServiceError::Invalid(vec![FieldError::new(
                "file",
                "The file is empty.",
            )]));
        }
        if bytes.len() > MAX_BYTES {
            return Err(ServiceError::Invalid(vec![FieldError::new(
                "file",
                "Attachments are at most 25 MiB.",
            )]));
        }
        let id = Uuid::now_v7();
        let name = safe_attachment_name(name);
        let attachment = Attachment {
            id,
            task_id: task,
            content_type: attachment_content_type(&name).to_owned(),
            name,
            size: i64::try_from(bytes.len()).unwrap_or(i64::MAX),
            path: model::storage_path(task, id),
            added_by: actor,
            created_at: self.clock.now(),
        };
        let file = self.file(&attachment)?;
        if let Some(folder) = file.parent() {
            tokio::fs::create_dir_all(folder).await.map_err(|error| {
                ServiceError::Internal(format!("keeping an attachment: {error}"))
            })?;
        }
        tokio::fs::write(&file, bytes)
            .await
            .map_err(|error| ServiceError::Internal(format!("keeping an attachment: {error}")))?;
        if let Err(error) = self.repo.add(&attachment).await {
            let _ = tokio::fs::remove_file(&file).await;
            return Err(error.into());
        }
        Ok(attachment)
    }

    /// An attachment with its bytes.
    pub async fn read(&self, task: Uuid, id: Uuid) -> Result<(Attachment, Vec<u8>), ServiceError> {
        let attachment = self.get(task, id).await?;
        let bytes = match tokio::fs::read(self.file(&attachment)?).await {
            Ok(bytes) => bytes,
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Err(not_found()),
            Err(error) => {
                return Err(ServiceError::Internal(format!(
                    "reading an attachment: {error}"
                )));
            }
        };
        Ok((attachment, bytes))
    }

    /// Removes an attachment and its file. The description may still link
    /// it; the link then finds nothing.
    pub async fn delete(&self, task: Uuid, id: Uuid) -> Result<(), ServiceError> {
        let found = self.tasks.get(task).await?;
        self.tasks.ensure_editable(&found).await?;
        let attachment = self.get(task, id).await?;
        let file = self.file(&attachment)?;
        self.repo.delete(id).await?;
        match tokio::fs::remove_file(&file).await {
            Ok(()) => {}
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
            Err(error) => {
                tracing::warn!(%error, attachment = %id, "could not remove a task attachment's file");
            }
        }
        Ok(())
    }
}
