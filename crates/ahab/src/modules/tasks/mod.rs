//! Tasks (RFC 017): a project's work, planned in cycles and a Backlog and
//! shown as a list or a board, handed to agents in sessions.

use utoipa_axum::router::OpenApiRouter;

use crate::server::state::AppState;

pub mod attachment;
pub mod cycle;
pub mod integration;
pub use integration::service::ReferenceService;
pub mod organization;
pub mod session;
pub mod task;
pub use attachment::service::TaskAttachmentService;
pub use cycle::service::CycleService;
pub use organization::service::OrganizationService;
pub use session::service::TaskLinks;

pub use task::model::{Actor, Task, TaskStatus};
pub use task::service::TaskService;

/// Every route of this module, merged.
pub fn routes() -> OpenApiRouter<AppState> {
    OpenApiRouter::new()
        .merge(task::http::routes())
        .merge(cycle::http::routes())
        .merge(session::http::routes())
        .merge(organization::http::routes())
        .merge(integration::http::routes())
        .merge(attachment::http::routes())
}
