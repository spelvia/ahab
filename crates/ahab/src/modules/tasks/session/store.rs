use async_trait::async_trait;
use serde::{Deserialize, Serialize};
use serde_json::json;
use uuid::Uuid;

use super::api::TaskSessionLink;
use crate::modules::sessions::TaskPurpose;
use crate::modules::tasks::{Actor, Task};
use crate::shared::database::{Db, RowExt, json_text, unknown_format};
use crate::shared::error::{RepoError, ServiceError};
use crate::shared::time::from_unix_micros;

#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
pub struct SessionChange {
    pub session: Uuid,
    pub linked: bool,
}

#[derive(Clone, Copy)]
pub enum LinkAction {
    Set(SessionChange),
    ConfirmStart(Uuid),
    Undo,
}

#[async_trait]
pub trait LinkRepository: Send + Sync {
    async fn list(&self, project: Uuid) -> Result<Vec<TaskSessionLink>, RepoError>;
    async fn prepare_start(
        &self,
        task: Uuid,
        session: Uuid,
        purpose: TaskPurpose,
        now: i64,
    ) -> Result<(), ServiceError>;
    /// None restores the link state saved in the latest session-link event.
    async fn change(
        &self,
        task: &Task,
        revision: i64,
        change: LinkAction,
        actor: Actor,
        now: i64,
    ) -> Result<bool, ServiceError>;
}

fn storage(err: sqlx::Error) -> ServiceError {
    RepoError::from(err).into()
}

pub struct DbLinks(pub Db);

#[async_trait]
impl LinkRepository for DbLinks {
    async fn list(&self, project: Uuid) -> Result<Vec<TaskSessionLink>, RepoError> {
        sqlx::query(
            "SELECT l.task_id, l.session_id, r.task_id AS refining, d.linked_at, \
             d.origin FROM task_sessions l \
             JOIN tasks t ON t.id = l.task_id \
             LEFT JOIN task_sessions_refining r \
             ON r.task_id = l.task_id AND r.session_id = l.session_id \
             LEFT JOIN task_sessions_linked d \
             ON d.task_id = l.task_id AND d.session_id = l.session_id WHERE t.project_id = $1 AND t.deleted_at IS NULL \
             ORDER BY l.task_id, l.session_id",
        )
        .bind(project.to_string())
        .fetch_all(&self.0)
        .await?
        .iter()
        .map(|row| {
            Ok(TaskSessionLink {
                task_id: row.uuid("task_id")?,
                session_id: row.uuid("session_id")?,
                purpose: if row.value::<Option<String>>("refining")?.is_some() {
                    TaskPurpose::Refine
                } else {
                    TaskPurpose::Work
                }
                .into(),
                origin: row
                    .value::<Option<i32>>("origin")?
                    .and_then(|origin| (origin != 0).then_some(true)),
                linked_at: row
                    .value::<Option<i64>>("linked_at")?
                    .and_then(from_unix_micros),
            })
        })
        .collect()
    }
    async fn prepare_start(
        &self,
        task: Uuid,
        session: Uuid,
        purpose: TaskPurpose,
        now: i64,
    ) -> Result<(), ServiceError> {
        let mut tx = self.0.begin().await.map_err(storage)?;
        let result = sqlx::query(
            "INSERT INTO task_sessions (task_id,session_id,start_pending) \
             SELECT t.id,s.id,1 FROM tasks t JOIN sessions s ON s.project_id=t.project_id \
             WHERE t.id=$1 AND s.id=$2 AND t.deleted_at IS NULL",
        )
        .bind(task.to_string())
        .bind(session.to_string())
        .execute(&mut *tx)
        .await
        .map_err(storage)?;
        if result.rows_affected() != 0 {
            sqlx::query(
                "INSERT INTO task_sessions_linked (task_id,session_id,linked_at,origin) \
                 VALUES ($1,$2,$3,1)",
            )
            .bind(task.to_string())
            .bind(session.to_string())
            .bind(now)
            .execute(&mut *tx)
            .await
            .map_err(storage)?;
        }
        if result.rows_affected() != 0 && purpose == TaskPurpose::Refine {
            sqlx::query("INSERT INTO task_sessions_refining (task_id,session_id) VALUES ($1,$2)")
                .bind(task.to_string())
                .bind(session.to_string())
                .execute(&mut *tx)
                .await
                .map_err(storage)?;
        }
        tx.commit().await.map_err(storage)?;
        if result.rows_affected() == 0 {
            return Err(ServiceError::NotFound {
                code: "task_not_found",
                message: "This task is no longer available.".into(),
            });
        }
        Ok(())
    }
    async fn change(
        &self,
        task: &Task,
        revision: i64,
        change: LinkAction,
        actor: Actor,
        now: i64,
    ) -> Result<bool, ServiceError> {
        let id = task.id.to_string();
        let mut tx = self.0.begin().await.map_err(storage)?;
        let row = sqlx::query(
            "UPDATE tasks SET id=id WHERE id=$1 AND deleted_at IS NULL RETURNING revision",
        )
        .bind(&id)
        .fetch_optional(&mut *tx)
        .await
        .map_err(storage)?
        .ok_or_else(|| ServiceError::NotFound {
            code: "task_not_found",
            message: "There is no such task.".into(),
        })?;
        let current: i64 = row.value("revision")?;
        let undo = matches!(change, LinkAction::Undo);
        if undo && current != revision {
            return Err(ServiceError::Conflict {
                code: "task_revision_conflict",
                message: "This task changed. Refresh and try again.".into(),
            });
        }
        let revision = current;
        let target = match change {
            LinkAction::Set(change) => change,
            LinkAction::ConfirmStart(session) => SessionChange {
                session,
                linked: true,
            },
            LinkAction::Undo => {
                let row = sqlx::query(
                    "SELECT data,data_format FROM task_events WHERE task_id=$1 AND seq=$2",
                )
                .bind(&id)
                .bind(revision)
                .fetch_one(&mut *tx)
                .await
                .map_err(storage)?;
                let format = row.format("data")?;
                if format != 1 {
                    return Err(unknown_format("data", format).into());
                }
                let event: serde_json::Value = row.json("data")?;
                let Some(prior) = event.get("sessionBefore") else {
                    return Ok(false);
                };
                serde_json::from_value(prior.clone())
                    .map_err(|error| RepoError::InvalidData(error.to_string()))?
            }
        };
        let session = target.session.to_string();
        let changed =
            if matches!(change, LinkAction::ConfirmStart(_)) {
                sqlx::query(
            "UPDATE task_sessions SET start_pending=0 WHERE task_id=$1 AND session_id=$2 AND \
             start_pending=1",
        )
                .bind(&id)
            .bind(&session)
            .execute(&mut *tx).await.map_err(storage)?
            } else if target.linked {
                // Validate at write time, including on Undo after a session is deleted.
                let found = sqlx::query("SELECT id FROM sessions WHERE id=$1 AND project_id=$2")
                    .bind(&session)
                    .bind(task.project_id.to_string())
                    .fetch_optional(&mut *tx)
                    .await
                    .map_err(storage)?;
                if found.is_none() {
                    return Err(ServiceError::NotFound {
                        code: "session_not_found",
                        message: "This session is no longer in the project.".into(),
                    });
                }
                let inserted = sqlx::query(
                    "INSERT INTO task_sessions (task_id,session_id) \
             VALUES ($1,$2) ON CONFLICT(task_id,session_id) DO NOTHING",
                )
                .bind(&id)
                .bind(&session)
                .execute(&mut *tx)
                .await
                .map_err(storage)?;
                if inserted.rows_affected() != 0 {
                    sqlx::query(
                        "INSERT INTO task_sessions_linked (task_id,session_id,linked_at) \
                         VALUES ($1,$2,$3)",
                    )
                    .bind(&id)
                    .bind(&session)
                    .bind(now)
                    .execute(&mut *tx)
                    .await
                    .map_err(storage)?;
                }
                inserted
            } else {
                sqlx::query("DELETE FROM task_sessions WHERE task_id=$1 AND session_id=$2")
                    .bind(&id)
                    .bind(&session)
                    .execute(&mut *tx)
                    .await
                    .map_err(storage)?
            };
        if changed.rows_affected() == 0 {
            return Ok(true);
        }
        let data = json_text(
            &json!({"fields":["sessions"],"sessionBefore":SessionChange{session:target.session,linked:!target.linked}}),
        )?;
        let kind = if undo {
            "undone"
        } else if target.linked {
            "linked"
        } else {
            "unlinked"
        };
        sqlx::query("UPDATE tasks SET revision=$1,updated_at=$2 WHERE id=$3")
            .bind(revision + 1)
            .bind(now)
            .bind(&id)
            .execute(&mut *tx)
            .await
            .map_err(storage)?;
        sqlx::query(
            "INSERT INTO \
             task_events(task_id,seq,kind,actor_kind,actor_id,data,data_format,created_at) \
             VALUES($1,$2,$3,$4,$5,$6,1,$7)",
        )
        .bind(&id)
        .bind(revision + 1)
        .bind(kind)
        .bind(actor.kind())
        .bind(actor.id().map(|id| id.to_string()))
        .bind(data)
        .bind(now)
        .execute(&mut *tx)
        .await
        .map_err(storage)?;
        tx.commit().await.map_err(storage)?;
        Ok(true)
    }
}
