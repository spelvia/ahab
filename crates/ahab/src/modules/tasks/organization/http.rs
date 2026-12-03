use super::api::{
    SetTaskLabel, SetTaskModule, TaskGroupInput, TaskLabelCatalog, TaskLabelInput, TaskModuleInput,
    TaskModuleOrder, TaskOrganization,
};
use crate::server::{
    error::{ApiError, Problem},
    extract::{Caller, JsonBody, PathParams},
    state::AppState,
};
use axum::{Json, extract::State, http::StatusCode};
use utoipa_axum::{router::OpenApiRouter, routes};
use uuid::Uuid;
#[utoipa::path(
    get,
    path = "/api/v1/projects/{project}/task-organization",
    tag = "tasks.organization",
    params(("project" = String, Path, description = "project")),
    responses(
        (status = 200, description = "Result", body = TaskOrganization),
        (status = 403, description = "Tasks disabled", body = Problem),
    )
)]
pub async fn get_project_task_organization(
    State(state): State<AppState>,
    PathParams(project): PathParams<String>,
) -> Result<Json<TaskOrganization>, ApiError> {
    let project = state.projects.find(&project).await?.id;
    Ok(Json(state.task_organization.project(project).await?))
}
#[utoipa::path(
    get,
    path = "/api/v1/task-label-catalog",
    tag = "tasks.organization",
    responses(
        (status = 200, description = "Result", body = TaskLabelCatalog),
        (status = 403, description = "Tasks disabled", body = Problem),
    )
)]
pub async fn get_task_label_catalog(
    State(state): State<AppState>,
) -> Result<Json<TaskLabelCatalog>, ApiError> {
    Ok(Json(state.task_organization.catalog().await?))
}
#[utoipa::path(
    post,
    path = "/api/v1/projects/{project}/task-modules",
    tag = "tasks.organization",
    params(("project" = String, Path, description = "project")),
    request_body = TaskModuleInput,
    responses(
        (status = 200, description = "Result", body = Uuid),
        (status = 403, description = "Tasks disabled", body = Problem),
    )
)]
pub async fn create_task_module(
    State(state): State<AppState>,
    PathParams(project): PathParams<String>,
    JsonBody(body): JsonBody<TaskModuleInput>,
) -> Result<Json<Uuid>, ApiError> {
    let project = state.projects.find(&project).await?.id;
    Ok(Json(
        state
            .task_organization
            .save_module(project, None, body)
            .await?,
    ))
}
#[utoipa::path(
    put,
    path = "/api/v1/projects/{project}/task-modules/{id}",
    tag = "tasks.organization",
    params(("project" = String, Path, description = "project"),("id" = Uuid, Path, description = "id")),
    request_body = TaskModuleInput,
    responses(
        (status = 200, description = "Result", body = Uuid),
        (status = 403, description = "Tasks disabled", body = Problem),
    )
)]
pub async fn edit_task_module(
    State(state): State<AppState>,
    PathParams((project, id)): PathParams<(String, Uuid)>,
    JsonBody(body): JsonBody<TaskModuleInput>,
) -> Result<Json<Uuid>, ApiError> {
    let project = state.projects.find(&project).await?.id;
    Ok(Json(
        state
            .task_organization
            .save_module(project, Some(id), body)
            .await?,
    ))
}
#[utoipa::path(
    delete,
    path = "/api/v1/projects/{project}/task-modules/{id}",
    tag = "tasks.organization",
    params(("project" = String, Path, description = "project"),("id" = Uuid, Path, description = "id")),
    responses(
        (status = 204, description = "Updated"),
        (status = 403, description = "Tasks disabled", body = Problem),
    )
)]
pub async fn delete_task_module(
    State(state): State<AppState>,
    PathParams((project, id)): PathParams<(String, Uuid)>,
) -> Result<StatusCode, ApiError> {
    let project = state.projects.find(&project).await?.id;
    state.task_organization.remove_module(project, id).await?;
    Ok(StatusCode::NO_CONTENT)
}
#[utoipa::path(
    put,
    path = "/api/v1/projects/{project}/task-module-order",
    tag = "tasks.organization",
    params(("project" = String, Path, description = "project")),
    request_body = TaskModuleOrder,
    responses(
        (status = 204, description = "Updated"),
        (status = 403, description = "Tasks disabled", body = Problem),
        (status = 409, description = "`task_modules_changed`", body = Problem),
    )
)]
pub async fn order_task_modules(
    State(state): State<AppState>,
    PathParams(project): PathParams<String>,
    JsonBody(body): JsonBody<TaskModuleOrder>,
) -> Result<StatusCode, ApiError> {
    let project = state.projects.find(&project).await?.id;
    state
        .task_organization
        .order_modules(project, &body.module_ids)
        .await?;
    Ok(StatusCode::NO_CONTENT)
}
#[utoipa::path(
    post,
    path = "/api/v1/task-label-groups",
    tag = "tasks.organization",
    request_body = TaskGroupInput,
    responses(
        (status = 200, description = "Result", body = Uuid),
        (status = 403, description = "Tasks disabled", body = Problem),
    )
)]
pub async fn create_task_label_group(
    State(state): State<AppState>,
    JsonBody(body): JsonBody<TaskGroupInput>,
) -> Result<Json<Uuid>, ApiError> {
    Ok(Json(state.task_organization.save_group(None, body).await?))
}
#[utoipa::path(
    put,
    path = "/api/v1/task-label-groups/{id}",
    tag = "tasks.organization",
    params(("id" = Uuid, Path, description = "id")),
    request_body = TaskGroupInput,
    responses(
        (status = 200, description = "Result", body = Uuid),
        (status = 403, description = "Tasks disabled", body = Problem),
    )
)]
pub async fn edit_task_label_group(
    State(state): State<AppState>,
    PathParams(id): PathParams<Uuid>,
    JsonBody(body): JsonBody<TaskGroupInput>,
) -> Result<Json<Uuid>, ApiError> {
    Ok(Json(
        state.task_organization.save_group(Some(id), body).await?,
    ))
}
#[utoipa::path(
    delete,
    path = "/api/v1/task-label-groups/{id}",
    tag = "tasks.organization",
    params(("id" = Uuid, Path, description = "id")),
    responses(
        (status = 204, description = "Updated"),
        (status = 403, description = "Tasks disabled", body = Problem),
    )
)]
pub async fn delete_task_label_group(
    State(state): State<AppState>,
    PathParams(id): PathParams<Uuid>,
) -> Result<StatusCode, ApiError> {
    state.task_organization.remove_group(id).await?;
    Ok(StatusCode::NO_CONTENT)
}
#[utoipa::path(
    post,
    path = "/api/v1/task-labels",
    tag = "tasks.organization",
    request_body = TaskLabelInput,
    responses(
        (status = 200, description = "Result", body = Uuid),
        (status = 403, description = "Tasks disabled", body = Problem),
    )
)]
pub async fn create_task_label(
    State(state): State<AppState>,
    JsonBody(body): JsonBody<TaskLabelInput>,
) -> Result<Json<Uuid>, ApiError> {
    Ok(Json(state.task_organization.save_label(None, body).await?))
}
#[utoipa::path(
    put,
    path = "/api/v1/task-labels/{id}",
    tag = "tasks.organization",
    params(("id" = Uuid, Path, description = "id")),
    request_body = TaskLabelInput,
    responses(
        (status = 200, description = "Result", body = Uuid),
        (status = 403, description = "Tasks disabled", body = Problem),
    )
)]
pub async fn edit_task_label(
    State(state): State<AppState>,
    PathParams(id): PathParams<Uuid>,
    JsonBody(body): JsonBody<TaskLabelInput>,
) -> Result<Json<Uuid>, ApiError> {
    Ok(Json(
        state.task_organization.save_label(Some(id), body).await?,
    ))
}
#[utoipa::path(
    delete,
    path = "/api/v1/task-labels/{id}",
    tag = "tasks.organization",
    params(("id" = Uuid, Path, description = "id")),
    responses(
        (status = 204, description = "Updated"),
        (status = 403, description = "Tasks disabled", body = Problem),
    )
)]
pub async fn delete_task_label(
    State(state): State<AppState>,
    PathParams(id): PathParams<Uuid>,
) -> Result<StatusCode, ApiError> {
    state.task_organization.remove_label(id).await?;
    Ok(StatusCode::NO_CONTENT)
}
#[utoipa::path(
    put,
    path = "/api/v1/tasks/{id}/module",
    tag = "tasks.organization",
    params(("id" = Uuid, Path, description = "id")),
    request_body = SetTaskModule,
    responses(
        (status = 204, description = "Updated"),
        (status = 403, description = "Tasks disabled", body = Problem),
        (status = 409, description = "`task_cycle_completed`: the task's cycle is completed", body = Problem, content_type = "application/problem+json"),
    )
)]
pub async fn set_task_module(
    State(state): State<AppState>,
    caller: Caller,
    PathParams(id): PathParams<Uuid>,
    JsonBody(body): JsonBody<SetTaskModule>,
) -> Result<StatusCode, ApiError> {
    let task = state.tasks.get(id).await?;
    if task.deleted_at.is_some() {
        return Err(ApiError::not_found("This task is deleted."));
    }
    state.tasks.ensure_editable(&task).await?;
    state
        .task_organization
        .change(
            &task,
            body.revision.unwrap_or(task.revision),
            super::store::AssignmentChange::Module(body.module_id),
            crate::modules::tasks::task::http::actor(&caller),
        )
        .await?;
    Ok(StatusCode::NO_CONTENT)
}
#[utoipa::path(
    put,
    path = "/api/v1/tasks/{id}/labels/{label}",
    tag = "tasks.organization",
    params(("id" = Uuid, Path, description = "id"),("label" = Uuid, Path, description = "label")),
    request_body = SetTaskLabel,
    responses(
        (status = 204, description = "Updated"),
        (status = 403, description = "Tasks disabled", body = Problem),
        (status = 409, description = "`task_cycle_completed`: the task's cycle is completed", body = Problem, content_type = "application/problem+json"),
    )
)]
pub async fn set_task_label(
    State(state): State<AppState>,
    caller: Caller,
    PathParams((id, label)): PathParams<(Uuid, Uuid)>,
    JsonBody(body): JsonBody<SetTaskLabel>,
) -> Result<StatusCode, ApiError> {
    let task = state.tasks.get(id).await?;
    if task.deleted_at.is_some() {
        return Err(ApiError::not_found("This task is deleted."));
    }
    state.tasks.ensure_editable(&task).await?;
    state
        .task_organization
        .change(
            &task,
            body.revision.unwrap_or(task.revision),
            super::store::AssignmentChange::Label(label, body.selected),
            crate::modules::tasks::task::http::actor(&caller),
        )
        .await?;
    Ok(StatusCode::NO_CONTENT)
}
pub fn routes() -> OpenApiRouter<AppState> {
    OpenApiRouter::new()
        .routes(routes!(get_project_task_organization))
        .routes(routes!(get_task_label_catalog))
        .routes(routes!(create_task_module))
        .routes(routes!(edit_task_module, delete_task_module))
        .routes(routes!(order_task_modules))
        .routes(routes!(create_task_label_group))
        .routes(routes!(edit_task_label_group, delete_task_label_group))
        .routes(routes!(create_task_label))
        .routes(routes!(edit_task_label, delete_task_label))
        .routes(routes!(set_task_module))
        .routes(routes!(set_task_label))
}
