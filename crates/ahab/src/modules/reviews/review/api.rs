use super::model::{Comment, Event, Reply, Review};
use serde::{Deserialize, Serialize};
use time::OffsetDateTime;
use utoipa::ToSchema;
use uuid::Uuid;

/// A comparison to review; one that is kept already is answered instead.
#[derive(Deserialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct ReviewInput {
    /// The checkout's path within the project; empty or absent for the project's own.
    pub repository: Option<String>,
    /// Its name, as windows show it.
    pub name: String,
    pub base: String,
    /// A branch (the review follows it), tag or commit; absent for the files as they are.
    pub head: Option<String>,
    /// `pullRequest` (the head's changes since it left the base) or `direct`.
    pub mode: String,
    /// Where the head left the base (a commit's hash), as the comparison
    /// shows it now that the head has changes of its own: kept, so the
    /// review still shows them once the head is merged into the base.
    pub fork: Option<String>,
    /// The chat its comments go to, by default.
    pub session_id: Option<Uuid>,
    pub session_title: Option<String>,
}

#[derive(Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct ReviewSession {
    pub session_id: Uuid,
    pub title: String,
}

#[derive(Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct ReviewSummary {
    /// Markdown.
    pub body: String,
    #[serde(with = "crate::shared::time::rfc3339")]
    pub updated_at: OffsetDateTime,
}

/// The chat about a review, and the session it is in.
#[derive(Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct ReviewChatDto {
    pub session_id: Uuid,
    pub chat_id: Uuid,
}

#[derive(Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct ReviewDto {
    pub id: Uuid,
    pub project_id: Uuid,
    pub repository: Option<String>,
    pub name: String,
    pub base: String,
    pub head: Option<String>,
    pub mode: String,
    /// Where the head left the base, last seen: give it to a comparison
    /// as `since`.
    pub fork: Option<String>,
    pub session: Option<ReviewSession>,
    /// What its changes do, in Markdown; absent until one is written.
    #[serde(default)]
    pub summary: Option<ReviewSummary>,
    /// The session it talks with: where its comments go, its summary is
    /// written and its agent reviews.
    #[serde(default)]
    pub chat: Option<ReviewChatDto>,
    /// How many comments it has, and how many of the person's are pending:
    /// not sent to a session yet (questions of earlier releases were asked
    /// as they were written).
    pub comments: i64,
    pub unsent: i64,
    /// Its questions the agent has not answered yet.
    #[serde(default)]
    pub questions: i64,
    /// The reviews of other repositories' comparisons it takes in, in
    /// order: a review across several repositories.
    #[serde(default)]
    pub parts: Vec<Uuid>,
    /// The review this one is a part of, if it is one.
    #[serde(default)]
    pub part_of: Option<Uuid>,
    /// When it was archived, if it is: listed apart until brought back by
    /// hand or by new activity on it.
    #[serde(default, with = "crate::shared::time::rfc3339::option")]
    pub archived_at: Option<OffsetDateTime>,
    /// Archived by Ahab after a while without activity (the reviews setting
    /// `autoArchiveDays`), not by hand; absent when not.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub auto_archived: bool,
    #[serde(with = "crate::shared::time::rfc3339")]
    pub created_at: OffsetDateTime,
    #[serde(with = "crate::shared::time::rfc3339")]
    pub updated_at: OffsetDateTime,
}

impl From<Review> for ReviewDto {
    fn from(review: Review) -> Self {
        Self {
            id: review.id,
            project_id: review.project_id,
            repository: (!review.repository.is_empty()).then_some(review.repository),
            name: review.name,
            base: review.base,
            head: (!review.head.is_empty()).then_some(review.head),
            mode: review.mode.as_str().into(),
            fork: review.fork,
            session: review
                .session
                .map(|(session_id, title)| ReviewSession { session_id, title }),
            summary: review.summary.map(|summary| ReviewSummary {
                body: summary.body,
                updated_at: summary.updated_at,
            }),
            chat: review.chat.map(|chat| ReviewChatDto {
                session_id: chat.session_id,
                chat_id: chat.chat_id,
            }),
            comments: review.comments,
            unsent: review.unsent,
            questions: review.questions,
            parts: review.parts,
            part_of: review.part_of,
            archived_at: review.archived.map(|archived| archived.at),
            auto_archived: review.archived.is_some_and(|archived| archived.automatic),
            created_at: review.created_at,
            updated_at: review.updated_at,
        }
    }
}

#[derive(Serialize, ToSchema)]
pub struct ReviewList {
    /// The most recently changed first.
    pub items: Vec<ReviewDto>,
}

#[derive(Deserialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct ReviewPatch {
    pub name: Option<String>,
    /// Its summary, in Markdown; empty clears it.
    pub summary: Option<String>,
    /// The chat about it: one of this project's.
    pub chat: Option<ReviewChatDto>,
    /// What it compares with, another branch: a review started on the wrong
    /// one. Its comments stay. Refused (`review_exists`) when another review
    /// compares that already.
    pub base: Option<String>,
    /// With `base` or `head`: the commit the work starts after there
    /// (where the head leaves the base); absent, the fork kept is forgotten.
    pub fork: Option<String>,
    /// What it compares, another branch or commit: its comments stay.
    /// Refused (`review_exists`) when another review compares that already.
    #[serde(default)]
    pub head: Option<String>,
}

#[derive(Deserialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct ReviewCommentInput {
    /// Relative to the checkout; empty for a comment on the review as a
    /// whole (its lines are then 0 and its diff empty).
    pub path: String,
    /// `new` (the head's lines) or `old` (the base's).
    pub side: String,
    pub start_line: i64,
    pub end_line: i64,
    /// The lines chosen, as unified diff text.
    pub diff: String,
    /// `review` (feedback or a change; the default) or `question` (about
    /// how the code works, for the agent to answer).
    pub kind: Option<String>,
    pub body: String,
    /// The head's commit it was written on, when known.
    pub head_commit: Option<String>,
    /// The chat it was sent to already (bringing older comments in).
    pub sent_to: Option<String>,
}

#[derive(Deserialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct ReviewCommentPatch {
    pub body: Option<String>,
    /// The chat it was sent to.
    pub sent_to: Option<String>,
}

#[derive(Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct ReviewCommentDto {
    pub id: Uuid,
    pub review_id: Uuid,
    pub path: String,
    pub side: String,
    pub start_line: i64,
    pub end_line: i64,
    pub diff: String,
    pub body: String,
    pub head_commit: Option<String>,
    pub sent_to: Option<String>,
    /// `review` or `question`.
    pub kind: String,
    /// `person`, or `agent`: an agent's own review of the changes, written
    /// from its session.
    #[serde(default)]
    pub author: Option<String>,
    pub session_id: Option<Uuid>,
    /// In the order they were written.
    pub replies: Vec<ReviewReplyDto>,
    #[serde(with = "crate::shared::time::rfc3339")]
    pub created_at: OffsetDateTime,
    #[serde(with = "crate::shared::time::rfc3339")]
    pub updated_at: OffsetDateTime,
}

#[derive(Deserialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct ReviewReplyInput {
    pub body: String,
}

#[derive(Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct ReviewReplyDto {
    pub id: Uuid,
    pub comment_id: Uuid,
    /// `person`, or `agent` (with the session it wrote from).
    pub author: String,
    pub session_id: Option<Uuid>,
    pub body: String,
    #[serde(with = "crate::shared::time::rfc3339")]
    pub created_at: OffsetDateTime,
    #[serde(with = "crate::shared::time::rfc3339")]
    pub updated_at: OffsetDateTime,
}

impl From<Reply> for ReviewReplyDto {
    fn from(reply: Reply) -> Self {
        Self {
            id: reply.id,
            comment_id: reply.comment_id,
            author: reply.author.as_str().into(),
            session_id: reply.author.session(),
            body: reply.body,
            created_at: reply.created_at,
            updated_at: reply.updated_at,
        }
    }
}

impl From<Comment> for ReviewCommentDto {
    fn from(comment: Comment) -> Self {
        Self {
            id: comment.id,
            review_id: comment.review_id,
            path: comment.path,
            side: comment.side.as_str().into(),
            start_line: comment.start_line,
            end_line: comment.end_line,
            diff: comment.diff,
            body: comment.body,
            head_commit: comment.head_commit,
            sent_to: comment.sent_to,
            kind: comment.kind.as_str().into(),
            author: Some(comment.author.as_str().into()),
            session_id: comment.author.session(),
            replies: comment.replies.into_iter().map(Into::into).collect(),
            created_at: comment.created_at,
            updated_at: comment.updated_at,
        }
    }
}

#[derive(Serialize, ToSchema)]
pub struct ReviewCommentList {
    /// In the order they were written.
    pub items: Vec<ReviewCommentDto>,
}

/// Something that happened to a review besides its comments and replies.
#[derive(Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct ReviewEventDto {
    pub id: Uuid,
    /// The review it happened to: this one, or one of its parts.
    pub review_id: Uuid,
    /// `summary` (`written`), `renamed` (`from`, `to`), `base` and `head`
    /// (`from`, `to`), `part` (`added` or `removed`: the repository, with its
    /// `review`), `archived`, `unarchived` or `sent` (`comment`, `to`: the
    /// chat).
    pub kind: String,
    /// `person`, `agent` (with its session) or `ahab`, by itself.
    pub actor: String,
    pub session_id: Option<Uuid>,
    /// Its details, by kind.
    #[schema(value_type = Object)]
    pub data: serde_json::Value,
    #[serde(with = "crate::shared::time::rfc3339")]
    pub created_at: OffsetDateTime,
}

impl From<Event> for ReviewEventDto {
    fn from(event: Event) -> Self {
        Self {
            id: event.id,
            review_id: event.review_id,
            kind: event.kind.as_str().into(),
            actor: event.actor.as_str().into(),
            session_id: event.actor.session(),
            data: event.data,
            created_at: event.created_at,
        }
    }
}

#[derive(Serialize, ToSchema)]
pub struct ReviewEventList {
    /// In the order they happened.
    pub items: Vec<ReviewEventDto>,
}
