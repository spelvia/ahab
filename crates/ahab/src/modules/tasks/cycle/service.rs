//! What can be done with cycles: listing a project's, making, renaming and
//! ordering them, completing (moving unfinished tasks on), reopening and
//! deleting them (their tasks go to the Backlog).

use std::sync::Arc;

use uuid::Uuid;

use crate::modules::projects::ProjectService;
use crate::modules::tasks::cycle::model::{self, Cycle, CycleState, CycleSummary};
use crate::modules::tasks::cycle::store::{CycleRepository, Finish};
use crate::modules::tasks::task::model::{Actor, Task, TaskStatus, key_between};
use crate::modules::tasks::task::service::TaskService;
use crate::shared::error::ServiceError;
use crate::shared::time::Clock;

pub struct CycleService {
    repo: Arc<dyn CycleRepository>,
    tasks: Arc<TaskService>,
    projects: Arc<ProjectService>,
    clock: Arc<dyn Clock>,
}

fn not_found() -> ServiceError {
    ServiceError::NotFound {
        code: "task_cycle_not_found",
        message: "There is no such cycle.".to_owned(),
    }
}

fn changed() -> ServiceError {
    ServiceError::Conflict {
        code: "task_cycle_changed",
        message: "The cycle's tasks changed meanwhile. Look again and retry.".to_owned(),
    }
}

/// A change to a cycle.
#[derive(Debug, Default)]
pub struct CyclePatch {
    pub name: Option<String>,
    pub description: Option<String>,
    pub before_id: Option<Uuid>,
    pub at_end: bool,
}

impl CycleService {
    pub fn new(
        repo: Arc<dyn CycleRepository>,
        tasks: Arc<TaskService>,
        projects: Arc<ProjectService>,
        clock: Arc<dyn Clock>,
    ) -> Self {
        Self {
            repo,
            tasks,
            projects,
            clock,
        }
    }

    pub async fn get(&self, id: Uuid) -> Result<Cycle, ServiceError> {
        self.repo.get(id).await?.ok_or_else(not_found)
    }

    /// A project's cycles, open and completed, in order.
    pub async fn list(&self, project: Uuid) -> Result<Vec<CycleSummary>, ServiceError> {
        Ok(self.repo.list(project).await?)
    }

    /// A project's cycle by ID, or by name (any case) when one is called so.
    pub async fn find(&self, project: Uuid, reference: &str) -> Result<Cycle, ServiceError> {
        let reference = reference.trim();
        let cycles = self.repo.list(project).await?;
        let id = reference.parse::<Uuid>().ok();
        let wanted = reference.to_lowercase();
        let mut found = cycles
            .into_iter()
            .map(|summary| summary.cycle)
            .filter(|cycle| Some(cycle.id) == id || cycle.name.to_lowercase() == wanted);
        match (found.next(), found.next()) {
            (Some(cycle), None) => Ok(cycle),
            (Some(_), Some(_)) => Err(ServiceError::Conflict {
                code: "task_cycle_ambiguous",
                message: "More than one cycle has that name. Use its ID.".to_owned(),
            }),
            (None, _) => Err(not_found()),
        }
    }

    async fn summary(&self, cycle: &Cycle) -> Result<CycleSummary, ServiceError> {
        self.repo
            .list(cycle.project_id)
            .await?
            .into_iter()
            .find(|summary| summary.cycle.id == cycle.id)
            .ok_or_else(not_found)
    }

    /// A new open cycle, after the project's others.
    pub async fn create(
        &self,
        project: Uuid,
        name: &str,
        description: Option<&str>,
    ) -> Result<CycleSummary, ServiceError> {
        let project = self.projects.get(project).await?;
        let name = model::name(name)?;
        let description = model::description(description.unwrap_or(""))?;
        let last = self
            .repo
            .list(project.id)
            .await?
            .last()
            .map(|summary| summary.cycle.sort_key.clone());
        let now = self.clock.now();
        let cycle = Cycle {
            id: Uuid::now_v7(),
            project_id: project.id,
            name,
            description,
            state: CycleState::Open,
            sort_key: key_between(last.as_deref(), None),
            created_at: now,
            updated_at: now,
            completed_at: None,
            used_at: now,
        };
        self.repo.insert(&cycle).await?;
        self.tasks.announce_project(project.id);
        Ok(CycleSummary {
            cycle,
            tasks: 0,
            done: 0,
        })
    }

    /// Renames, describes or moves a cycle.
    pub async fn patch(&self, id: Uuid, patch: CyclePatch) -> Result<CycleSummary, ServiceError> {
        let mut cycle = self.get(id).await?;
        if let Some(name) = patch.name {
            cycle.name = model::name(&name)?;
        }
        if let Some(description) = patch.description {
            cycle.description = model::description(&description)?;
        }
        if patch.before_id.is_some() || patch.at_end {
            let mut others = self.others(&cycle).await?;
            // Equal keys (made at once) leave no room between them: spread
            // them out first, in the order they show.
            if others
                .windows(2)
                .any(|pair| pair[0].sort_key >= pair[1].sort_key)
            {
                self.spread(&others).await?;
                others = self.others(&cycle).await?;
            }
            let index = match patch.before_id {
                Some(before) => others
                    .iter()
                    .position(|other| other.id == before)
                    .ok_or_else(not_found)?,
                None => others.len(),
            };
            cycle.sort_key = key_between(
                index.checked_sub(1).map(|i| others[i].sort_key.as_str()),
                others.get(index).map(|other| other.sort_key.as_str()),
            );
        }
        cycle.updated_at = self.clock.now();
        if !self.repo.update(&cycle).await? {
            return Err(not_found());
        }
        self.tasks.announce_project(cycle.project_id);
        self.summary(&cycle).await
    }

    /// The project's other cycles, in order.
    async fn others(&self, cycle: &Cycle) -> Result<Vec<Cycle>, ServiceError> {
        Ok(self
            .repo
            .list(cycle.project_id)
            .await?
            .into_iter()
            .map(|summary| summary.cycle)
            .filter(|other| other.id != cycle.id)
            .collect())
    }

    async fn spread(&self, cycles: &[Cycle]) -> Result<(), ServiceError> {
        let keys = crate::modules::tasks::task::model::spread_keys(cycles.len());
        for (cycle, key) in cycles.iter().zip(keys) {
            let mut cycle = cycle.clone();
            cycle.sort_key = key;
            self.repo.update(&cycle).await?;
        }
        Ok(())
    }

    /// Completes an open cycle: its unfinished tasks move to `destination`
    /// (another open cycle of the project) or the Backlog; done ones stay.
    pub async fn complete(
        &self,
        id: Uuid,
        destination: Option<Uuid>,
        actor: Actor,
    ) -> Result<CycleSummary, ServiceError> {
        let mut cycle = self.get(id).await?;
        if cycle.state == CycleState::Completed {
            return Err(ServiceError::Conflict {
                code: "task_cycle_completed",
                message: "This cycle is already completed.".to_owned(),
            });
        }
        let to = match destination {
            Some(target) if target == cycle.id => {
                return Err(ServiceError::Invalid(vec![
                    crate::shared::error::FieldError::new(
                        "destinationId",
                        "Choose another cycle, or the Backlog.",
                    ),
                ]));
            }
            Some(target) => {
                let target = self.tasks.cycle(cycle.project_id, target).await?;
                if target.state != CycleState::Open {
                    return Err(ServiceError::Conflict {
                        code: "task_cycle_completed",
                        message: "Move the tasks to an open cycle, or the Backlog.".to_owned(),
                    });
                }
                Some(target)
            }
            None => None,
        };
        let tasks = self.tasks.in_cycle(cycle.id).await?;
        let moves: Vec<_> = unfinished_trees(&tasks)
            .into_iter()
            .map(|task| self.tasks.cycle_move(task, to.as_ref(), actor))
            .collect();
        let now = self.clock.now();
        cycle.state = CycleState::Completed;
        cycle.completed_at = Some(now);
        cycle.updated_at = now;
        if !self.repo.finish(&cycle, &moves, Finish::Complete).await? {
            return Err(changed());
        }
        self.tasks.announce_project(cycle.project_id);
        self.summary(&cycle).await
    }

    /// Opens a completed cycle again.
    pub async fn reopen(&self, id: Uuid) -> Result<CycleSummary, ServiceError> {
        let mut cycle = self.get(id).await?;
        if cycle.state != CycleState::Open {
            cycle.state = CycleState::Open;
            cycle.completed_at = None;
            cycle.updated_at = self.clock.now();
            if !self.repo.update(&cycle).await? {
                return Err(not_found());
            }
            self.tasks.announce_project(cycle.project_id);
        }
        self.summary(&cycle).await
    }

    /// Deletes a cycle; all its tasks go to the Backlog.
    pub async fn delete(&self, id: Uuid, actor: Actor) -> Result<(), ServiceError> {
        let cycle = self.get(id).await?;
        let moves: Vec<_> = self
            .tasks
            .in_cycle(cycle.id)
            .await?
            .iter()
            .map(|task| self.tasks.cycle_move(task, None, actor))
            .collect();
        if !self.repo.finish(&cycle, &moves, Finish::Delete).await? {
            return Err(changed());
        }
        self.tasks.announce_project(cycle.project_id);
        Ok(())
    }
}

/// What completing a cycle moves on: every task of a tree (a top-level task
/// and its sub-tasks, which share its cycle) that has anything unfinished in
/// it, done ones included, so a tree stays together. A tree all done stays.
/// Deleted tasks go with their tree but don't keep it here or send it on.
pub(crate) fn unfinished_trees(tasks: &[Task]) -> Vec<&Task> {
    use std::collections::{HashMap, HashSet};
    let by_id: HashMap<Uuid, &Task> = tasks.iter().map(|task| (task.id, task)).collect();
    let root = |task: &Task| {
        let mut seen = HashSet::new();
        let mut current = task;
        while let Some(parent) = current.parent_id.and_then(|id| by_id.get(&id)) {
            if !seen.insert(current.id) {
                break;
            }
            current = parent;
        }
        current.id
    };
    let unfinished: HashSet<Uuid> = tasks
        .iter()
        .filter(|task| task.deleted_at.is_none() && task.status != TaskStatus::Done)
        .map(root)
        .collect();
    tasks
        .iter()
        .filter(|task| unfinished.contains(&root(task)))
        .collect()
}
