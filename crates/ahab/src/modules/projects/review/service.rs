//! Keeping reviews: a comparison started is kept with its comments, which
//! every browser and agent of the server sees.
use super::api::{ReviewCommentInput, ReviewCommentPatch, ReviewInput};
use super::model::{self, Comment, Review, ReviewMode, Side};
use super::store::ReviewRepository;
use crate::modules::projects::project::service::ProjectService;
use crate::shared::error::{FieldError, ServiceError};
use crate::shared::time::Clock;
use serde_json::json;
use std::sync::Arc;
use uuid::Uuid;

fn review_not_found() -> ServiceError {
    ServiceError::NotFound {
        code: "review_not_found",
        message: "There is no such review.".into(),
    }
}

fn comment_not_found() -> ServiceError {
    ServiceError::NotFound {
        code: "review_comment_not_found",
        message: "There is no such review comment.".into(),
    }
}

pub struct ReviewService {
    repo: Arc<dyn ReviewRepository>,
    projects: Arc<ProjectService>,
    clock: Arc<dyn Clock>,
}

impl ReviewService {
    pub fn new(
        repo: Arc<dyn ReviewRepository>,
        projects: Arc<ProjectService>,
        clock: Arc<dyn Clock>,
    ) -> Self {
        Self {
            repo,
            projects,
            clock,
        }
    }

    fn announce(&self, review: &Review) {
        self.projects.bus().publish(
            "reviews.changed",
            json!({"project": review.project_id, "review": review.id}),
        );
    }

    /// The review of a comparison: kept from before, or started now.
    pub async fn start(&self, project: Uuid, input: ReviewInput) -> Result<Review, ServiceError> {
        self.projects.get(project).await?;
        let mode = match input.mode.as_str() {
            "pullRequest" => ReviewMode::PullRequest,
            "direct" => ReviewMode::Direct,
            _ => {
                return Err(ServiceError::Invalid(vec![FieldError::new(
                    "mode",
                    "Choose pullRequest or direct.",
                )]));
            }
        };
        let now = self.clock.now();
        let session = match input.session_id {
            Some(id) => Some((
                id,
                model::text(
                    "sessionTitle",
                    input.session_title.as_deref().unwrap_or_default(),
                    500,
                    false,
                )?,
            )),
            None => None,
        };
        let review = Review {
            id: Uuid::now_v7(),
            project_id: project,
            repository: model::repository(input.repository.as_deref().unwrap_or_default())?,
            name: model::text("name", &input.name, 200, true)?,
            base: model::text("base", &input.base, 255, true)?,
            head: model::text(
                "head",
                input.head.as_deref().unwrap_or_default(),
                255,
                false,
            )?,
            mode,
            fork: None,
            session,
            comments: 0,
            unsent: 0,
            created_at: now,
            updated_at: now,
        };
        let fork = input.fork.as_deref().map(model::fork).transpose()?;
        let mut kept = self.repo.find_or_create(&review).await?;
        if let Some(fork) = fork.filter(|fork| kept.fork.as_ref() != Some(fork)) {
            self.repo.set_fork(kept.id, &fork).await?;
            kept.fork = Some(fork);
        }
        if kept.id == review.id {
            self.announce(&kept);
        }
        Ok(kept)
    }

    pub async fn get(&self, id: Uuid) -> Result<Review, ServiceError> {
        self.repo.get(id).await?.ok_or_else(review_not_found)
    }

    pub async fn list(&self, project: Uuid) -> Result<Vec<Review>, ServiceError> {
        self.projects.get(project).await?;
        Ok(self.repo.list(project).await?)
    }

    pub async fn rename(&self, id: Uuid, name: &str) -> Result<Review, ServiceError> {
        let review = self.get(id).await?;
        let name = model::text("name", name, 200, true)?;
        self.repo.rename(id, &name, self.clock.now()).await?;
        self.announce(&review);
        self.get(id).await
    }

    pub async fn delete(&self, id: Uuid) -> Result<(), ServiceError> {
        let review = self.get(id).await?;
        self.repo.delete(id).await?;
        self.announce(&review);
        Ok(())
    }

    pub async fn comments(&self, review: Uuid) -> Result<Vec<Comment>, ServiceError> {
        self.get(review).await?;
        Ok(self.repo.comments(review).await?)
    }

    /// A comment's review, for checking whose project it is in.
    pub async fn comment_review(&self, comment: Uuid) -> Result<Review, ServiceError> {
        let comment = self
            .repo
            .comment(comment)
            .await?
            .ok_or_else(comment_not_found)?;
        self.get(comment.review_id).await
    }

    pub async fn add_comment(
        &self,
        review: Uuid,
        input: ReviewCommentInput,
    ) -> Result<Comment, ServiceError> {
        let found = self.get(review).await?;
        let (start_line, end_line) = model::lines(input.start_line, input.end_line)?;
        let now = self.clock.now();
        let comment = Comment {
            id: Uuid::now_v7(),
            review_id: review,
            path: model::text("path", &input.path, 4096, true)?,
            side: Side::parse(&input.side),
            start_line,
            end_line,
            diff: model::diff(&input.diff)?,
            body: model::body(&input.body)?,
            head_commit: model::commit(input.head_commit.as_deref())?,
            sent_to: input
                .sent_to
                .map(|chat| model::text("sentTo", &chat, 500, true))
                .transpose()?,
            created_at: now,
            updated_at: now,
        };
        self.repo.add_comment(&comment).await?;
        self.announce(&found);
        Ok(comment)
    }

    pub async fn change_comment(
        &self,
        id: Uuid,
        patch: ReviewCommentPatch,
    ) -> Result<Comment, ServiceError> {
        let mut comment = self.repo.comment(id).await?.ok_or_else(comment_not_found)?;
        let review = self.get(comment.review_id).await?;
        if let Some(body) = patch.body {
            comment.body = model::body(&body)?;
        }
        if let Some(chat) = patch.sent_to {
            comment.sent_to = Some(model::text("sentTo", &chat, 500, true)?);
        }
        comment.updated_at = self.clock.now();
        self.repo.save_comment(&comment).await?;
        self.announce(&review);
        Ok(comment)
    }

    pub async fn delete_comment(&self, id: Uuid) -> Result<(), ServiceError> {
        let comment = self.repo.comment(id).await?.ok_or_else(comment_not_found)?;
        let review = self.get(comment.review_id).await?;
        self.repo.delete_comment(&comment, self.clock.now()).await?;
        self.announce(&review);
        Ok(())
    }
}
