use super::api::{
    TaskBranch, TaskCommit, TaskExternalLink, TaskImportResult, TaskIssueSource, TaskReferences,
};
use super::model::Issue;
use crate::modules::tasks::task::{
    model::{DEFAULT_TYPE, Priority},
    store::{NewEvent, insert_in},
};
use crate::modules::tasks::{Actor, Task};
use crate::shared::{
    database::{Db, RowExt, json_text, unknown_format},
    error::RepoError,
    time::to_unix_micros,
};
use async_trait::async_trait;
use serde_json::json;
use time::OffsetDateTime;
use uuid::Uuid;

#[derive(serde::Serialize, serde::Deserialize)]
pub enum LinkChange {
    Add(TaskExternalLink),
    Remove(Uuid),
    Undo,
}

pub enum ChangeResult {
    Applied,
    Unrelated,
    Stale,
}

#[async_trait]
pub trait ReferenceRepository: Send + Sync {
    async fn references(&self, task: Uuid) -> Result<TaskReferences, RepoError>;
    async fn change(
        &self,
        task: &Task,
        revision: i64,
        change: LinkChange,
        actor: Actor,
        now: OffsetDateTime,
    ) -> Result<ChangeResult, RepoError>;
    async fn import(
        &self,
        project: Uuid,
        provider: &str,
        issues: Vec<Issue>,
        actor: Actor,
        now: OffsetDateTime,
    ) -> Result<TaskImportResult, RepoError>;
    /// The branches linked to `tasks`, in their order, each task's oldest first.
    async fn branches(&self, tasks: &[Uuid]) -> Result<Vec<TaskBranch>, RepoError>;
    /// The commits linked to `tasks`, in their order, each task's in its order.
    async fn commits(&self, tasks: &[Uuid]) -> Result<Vec<TaskCommit>, RepoError>;
    /// Links commits to `task` after those it has; one it has keeps its
    /// place. Answers how many were new.
    async fn add_commits(
        &self,
        task: Uuid,
        repository: Option<&str>,
        commits: &[(String, String)],
        actor: Actor,
        now: OffsetDateTime,
    ) -> Result<usize, RepoError>;
    /// Unlinks a commit from `task`; whether it was linked.
    async fn remove_commit(&self, task: Uuid, sha: &str) -> Result<bool, RepoError>;
    /// The reviews linked to `tasks`, in their order: (task, review) each.
    async fn reviews(&self, tasks: &[Uuid]) -> Result<Vec<(Uuid, Uuid)>, RepoError>;
    /// Links a review to `task`; whether it was not linked yet.
    async fn link_review(
        &self,
        task: Uuid,
        review: Uuid,
        now: OffsetDateTime,
    ) -> Result<bool, RepoError>;
    /// Unlinks a review from `task`; whether it was linked.
    async fn unlink_review(&self, task: Uuid, review: Uuid) -> Result<bool, RepoError>;
    /// The tasks `review` is linked to, the first linked first.
    async fn review_tasks(&self, review: Uuid) -> Result<Vec<Uuid>, RepoError>;
    /// The sessions that worked on `tasks` (not those only refining them):
    /// (task, session) each, in the tasks' order.
    async fn working_sessions(&self, tasks: &[Uuid]) -> Result<Vec<(Uuid, Uuid)>, RepoError>;
    /// The branches linked to `tasks` by a session: (task, branch, session) each.
    async fn session_branches(
        &self,
        tasks: &[Uuid],
    ) -> Result<Vec<(Uuid, TaskBranch, Uuid)>, RepoError>;
}
pub struct DbReferences(pub Db);
#[async_trait]
impl ReferenceRepository for DbReferences {
    async fn references(&self, task: Uuid) -> Result<TaskReferences, RepoError> {
        let mut links = Vec::new();
        for row in sqlx::query(
            "SELECT id, kind, target, data, data_format FROM task_links
             WHERE task_id=$1
             AND kind IN ('branch', 'pullRequest', 'url')
             ORDER BY created_at, id",
        )
        .bind(task.to_string())
        .fetch_all(&self.0)
        .await?
        {
            links.push(read_link(&row)?);
        }
        let source = sqlx::query("SELECT provider,url FROM task_issue_sources WHERE task_id=$1")
            .bind(task.to_string())
            .fetch_optional(&self.0)
            .await?
            .map(|r| {
                Ok::<_, RepoError>(TaskIssueSource {
                    provider: r.value("provider")?,
                    url: r.value("url")?,
                })
            })
            .transpose()?;
        Ok(TaskReferences { links, source })
    }
    async fn change(
        &self,
        task: &Task,
        revision: i64,
        mut change: LinkChange,
        actor: Actor,
        now: OffsetDateTime,
    ) -> Result<ChangeResult, RepoError> {
        let id = task.id.to_string();
        let now = to_unix_micros(now);
        let mut tx = self.0.begin().await?;
        if sqlx::query("UPDATE tasks SET id=id WHERE id=$1 AND revision=$2 AND deleted_at IS NULL")
            .bind(&id)
            .bind(revision)
            .execute(&mut *tx)
            .await?
            .rows_affected()
            == 0
        {
            return Ok(ChangeResult::Stale);
        }
        let undo = matches!(change, LinkChange::Undo);
        if undo {
            let row =
                sqlx::query("SELECT data,data_format FROM task_events WHERE task_id=$1 AND seq=$2")
                    .bind(&id)
                    .bind(revision)
                    .fetch_one(&mut *tx)
                    .await?;
            if row.format("data")? != 1 {
                return Err(unknown_format("data", row.format("data")?));
            }
            let data: serde_json::Value = row.json("data")?;
            let Some(prior) = data.get("referenceBefore") else {
                return Ok(ChangeResult::Unrelated);
            };
            change = serde_json::from_value(prior.clone())
                .map_err(|e| RepoError::InvalidData(e.to_string()))?;
        }
        let inverse = match change {
            LinkChange::Add(link) => {
                let data = json_text(&json!({"repository":link.repository}))?;
                let added = sqlx::query(
                    "INSERT INTO task_links (id, task_id, kind, target, data, data_format,
                     created_by_kind, created_by_id, created_at)
                     VALUES ($1, $2, $3, $4, $5, 1, $6, $7, $8)
                     ON CONFLICT DO NOTHING",
                )
                .bind(link.id.to_string())
                .bind(&id)
                .bind(link.kind)
                .bind(link.target)
                .bind(data)
                .bind(actor.kind())
                .bind(actor.id().map(|id| id.to_string()))
                .bind(now)
                .execute(&mut *tx)
                .await?;
                if added.rows_affected() == 0 {
                    return Ok(ChangeResult::Applied);
                }
                LinkChange::Remove(link.id)
            }
            LinkChange::Remove(link) => {
                let row = sqlx::query(
                    "DELETE FROM task_links
                     WHERE task_id=$1
                     AND id=$2
                     AND kind IN ('branch', 'pullRequest', 'url')
                     RETURNING id, kind, target, data, data_format",
                )
                .bind(&id)
                .bind(link.to_string())
                .fetch_optional(&mut *tx)
                .await?;
                let Some(row) = row else {
                    return Ok(ChangeResult::Applied);
                };
                LinkChange::Add(read_link(&row)?)
            }
            LinkChange::Undo => {
                return Err(RepoError::InvalidData(
                    "Invalid stored reference change.".into(),
                ));
            }
        };
        sqlx::query("UPDATE tasks SET revision=$1,updated_at=$2 WHERE id=$3")
            .bind(revision + 1)
            .bind(now)
            .bind(&id)
            .execute(&mut *tx)
            .await?;
        let data = json_text(&json!({"referenceBefore":inverse,"fields":["links"]}))?;
        sqlx::query(
            "INSERT INTO task_events(task_id, seq, kind, actor_kind, actor_id, data,
             data_format, created_at)
             VALUES($1, $2, $3, $4, $5, $6, 1, $7)",
        )
        .bind(&id)
        .bind(revision + 1)
        .bind(if undo { "undone" } else { "edited" })
        .bind(actor.kind())
        .bind(actor.id().map(|id| id.to_string()))
        .bind(data)
        .bind(now)
        .execute(&mut *tx)
        .await?;
        tx.commit().await?;
        Ok(ChangeResult::Applied)
    }
    async fn import(
        &self,
        project: Uuid,
        provider: &str,
        issues: Vec<Issue>,
        actor: Actor,
        now: OffsetDateTime,
    ) -> Result<TaskImportResult, RepoError> {
        let mut tx = self.0.begin().await?;
        // Acquire the same project counter lock used for task numbering, before checking URLs.
        sqlx::query(
            "INSERT INTO task_counters(project_id, next_number)
             VALUES ($1, 1) ON CONFLICT(project_id) DO NOTHING",
        )
        .bind(project.to_string())
        .execute(&mut *tx)
        .await?;
        sqlx::query("UPDATE task_counters SET next_number=next_number WHERE project_id=$1")
            .bind(project.to_string())
            .execute(&mut *tx)
            .await?;
        let mut result = TaskImportResult {
            created: 0,
            skipped: 0,
        };
        for issue in issues {
            if sqlx::query("SELECT task_id FROM task_issue_sources WHERE project_id=$1 AND url=$2")
                .bind(project.to_string())
                .bind(&issue.url)
                .fetch_optional(&mut *tx)
                .await?
                .is_some()
            {
                result.skipped += 1;
                continue;
            }
            let mut task = Task {
                id: Uuid::now_v7(),
                project_id: project,
                number: 0,
                parent_id: None,
                cycle_id: None,
                title: issue.title,
                description: issue.description,
                criteria: Vec::new(),
                status: issue.status,
                type_id: DEFAULT_TYPE.into(),
                priority: Priority::Medium,
                sort_key: String::new(),
                revision: 1,
                created_by: actor,
                created_at: now,
                updated_at: now,
                deleted_at: None,
            };
            let event = NewEvent {
                kind: "created",
                actor,
                at: now,
                data: json!({"source":provider,"url":issue.url}),
            };
            insert_in(&mut tx, &mut task, &event, None, None).await?;
            sqlx::query(
                "INSERT INTO task_issue_sources(project_id, task_id, provider, url)
                 VALUES($1, $2, $3, $4)",
            )
            .bind(project.to_string())
            .bind(task.id.to_string())
            .bind(provider)
            .bind(issue.url)
            .execute(&mut *tx)
            .await?;
            result.created += 1;
        }
        tx.commit().await?;
        Ok(result)
    }
    async fn branches(&self, tasks: &[Uuid]) -> Result<Vec<TaskBranch>, RepoError> {
        let mut branches = Vec::new();
        for task in tasks {
            for row in sqlx::query(
                "SELECT id, kind, target, data, data_format FROM task_links
                 WHERE task_id=$1 AND kind='branch'
                 ORDER BY created_at, id",
            )
            .bind(task.to_string())
            .fetch_all(&self.0)
            .await?
            {
                let link = read_link(&row)?;
                branches.push(TaskBranch {
                    id: link.id,
                    task_id: *task,
                    branch: link.target,
                    repository: link.repository,
                });
            }
        }
        Ok(branches)
    }
    async fn commits(&self, tasks: &[Uuid]) -> Result<Vec<TaskCommit>, RepoError> {
        let mut commits = Vec::new();
        for task in tasks {
            for row in sqlx::query(
                "SELECT sha, summary, repository, linked_by_kind, linked_by_id, linked_at
                 FROM task_commits WHERE task_id=$1
                 ORDER BY position, sha",
            )
            .bind(task.to_string())
            .fetch_all(&self.0)
            .await?
            {
                let repository: String = row.value("repository")?;
                let kind: String = row.value("linked_by_kind")?;
                commits.push(TaskCommit {
                    task_id: *task,
                    sha: row.value("sha")?,
                    summary: row.value("summary")?,
                    repository: (!repository.is_empty()).then_some(repository),
                    linked_by: Actor::parse(&kind, row.opt_uuid("linked_by_id")?).into(),
                    linked_at: row.time("linked_at")?,
                });
            }
        }
        Ok(commits)
    }
    async fn add_commits(
        &self,
        task: Uuid,
        repository: Option<&str>,
        commits: &[(String, String)],
        actor: Actor,
        now: OffsetDateTime,
    ) -> Result<usize, RepoError> {
        let id = task.to_string();
        let mut tx = self.0.begin().await?;
        let last: Option<i64> =
            sqlx::query_scalar("SELECT MAX(position) FROM task_commits WHERE task_id=$1")
                .bind(&id)
                .fetch_one(&mut *tx)
                .await?;
        let mut position = last.unwrap_or(0);
        let mut added = 0;
        for (sha, summary) in commits {
            position += 1;
            added += sqlx::query(
                "INSERT INTO task_commits (task_id, sha, summary, repository, position,
                 linked_by_kind, linked_by_id, linked_at)
                 VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
                 ON CONFLICT DO NOTHING",
            )
            .bind(&id)
            .bind(sha)
            .bind(summary)
            .bind(repository.unwrap_or_default())
            .bind(position)
            .bind(actor.kind())
            .bind(actor.id().map(|id| id.to_string()))
            .bind(to_unix_micros(now))
            .execute(&mut *tx)
            .await?
            .rows_affected();
        }
        tx.commit().await?;
        Ok(usize::try_from(added).unwrap_or(usize::MAX))
    }
    async fn reviews(&self, tasks: &[Uuid]) -> Result<Vec<(Uuid, Uuid)>, RepoError> {
        let mut found = Vec::new();
        for task in tasks {
            for row in sqlx::query(
                "SELECT review_id FROM task_reviews WHERE task_id=$1 ORDER BY created_at, review_id",
            )
            .bind(task.to_string())
            .fetch_all(&self.0)
            .await?
            {
                found.push((*task, row.uuid("review_id")?));
            }
        }
        Ok(found)
    }
    async fn link_review(
        &self,
        task: Uuid,
        review: Uuid,
        now: OffsetDateTime,
    ) -> Result<bool, RepoError> {
        Ok(sqlx::query(
            "INSERT INTO task_reviews (task_id, review_id, created_at) VALUES ($1, $2, $3)
             ON CONFLICT DO NOTHING",
        )
        .bind(task.to_string())
        .bind(review.to_string())
        .bind(to_unix_micros(now))
        .execute(&self.0)
        .await?
        .rows_affected()
            > 0)
    }
    async fn unlink_review(&self, task: Uuid, review: Uuid) -> Result<bool, RepoError> {
        Ok(
            sqlx::query("DELETE FROM task_reviews WHERE task_id=$1 AND review_id=$2")
                .bind(task.to_string())
                .bind(review.to_string())
                .execute(&self.0)
                .await?
                .rows_affected()
                > 0,
        )
    }
    async fn review_tasks(&self, review: Uuid) -> Result<Vec<Uuid>, RepoError> {
        let mut tasks = Vec::new();
        for row in sqlx::query(
            "SELECT task_id FROM task_reviews WHERE review_id=$1 ORDER BY created_at, task_id",
        )
        .bind(review.to_string())
        .fetch_all(&self.0)
        .await?
        {
            tasks.push(row.uuid("task_id")?);
        }
        Ok(tasks)
    }
    async fn working_sessions(&self, tasks: &[Uuid]) -> Result<Vec<(Uuid, Uuid)>, RepoError> {
        let mut found = Vec::new();
        for task in tasks {
            for row in sqlx::query(
                "SELECT s.session_id FROM task_sessions s
                 LEFT JOIN task_sessions_linked l
                   ON l.task_id = s.task_id AND l.session_id = s.session_id
                 WHERE s.task_id=$1 AND s.start_pending=0
                 AND NOT EXISTS (SELECT 1 FROM task_sessions_refining r
                                 WHERE r.task_id = s.task_id AND r.session_id = s.session_id)
                 ORDER BY l.linked_at, s.session_id",
            )
            .bind(task.to_string())
            .fetch_all(&self.0)
            .await?
            {
                found.push((*task, row.uuid("session_id")?));
            }
        }
        Ok(found)
    }
    async fn session_branches(
        &self,
        tasks: &[Uuid],
    ) -> Result<Vec<(Uuid, TaskBranch, Uuid)>, RepoError> {
        let mut found = Vec::new();
        for task in tasks {
            for row in sqlx::query(
                "SELECT id, kind, target, data, data_format, created_by_id FROM task_links
                 WHERE task_id=$1 AND kind='branch' AND created_by_kind='session'
                 ORDER BY created_at, id",
            )
            .bind(task.to_string())
            .fetch_all(&self.0)
            .await?
            {
                let Some(session) = row.opt_uuid("created_by_id")? else {
                    continue;
                };
                let link = read_link(&row)?;
                found.push((
                    *task,
                    TaskBranch {
                        id: link.id,
                        task_id: *task,
                        branch: link.target,
                        repository: link.repository,
                    },
                    session,
                ));
            }
        }
        Ok(found)
    }
    async fn remove_commit(&self, task: Uuid, sha: &str) -> Result<bool, RepoError> {
        Ok(
            sqlx::query("DELETE FROM task_commits WHERE task_id=$1 AND sha=$2")
                .bind(task.to_string())
                .bind(sha)
                .execute(&self.0)
                .await?
                .rows_affected()
                > 0,
        )
    }
}

fn read_link(row: &sqlx::any::AnyRow) -> Result<TaskExternalLink, RepoError> {
    if row.format("data")? != 1 {
        return Err(unknown_format("data", row.format("data")?));
    }
    let info: serde_json::Value = row.json("data")?;
    Ok(TaskExternalLink {
        id: row.uuid("id")?,
        kind: row.value("kind")?,
        target: row.value("target")?,
        repository: info
            .get("repository")
            .and_then(|v| v.as_str())
            .map(str::to_owned),
    })
}
