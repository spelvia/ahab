use super::api::{
    TaskGroupInput, TaskLabelCatalog, TaskLabelInput, TaskModuleInput, TaskOrganization,
};
use super::store::{OrganizationRepository, TYPE_GROUP};
use crate::modules::projects::ProjectService;
use crate::modules::tasks::task::model::description;
use crate::shared::error::{FieldError, ServiceError};
use crate::shared::time::{Clock, to_unix_micros};
use serde_json::json;
use std::sync::Arc;
use uuid::Uuid;

pub struct OrganizationService {
    repo: Arc<dyn OrganizationRepository>,
    projects: Arc<ProjectService>,
    clock: Arc<dyn Clock>,
}

fn name(input: &str) -> Result<String, ServiceError> {
    let value = input.split_whitespace().collect::<Vec<_>>().join(" ");
    if value.is_empty() || value.chars().count() > 100 {
        return Err(ServiceError::Invalid(vec![FieldError::new(
            "name",
            "Enter a name between 1 and 100 characters.",
        )]));
    }
    Ok(value)
}
fn editable_group(id: Option<Uuid>) -> Result<(), ServiceError> {
    if id == Some(TYPE_GROUP) {
        return Err(ServiceError::Conflict {
            code: "reserved_type_group",
            message: "The Type group is built in.".into(),
        });
    }
    Ok(())
}

impl OrganizationService {
    pub fn new(
        repo: Arc<dyn OrganizationRepository>,
        projects: Arc<ProjectService>,
        clock: Arc<dyn Clock>,
    ) -> Self {
        Self {
            repo,
            projects,
            clock,
        }
    }
    pub async fn project(&self, project: Uuid) -> Result<TaskOrganization, ServiceError> {
        self.repo.project(project).await
    }
    pub async fn catalog(&self) -> Result<TaskLabelCatalog, ServiceError> {
        self.repo.catalog().await
    }
    pub async fn validate_creation(
        &self,
        project: Uuid,
        module: Option<Uuid>,
        label: Option<Uuid>,
    ) -> Result<(), ServiceError> {
        self.repo.validate_creation(project, module, label).await
    }
    fn notify(&self, project: Option<Uuid>) {
        self.projects
            .bus()
            .publish("tasks.organization", json!({"project":project}));
    }
    pub async fn save_module(
        &self,
        project: Uuid,
        id: Option<Uuid>,
        input: TaskModuleInput,
    ) -> Result<Uuid, ServiceError> {
        let target = id.unwrap_or_else(Uuid::now_v7);
        self.repo
            .save_module(
                project,
                target,
                &name(&input.name)?,
                &description(&input.description)?,
                id.is_none(),
            )
            .await?;
        self.notify(Some(project));
        Ok(target)
    }
    pub async fn remove_module(&self, project: Uuid, id: Uuid) -> Result<(), ServiceError> {
        self.repo.remove_module(project, id).await?;
        self.notify(Some(project));
        Ok(())
    }
    pub async fn order_modules(&self, project: Uuid, ids: &[Uuid]) -> Result<(), ServiceError> {
        self.repo.order_modules(project, ids).await?;
        self.notify(Some(project));
        Ok(())
    }
    pub async fn save_group(
        &self,
        id: Option<Uuid>,
        input: TaskGroupInput,
    ) -> Result<Uuid, ServiceError> {
        editable_group(id)?;
        let target = id.unwrap_or_else(Uuid::now_v7);
        self.repo
            .save_group(target, &name(&input.name)?, id.is_none())
            .await?;
        self.notify(None);
        Ok(target)
    }
    pub async fn remove_group(&self, id: Uuid) -> Result<(), ServiceError> {
        editable_group(Some(id))?;
        self.repo.remove_group(id).await?;
        self.notify(None);
        Ok(())
    }
    pub async fn save_label(
        &self,
        id: Option<Uuid>,
        input: TaskLabelInput,
    ) -> Result<Uuid, ServiceError> {
        let target = id.unwrap_or_else(Uuid::now_v7);
        let icon = input.icon.as_deref().unwrap_or("tag");
        if ![
            "tag",
            "bug",
            "sparkles",
            "square-check",
            "flask-conical",
            "wrench",
            "flag",
            "book-open",
        ]
        .contains(&icon)
        {
            return Err(ServiceError::Invalid(vec![FieldError::new(
                "icon",
                "Choose a supported label icon.",
            )]));
        }
        self.repo
            .save_label(
                target,
                &name(&input.name)?,
                icon,
                input.group_id,
                to_unix_micros(self.clock.now()),
                id.is_none(),
            )
            .await?;
        self.notify(None);
        Ok(target)
    }
    pub async fn remove_label(&self, id: Uuid) -> Result<(), ServiceError> {
        self.repo.remove_label(id).await?;
        self.notify(None);
        Ok(())
    }
    pub async fn change(
        &self,
        task: &crate::modules::tasks::Task,
        revision: i64,
        change: super::store::AssignmentChange,
        actor: crate::modules::tasks::Actor,
    ) -> Result<bool, ServiceError> {
        let changed = self
            .repo
            .change_assignment(
                task,
                revision,
                change,
                actor,
                to_unix_micros(self.clock.now()),
            )
            .await?;
        if changed {
            self.notify(Some(task.project_id));
            self.projects.bus().publish(
                "tasks.changed",
                json!({"project":task.project_id,"task":task.id}),
            );
        }
        Ok(changed)
    }
    pub async fn try_undo(
        &self,
        task: &crate::modules::tasks::Task,
        revision: i64,
        actor: crate::modules::tasks::Actor,
    ) -> Result<bool, ServiceError> {
        if task.deleted_at.is_some() {
            return Ok(false);
        }
        self.change(task, revision, super::store::AssignmentChange::Undo, actor)
            .await
    }
}
