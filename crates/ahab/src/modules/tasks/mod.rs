//! Tasks (RFC 017): a project's work on a board or in a list, handed to
//! agents in sessions.

use utoipa_axum::router::OpenApiRouter;

use crate::server::state::AppState;

pub mod task;

pub use task::model::{Actor, Task, TaskStatus};
pub use task::service::TaskService;

/// Every route of this module, merged.
pub fn routes() -> OpenApiRouter<AppState> {
    OpenApiRouter::new().merge(task::http::routes())
}
