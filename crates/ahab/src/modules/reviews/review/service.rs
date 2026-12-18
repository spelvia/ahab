//! Keeping reviews: a comparison started is kept with its comments, which
//! every browser and agent of the server sees.
use super::api::{ReviewCommentInput, ReviewCommentPatch, ReviewInput, ReviewPatch};
use super::model::{
    self, Actor, Author, Comment, CommentKind, Event, EventKind, Reply, Review, ReviewChat,
    ReviewMode, Side,
};
use super::store::ReviewRepository;
use crate::modules::platform::CoreSettingService;
use crate::modules::projects::{ProjectService, ProjectState};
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

/// How long after the server starts the first sweep for old reviews runs.
const FIRST_SWEEP: std::time::Duration = std::time::Duration::from_mins(2);
/// How often reviews are swept after that.
const SWEEP_EVERY: std::time::Duration = std::time::Duration::from_hours(1);

pub struct ReviewService {
    repo: Arc<dyn ReviewRepository>,
    projects: Arc<ProjectService>,
    chats: Arc<ChatService>,
    settings: Arc<CoreSettingService>,
    clock: Arc<dyn Clock>,
}

impl ReviewService {
    pub fn new(
        repo: Arc<dyn ReviewRepository>,
        projects: Arc<ProjectService>,
        chats: Arc<ChatService>,
        settings: Arc<CoreSettingService>,
        clock: Arc<dyn Clock>,
    ) -> Self {
        Self {
            repo,
            projects,
            chats,
            settings,
            clock,
        }
    }

    fn announce(&self, review: &Review) {
        self.projects.bus().publish(
            "reviews.changed",
            json!({"project": review.project_id, "review": review.id}),
        );
    }

    /// Notes what `actor` did to review `review`, for its activity.
    async fn note(
        &self,
        review: Uuid,
        kind: EventKind,
        actor: Actor,
        data: serde_json::Value,
    ) -> Result<(), ServiceError> {
        let event = Event {
            id: Uuid::now_v7(),
            review_id: review,
            kind,
            actor,
            data,
            created_at: self.clock.now(),
        };
        Ok(self.repo.add_event(&event).await?)
    }

    /// What happened to a review besides its comments and replies (and to
    /// its parts, for a review across several repositories), in order.
    pub async fn events(&self, id: Uuid) -> Result<Vec<Event>, ServiceError> {
        let review = self.get(id).await?;
        let mut ids = vec![review.id];
        ids.extend(&review.parts);
        Ok(self.repo.events(&ids).await?)
    }

    /// The review of a comparison: kept from before, or started now.
    /// Starts the comparison's review, or keeps the one it has. A kept review
    /// still named after its head takes the name asked for (a task's title);
    /// a name someone chose stays.
    pub async fn start(
        &self,
        project: Uuid,
        input: ReviewInput,
        actor: Actor,
    ) -> Result<Review, ServiceError> {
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
            archived: None,
            created_at: now,
            updated_at: now,
        };
        let fork = input.fork.as_deref().map(model::fork).transpose()?;
        let mut kept = self.repo.find_or_create(&review).await?;
        if let Some(fork) = fork.filter(|fork| kept.fork.as_ref() != Some(fork)) {
            self.repo.set_fork(kept.id, &fork).await?;
            kept.fork = Some(fork);
        }
        if kept.id != review.id && kept.name == kept.head && kept.name != review.name {
            self.repo.rename(kept.id, &review.name, now).await?;
            self.note(
                kept.id,
                EventKind::Renamed,
                actor,
                json!({"from": kept.name, "to": review.name}),
            )
            .await?;
            kept.name = review.name;
            self.announce(&kept);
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

    /// Changes its name, summary, chat, base or head; what is absent stays.
    pub async fn change(
        &self,
        id: Uuid,
        patch: ReviewPatch,
        actor: Actor,
    ) -> Result<Review, ServiceError> {
        let review = self.get(id).await?;
        let base = patch
            .base
            .map(|base| model::text("base", &base, 255, true))
            .transpose()?
            .filter(|base| *base != review.base);
        let head = patch
            .head
            .map(|head| model::text("head", &head, 255, true))
            .transpose()?
            .filter(|head| *head != review.head);
        let fork = patch.fork.as_deref().map(model::fork).transpose()?;
        if base.is_some() || head.is_some() {
            let base = base.as_ref().unwrap_or(&review.base);
            let head = head.as_ref().unwrap_or(&review.head);
            // One review per comparison: the other one is to be taken apart first.
            let taken = self
                .repo
                .list(review.project_id)
                .await?
                .into_iter()
                .find(|other| {
                    other.id != review.id
                        && other.repository == review.repository
                        && other.base == *base
                        && other.head == *head
                        && other.mode == review.mode
                });
            if let Some(other) = taken {
                let whole = other.part_of.unwrap_or(other.id);
                return Err(ServiceError::Conflict {
                    code: "review_exists",
                    message: format!(
                        "Review {} compares that already (in review {whole}): take it out of \
                         that review, or delete it, first.",
                        other.id
                    ),
                });
            }
        }
        let name = patch
            .name
            .map(|name| model::text("name", &name, 200, true))
            .transpose()?
            .filter(|name| *name != review.name);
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
            self.note(
                id,
                EventKind::Renamed,
                actor,
                json!({"from": review.name, "to": name}),
            )
            .await?;
        }
        if let Some(summary) = summary {
            let written = summary.is_some();
            let had = review.summary.as_ref().map(|old| old.body.as_str());
            if had != summary.as_deref() {
                self.repo.set_summary(id, summary.as_deref(), now).await?;
                self.note(id, EventKind::Summary, actor, json!({"written": written}))
                    .await?;
            }
        }
        if let Some(chat) = chat {
            self.repo.set_chat(id, Some(chat), now).await?;
        }
        if let Some(head) = head {
            self.repo.set_head(id, &head, fork.as_deref(), now).await?;
            self.note(
                id,
                EventKind::Head,
                actor,
                json!({"from": review.head, "to": head}),
            )
            .await?;
        }
        if let Some(base) = base {
            self.repo.set_base(id, &base, fork.as_deref(), now).await?;
            self.note(
                id,
                EventKind::Base,
                actor,
                json!({"from": review.base, "to": base}),
            )
            .await?;
        }
        self.announce(&review);
        self.get(id).await
    }

    /// Takes another repository's comparison into review `id`: its review
    /// (kept from before, or started now) becomes a part of this one.
    pub async fn add_part(
        &self,
        id: Uuid,
        input: ReviewInput,
        actor: Actor,
    ) -> Result<Review, ServiceError> {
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
        let part = self.start(review.project_id, input, actor).await?;
        if !part.parts.is_empty() || part.part_of.is_some() {
            return refuse("That comparison is reviewed on its own already.");
        }
        self.repo
            .add_part(review.id, part.id, self.clock.now())
            .await?;
        self.note(
            review.id,
            EventKind::Part,
            actor,
            json!({"added": part.repository, "review": part.id}),
        )
        .await?;
        self.announce(&review);
        self.get(id).await
    }

    /// Takes review `id`'s own repository out of it, with that
    /// repository's comments: its first part takes its place, and the review
    /// keeps its name, summary, chat, activity and other parts. A review of
    /// one repository has none to take its place: it is deleted instead. An
    /// agent (`actor`) may not drop the person's comments this way.
    pub async fn take_out_own(&self, id: Uuid, actor: Actor) -> Result<Review, ServiceError> {
        let review = self.get(id).await?;
        let Some(&first) = review.parts.first() else {
            return Err(ServiceError::Invalid(vec![FieldError::new(
                "repository",
                "This review has no other repository to take its place: delete it instead.",
            )]));
        };
        if review.part_of.is_some() {
            return Err(ServiceError::Invalid(vec![FieldError::new(
                "repository",
                "This review is a part of another: delete it to take it out.",
            )]));
        }
        if matches!(actor, Actor::Agent(_))
            && self
                .repo
                .comments(id)
                .await?
                .iter()
                .any(|comment| comment.author == Author::Person)
        {
            return Err(ServiceError::Forbidden {
                code: "review_has_comments",
                message: "This repository holds the person's comments: only they take it out."
                    .into(),
            });
        }
        self.repo.take_place(id, first, self.clock.now()).await?;
        self.note(
            id,
            EventKind::Part,
            actor,
            json!({"removed": review.repository, "review": id}),
        )
        .await?;
        self.announce(&review);
        self.get(id).await
    }

    /// Removes a review with its comments; a review across several
    /// repositories goes with its parts, and a part is taken out of the
    /// review it is in. An agent (`agent`) removes a whole review only while
    /// no comment in it is the person's: theirs is never lost to an agent.
    pub async fn delete(&self, id: Uuid, actor: Actor) -> Result<(), ServiceError> {
        let review = self.get(id).await?;
        if matches!(actor, Actor::Agent(_)) && review.part_of.is_none() {
            let mut ids = vec![review.id];
            ids.extend(&review.parts);
            for one in ids {
                let theirs = self
                    .repo
                    .comments(one)
                    .await?
                    .iter()
                    .any(|comment| comment.author == Author::Person);
                if theirs {
                    return Err(ServiceError::Forbidden {
                        code: "review_has_comments",
                        message: "This review holds the person's comments: only they delete \
                                  it. Archive it instead, or take its repositories out."
                            .into(),
                    });
                }
            }
        }
        for part in &review.parts {
            self.repo.delete(*part).await?;
        }
        self.repo.delete(id).await?;
        if let Some(whole) = review.part_of {
            self.note(
                whole,
                EventKind::Part,
                actor,
                json!({"removed": review.repository, "review": review.id}),
            )
            .await?;
        }
        self.announce(&review);
        Ok(())
    }

    /// Archives a review, listed apart until brought back (by hand, or by
    /// new activity on it); a review across several repositories goes with
    /// its parts, and a part takes the review it is in along.
    /// Ahab (`actor`) archives one by itself when it was left alone.
    pub async fn archive(&self, id: Uuid, actor: Actor) -> Result<Review, ServiceError> {
        let mut review = self.get(id).await?;
        if let Some(whole) = review.part_of {
            review = self.get(whole).await?;
        }
        let mut ids = vec![review.id];
        ids.extend(&review.parts);
        self.repo
            .archive(&ids, self.clock.now(), actor == Actor::Ahab)
            .await?;
        self.note(review.id, EventKind::Archived, actor, json!({}))
            .await?;
        self.announce(&review);
        self.get(id).await
    }

    /// Brings an archived review back to the list, with its parts.
    pub async fn unarchive(&self, id: Uuid, actor: Actor) -> Result<Review, ServiceError> {
        let review = self.get(id).await?;
        self.repo.unarchive(id).await?;
        self.note(
            review.part_of.unwrap_or(review.id),
            EventKind::Unarchived,
            actor,
            json!({}),
        )
        .await?;
        self.announce(&review);
        self.get(id).await
    }

    /// Archives every active project's reviews left alone for its reviews
    /// setting `autoArchiveDays` (see [`model::due`]). How many were. A
    /// project that cannot be swept is skipped.
    pub async fn sweep(&self) -> Result<usize, ServiceError> {
        let mut archived = 0;
        for project in self.projects.list(ProjectState::Active).await? {
            match self.sweep_project(project.id).await {
                Ok(count) => archived += count,
                Err(error) => {
                    tracing::warn!(project = %project.id, %error, "cannot archive a project's old reviews");
                }
            }
        }
        Ok(archived)
    }

    async fn sweep_project(&self, project: Uuid) -> Result<usize, ServiceError> {
        let days = self
            .settings
            .get(model::SETTINGS, Some(project))
            .await?
            .effective
            .get(model::ARCHIVE_DAYS)
            .and_then(serde_json::Value::as_i64)
            .unwrap_or(0);
        if days <= 0 {
            return Ok(0);
        }
        let reviews = self.repo.list(project).await?;
        let now = self.clock.now();
        let mut archived = 0;
        for review in &reviews {
            let parts: Vec<Review> = reviews
                .iter()
                .filter(|part| review.parts.contains(&part.id))
                .cloned()
                .collect();
            if !model::due(review, &parts, now, days) {
                continue;
            }
            self.archive(review.id, Actor::Ahab).await?;
            tracing::info!(review = %review.id, %project, days, "archived a review without activity");
            archived += 1;
        }
        Ok(archived)
    }

    /// Sweeps two minutes after the server starts and then every hour, for
    /// as long as it runs.
    pub fn spawn_background(self: &Arc<Self>) {
        let service = Arc::clone(self);
        tokio::spawn(async move {
            let mut every =
                tokio::time::interval_at(tokio::time::Instant::now() + FIRST_SWEEP, SWEEP_EVERY);
            loop {
                every.tick().await;
                if let Err(error) = service.sweep().await {
                    tracing::warn!(%error, "cannot archive old reviews");
                }
            }
        });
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

    /// Adds a comment: the person's, or (`agent`: its session) an agent's
    /// own review of the changes.
    pub async fn add_comment(
        &self,
        review: Uuid,
        input: ReviewCommentInput,
        agent: Option<Uuid>,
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
            author: agent.map_or(Author::Person, Author::Agent),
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
        actor: Actor,
    ) -> Result<Comment, ServiceError> {
        let mut comment = self.repo.comment(id).await?.ok_or_else(comment_not_found)?;
        let review = self.get(comment.review_id).await?;
        if let Some(body) = patch.body {
            comment.body = model::body(&body)?;
        }
        let mut sent = None;
        if let Some(chat) = patch.sent_to {
            let chat = model::text("sentTo", &chat, 500, true)?;
            if comment.sent_to.is_none() {
                sent = Some(chat.clone());
            }
            comment.sent_to = Some(chat);
        }
        comment.updated_at = self.clock.now();
        self.repo.save_comment(&comment).await?;
        if let Some(chat) = sent {
            self.note(
                review.id,
                EventKind::Sent,
                actor,
                json!({"comment": comment.id, "to": chat}),
            )
            .await?;
        }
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
