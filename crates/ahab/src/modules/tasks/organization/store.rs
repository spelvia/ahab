//! SQL storage shared by the task-creation transaction and organization operations.
use std::collections::BTreeMap;

use async_trait::async_trait;
use sqlx::{Any, Transaction};
use uuid::Uuid;

use super::api::{
    TaskAssignment, TaskLabel, TaskLabelCatalog, TaskLabelGroup, TaskModule, TaskOrganization,
};
use crate::modules::tasks::{Actor, Task};
use crate::shared::database::json_text;
use crate::shared::database::{Db, RowExt};
use crate::shared::error::{RepoError, ServiceError};
use serde::{Deserialize, Serialize};
use serde_json::json;

pub const TYPE_GROUP: Uuid = Uuid::from_u128(0x018f0000_0000_7000_8000_000000000001);

fn missing() -> ServiceError {
    ServiceError::NotFound {
        code: "task_organization_not_found",
        message: "The selected task, module, label or group is no longer available.".into(),
    }
}

fn storage(err: sqlx::Error) -> ServiceError {
    if let Some(db) = err.as_database_error() {
        if db.is_unique_violation() {
            return ServiceError::Conflict {
                code: "task_name_taken",
                message: "That name is already in use.".into(),
            };
        }
        if db.is_foreign_key_violation() {
            return missing();
        }
    }
    RepoError::from(err).into()
}

fn exists(count: u64) -> Result<(), ServiceError> {
    if count == 0 { Err(missing()) } else { Ok(()) }
}

#[async_trait]
pub trait OrganizationRepository: Send + Sync {
    async fn project(&self, project: Uuid) -> Result<TaskOrganization, ServiceError>;
    async fn catalog(&self) -> Result<TaskLabelCatalog, ServiceError>;
    async fn save_module(
        &self,
        project: Uuid,
        id: Uuid,
        name: &str,
        description: &str,
        create: bool,
    ) -> Result<(), ServiceError>;
    async fn remove_module(&self, project: Uuid, id: Uuid) -> Result<(), ServiceError>;
    /// Puts the project's modules in this order; every one must be named once.
    async fn order_modules(&self, project: Uuid, ids: &[Uuid]) -> Result<(), ServiceError>;
    async fn save_group(&self, id: Uuid, name: &str, create: bool) -> Result<(), ServiceError>;
    async fn remove_group(&self, id: Uuid) -> Result<(), ServiceError>;
    async fn save_label(
        &self,
        id: Uuid,
        name: &str,
        icon: &str,
        group: Option<Uuid>,
        now: i64,
        create: bool,
    ) -> Result<(), ServiceError>;
    async fn remove_label(&self, id: Uuid) -> Result<(), ServiceError>;
    async fn change_assignment(
        &self,
        task: &Task,
        revision: i64,
        change: AssignmentChange,
        actor: Actor,
        now: i64,
    ) -> Result<bool, ServiceError>;
    async fn validate_creation(
        &self,
        project: Uuid,
        module: Option<Uuid>,
        label: Option<Uuid>,
    ) -> Result<(), ServiceError>;
}

pub struct DbOrganizationRepository(pub Db);

/// Called inside the same transaction that inserts the task. Database constraints also
/// enforce the project boundary if a module disappears between validation and insertion.
pub async fn assign_on_create(
    tx: &mut Transaction<'_, Any>,
    task: &Task,
    module: Option<Uuid>,
    type_label: Option<Uuid>,
) -> Result<(), RepoError> {
    if let Some(module) = module {
        sqlx::query(
            "INSERT INTO task_module_assignments (task_id, module_id, project_id)
             VALUES ($1, $2, $3)",
        )
        .bind(task.id.to_string())
        .bind(module.to_string())
        .bind(task.project_id.to_string())
        .execute(&mut **tx)
        .await?;
    }
    if let Some(label) = type_label {
        let added = sqlx::query(
            "INSERT INTO task_label_assignments (task_id, label_id) SELECT $1, label_id FROM
             task_label_details
             WHERE label_id=$2
             AND group_id=$3",
        )
        .bind(task.id.to_string())
        .bind(label.to_string())
        .bind(TYPE_GROUP.to_string())
        .execute(&mut **tx)
        .await?;
        if added.rows_affected() != 1 {
            return Err(RepoError::Unavailable(
                "The selected type is no longer available.".into(),
            ));
        }
    }
    Ok(())
}

#[async_trait]
impl OrganizationRepository for DbOrganizationRepository {
    async fn project(&self, project: Uuid) -> Result<TaskOrganization, ServiceError> {
        let project = project.to_string();
        let mut modules = Vec::new();
        for row in sqlx::query(
            "SELECT m.id, m.name, m.description, p.sort_key FROM task_modules m
             LEFT JOIN task_module_positions p ON p.module_id=m.id
             WHERE m.project_id=$1",
        )
        .bind(&project)
        .fetch_all(&self.0)
        .await
        .map_err(storage)?
        {
            let key: Option<String> = row.value("sort_key")?;
            modules.push((
                key,
                TaskModule {
                    id: row.uuid("id")?,
                    name: row.value("name")?,
                    description: row.value("description")?,
                },
            ));
        }
        // Placed ones in their order (keys as bytes, not the database's
        // collation), then the rest by name.
        modules.sort_by(|(a, x), (b, y)| {
            match (a, b) {
                (Some(a), Some(b)) => a.as_bytes().cmp(b.as_bytes()),
                (Some(_), None) => std::cmp::Ordering::Less,
                (None, Some(_)) => std::cmp::Ordering::Greater,
                (None, None) => x.name.to_lowercase().cmp(&y.name.to_lowercase()),
            }
            .then_with(|| x.id.cmp(&y.id))
        });
        let modules = modules.into_iter().map(|(_, module)| module).collect();
        let mut assignments = BTreeMap::new();
        for row in sqlx::query(
            "SELECT t.id, m.module_id, l.label_id FROM tasks t
             LEFT JOIN task_module_assignments m ON m.task_id=t.id
             LEFT JOIN task_label_assignments l ON l.task_id=t.id
             WHERE t.project_id=$1
             AND t.deleted_at IS NULL
             AND (m.module_id IS NOT NULL OR l.label_id IS NOT NULL)
             ORDER BY l.label_id",
        )
        .bind(&project)
        .fetch_all(&self.0)
        .await
        .map_err(storage)?
        {
            let task_id = row.uuid("id")?;
            let entry = assignments.entry(task_id).or_insert(TaskAssignment {
                task_id,
                module_id: row.opt_uuid("module_id")?,
                label_ids: Vec::new(),
            });
            if let Some(label) = row.opt_uuid("label_id")? {
                entry.label_ids.push(label);
            }
        }
        Ok(TaskOrganization {
            modules,
            assignments: assignments.into_values().collect(),
        })
    }

    async fn catalog(&self) -> Result<TaskLabelCatalog, ServiceError> {
        let mut groups = Vec::new();
        for row in sqlx::query("SELECT id,name FROM task_label_groups ORDER BY LOWER(name),id")
            .fetch_all(&self.0)
            .await
            .map_err(storage)?
        {
            groups.push(TaskLabelGroup {
                id: row.uuid("id")?,
                name: row.value("name")?,
            });
        }
        let mut labels = Vec::new();
        for row in sqlx::query(
            "SELECT l.id, l.name, d.group_id, COALESCE(d.icon, 'tag') AS icon FROM
             task_labels l
             LEFT JOIN task_label_details d ON d.label_id=l.id
             ORDER BY LOWER(l.name), l.id",
        )
        .fetch_all(&self.0)
        .await
        .map_err(storage)?
        {
            labels.push(TaskLabel {
                id: row.uuid("id")?,
                name: row.value("name")?,
                group_id: row.opt_uuid("group_id")?,
                icon: row.value("icon")?,
            });
        }
        Ok(TaskLabelCatalog {
            type_group_id: TYPE_GROUP,
            groups,
            labels,
        })
    }

    async fn save_module(
        &self,
        project: Uuid,
        id: Uuid,
        name: &str,
        description: &str,
        create: bool,
    ) -> Result<(), ServiceError> {
        let sql = if create {
            "INSERT INTO task_modules (name,description,id,project_id) VALUES ($1,$2,$3,$4)"
        } else {
            "UPDATE task_modules SET name=$1, description=$2 WHERE id=$3 AND project_id=$4"
        };
        exists(
            sqlx::query(sql)
                .bind(name)
                .bind(description)
                .bind(id.to_string())
                .bind(project.to_string())
                .execute(&self.0)
                .await
                .map_err(storage)?
                .rows_affected(),
        )
    }
    async fn remove_module(&self, project: Uuid, id: Uuid) -> Result<(), ServiceError> {
        exists(
            sqlx::query("DELETE FROM task_modules WHERE id=$1 AND project_id=$2")
                .bind(id.to_string())
                .bind(project.to_string())
                .execute(&self.0)
                .await
                .map_err(storage)?
                .rows_affected(),
        )
    }

    async fn order_modules(&self, project: Uuid, ids: &[Uuid]) -> Result<(), ServiceError> {
        let mut tx = self.0.begin().await.map_err(storage)?;
        let mut known: Vec<Uuid> = sqlx::query("SELECT id FROM task_modules WHERE project_id=$1")
            .bind(project.to_string())
            .fetch_all(&mut *tx)
            .await
            .map_err(storage)?
            .iter()
            .map(|row| row.uuid("id"))
            .collect::<Result<_, _>>()?;
        let mut given = ids.to_vec();
        known.sort_unstable();
        given.sort_unstable();
        if known != given {
            return Err(ServiceError::Conflict {
                code: "task_modules_changed",
                message: "The project's modules changed. Look again and retry.".into(),
            });
        }
        let keys = crate::modules::tasks::task::model::spread_keys(ids.len());
        for (id, key) in ids.iter().zip(keys) {
            sqlx::query(
                "INSERT INTO task_module_positions (module_id, sort_key) VALUES ($1, $2)
                 ON CONFLICT (module_id) DO UPDATE SET sort_key=excluded.sort_key",
            )
            .bind(id.to_string())
            .bind(key)
            .execute(&mut *tx)
            .await
            .map_err(storage)?;
        }
        tx.commit().await.map_err(storage)
    }

    async fn save_group(&self, id: Uuid, name: &str, create: bool) -> Result<(), ServiceError> {
        let sql = if create {
            "INSERT INTO task_label_groups (name,id) VALUES ($1,$2)"
        } else {
            "UPDATE task_label_groups SET name=$1 WHERE id=$2"
        };
        exists(
            sqlx::query(sql)
                .bind(name)
                .bind(id.to_string())
                .execute(&self.0)
                .await
                .map_err(storage)?
                .rows_affected(),
        )
    }
    async fn remove_group(&self, id: Uuid) -> Result<(), ServiceError> {
        exists(
            sqlx::query("DELETE FROM task_label_groups WHERE id=$1")
                .bind(id.to_string())
                .execute(&self.0)
                .await
                .map_err(storage)?
                .rows_affected(),
        )
    }
    async fn save_label(
        &self,
        id: Uuid,
        name: &str,
        icon: &str,
        group: Option<Uuid>,
        now: i64,
        create: bool,
    ) -> Result<(), ServiceError> {
        let mut tx = self.0.begin().await.map_err(storage)?;
        if create {
            sqlx::query(
                "INSERT INTO task_labels (id,name,created_at,updated_at)
                 VALUES ($1,$2,$3,$3)",
            )
            .bind(id.to_string())
            .bind(name)
            .bind(now)
            .execute(&mut *tx)
            .await
            .map_err(storage)?;
            sqlx::query(
                "INSERT INTO task_label_details (label_id,group_id,icon)
                 VALUES ($1,$2,$3)",
            )
            .bind(id.to_string())
            .bind(group.map(|id| id.to_string()))
            .bind(icon)
            .execute(&mut *tx)
            .await
            .map_err(storage)?;
        } else {
            exists(
                sqlx::query("UPDATE task_labels SET name=$1,updated_at=$2 WHERE id=$3")
                    .bind(name)
                    .bind(now)
                    .bind(id.to_string())
                    .execute(&mut *tx)
                    .await
                    .map_err(storage)?
                    .rows_affected(),
            )?;
            if let Some(group) = group {
                let current =
                    sqlx::query("SELECT group_id FROM task_label_details WHERE label_id=$1")
                        .bind(id.to_string())
                        .fetch_optional(&mut *tx)
                        .await
                        .map_err(storage)?;
                if current
                    .as_ref()
                    .map(|row| row.opt_uuid("group_id"))
                    .transpose()?
                    .flatten()
                    != Some(group)
                {
                    return Err(ServiceError::Conflict {
                        code: "label_group_immutable",
                        message: "A label keeps its original group.".into(),
                    });
                }
            }
            // Group membership is fixed after creation so editing a definition can never
            // silently replace labels on tasks throughout the server.
            sqlx::query(
                "INSERT INTO task_label_details (label_id, icon)
                 VALUES ($1, $2)
                 ON CONFLICT (label_id)
                 DO UPDATE SET icon=excluded.icon",
            )
            .bind(id.to_string())
            .bind(icon)
            .execute(&mut *tx)
            .await
            .map_err(storage)?;
        }
        tx.commit().await.map_err(storage)
    }
    async fn remove_label(&self, id: Uuid) -> Result<(), ServiceError> {
        exists(
            sqlx::query("DELETE FROM task_labels WHERE id=$1")
                .bind(id.to_string())
                .execute(&self.0)
                .await
                .map_err(storage)?
                .rows_affected(),
        )
    }
    async fn change_assignment(
        &self,
        task: &Task,
        revision: i64,
        change: AssignmentChange,
        actor: Actor,
        now: i64,
    ) -> Result<bool, ServiceError> {
        let id = task.id.to_string();
        let mut tx = self.0.begin().await.map_err(storage)?;
        // The row lock serializes grouped label changes and orders their activity events.
        let locked = sqlx::query(
            "UPDATE tasks SET id=id
             WHERE id=$1
             AND revision=$2
             AND deleted_at IS NULL",
        )
        .bind(&id)
        .bind(revision)
        .execute(&mut *tx)
        .await
        .map_err(storage)?;
        if locked.rows_affected() == 0 {
            return Err(ServiceError::Conflict {
                code: "task_revision_conflict",
                message: "This task changed. Refresh and try again.".into(),
            });
        }
        let (field, before) = match change {
            AssignmentChange::Module(module) => {
                let old = assigned_module(&mut tx, &id).await?;
                if old == module {
                    return Ok(true);
                }
                assign_module(&mut tx, task, module).await?;
                ("module", PriorAssignment::Module(old))
            }
            AssignmentChange::Label(label, selected) => {
                let old = assigned_labels(&mut tx, &id).await?;
                if old.contains(&label) == selected {
                    return Ok(true);
                }
                if selected {
                    add_label(&mut tx, &id, label).await?;
                } else {
                    sqlx::query(
                        "DELETE FROM task_label_assignments
                         WHERE task_id=$1
                         AND label_id=$2",
                    )
                    .bind(&id)
                    .bind(label.to_string())
                    .execute(&mut *tx)
                    .await
                    .map_err(storage)?;
                }
                ("labels", PriorAssignment::Labels(old))
            }
            AssignmentChange::Undo => {
                let row = sqlx::query(
                    "SELECT data,data_format FROM task_events
                     WHERE task_id=$1
                     AND seq=$2",
                )
                .bind(&id)
                .bind(revision)
                .fetch_optional(&mut *tx)
                .await
                .map_err(storage)?
                .ok_or_else(missing)?;
                if row.format("data")? != 1 {
                    return Err(crate::shared::database::unknown_format(
                        "data",
                        row.format("data")?,
                    )
                    .into());
                }
                let data: serde_json::Value = row.json("data")?;
                let Some(before) = data.get("organizationBefore") else {
                    return Ok(false);
                };
                let prior: PriorAssignment = serde_json::from_value(before.clone())
                    .map_err(|e| RepoError::InvalidData(e.to_string()))?;
                match prior {
                    PriorAssignment::Module(module) => {
                        let old = assigned_module(&mut tx, &id).await?;
                        assign_module(&mut tx, task, module).await?;
                        ("module", PriorAssignment::Module(old))
                    }
                    PriorAssignment::Labels(labels) => {
                        let old = assigned_labels(&mut tx, &id).await?;
                        sqlx::query("DELETE FROM task_label_assignments WHERE task_id=$1")
                            .bind(&id)
                            .execute(&mut *tx)
                            .await
                            .map_err(storage)?;
                        for label in labels {
                            add_label(&mut tx, &id, label).await?;
                        }
                        ("labels", PriorAssignment::Labels(old))
                    }
                }
            }
        };
        sqlx::query("UPDATE tasks SET revision=$1,updated_at=$2 WHERE id=$3")
            .bind(revision + 1)
            .bind(now)
            .bind(&id)
            .execute(&mut *tx)
            .await
            .map_err(storage)?;
        let data = json_text(&json!({"organizationBefore":before,"fields":[field]}))?;
        sqlx::query(
            "INSERT INTO task_events(task_id, seq, kind, actor_kind, actor_id, data,
             data_format, created_at)
             VALUES($1, $2, $3, $4, $5, $6, 1, $7)",
        )
        .bind(&id)
        .bind(revision + 1)
        .bind(if matches!(change, AssignmentChange::Undo) {
            "undone"
        } else {
            "edited"
        })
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

    async fn validate_creation(
        &self,
        project: Uuid,
        module: Option<Uuid>,
        label: Option<Uuid>,
    ) -> Result<(), ServiceError> {
        if let Some(module) = module {
            sqlx::query("SELECT id FROM task_modules WHERE id=$1 AND project_id=$2")
                .bind(module.to_string())
                .bind(project.to_string())
                .fetch_optional(&self.0)
                .await
                .map_err(storage)?
                .ok_or_else(missing)?;
        }
        if let Some(label) = label {
            sqlx::query(
                "SELECT label_id FROM task_label_details
                 WHERE label_id=$1
                 AND group_id=$2",
            )
            .bind(label.to_string())
            .bind(TYPE_GROUP.to_string())
            .fetch_optional(&self.0)
            .await
            .map_err(storage)?
            .ok_or_else(missing)?;
        }
        Ok(())
    }
}

#[derive(Clone, Copy)]
pub enum AssignmentChange {
    Module(Option<Uuid>),
    Label(Uuid, bool),
    Undo,
}
#[derive(Serialize, Deserialize)]
enum PriorAssignment {
    Module(Option<Uuid>),
    Labels(Vec<Uuid>),
}
async fn assigned_module(
    tx: &mut Transaction<'_, Any>,
    id: &str,
) -> Result<Option<Uuid>, ServiceError> {
    sqlx::query("SELECT module_id FROM task_module_assignments WHERE task_id=$1")
        .bind(id)
        .fetch_optional(&mut **tx)
        .await
        .map_err(storage)?
        .map(|r| r.uuid("module_id"))
        .transpose()
        .map_err(Into::into)
}
async fn assigned_labels(
    tx: &mut Transaction<'_, Any>,
    id: &str,
) -> Result<Vec<Uuid>, ServiceError> {
    sqlx::query("SELECT label_id FROM task_label_assignments WHERE task_id=$1 ORDER BY label_id")
        .bind(id)
        .fetch_all(&mut **tx)
        .await
        .map_err(storage)?
        .iter()
        .map(|r| r.uuid("label_id").map_err(Into::into))
        .collect()
}
async fn assign_module(
    tx: &mut Transaction<'_, Any>,
    task: &Task,
    module: Option<Uuid>,
) -> Result<(), ServiceError> {
    if let Some(module) = module {
        sqlx::query(
            "INSERT INTO task_module_assignments (task_id, project_id, module_id)
             VALUES ($1, $2, $3)
             ON CONFLICT (task_id)
             DO UPDATE SET module_id=excluded.module_id",
        )
        .bind(task.id.to_string())
        .bind(task.project_id.to_string())
        .bind(module.to_string())
        .execute(&mut **tx)
        .await
        .map_err(storage)?;
    } else {
        sqlx::query("DELETE FROM task_module_assignments WHERE task_id=$1")
            .bind(task.id.to_string())
            .execute(&mut **tx)
            .await
            .map_err(storage)?;
    }
    Ok(())
}
async fn add_label(
    tx: &mut Transaction<'_, Any>,
    task: &str,
    label: Uuid,
) -> Result<(), ServiceError> {
    let row = sqlx::query(
        "SELECT d.group_id FROM task_labels l
         LEFT JOIN task_label_details d ON d.label_id=l.id
         WHERE l.id=$1",
    )
    .bind(label.to_string())
    .fetch_optional(&mut **tx)
    .await
    .map_err(storage)?
    .ok_or_else(missing)?;
    if let Some(group) = row.opt_uuid("group_id")? {
        sqlx::query(
            "DELETE FROM task_label_assignments
             WHERE task_id=$1
             AND label_id IN (SELECT label_id FROM task_label_details
             WHERE group_id=$2)",
        )
        .bind(task)
        .bind(group.to_string())
        .execute(&mut **tx)
        .await
        .map_err(storage)?;
    }
    sqlx::query(
        "INSERT INTO task_label_assignments (task_id, label_id)
         VALUES ($1, $2)
         ON CONFLICT (task_id, label_id) DO NOTHING",
    )
    .bind(task)
    .bind(label.to_string())
    .execute(&mut **tx)
    .await
    .map_err(storage)?;
    Ok(())
}
