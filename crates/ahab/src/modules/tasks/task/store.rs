//! Storing tasks, numbering them per project, and what happened to each.
//! The service sees only [`TaskRepository`].

use async_trait::async_trait;
use serde_json::Value;
use sqlx::any::AnyRow;
use time::OffsetDateTime;
use uuid::Uuid;

use crate::modules::tasks::task::model::{Actor, Criterion, Priority, Task, TaskStatus};
use crate::shared::database::{Db, RowExt, assembled, json_text, unknown_format};
use crate::shared::error::RepoError;
use crate::shared::time::to_unix_micros;

/// The shape `criteria` is written in.
const CRITERIA_FORMAT: i32 = 1;
/// The shape `task_events.data` is written in.
const EVENT_FORMAT: i32 = 1;

#[async_trait]
pub trait TaskRepository: Send + Sync {
    async fn get(&self, id: Uuid) -> Result<Option<Task>, RepoError>;
    async fn by_number(&self, project: Uuid, number: i64) -> Result<Option<Task>, RepoError>;
    /// A project's tasks that are not deleted, in status and sort order.
    async fn list_for_project(&self, project: Uuid) -> Result<Vec<Task>, RepoError>;
    /// The last key in a status of a project, deleted tasks included.
    async fn last_key(
        &self,
        project: Uuid,
        status: TaskStatus,
    ) -> Result<Option<String>, RepoError>;
    async fn insert(&self, task: &mut Task, event: &NewEvent) -> Result<(), RepoError>;
}

/// Something that happened to a task, to append to its history.
#[derive(Debug, Clone)]
pub struct NewEvent {
    pub kind: &'static str,
    pub actor: Actor,
    pub data: Value,
    pub at: OffsetDateTime,
}

const COLUMNS: &str = "id, project_id, number, parent_id, title, description, criteria, \
    criteria_format, status, type_id, priority, sort_key, revision, created_by_kind, \
    created_by_id, created_at, updated_at, deleted_at";

pub struct DbTaskRepository {
    db: Db,
}

impl DbTaskRepository {
    pub fn new(db: Db) -> Self {
        Self { db }
    }
}

/// Tasks by status (the board's order), then by key compared as bytes:
/// never by the database's collation, which differs between backends.
fn in_order(tasks: &mut [Task]) {
    tasks.sort_by(|a, b| {
        let column = |task: &Task| {
            TaskStatus::ALL
                .iter()
                .position(|status| *status == task.status)
        };
        column(a)
            .cmp(&column(b))
            .then_with(|| a.sort_key.as_bytes().cmp(b.sort_key.as_bytes()))
            .then_with(|| a.number.cmp(&b.number))
    });
}

fn to_task(row: &AnyRow) -> Result<Task, RepoError> {
    let criteria: Vec<Criterion> = match row.format("criteria")? {
        CRITERIA_FORMAT => row.json("criteria")?,
        format => return Err(unknown_format("criteria", format)),
    };
    Ok(Task {
        id: row.uuid("id")?,
        project_id: row.uuid("project_id")?,
        number: row.value("number")?,
        parent_id: row.opt_uuid("parent_id")?,
        title: row.value("title")?,
        description: row.value("description")?,
        criteria,
        status: TaskStatus::parse(&row.value::<String>("status")?),
        type_id: row.value("type_id")?,
        priority: Priority::parse(&row.value::<String>("priority")?),
        sort_key: row.value("sort_key")?,
        revision: row.value("revision")?,
        created_by: Actor::parse(
            &row.value::<String>("created_by_kind")?,
            row.opt_uuid("created_by_id")?,
        ),
        created_at: row.time("created_at")?,
        updated_at: row.time("updated_at")?,
        deleted_at: row.opt_time("deleted_at")?,
    })
}

#[async_trait]
impl TaskRepository for DbTaskRepository {
    async fn get(&self, id: Uuid) -> Result<Option<Task>, RepoError> {
        sqlx::query(assembled(format!(
            "SELECT {COLUMNS} FROM tasks WHERE id = $1"
        )))
        .bind(id.to_string())
        .fetch_optional(&self.db)
        .await?
        .as_ref()
        .map(to_task)
        .transpose()
    }

    async fn by_number(&self, project: Uuid, number: i64) -> Result<Option<Task>, RepoError> {
        sqlx::query(assembled(format!(
            "SELECT {COLUMNS} FROM tasks WHERE project_id = $1 AND number = $2"
        )))
        .bind(project.to_string())
        .bind(number)
        .fetch_optional(&self.db)
        .await?
        .as_ref()
        .map(to_task)
        .transpose()
    }

    async fn list_for_project(&self, project: Uuid) -> Result<Vec<Task>, RepoError> {
        sqlx::query(assembled(format!(
            "SELECT {COLUMNS} FROM tasks WHERE project_id = $1 AND deleted_at IS NULL"
        )))
        .bind(project.to_string())
        .fetch_all(&self.db)
        .await?
        .iter()
        .map(to_task)
        .collect::<Result<Vec<_>, _>>()
        .map(|mut tasks| {
            in_order(&mut tasks);
            tasks
        })
    }

    async fn last_key(
        &self,
        project: Uuid,
        status: TaskStatus,
    ) -> Result<Option<String>, RepoError> {
        // Keys compare by bytes; Postgres would compare them by its
        // collation, so the largest is found here, not with MAX().
        let rows = sqlx::query("SELECT sort_key FROM tasks WHERE project_id = $1 AND status = $2")
            .bind(project.to_string())
            .bind(status.as_str())
            .fetch_all(&self.db)
            .await?;
        let mut last: Option<String> = None;
        for row in &rows {
            let key: String = row.value("sort_key")?;
            if last
                .as_ref()
                .is_none_or(|last| key.as_bytes() > last.as_bytes())
            {
                last = Some(key);
            }
        }
        Ok(last)
    }

    async fn insert(&self, task: &mut Task, event: &NewEvent) -> Result<(), RepoError> {
        let project = task.project_id.to_string();
        let mut tx = self.db.begin().await?;
        // The counter row is made on a project's first task; raising it
        // first holds it until the transaction ends.
        sqlx::query(
            "INSERT INTO task_counters (project_id, next_number) VALUES ($1, 1) \
             ON CONFLICT (project_id) DO NOTHING",
        )
        .bind(project.clone())
        .execute(&mut *tx)
        .await?;
        sqlx::query("UPDATE task_counters SET next_number = next_number + 1 WHERE project_id = $1")
            .bind(project.clone())
            .execute(&mut *tx)
            .await?;
        let row = sqlx::query(
            "SELECT next_number - 1 AS number FROM task_counters WHERE project_id = $1",
        )
        .bind(project.clone())
        .fetch_one(&mut *tx)
        .await?;
        task.number = row.value("number")?;
        sqlx::query(assembled(format!(
            "INSERT INTO tasks ({COLUMNS}) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, \
             $11, $12, $13, $14, $15, $16, $17, $18)"
        )))
        .bind(task.id.to_string())
        .bind(project)
        .bind(task.number)
        .bind(task.parent_id.map(|id| id.to_string()))
        .bind(task.title.clone())
        .bind(task.description.clone())
        .bind(json_text(&task.criteria)?)
        .bind(CRITERIA_FORMAT)
        .bind(task.status.as_str())
        .bind(task.type_id.clone())
        .bind(task.priority.as_str())
        .bind(task.sort_key.clone())
        .bind(task.revision)
        .bind(task.created_by.kind())
        .bind(task.created_by.id().map(|id| id.to_string()))
        .bind(to_unix_micros(task.created_at))
        .bind(to_unix_micros(task.updated_at))
        .bind(task.deleted_at.map(to_unix_micros))
        .execute(&mut *tx)
        .await?;
        sqlx::query(
            "INSERT INTO task_events (task_id, seq, kind, actor_kind, actor_id, data, \
             data_format, created_at) VALUES ($1, 1, $2, $3, $4, $5, $6, $7)",
        )
        .bind(task.id.to_string())
        .bind(event.kind)
        .bind(event.actor.kind())
        .bind(event.actor.id().map(|id| id.to_string()))
        .bind(json_text(&event.data)?)
        .bind(EVENT_FORMAT)
        .bind(to_unix_micros(event.at))
        .execute(&mut *tx)
        .await?;
        tx.commit().await?;
        Ok(())
    }
}
