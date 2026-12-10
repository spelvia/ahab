use async_trait::async_trait;
use uuid::Uuid;

use crate::modules::tasks::attachment::model::Attachment;
use crate::modules::tasks::task::model::Actor;
use crate::shared::{
    database::{Db, RowExt},
    error::RepoError,
    time::to_unix_micros,
};

#[async_trait]
pub trait AttachmentRepository: Send + Sync {
    async fn list(&self, task: Uuid) -> Result<Vec<Attachment>, RepoError>;
    async fn get(&self, id: Uuid) -> Result<Option<Attachment>, RepoError>;
    async fn add(&self, attachment: &Attachment) -> Result<(), RepoError>;
    async fn delete(&self, id: Uuid) -> Result<(), RepoError>;
}

pub struct DbAttachments(pub Db);

fn read(row: &sqlx::any::AnyRow) -> Result<Attachment, RepoError> {
    let kind: String = row.value("added_by_kind")?;
    Ok(Attachment {
        id: row.uuid("id")?,
        task_id: row.uuid("task_id")?,
        name: row.value("name")?,
        content_type: row.value("content_type")?,
        size: row.value("size")?,
        path: row.value("path")?,
        added_by: Actor::parse(&kind, row.opt_uuid("added_by_id")?),
        created_at: row.time("created_at")?,
    })
}

#[async_trait]
impl AttachmentRepository for DbAttachments {
    async fn list(&self, task: Uuid) -> Result<Vec<Attachment>, RepoError> {
        sqlx::query(concat!(
            "SELECT id, task_id, name, content_type, size, path, added_by_kind,
             added_by_id, created_at FROM task_attachments ",
            "WHERE task_id=$1 ORDER BY created_at, id"
        ))
        .bind(task.to_string())
        .fetch_all(&self.0)
        .await?
        .iter()
        .map(read)
        .collect()
    }

    async fn get(&self, id: Uuid) -> Result<Option<Attachment>, RepoError> {
        sqlx::query(concat!(
            "SELECT id, task_id, name, content_type, size, path, added_by_kind,
             added_by_id, created_at FROM task_attachments ",
            "WHERE id=$1"
        ))
        .bind(id.to_string())
        .fetch_optional(&self.0)
        .await?
        .as_ref()
        .map(read)
        .transpose()
    }

    async fn add(&self, attachment: &Attachment) -> Result<(), RepoError> {
        sqlx::query(
            "INSERT INTO task_attachments (id, task_id, name, content_type, size, path,
             added_by_kind, added_by_id, created_at)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)",
        )
        .bind(attachment.id.to_string())
        .bind(attachment.task_id.to_string())
        .bind(&attachment.name)
        .bind(&attachment.content_type)
        .bind(attachment.size)
        .bind(&attachment.path)
        .bind(attachment.added_by.kind())
        .bind(attachment.added_by.id().map(|id| id.to_string()))
        .bind(to_unix_micros(attachment.created_at))
        .execute(&self.0)
        .await?;
        Ok(())
    }

    async fn delete(&self, id: Uuid) -> Result<(), RepoError> {
        sqlx::query("DELETE FROM task_attachments WHERE id=$1")
            .bind(id.to_string())
            .execute(&self.0)
            .await?;
        Ok(())
    }
}
