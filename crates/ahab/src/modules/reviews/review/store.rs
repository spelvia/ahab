use super::model::{
    Actor, Archived, Author, Comment, CommentKind, Event, EventKind, Reply, Review, ReviewChat,
    ReviewMode, Side, Summary,
};
use crate::shared::{
    database::{Db, RowExt, json_text, unknown_format},
    error::RepoError,
    time::to_unix_micros,
};
use async_trait::async_trait;
use time::OffsetDateTime;
use uuid::Uuid;

#[async_trait]
pub trait ReviewRepository: Send + Sync {
    /// The review of `review`'s comparison: the one kept already (its
    /// session updated when one is given), or `review` itself, saved.
    async fn find_or_create(&self, review: &Review) -> Result<Review, RepoError>;
    /// Notes where the head of review `id` left its base.
    async fn set_fork(&self, id: Uuid, fork: &str) -> Result<(), RepoError>;
    async fn get(&self, id: Uuid) -> Result<Option<Review>, RepoError>;
    async fn list(&self, project: Uuid) -> Result<Vec<Review>, RepoError>;
    async fn rename(&self, id: Uuid, name: &str, now: OffsetDateTime) -> Result<(), RepoError>;
    /// Compares review `id` with another base, from `fork` there (none: forgotten).
    async fn set_base(
        &self,
        id: Uuid,
        base: &str,
        fork: Option<&str>,
        now: OffsetDateTime,
    ) -> Result<(), RepoError>;
    /// Compares review `id`'s base with another head, from `fork` there
    /// (none: forgotten).
    async fn set_head(
        &self,
        id: Uuid,
        head: &str,
        fork: Option<&str>,
        now: OffsetDateTime,
    ) -> Result<(), RepoError>;
    async fn delete(&self, id: Uuid) -> Result<(), RepoError>;
    /// Takes review `whole`'s own repository out of it: its part `part`
    /// takes its place (its comparison, comments, fork and activity), and
    /// `whole` keeps its ID, name, summary, chat and the rest of its parts.
    async fn take_place(
        &self,
        whole: Uuid,
        part: Uuid,
        now: OffsetDateTime,
    ) -> Result<(), RepoError>;
    async fn comments(&self, review: Uuid) -> Result<Vec<Comment>, RepoError>;
    async fn comment(&self, id: Uuid) -> Result<Option<Comment>, RepoError>;
    async fn add_comment(&self, comment: &Comment) -> Result<(), RepoError>;
    async fn save_comment(&self, comment: &Comment) -> Result<(), RepoError>;
    async fn delete_comment(&self, comment: &Comment, now: OffsetDateTime)
    -> Result<(), RepoError>;
    /// Writes review `id`'s summary, or clears it.
    async fn set_summary(
        &self,
        id: Uuid,
        summary: Option<&str>,
        now: OffsetDateTime,
    ) -> Result<(), RepoError>;
    /// Notes the chat about review `id`, or forgets it.
    async fn set_chat(
        &self,
        id: Uuid,
        chat: Option<ReviewChat>,
        now: OffsetDateTime,
    ) -> Result<(), RepoError>;
    /// A reply, with the review its comment is on.
    async fn reply(&self, id: Uuid) -> Result<Option<(Reply, Uuid)>, RepoError>;
    async fn add_reply(&self, reply: &Reply, review: Uuid) -> Result<(), RepoError>;
    async fn delete_reply(
        &self,
        id: Uuid,
        review: Uuid,
        now: OffsetDateTime,
    ) -> Result<(), RepoError>;
    /// Makes review `part` the last part of review `id`.
    async fn add_part(&self, id: Uuid, part: Uuid, now: OffsetDateTime) -> Result<(), RepoError>;
    /// Archives reviews `ids` at `at` (`automatic`: Ahab did, by itself).
    async fn archive(
        &self,
        ids: &[Uuid],
        at: OffsetDateTime,
        automatic: bool,
    ) -> Result<(), RepoError>;
    /// Brings review `id` back, with the review it is part of and their parts.
    async fn unarchive(&self, id: Uuid) -> Result<(), RepoError>;
    async fn add_event(&self, event: &Event) -> Result<(), RepoError>;
    /// What happened to reviews `ids`, in order; kinds of a later release
    /// are left out.
    async fn events(&self, ids: &[Uuid]) -> Result<Vec<Event>, RepoError>;
}

pub struct DbReviews(pub Db);

/// A query of reviews with their counts; `$tail` filters and orders them.
macro_rules! reviews {
    ($tail:literal) => {
        concat!(
            "SELECT r.id, r.project_id, r.repository, r.name, r.base, r.head, r.mode,
             r.session_id, r.session_title, r.created_at, r.updated_at,
             (SELECT f.fork FROM review_forks f WHERE f.review_id = r.id) AS fork,
             (SELECT s.body FROM review_summaries s WHERE s.review_id = r.id) AS summary,
             (SELECT s.updated_at FROM review_summaries s WHERE s.review_id = r.id)
              AS summary_at,
             (SELECT h.session_id FROM review_chats h WHERE h.review_id = r.id) AS chat_session,
             (SELECT h.chat_id FROM review_chats h WHERE h.review_id = r.id) AS chat_id,
             (SELECT COUNT(*) FROM review_comments c WHERE c.review_id = r.id) AS comments,
             (SELECT COUNT(*) FROM review_comments c
              WHERE c.review_id = r.id AND c.sent_to IS NULL
              AND NOT EXISTS (SELECT 1 FROM review_comment_kinds k
                              WHERE k.comment_id = c.id AND k.kind = 'question')
              AND NOT EXISTS (SELECT 1 FROM review_comment_authors w
                              WHERE w.comment_id = c.id)) AS unsent,
             (SELECT COUNT(*) FROM review_comments c
              JOIN review_comment_kinds k ON k.comment_id = c.id AND k.kind = 'question'
              WHERE c.review_id = r.id
              AND NOT EXISTS (SELECT 1 FROM review_replies p
                              WHERE p.comment_id = c.id AND p.author = 'agent')) AS questions,
             (SELECT t.review_id FROM review_parts t WHERE t.part_id = r.id) AS part_of,
             (SELECT a.archived_at FROM review_archives a WHERE a.review_id = r.id)
              AS archived_at,
             COALESCE((SELECT CAST(a.automatic AS INTEGER) FROM review_archives a
                       WHERE a.review_id = r.id), 0) AS archived_automatic
             FROM reviews r ",
            $tail
        )
    };
}

fn read_review(row: &sqlx::any::AnyRow) -> Result<Review, RepoError> {
    let session_title: Option<String> = row.value("session_title")?;
    let summary: Option<String> = row.value("summary")?;
    let summary = match summary {
        Some(body) => Some(Summary {
            body,
            updated_at: row.time("summary_at")?,
        }),
        None => None,
    };
    let chat = match (row.opt_uuid("chat_session")?, row.opt_uuid("chat_id")?) {
        (Some(session_id), Some(chat_id)) => Some(ReviewChat {
            session_id,
            chat_id,
        }),
        _ => None,
    };
    Ok(Review {
        id: row.uuid("id")?,
        project_id: row.uuid("project_id")?,
        repository: row.value("repository")?,
        name: row.value("name")?,
        base: row.value("base")?,
        head: row.value("head")?,
        mode: ReviewMode::parse(&row.value::<String>("mode")?),
        fork: row.value("fork")?,
        session: row
            .opt_uuid("session_id")?
            .map(|id| (id, session_title.unwrap_or_default())),
        summary,
        chat,
        comments: row.value("comments")?,
        unsent: row.value("unsent")?,
        questions: row.value("questions")?,
        parts: Vec::new(),
        part_of: row.opt_uuid("part_of")?,
        archived: match row.opt_time("archived_at")? {
            Some(at) => Some(Archived {
                at,
                automatic: row.flag("archived_automatic")?,
            }),
            None => None,
        },
        created_at: row.time("created_at")?,
        updated_at: row.time("updated_at")?,
    })
}

fn read_comment(row: &sqlx::any::AnyRow) -> Result<Comment, RepoError> {
    Ok(Comment {
        id: row.uuid("id")?,
        review_id: row.uuid("review_id")?,
        path: row.value("path")?,
        side: Side::parse(&row.value::<String>("side")?),
        start_line: row.value("start_line")?,
        end_line: row.value("end_line")?,
        diff: row.value("diff")?,
        body: row.value("body")?,
        head_commit: row.value("head_commit")?,
        sent_to: row.value("sent_to")?,
        kind: CommentKind::parse(row.value::<Option<String>>("kind")?.as_deref()),
        author: match row.opt_uuid("author_session")? {
            Some(session) => Author::Agent(session),
            None => Author::Person,
        },
        replies: Vec::new(),
        created_at: row.time("created_at")?,
        updated_at: row.time("updated_at")?,
    })
}

fn read_reply(row: &sqlx::any::AnyRow) -> Result<Reply, RepoError> {
    Ok(Reply {
        id: row.uuid("id")?,
        comment_id: row.uuid("comment_id")?,
        author: Author::parse(&row.value::<String>("author")?, row.opt_uuid("session_id")?),
        body: row.value("body")?,
        created_at: row.time("created_at")?,
        updated_at: row.time("updated_at")?,
    })
}

/// A query of replies; `$tail` filters and orders them.
macro_rules! replies {
    ($tail:literal) => {
        concat!(
            "SELECT id, comment_id, author, session_id, body, created_at, updated_at
             FROM review_replies ",
            $tail
        )
    };
}

/// A query of comments; `$tail` filters and orders them.
macro_rules! comments {
    ($tail:literal) => {
        concat!(
            "SELECT c.id, c.review_id, c.path, c.side, c.start_line, c.end_line, c.diff,
             c.body, c.head_commit, c.sent_to, c.created_at, c.updated_at,
             (SELECT k.kind FROM review_comment_kinds k WHERE k.comment_id = c.id) AS kind,
             (SELECT a.session_id FROM review_comment_authors a WHERE a.comment_id = c.id)
              AS author_session
             FROM review_comments c ",
            $tail
        )
    };
}

impl DbReviews {
    /// Fills in each review's parts, in order (`project`: the reviews' project).
    async fn with_parts(
        &self,
        project: Uuid,
        mut reviews: Vec<Review>,
    ) -> Result<Vec<Review>, RepoError> {
        let rows = sqlx::query(
            "SELECT t.review_id, t.part_id FROM review_parts t
             JOIN reviews r ON r.id = t.review_id
             WHERE r.project_id = $1 ORDER BY t.position, t.part_id",
        )
        .bind(project.to_string())
        .fetch_all(&self.0)
        .await?;
        for row in rows {
            let (review, part) = (row.uuid("review_id")?, row.uuid("part_id")?);
            if let Some(found) = reviews.iter_mut().find(|item| item.id == review) {
                found.parts.push(part);
            }
        }
        Ok(reviews)
    }

    async fn one_with_parts(&self, mut review: Review) -> Result<Review, RepoError> {
        review.parts = sqlx::query(
            "SELECT part_id FROM review_parts WHERE review_id = $1 ORDER BY position, part_id",
        )
        .bind(review.id.to_string())
        .fetch_all(&self.0)
        .await?
        .iter()
        .map(|row| row.uuid("part_id"))
        .collect::<Result<_, _>>()?;
        Ok(review)
    }

    /// Activity on review `review`: its time, and it is archived no more.
    async fn touch(&self, review: Uuid, now: OffsetDateTime) -> Result<(), RepoError> {
        sqlx::query("UPDATE reviews SET updated_at=$1 WHERE id=$2")
            .bind(to_unix_micros(now))
            .bind(review.to_string())
            .execute(&self.0)
            .await?;
        self.unarchive(review).await
    }
}

#[async_trait]
impl ReviewRepository for DbReviews {
    async fn find_or_create(&self, review: &Review) -> Result<Review, RepoError> {
        let (session, title) = review.session.as_ref().map_or((None, None), |(id, title)| {
            (Some(id.to_string()), Some(title.clone()))
        });
        sqlx::query(
            "INSERT INTO reviews (id, project_id, repository, name, base, head, mode,
             session_id, session_title, created_at, updated_at)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $10)
             ON CONFLICT (project_id, repository, base, head, mode) DO NOTHING",
        )
        .bind(review.id.to_string())
        .bind(review.project_id.to_string())
        .bind(&review.repository)
        .bind(&review.name)
        .bind(&review.base)
        .bind(&review.head)
        .bind(review.mode.as_str())
        .bind(&session)
        .bind(&title)
        .bind(to_unix_micros(review.created_at))
        .execute(&self.0)
        .await?;
        // Started again from a chat: its comments go there now.
        if session.is_some() {
            sqlx::query(
                "UPDATE reviews SET session_id=$1, session_title=$2
                 WHERE project_id=$3 AND repository=$4 AND base=$5 AND head=$6 AND mode=$7",
            )
            .bind(&session)
            .bind(&title)
            .bind(review.project_id.to_string())
            .bind(&review.repository)
            .bind(&review.base)
            .bind(&review.head)
            .bind(review.mode.as_str())
            .execute(&self.0)
            .await?;
        }
        let row = sqlx::query(reviews!(
            "WHERE r.project_id=$1 AND r.repository=$2 AND r.base=$3 AND r.head=$4 AND r.mode=$5"
        ))
        .bind(review.project_id.to_string())
        .bind(&review.repository)
        .bind(&review.base)
        .bind(&review.head)
        .bind(review.mode.as_str())
        .fetch_one(&self.0)
        .await?;
        self.one_with_parts(read_review(&row)?).await
    }
    async fn set_fork(&self, id: Uuid, fork: &str) -> Result<(), RepoError> {
        sqlx::query(
            "INSERT INTO review_forks (review_id, fork) VALUES ($1, $2)
             ON CONFLICT (review_id) DO UPDATE SET fork=$2",
        )
        .bind(id.to_string())
        .bind(fork)
        .execute(&self.0)
        .await?;
        Ok(())
    }
    async fn get(&self, id: Uuid) -> Result<Option<Review>, RepoError> {
        let found = sqlx::query(reviews!("WHERE r.id=$1"))
            .bind(id.to_string())
            .fetch_optional(&self.0)
            .await?
            .as_ref()
            .map(read_review)
            .transpose()?;
        match found {
            Some(review) => Ok(Some(self.one_with_parts(review).await?)),
            None => Ok(None),
        }
    }
    async fn list(&self, project: Uuid) -> Result<Vec<Review>, RepoError> {
        let reviews = sqlx::query(reviews!(
            "WHERE r.project_id=$1 ORDER BY r.updated_at DESC, r.id"
        ))
        .bind(project.to_string())
        .fetch_all(&self.0)
        .await?
        .iter()
        .map(read_review)
        .collect::<Result<Vec<_>, _>>()?;
        self.with_parts(project, reviews).await
    }
    async fn rename(&self, id: Uuid, name: &str, now: OffsetDateTime) -> Result<(), RepoError> {
        sqlx::query("UPDATE reviews SET name=$1 WHERE id=$2")
            .bind(name)
            .bind(id.to_string())
            .execute(&self.0)
            .await?;
        self.touch(id, now).await
    }
    async fn set_base(
        &self,
        id: Uuid,
        base: &str,
        fork: Option<&str>,
        now: OffsetDateTime,
    ) -> Result<(), RepoError> {
        sqlx::query("UPDATE reviews SET base=$1 WHERE id=$2")
            .bind(base)
            .bind(id.to_string())
            .execute(&self.0)
            .await?;
        sqlx::query("DELETE FROM review_forks WHERE review_id=$1")
            .bind(id.to_string())
            .execute(&self.0)
            .await?;
        if let Some(fork) = fork {
            self.set_fork(id, fork).await?;
        }
        self.touch(id, now).await
    }
    async fn set_head(
        &self,
        id: Uuid,
        head: &str,
        fork: Option<&str>,
        now: OffsetDateTime,
    ) -> Result<(), RepoError> {
        sqlx::query("UPDATE reviews SET head=$1 WHERE id=$2")
            .bind(head)
            .bind(id.to_string())
            .execute(&self.0)
            .await?;
        sqlx::query("DELETE FROM review_forks WHERE review_id=$1")
            .bind(id.to_string())
            .execute(&self.0)
            .await?;
        if let Some(fork) = fork {
            self.set_fork(id, fork).await?;
        }
        self.touch(id, now).await
    }
    async fn delete(&self, id: Uuid) -> Result<(), RepoError> {
        sqlx::query("DELETE FROM reviews WHERE id=$1")
            .bind(id.to_string())
            .execute(&self.0)
            .await?;
        Ok(())
    }
    async fn take_place(
        &self,
        whole: Uuid,
        part: Uuid,
        now: OffsetDateTime,
    ) -> Result<(), RepoError> {
        let id = whole;
        let (whole, part) = (whole.to_string(), part.to_string());
        let mut transaction = self.0.begin().await?;
        let row = sqlx::query("SELECT repository, base, head, mode FROM reviews WHERE id=$1")
            .bind(&part)
            .fetch_one(&mut *transaction)
            .await?;
        let (repository, base, head, mode): (String, String, String, String) = (
            row.value("repository")?,
            row.value("base")?,
            row.value("head")?,
            row.value("mode")?,
        );
        for statement in [
            "DELETE FROM review_comments WHERE review_id=$1",
            "DELETE FROM review_forks WHERE review_id=$1",
        ] {
            sqlx::query(statement)
                .bind(&whole)
                .execute(&mut *transaction)
                .await?;
        }
        for statement in [
            "UPDATE review_comments SET review_id=$1 WHERE review_id=$2",
            "UPDATE review_forks SET review_id=$1 WHERE review_id=$2",
            "UPDATE review_events SET review_id=$1 WHERE review_id=$2",
        ] {
            sqlx::query(statement)
                .bind(&whole)
                .bind(&part)
                .execute(&mut *transaction)
                .await?;
        }
        // Gone first, so its comparison is free for the review to take.
        sqlx::query("DELETE FROM reviews WHERE id=$1")
            .bind(&part)
            .execute(&mut *transaction)
            .await?;
        sqlx::query("UPDATE reviews SET repository=$1, base=$2, head=$3, mode=$4 WHERE id=$5")
            .bind(&repository)
            .bind(&base)
            .bind(&head)
            .bind(&mode)
            .bind(&whole)
            .execute(&mut *transaction)
            .await?;
        transaction.commit().await?;
        self.touch(id, now).await
    }
    async fn comments(&self, review: Uuid) -> Result<Vec<Comment>, RepoError> {
        let mut comments = sqlx::query(comments!(
            "WHERE c.review_id=$1 ORDER BY c.created_at, c.id"
        ))
        .bind(review.to_string())
        .fetch_all(&self.0)
        .await?
        .iter()
        .map(read_comment)
        .collect::<Result<Vec<_>, _>>()?;
        let replies = sqlx::query(replies!(
            "WHERE comment_id IN (SELECT id FROM review_comments WHERE review_id=$1)
             ORDER BY created_at, id"
        ))
        .bind(review.to_string())
        .fetch_all(&self.0)
        .await?;
        for row in &replies {
            let reply = read_reply(row)?;
            if let Some(comment) = comments.iter_mut().find(|c| c.id == reply.comment_id) {
                comment.replies.push(reply);
            }
        }
        Ok(comments)
    }
    async fn comment(&self, id: Uuid) -> Result<Option<Comment>, RepoError> {
        let Some(mut comment) = sqlx::query(comments!("WHERE c.id=$1"))
            .bind(id.to_string())
            .fetch_optional(&self.0)
            .await?
            .as_ref()
            .map(read_comment)
            .transpose()?
        else {
            return Ok(None);
        };
        comment.replies = sqlx::query(replies!("WHERE comment_id=$1 ORDER BY created_at, id"))
            .bind(id.to_string())
            .fetch_all(&self.0)
            .await?
            .iter()
            .map(read_reply)
            .collect::<Result<_, _>>()?;
        Ok(Some(comment))
    }
    async fn add_comment(&self, comment: &Comment) -> Result<(), RepoError> {
        sqlx::query(
            "INSERT INTO review_comments (id, review_id, path, side, start_line, end_line,
             diff, body, head_commit, sent_to, created_at, updated_at)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)",
        )
        .bind(comment.id.to_string())
        .bind(comment.review_id.to_string())
        .bind(&comment.path)
        .bind(comment.side.as_str())
        .bind(comment.start_line)
        .bind(comment.end_line)
        .bind(&comment.diff)
        .bind(&comment.body)
        .bind(&comment.head_commit)
        .bind(&comment.sent_to)
        .bind(to_unix_micros(comment.created_at))
        .bind(to_unix_micros(comment.updated_at))
        .execute(&self.0)
        .await?;
        if comment.kind != CommentKind::Review {
            sqlx::query("INSERT INTO review_comment_kinds (comment_id, kind) VALUES ($1, $2)")
                .bind(comment.id.to_string())
                .bind(comment.kind.as_str())
                .execute(&self.0)
                .await?;
        }
        if let Some(session) = comment.author.session() {
            sqlx::query(
                "INSERT INTO review_comment_authors (comment_id, session_id) VALUES ($1, $2)",
            )
            .bind(comment.id.to_string())
            .bind(session.to_string())
            .execute(&self.0)
            .await?;
        }
        self.touch(comment.review_id, comment.updated_at).await
    }
    async fn save_comment(&self, comment: &Comment) -> Result<(), RepoError> {
        sqlx::query("UPDATE review_comments SET body=$1, sent_to=$2, updated_at=$3 WHERE id=$4")
            .bind(&comment.body)
            .bind(&comment.sent_to)
            .bind(to_unix_micros(comment.updated_at))
            .bind(comment.id.to_string())
            .execute(&self.0)
            .await?;
        self.touch(comment.review_id, comment.updated_at).await
    }
    async fn delete_comment(
        &self,
        comment: &Comment,
        now: OffsetDateTime,
    ) -> Result<(), RepoError> {
        sqlx::query("DELETE FROM review_comments WHERE id=$1")
            .bind(comment.id.to_string())
            .execute(&self.0)
            .await?;
        self.touch(comment.review_id, now).await
    }
    async fn set_summary(
        &self,
        id: Uuid,
        summary: Option<&str>,
        now: OffsetDateTime,
    ) -> Result<(), RepoError> {
        match summary {
            Some(body) => {
                sqlx::query(
                    "INSERT INTO review_summaries (review_id, body, updated_at) VALUES ($1, $2, $3)
                     ON CONFLICT (review_id) DO UPDATE SET body=$2, updated_at=$3",
                )
                .bind(id.to_string())
                .bind(body)
                .bind(to_unix_micros(now))
                .execute(&self.0)
                .await?;
            }
            None => {
                sqlx::query("DELETE FROM review_summaries WHERE review_id=$1")
                    .bind(id.to_string())
                    .execute(&self.0)
                    .await?;
            }
        }
        self.touch(id, now).await
    }
    async fn set_chat(
        &self,
        id: Uuid,
        chat: Option<ReviewChat>,
        now: OffsetDateTime,
    ) -> Result<(), RepoError> {
        match chat {
            Some(chat) => {
                sqlx::query(
                    "INSERT INTO review_chats (review_id, session_id, chat_id) VALUES ($1, $2, $3)
                     ON CONFLICT (review_id) DO UPDATE SET session_id=$2, chat_id=$3",
                )
                .bind(id.to_string())
                .bind(chat.session_id.to_string())
                .bind(chat.chat_id.to_string())
                .execute(&self.0)
                .await?;
            }
            None => {
                sqlx::query("DELETE FROM review_chats WHERE review_id=$1")
                    .bind(id.to_string())
                    .execute(&self.0)
                    .await?;
            }
        }
        self.touch(id, now).await
    }
    async fn reply(&self, id: Uuid) -> Result<Option<(Reply, Uuid)>, RepoError> {
        let Some(row) = sqlx::query(
            "SELECT r.id, r.comment_id, r.author, r.session_id, r.body, r.created_at,
             r.updated_at, c.review_id
             FROM review_replies r JOIN review_comments c ON c.id = r.comment_id
             WHERE r.id=$1",
        )
        .bind(id.to_string())
        .fetch_optional(&self.0)
        .await?
        else {
            return Ok(None);
        };
        Ok(Some((read_reply(&row)?, row.uuid("review_id")?)))
    }
    async fn add_reply(&self, reply: &Reply, review: Uuid) -> Result<(), RepoError> {
        sqlx::query(
            "INSERT INTO review_replies (id, comment_id, author, session_id, body,
             created_at, updated_at) VALUES ($1, $2, $3, $4, $5, $6, $7)",
        )
        .bind(reply.id.to_string())
        .bind(reply.comment_id.to_string())
        .bind(reply.author.as_str())
        .bind(reply.author.session().map(|session| session.to_string()))
        .bind(&reply.body)
        .bind(to_unix_micros(reply.created_at))
        .bind(to_unix_micros(reply.updated_at))
        .execute(&self.0)
        .await?;
        self.touch(review, reply.updated_at).await
    }
    async fn delete_reply(
        &self,
        id: Uuid,
        review: Uuid,
        now: OffsetDateTime,
    ) -> Result<(), RepoError> {
        sqlx::query("DELETE FROM review_replies WHERE id=$1")
            .bind(id.to_string())
            .execute(&self.0)
            .await?;
        self.touch(review, now).await
    }
    async fn add_part(&self, id: Uuid, part: Uuid, now: OffsetDateTime) -> Result<(), RepoError> {
        sqlx::query(
            "INSERT INTO review_parts (part_id, review_id, position)
             VALUES ($1, $2, (SELECT COALESCE(MAX(position) + 1, 0) FROM review_parts WHERE review_id = $2))
             ON CONFLICT (part_id) DO NOTHING",
        )
        .bind(part.to_string())
        .bind(id.to_string())
        .execute(&self.0)
        .await?;
        self.touch(id, now).await
    }
    async fn archive(
        &self,
        ids: &[Uuid],
        at: OffsetDateTime,
        automatic: bool,
    ) -> Result<(), RepoError> {
        for id in ids {
            sqlx::query(
                "INSERT INTO review_archives (review_id, archived_at, automatic) VALUES ($1, $2, $3)
                 ON CONFLICT (review_id) DO UPDATE SET archived_at=$2, automatic=$3",
            )
            .bind(id.to_string())
            .bind(to_unix_micros(at))
            .bind(automatic)
            .execute(&self.0)
            .await?;
        }
        Ok(())
    }
    async fn unarchive(&self, id: Uuid) -> Result<(), RepoError> {
        // The review across several repositories it is in: all of it.
        sqlx::query(
            "DELETE FROM review_archives WHERE review_id = $1
             OR review_id IN (SELECT review_id FROM review_parts WHERE part_id = $1)
             OR review_id IN (SELECT part_id FROM review_parts WHERE review_id = $1
                              OR review_id IN (SELECT review_id FROM review_parts
                                               WHERE part_id = $1))",
        )
        .bind(id.to_string())
        .execute(&self.0)
        .await?;
        Ok(())
    }
    async fn add_event(&self, event: &Event) -> Result<(), RepoError> {
        sqlx::query(
            "INSERT INTO review_events (id, review_id, kind, actor, session_id, data,
             data_format, created_at) VALUES ($1, $2, $3, $4, $5, $6, 1, $7)",
        )
        .bind(event.id.to_string())
        .bind(event.review_id.to_string())
        .bind(event.kind.as_str())
        .bind(event.actor.as_str())
        .bind(event.actor.session().map(|id| id.to_string()))
        .bind(json_text(&event.data)?)
        .bind(to_unix_micros(event.created_at))
        .execute(&self.0)
        .await?;
        Ok(())
    }
    async fn events(&self, ids: &[Uuid]) -> Result<Vec<Event>, RepoError> {
        let mut events = Vec::new();
        for id in ids {
            let rows = sqlx::query(
                "SELECT id, review_id, kind, actor, session_id, data, data_format, created_at
                 FROM review_events WHERE review_id=$1 ORDER BY created_at, id",
            )
            .bind(id.to_string())
            .fetch_all(&self.0)
            .await?;
            for row in rows {
                let Some(kind) = EventKind::parse(&row.value::<String>("kind")?) else {
                    continue;
                };
                let format = row.format("data")?;
                if format != 1 {
                    return Err(unknown_format("data", format));
                }
                events.push(Event {
                    id: row.uuid("id")?,
                    review_id: row.uuid("review_id")?,
                    kind,
                    actor: Actor::parse(
                        &row.value::<String>("actor")?,
                        row.opt_uuid("session_id")?,
                    ),
                    data: row.json("data")?,
                    created_at: row.time("created_at")?,
                });
            }
        }
        events.sort_by_key(|event| (event.created_at, event.id));
        Ok(events)
    }
}
