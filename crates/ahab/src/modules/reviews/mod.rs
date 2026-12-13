//! Reviews: comparisons of a project's checkouts (through Git, in
//! `projects`) kept with their summary, comments and the chat about them.

use utoipa_axum::router::OpenApiRouter;

use crate::server::state::AppState;

pub mod review;

pub use review::model::Review;
pub use review::service::ReviewService;

/// Every route of this module, merged.
pub fn routes() -> OpenApiRouter<AppState> {
    OpenApiRouter::new().merge(review::http::routes())
}
