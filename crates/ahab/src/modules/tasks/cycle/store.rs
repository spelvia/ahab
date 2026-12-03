//! Storing cycles, and moving their tasks when one is completed or
//! deleted. The service sees only [`CycleRepository`].

use async_trait::async_trait;
use sqlx::any::AnyRow;
use uuid::Uuid;

use crate::modules::tasks::cycle::model::{Cycle, CycleState, CycleSummary, in_order};
use crate::modules::tasks::task::model::{Task, TaskStatus};
use crate::modules::tasks::task::store::{NewEvent, append_event, set_cycle};
use crate::shared::database::{Db, RowExt, assembled};
use crate::shared::error::RepoError;
use crate::shared::time::to_unix_micros;

/// A task leaving a cycle: the task as it will be (its cycle, revision and
/// time already changed) and the event that records it.
pub struct TaskMove {
    pub task: Task,
    pub event: NewEvent,
}

/// What happens to the cycle once its tasks have moved.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Finish {
    /// Completed: no unfinished task may be left in it.
    Complete,
    /// Deleted: no task may be left in it.
    Delete,
}

#[async_trait]
pub trait CycleRepository: Send + Sync {
    async fn get(&self, id: Uuid) -> Result<Option<Cycle>, RepoError>;
    /// A project's cycles, in order, with their task counts.
    async fn list(&self, project: Uuid) -> Result<Vec<CycleSummary>, RepoError>;
    async fn insert(&self, cycle: &Cycle) -> Result<(), RepoError>;
    /// Writes a cycle's name, description, key, state and times.
    async fn update(&self, cycle: &Cycle) -> Result<bool, RepoError>;
    /// The project's open cycle a task went into most recently.
    async fn most_recent_open(&self, project: Uuid) -> Result<Option<Cycle>, RepoError>;
    /// Moves the tasks, each only if it is still at its old revision, then
    /// completes (writing `cycle`) or deletes the cycle, all or nothing.
    /// False: something changed meanwhile.
    async fn finish(
        &self,
        cycle: &Cycle,
        moves: &[TaskMove],
        finish: Finish,
    ) -> Result<bool, RepoError>;
}

const COLUMNS: &str = "id, project_id, name, description, state, sort_key, created_at, \
    updated_at, completed_at, used_at";

fn to_cycle(row: &AnyRow) -> Result<Cycle, RepoError> {
    Ok(Cycle {
        id: row.uuid("id")?,
        project_id: row.uuid("project_id")?,
        name: row.value("name")?,
        description: row.value("description")?,
        state: CycleState::parse(&row.value::<String>("state")?),
        sort_key: row.value("sort_key")?,
        created_at: row.time("created_at")?,
        updated_at: row.time("updated_at")?,
        completed_at: row.opt_time("completed_at")?,
        used_at: row.time("used_at")?,
    })
}

pub struct DbCycleRepository {
    db: Db,
}

impl DbCycleRepository {
    pub fn new(db: Db) -> Self {
        Self { db }
    }
}

#[async_trait]
impl CycleRepository for DbCycleRepository {
    async fn get(&self, id: Uuid) -> Result<Option<Cycle>, RepoError> {
        sqlx::query(assembled(format!(
            "SELECT {COLUMNS} FROM task_cycles WHERE id = $1"
        )))
        .bind(id.to_string())
        .fetch_optional(&self.db)
        .await?
        .as_ref()
        .map(to_cycle)
        .transpose()
    }

    async fn list(&self, project: Uuid) -> Result<Vec<CycleSummary>, RepoError> {
        let rows = sqlx::query(assembled(format!(
            "SELECT {COLUMNS}, \
             (SELECT COUNT(*) FROM task_cycle_assignments a JOIN tasks t ON t.id = a.task_id \
              WHERE a.cycle_id = task_cycles.id AND t.deleted_at IS NULL) AS tasks, \
             (SELECT COUNT(*) FROM task_cycle_assignments a JOIN tasks t ON t.id = a.task_id \
              WHERE a.cycle_id = task_cycles.id AND t.deleted_at IS NULL AND t.status = $2) AS done \
             FROM task_cycles WHERE project_id = $1"
        )))
        .bind(project.to_string())
        .bind(TaskStatus::Done.as_str())
        .fetch_all(&self.db)
        .await?;
        let mut cycles = rows
            .iter()
            .map(|row| {
                Ok(CycleSummary {
                    cycle: to_cycle(row)?,
                    tasks: row.value("tasks")?,
                    done: row.value("done")?,
                })
            })
            .collect::<Result<Vec<_>, RepoError>>()?;
        in_order(&mut cycles);
        Ok(cycles)
    }

    async fn insert(&self, cycle: &Cycle) -> Result<(), RepoError> {
        sqlx::query(assembled(format!(
            "INSERT INTO task_cycles ({COLUMNS}) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)"
        )))
        .bind(cycle.id.to_string())
        .bind(cycle.project_id.to_string())
        .bind(&cycle.name)
        .bind(&cycle.description)
        .bind(cycle.state.as_str())
        .bind(&cycle.sort_key)
        .bind(to_unix_micros(cycle.created_at))
        .bind(to_unix_micros(cycle.updated_at))
        .bind(cycle.completed_at.map(to_unix_micros))
        .bind(to_unix_micros(cycle.used_at))
        .execute(&self.db)
        .await?;
        Ok(())
    }

    async fn update(&self, cycle: &Cycle) -> Result<bool, RepoError> {
        let mut tx = self.db.begin().await?;
        let changed = write(&mut tx, cycle).await?;
        tx.commit().await?;
        Ok(changed)
    }

    async fn most_recent_open(&self, project: Uuid) -> Result<Option<Cycle>, RepoError> {
        sqlx::query(assembled(format!(
            "SELECT {COLUMNS} FROM task_cycles WHERE project_id = $1 AND state = $2 \
             ORDER BY used_at DESC, id DESC LIMIT 1"
        )))
        .bind(project.to_string())
        .bind(CycleState::Open.as_str())
        .fetch_optional(&self.db)
        .await?
        .as_ref()
        .map(to_cycle)
        .transpose()
    }

    async fn finish(
        &self,
        cycle: &Cycle,
        moves: &[TaskMove],
        finish: Finish,
    ) -> Result<bool, RepoError> {
        let mut tx = self.db.begin().await?;
        for TaskMove { task, event } in moves {
            let moved = sqlx::query(
                "UPDATE tasks SET revision = $1, updated_at = $2 WHERE id = $3 AND revision = $4",
            )
            .bind(task.revision)
            .bind(to_unix_micros(task.updated_at))
            .bind(task.id.to_string())
            .bind(task.revision - 1)
            .execute(&mut *tx)
            .await?;
            if moved.rows_affected() == 0 {
                tx.rollback().await?;
                return Ok(false);
            }
            set_cycle(&mut tx, task).await?;
            append_event(&mut tx, task, event).await?;
        }
        // A task that went into the cycle after the caller looked.
        let left = sqlx::query(
            "SELECT COUNT(*) AS n FROM task_cycle_assignments a JOIN tasks t ON t.id = a.task_id \
             WHERE a.cycle_id = $1 AND (t.status <> $2 OR $3 = 1)",
        )
        .bind(cycle.id.to_string())
        .bind(TaskStatus::Done.as_str())
        .bind(i32::from(finish == Finish::Delete))
        .fetch_one(&mut *tx)
        .await?
        .value::<i64>("n")?;
        if left > 0 {
            tx.rollback().await?;
            return Ok(false);
        }
        let done = match finish {
            Finish::Complete => write(&mut tx, cycle).await?,
            Finish::Delete => {
                sqlx::query("DELETE FROM task_cycles WHERE id = $1")
                    .bind(cycle.id.to_string())
                    .execute(&mut *tx)
                    .await?
                    .rows_affected()
                    == 1
            }
        };
        if !done {
            tx.rollback().await?;
            return Ok(false);
        }
        tx.commit().await?;
        Ok(true)
    }
}

async fn write(
    tx: &mut sqlx::Transaction<'_, sqlx::Any>,
    cycle: &Cycle,
) -> Result<bool, RepoError> {
    Ok(sqlx::query(
        "UPDATE task_cycles SET name = $1, description = $2, state = $3, sort_key = $4, \
         updated_at = $5, completed_at = $6 WHERE id = $7",
    )
    .bind(&cycle.name)
    .bind(&cycle.description)
    .bind(cycle.state.as_str())
    .bind(&cycle.sort_key)
    .bind(to_unix_micros(cycle.updated_at))
    .bind(cycle.completed_at.map(to_unix_micros))
    .bind(cycle.id.to_string())
    .execute(&mut **tx)
    .await?
    .rows_affected()
        == 1)
}
