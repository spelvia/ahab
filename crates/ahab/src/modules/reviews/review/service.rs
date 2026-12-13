//! Keeping reviews: a comparison started is kept with its comments, which
//! every browser and agent of the server sees.
use super::api::{ReviewCommentInput, ReviewCommentPatch, ReviewInput, ReviewPatch};
use super::model::{
    self, Author, Comment, CommentKind, Reply, Review, ReviewChat, ReviewMode, Side,
};
use super::store::ReviewRepository;
use crate::modules::projects::ProjectService;
use crate::modules::sessions::ChatService;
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

fn reply_not_found() -> ServiceError {
    ServiceError::NotFound {
        code: "review_reply_not_found",
        message: "There is no such reply.".into(),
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
    chats: Arc<ChatService>,
    clock: Arc<dyn Clock>,
}

impl ReviewService {
    pub fn new(
        repo: Arc<dyn ReviewRepository>,
        projects: Arc<ProjectService>,
        chats: Arc<ChatService>,
        clock: Arc<dyn Clock>,
    ) -> Self {
        Self {
            repo,
            projects,
            chats,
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
            summary: None,
            chat: None,
            comments: 0,
            unsent: 0,
            questions: 0,
            parts: Vec::new(),
            part_of: None,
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

    /// Changes its name, summary or chat; what is absent stays.
    pub async fn change(&self, id: Uuid, patch: ReviewPatch) -> Result<Review, ServiceError> {
        let review = self.get(id).await?;
        let name = patch
            .name
            .map(|name| model::text("name", &name, 200, true))
            .transpose()?;
        let summary = patch
            .summary
            .map(|text| model::summary(&text))
            .transpose()?;
        let chat = match patch.chat {
            Some(input) => {
                let chat = self.chats.get(input.chat_id).await?;
                if chat.project_id != review.project_id || chat.session_id != input.session_id {
                    return Err(ServiceError::Invalid(vec![FieldError::new(
                        "chat",
                        "Choose a chat of this review's project.",
                    )]));
                }
                Some(ReviewChat {
                    session_id: chat.session_id,
                    chat_id: chat.id,
                })
            }
            None => None,
        };
        let now = self.clock.now();
        if let Some(name) = name {
            self.repo.rename(id, &name, now).await?;
        }
        if let Some(summary) = summary {
            self.repo.set_summary(id, summary.as_deref(), now).await?;
        }
        if let Some(chat) = chat {
            self.repo.set_chat(id, Some(chat), now).await?;
        }
        self.announce(&review);
        self.get(id).await
    }

    /// Takes another repository's comparison into review `id`: its review
    /// (kept from before, or started now) becomes a part of this one.
    pub async fn add_part(&self, id: Uuid, input: ReviewInput) -> Result<Review, ServiceError> {
        let review = self.get(id).await?;
        let refuse = |message: &str| {
            Err(ServiceError::Invalid(vec![FieldError::new(
                "repository",
                message,
            )]))
        };
        if review.part_of.is_some() {
            return refuse("This review is a part of another: add the repository to that one.");
        }
        // Checked before its review starts, so a refused one leaves none behind.
        let repository = model::repository(input.repository.as_deref().unwrap_or_default())?;
        if repository == review.repository {
            return refuse("That repository is in this review already.");
        }
        for other in &review.parts {
            let other = self.get(*other).await?;
            if other.repository != repository {
                continue;
            }
            // The same comparison again: taken in already.
            let head = input.head.as_deref().unwrap_or_default();
            return if other.base == input.base && other.head == head {
                Ok(review)
            } else {
                refuse("That repository is in this review already.")
            };
        }
        let part = self.start(review.project_id, input).await?;
        if !part.parts.is_empty() || part.part_of.is_some() {
            return refuse("That comparison is reviewed on its own already.");
        }
        self.repo
            .add_part(review.id, part.id, self.clock.now())
            .await?;
        self.announce(&review);
        self.get(id).await
    }

    /// Removes a review with its comments; a review across several
    /// repositories goes with its parts.
    pub async fn delete(&self, id: Uuid) -> Result<(), ServiceError> {
        let review = self.get(id).await?;
        for part in &review.parts {
            self.repo.delete(*part).await?;
        }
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
        let (path, start_line, end_line) =
            model::anchor(&input.path, input.start_line, input.end_line)?;
        let now = self.clock.now();
        let comment = Comment {
            id: Uuid::now_v7(),
            review_id: review,
            diff: if path.is_empty() {
                String::new()
            } else {
                model::diff(&input.diff)?
            },
            path,
            side: Side::parse(&input.side),
            start_line,
            end_line,
            kind: CommentKind::input(input.kind.as_deref())?,
            replies: Vec::new(),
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

    /// Replies to a comment: as a person, or as the agent of `session`.
    pub async fn reply(
        &self,
        comment: Uuid,
        body: &str,
        session: Option<Uuid>,
    ) -> Result<Reply, ServiceError> {
        let found = self
            .repo
            .comment(comment)
            .await?
            .ok_or_else(comment_not_found)?;
        let review = self.get(found.review_id).await?;
        let now = self.clock.now();
        let reply = Reply {
            id: Uuid::now_v7(),
            comment_id: comment,
            author: session.map_or(Author::Person, Author::Agent),
            body: model::body(body)?,
            created_at: now,
            updated_at: now,
        };
        self.repo.add_reply(&reply, review.id).await?;
        self.announce(&review);
        Ok(reply)
    }

    /// A reply's review, for checking whose project it is in.
    pub async fn reply_review(&self, reply: Uuid) -> Result<Review, ServiceError> {
        let (_, review) = self.repo.reply(reply).await?.ok_or_else(reply_not_found)?;
        self.get(review).await
    }

    pub async fn delete_reply(&self, id: Uuid) -> Result<(), ServiceError> {
        let (_, review) = self.repo.reply(id).await?.ok_or_else(reply_not_found)?;
        let review = self.get(review).await?;
        self.repo
            .delete_reply(id, review.id, self.clock.now())
            .await?;
        self.announce(&review);
        Ok(())
    }
}
