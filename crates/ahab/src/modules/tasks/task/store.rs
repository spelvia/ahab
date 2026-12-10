//! Storing tasks, numbering them per project, and what happened to each.
//! The service sees only [`TaskRepository`].

use async_trait::async_trait;
use serde_json::Value;
use sqlx::any::AnyRow;
use time::OffsetDateTime;
use uuid::Uuid;

use crate::modules::tasks::task::model::{
    Actor, Criterion, DEFAULT_TYPE, LONG_KEY, Priority, Task, TaskStatus, criterion_task,
    key_between, spread_keys,
};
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
    /// A project's tasks that are not deleted, in their one order.
    async fn list_for_project(&self, project: Uuid) -> Result<Vec<Task>, RepoError>;
    async fn insert(
        &self,
        task: &mut Task,
        event: &NewEvent,
        module_id: Option<Uuid>,
        type_label_id: Option<Uuid>,
    ) -> Result<(), RepoError>;
    async fn save(
        &self,
        task: &mut Task,
        event: &NewEvent,
        place: Placement,
    ) -> Result<bool, RepoError>;
    /// Saves several tasks, each only if it is still at its old revision,
    /// all or nothing. False: one changed meanwhile.
    async fn save_all(&self, changes: &mut [Change]) -> Result<bool, RepoError>;
    async fn history(&self, id: Uuid) -> Result<Vec<History>, RepoError>;
    async fn deleted(&self, project: Uuid) -> Result<Vec<Task>, RepoError>;
    /// A cycle's tasks, deleted ones too.
    async fn in_cycle(&self, cycle: Uuid) -> Result<Vec<Task>, RepoError>;
}

pub struct History {
    pub seq: i64,
    pub kind: String,
    pub actor: Actor,
    pub at: OffsetDateTime,
    pub data: Value,
}

/// Puts a task in its cycle (none: the Backlog), marking the cycle as just
/// used. `tasks_off_board` is kept in step for releases that still read it.
pub(crate) async fn set_cycle(
    tx: &mut sqlx::Transaction<'_, sqlx::Any>,
    task: &Task,
) -> Result<(), RepoError> {
    assign_cycle(tx, task, true).await
}

/// [`set_cycle`], marking the cycle as just used only when `touch`.
async fn assign_cycle(
    tx: &mut sqlx::Transaction<'_, sqlx::Any>,
    task: &Task,
    touch: bool,
) -> Result<(), RepoError> {
    let id = task.id.to_string();
    if let Some(cycle) = task.cycle_id {
        sqlx::query(
            "INSERT INTO task_cycle_assignments (task_id, cycle_id, project_id) VALUES ($1, $2, $3) \
             ON CONFLICT (task_id) DO UPDATE SET cycle_id = excluded.cycle_id",
        )
        .bind(&id)
        .bind(cycle.to_string())
        .bind(task.project_id.to_string())
        .execute(&mut **tx)
        .await?;
        if touch {
            sqlx::query("UPDATE task_cycles SET used_at = $1 WHERE id = $2")
                .bind(to_unix_micros(task.updated_at))
                .bind(cycle.to_string())
                .execute(&mut **tx)
                .await?;
        }
        sqlx::query("DELETE FROM tasks_off_board WHERE task_id = $1")
            .bind(&id)
            .execute(&mut **tx)
            .await?;
    } else {
        sqlx::query("DELETE FROM task_cycle_assignments WHERE task_id = $1")
            .bind(&id)
            .execute(&mut **tx)
            .await?;
        sqlx::query(
            "INSERT INTO tasks_off_board (task_id) VALUES ($1) ON CONFLICT (task_id) DO NOTHING",
        )
        .bind(&id)
        .execute(&mut **tx)
        .await?;
    }
    Ok(())
}

/// Appends an event to a task's history, numbered by the task's revision.
pub(crate) async fn append_event(
    tx: &mut sqlx::Transaction<'_, sqlx::Any>,
    task: &Task,
    event: &NewEvent,
) -> Result<(), RepoError> {
    sqlx::query(
        "INSERT INTO \
         task_events(task_id,seq,kind,actor_kind,actor_id,data,data_format,created_at) \
         VALUES($1,$2,$3,$4,$5,$6,$7,$8)",
    )
    .bind(task.id.to_string())
    .bind(task.revision)
    .bind(event.kind)
    .bind(event.actor.kind())
    .bind(event.actor.id().map(|id| id.to_string()))
    .bind(json_text(&event.data)?)
    .bind(EVENT_FORMAT)
    .bind(to_unix_micros(event.at))
    .execute(&mut **tx)
    .await?;
    Ok(())
}

#[derive(Debug, PartialEq, Eq, Clone, Copy)]
pub enum Placement {
    Keep,
    Before(Uuid),
    End,
    Restore,
}

/// With the project counter locked, allocate the key from the actual neighbours:
/// a project's tasks share one order, whatever their status or cycle.
/// Rows created concurrently by older releases can have equal keys. Re-space
/// such orders (and long fractional keys) without changing their visible order.
async fn placement_key(
    tx: &mut sqlx::Transaction<'_, sqlx::Any>,
    task: &Task,
    before: Option<Uuid>,
) -> Result<Option<String>, RepoError> {
    let rows = sqlx::query(
        "SELECT id,sort_key,number FROM tasks WHERE project_id=$1 AND id<>$2 AND \
             deleted_at IS NULL",
    )
    .bind(task.project_id.to_string())
    .bind(task.id.to_string())
    .fetch_all(&mut **tx)
    .await?;
    let mut keys = rows
        .iter()
        .map(|row| {
            Ok((
                row.value::<String>("sort_key")?,
                row.value::<i64>("number")?,
                row.uuid("id")?,
            ))
        })
        .collect::<Result<Vec<_>, RepoError>>()?;
    keys.sort_unstable();
    let index = match before {
        Some(id) => match keys.iter().position(|(_, _, peer)| *peer == id) {
            Some(pos) => pos,
            None => return Ok(None),
        },
        None => keys.len(),
    };
    if keys.iter().any(|(key, _, _)| key.len() > LONG_KEY)
        || keys.windows(2).any(|pair| pair[0].0 == pair[1].0)
    {
        let compact = spread_keys(keys.len());
        for ((key, _, id), replacement) in keys.iter_mut().zip(compact) {
            sqlx::query("UPDATE tasks SET sort_key=$1 WHERE id=$2")
                .bind(&replacement)
                .bind(id.to_string())
                .execute(&mut **tx)
                .await?;
            *key = replacement;
        }
    }
    Ok(Some(key_between(
        index.checked_sub(1).map(|pos| keys[pos].0.as_str()),
        keys.get(index).map(|row| row.0.as_str()),
    )))
}

/// A task as it will be, the event that records the change, and where it
/// goes in its project's order.
#[derive(Debug, Clone)]
pub struct Change {
    pub task: Task,
    pub event: NewEvent,
    pub place: Placement,
}

/// Something that happened to a task, to append to its history.
#[derive(Debug, Clone)]
pub struct NewEvent {
    pub kind: &'static str,
    pub actor: Actor,
    pub data: Value,
    pub at: OffsetDateTime,
}

const CYCLE_FIELD: &str =
    "(SELECT a.cycle_id FROM task_cycle_assignments a WHERE a.task_id = tasks.id) AS cycle_id";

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

/// Tasks in their one order, by key compared as bytes: never by the
/// database's collation, which differs between backends.
fn in_order(tasks: &mut [Task]) {
    tasks.sort_by(|a, b| {
        a.sort_key
            .as_bytes()
            .cmp(b.sort_key.as_bytes())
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
        cycle_id: row.opt_uuid("cycle_id")?,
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
            "SELECT {COLUMNS}, {CYCLE_FIELD} FROM tasks WHERE id = $1"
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
            "SELECT {COLUMNS}, {CYCLE_FIELD} FROM tasks WHERE project_id = $1 AND number = $2"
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
            "SELECT {COLUMNS}, {CYCLE_FIELD} FROM tasks WHERE project_id = $1 AND deleted_at IS NULL"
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

    async fn deleted(&self, project: Uuid) -> Result<Vec<Task>, RepoError> {
        sqlx::query(assembled(format!("SELECT {COLUMNS}, {CYCLE_FIELD} FROM tasks WHERE project_id=$1 AND deleted_at IS NOT NULL ORDER BY deleted_at DESC")))
            .bind(project.to_string())
            .fetch_all(&self.db).await?.iter()
            .map(to_task)
            .collect()
    }

    async fn in_cycle(&self, cycle: Uuid) -> Result<Vec<Task>, RepoError> {
        sqlx::query(assembled(format!(
            "SELECT {COLUMNS}, {CYCLE_FIELD} FROM tasks WHERE id IN \
             (SELECT task_id FROM task_cycle_assignments WHERE cycle_id = $1)"
        )))
        .bind(cycle.to_string())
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

    async fn history(&self, id: Uuid) -> Result<Vec<History>, RepoError> {
        sqlx::query(
            "SELECT seq,kind,actor_kind,actor_id,data,data_format,created_at \
             FROM task_events WHERE task_id=$1 ORDER BY seq DESC",
        )
        .bind(id.to_string())
        .fetch_all(&self.db)
        .await?
        .iter()
        .map(|row| {
            if row.format("data")? != EVENT_FORMAT {
                return Err(unknown_format("data", row.format("data")?));
            }
            Ok(History {
                seq: row.value("seq")?,
                kind: row.value("kind")?,
                actor: Actor::parse(
                    &row.value::<String>("actor_kind")?,
                    row.opt_uuid("actor_id")?,
                ),
                at: row.time("created_at")?,
                data: row.json("data")?,
            })
        })
        .collect()
    }

    async fn save(
        &self,
        task: &mut Task,
        event: &NewEvent,
        place: Placement,
    ) -> Result<bool, RepoError> {
        let mut tx = self.db.begin().await?;
        if !save_in(&mut tx, task, event, place).await? {
            tx.rollback().await?;
            return Ok(false);
        }
        tx.commit().await?;
        Ok(true)
    }

    async fn save_all(&self, changes: &mut [Change]) -> Result<bool, RepoError> {
        let mut tx = self.db.begin().await?;
        for change in changes.iter_mut() {
            if !save_in(&mut tx, &mut change.task, &change.event, change.place).await? {
                tx.rollback().await?;
                return Ok(false);
            }
        }
        tx.commit().await?;
        Ok(true)
    }

    async fn insert(
        &self,
        task: &mut Task,
        event: &NewEvent,
        module_id: Option<Uuid>,
        type_label_id: Option<Uuid>,
    ) -> Result<(), RepoError> {
        let mut tx = self.db.begin().await?;
        insert_in(&mut tx, task, event, module_id, type_label_id).await?;
        tx.commit().await?;
        Ok(())
    }
}

/// Writes a changed task, if it is still at its old revision, inside its
/// caller's transaction. False: it changed meanwhile (the caller rolls back).
async fn save_in(
    tx: &mut sqlx::Transaction<'_, sqlx::Any>,
    task: &mut Task,
    event: &NewEvent,
    place: Placement,
) -> Result<bool, RepoError> {
    // Acquire locks in the same order as creation. All writers allocating
    // a position observe the previous writer's committed order.
    sqlx::query("UPDATE task_counters SET next_number=next_number WHERE project_id=$1")
        .bind(task.project_id.to_string())
        .execute(&mut **tx)
        .await?;
    match place {
        Placement::End | Placement::Before(_) => {
            let before = if let Placement::Before(id) = place {
                Some(id)
            } else {
                None
            };
            let Some(key) = placement_key(tx, task, before).await? else {
                return Ok(false);
            };
            task.sort_key = key;
        }
        Placement::Keep => {
            let row = sqlx::query("SELECT sort_key FROM tasks WHERE id=$1")
                .bind(task.id.to_string())
                .fetch_one(&mut **tx)
                .await?;
            task.sort_key = row.value("sort_key")?;
        }
        Placement::Restore => {}
    }
    let changed = sqlx::query(
        "UPDATE tasks SET \
         title=$1,description=$2,status=$3,priority=$4,sort_key=$5,revision=$6,updated_at=$7,\
         deleted_at=$8,criteria=$11,criteria_format=$12,parent_id=$13 \
         WHERE id=$9 AND revision=$10",
    )
    .bind(&task.title)
    .bind(&task.description)
    .bind(task.status.as_str())
    .bind(task.priority.as_str())
    .bind(&task.sort_key)
    .bind(task.revision)
    .bind(to_unix_micros(task.updated_at))
    .bind(task.deleted_at.map(to_unix_micros))
    .bind(task.id.to_string())
    .bind(task.revision - 1)
    .bind(json_text(&task.criteria)?)
    .bind(CRITERIA_FORMAT)
    .bind(task.parent_id.map(|id| id.to_string()))
    .execute(&mut **tx)
    .await?;
    if changed.rows_affected() == 0 {
        return Ok(false);
    }
    set_cycle(tx, task).await?;
    append_event(tx, task, event).await?;
    Ok(true)
}

/// Persist a task and its first event inside its caller's transaction.
pub(crate) async fn insert_in(
    tx: &mut sqlx::Transaction<'_, sqlx::Any>,
    task: &mut Task,
    event: &NewEvent,
    module_id: Option<Uuid>,
    type_label_id: Option<Uuid>,
) -> Result<(), RepoError> {
    insert_with(tx, task, event, module_id, type_label_id, true).await
}

/// [`insert_in`], marking the task's cycle as just used only when `touch`.
async fn insert_with(
    tx: &mut sqlx::Transaction<'_, sqlx::Any>,
    task: &mut Task,
    event: &NewEvent,
    module_id: Option<Uuid>,
    type_label_id: Option<Uuid>,
    touch: bool,
) -> Result<(), RepoError> {
    let project = task.project_id.to_string();
    // The counter row is made on a project's first task; raising it
    // first holds it until the transaction ends.
    sqlx::query(
        "INSERT INTO task_counters (project_id, next_number) VALUES ($1, 1) \
             ON CONFLICT (project_id) DO NOTHING",
    )
    .bind(project.clone())
    .execute(&mut **tx)
    .await?;
    sqlx::query("UPDATE task_counters SET next_number = next_number + 1 WHERE project_id = $1")
        .bind(project.clone())
        .execute(&mut **tx)
        .await?;
    let row =
        sqlx::query("SELECT next_number - 1 AS number FROM task_counters WHERE project_id = $1")
            .bind(project.clone())
            .fetch_one(&mut **tx)
            .await?;
    task.number = row.value("number")?;
    task.sort_key = placement_key(tx, task, None)
        .await?
        .ok_or_else(|| RepoError::InvalidData("Missing end position".into()))?;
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
    .execute(&mut **tx)
    .await?;
    crate::modules::tasks::organization::store::assign_on_create(
        tx,
        task,
        module_id,
        type_label_id,
    )
    .await?;
    assign_cycle(tx, task, touch).await?;
    append_event(tx, task, event).await?;
    Ok(())
}

/// The marker of the conversion of "done when" items into sub-tasks.
const CRITERIA_CONVERSION: &str = "criteria_to_subtasks";

/// Turns every task's "done when" items into sub-tasks of it, once (RFC 017
/// §12 A): title the item's text, Done if it was checked, else To Do, in the
/// task's cycle (and deleted with it if it is deleted), in the items' order
/// at the end of their status, numbered from the project's counter. The
/// items are cleared in the same transaction, so running it again never
/// makes them twice; a row in `task_conversions` marks it as done. Items in
/// a format this Ahab does not know are left alone. Returns how many
/// sub-tasks it made.
pub async fn convert_criteria(db: &Db, now: OffsetDateTime) -> Result<usize, RepoError> {
    let done = sqlx::query("SELECT name FROM task_conversions WHERE name = $1")
        .bind(CRITERIA_CONVERSION)
        .fetch_optional(db)
        .await?;
    if done.is_some() {
        return Ok(0);
    }
    let ids = sqlx::query(
        "SELECT id FROM tasks WHERE criteria <> '[]' AND criteria_format = $1 ORDER BY number",
    )
    .bind(CRITERIA_FORMAT)
    .fetch_all(db)
    .await?
    .iter()
    .map(|row| row.uuid("id"))
    .collect::<Result<Vec<_>, _>>()?;
    let mut made = 0;
    for id in ids {
        let mut tx = db.begin().await?;
        let row = sqlx::query(assembled(format!(
            "SELECT {COLUMNS}, {CYCLE_FIELD} FROM tasks WHERE id = $1"
        )))
        .bind(id.to_string())
        .fetch_optional(&mut *tx)
        .await?;
        let Some(mut parent) = row.as_ref().map(to_task).transpose()? else {
            tx.rollback().await?;
            continue;
        };
        if parent.criteria.is_empty() {
            tx.rollback().await?;
            continue;
        }
        let criteria = std::mem::take(&mut parent.criteria);
        for criterion in &criteria {
            let (title, description) = criterion_task(&criterion.text)
                .unwrap_or_else(|_| ("Untitled".to_owned(), criterion.text.clone()));
            let status = if criterion.done {
                TaskStatus::Done
            } else {
                TaskStatus::Todo
            };
            let mut task = Task {
                id: Uuid::now_v7(),
                project_id: parent.project_id,
                number: 0,
                parent_id: Some(parent.id),
                cycle_id: parent.cycle_id,
                title,
                description,
                criteria: Vec::new(),
                status,
                type_id: DEFAULT_TYPE.to_owned(),
                priority: Priority::None,
                sort_key: String::new(),
                revision: 1,
                created_by: parent.created_by,
                created_at: now,
                updated_at: now,
                deleted_at: parent.deleted_at,
            };
            let event = NewEvent {
                kind: "created",
                actor: parent.created_by,
                data: serde_json::json!({ "status": status.as_str(), "criterion": criterion.id }),
                at: now,
            };
            insert_with(&mut tx, &mut task, &event, None, None, false).await?;
            made += 1;
        }
        // The task changed: a new revision, with an event that can't be
        // undone (it has no `before`), so the items never come back.
        parent.revision += 1;
        sqlx::query(
            "UPDATE tasks SET criteria = '[]', criteria_format = $1, revision = $2 WHERE id = $3",
        )
        .bind(CRITERIA_FORMAT)
        .bind(parent.revision)
        .bind(parent.id.to_string())
        .execute(&mut *tx)
        .await?;
        let event = NewEvent {
            kind: "edited",
            actor: parent.created_by,
            data: serde_json::json!({ "fields": ["criteria"], "subtasks": criteria.len() }),
            at: now,
        };
        append_event(&mut tx, &parent, &event).await?;
        tx.commit().await?;
    }
    sqlx::query(
        "INSERT INTO task_conversions (name, done_at) VALUES ($1, $2) \
         ON CONFLICT (name) DO NOTHING",
    )
    .bind(CRITERIA_CONVERSION)
    .bind(to_unix_micros(now))
    .execute(db)
    .await?;
    Ok(made)
}

/// The marker of the conversion to one order per project.
const ONE_ORDER_CONVERSION: &str = "one_task_order";

/// Gives each project's tasks one order, once: keys used to order each status
/// on its own, so they are re-spaced in the order the List showed (by status,
/// then each status's order), which it keeps showing. Deleted tasks keep their
/// keys; a restored one finds its place among the others. A row in
/// `task_conversions` marks it as done. Returns how many tasks it re-keyed.
pub async fn convert_to_one_order(db: &Db, now: OffsetDateTime) -> Result<usize, RepoError> {
    let done = sqlx::query("SELECT name FROM task_conversions WHERE name = $1")
        .bind(ONE_ORDER_CONVERSION)
        .fetch_optional(db)
        .await?;
    if done.is_some() {
        return Ok(0);
    }
    let rows = sqlx::query(
        "SELECT id, project_id, status, sort_key, number FROM tasks WHERE deleted_at IS NULL",
    )
    .fetch_all(db)
    .await?;
    let mut projects: std::collections::BTreeMap<Uuid, Vec<(usize, String, i64, Uuid)>> =
        std::collections::BTreeMap::new();
    for row in &rows {
        let status = TaskStatus::parse(&row.value::<String>("status")?);
        let column = TaskStatus::ALL
            .iter()
            .position(|known| *known == status)
            .unwrap_or(0);
        projects.entry(row.uuid("project_id")?).or_default().push((
            column,
            row.value("sort_key")?,
            row.value("number")?,
            row.uuid("id")?,
        ));
    }
    let mut keyed = 0;
    let mut tx = db.begin().await?;
    for tasks in projects.values_mut() {
        // Keys compared as bytes, as everywhere else.
        tasks.sort_by(|a, b| {
            a.0.cmp(&b.0)
                .then_with(|| a.1.as_bytes().cmp(b.1.as_bytes()))
                .then_with(|| a.2.cmp(&b.2))
        });
        for ((_, _, _, id), key) in tasks.iter().zip(spread_keys(tasks.len())) {
            sqlx::query("UPDATE tasks SET sort_key = $1 WHERE id = $2")
                .bind(key)
                .bind(id.to_string())
                .execute(&mut *tx)
                .await?;
            keyed += 1;
        }
    }
    sqlx::query(
        "INSERT INTO task_conversions (name, done_at) VALUES ($1, $2) \
         ON CONFLICT (name) DO NOTHING",
    )
    .bind(ONE_ORDER_CONVERSION)
    .bind(to_unix_micros(now))
    .execute(&mut *tx)
    .await?;
    tx.commit().await?;
    Ok(keyed)
}

/// The marker of the conversion that puts sub-tasks in their parent's cycle.
const TREE_CYCLE_CONVERSION: &str = "subtasks_in_parent_cycle";

/// Puts every sub-task in its top-level task's cycle, once: sub-tasks used to
/// be able to sit in another cycle than their parent, and no longer can.
/// Deleted tasks too, so a restored one comes back with its tree. Each moved
/// sub-task's revision is raised, so an edit from a stale page is refused
/// rather than moving it back. A row in `task_conversions` marks it as done.
/// Returns how many sub-tasks it moved.
pub async fn convert_tree_cycles(db: &Db, now: OffsetDateTime) -> Result<usize, RepoError> {
    let done = sqlx::query("SELECT name FROM task_conversions WHERE name = $1")
        .bind(TREE_CYCLE_CONVERSION)
        .fetch_optional(db)
        .await?;
    if done.is_some() {
        return Ok(0);
    }
    let rows = sqlx::query(assembled(format!(
        "SELECT {COLUMNS}, {CYCLE_FIELD} FROM tasks"
    )))
    .fetch_all(db)
    .await?;
    let tasks = rows.iter().map(to_task).collect::<Result<Vec<_>, _>>()?;
    let by_id: std::collections::HashMap<Uuid, &Task> =
        tasks.iter().map(|task| (task.id, task)).collect();
    let top = |task: &Task| {
        let mut seen = std::collections::HashSet::new();
        let mut current = task;
        while let Some(parent) = current.parent_id.and_then(|id| by_id.get(&id)) {
            if !seen.insert(current.id) {
                break;
            }
            current = parent;
        }
        current.cycle_id
    };
    let mut moved = 0;
    let mut tx = db.begin().await?;
    for task in tasks.iter().filter(|task| task.parent_id.is_some()) {
        let cycle = top(task);
        if cycle == task.cycle_id {
            continue;
        }
        let mut changed = task.clone();
        changed.cycle_id = cycle;
        changed.updated_at = now;
        sqlx::query("UPDATE tasks SET revision = revision + 1 WHERE id = $1")
            .bind(task.id.to_string())
            .execute(&mut *tx)
            .await?;
        assign_cycle(&mut tx, &changed, false).await?;
        moved += 1;
    }
    sqlx::query(
        "INSERT INTO task_conversions (name, done_at) VALUES ($1, $2) \
         ON CONFLICT (name) DO NOTHING",
    )
    .bind(TREE_CYCLE_CONVERSION)
    .bind(to_unix_micros(now))
    .execute(&mut *tx)
    .await?;
    tx.commit().await?;
    Ok(moved)
}
