use super::model::{Comment, Review, ReviewMode, Side};
use crate::shared::{
    database::{Db, RowExt},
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
    async fn delete(&self, id: Uuid) -> Result<(), RepoError>;
    async fn comments(&self, review: Uuid) -> Result<Vec<Comment>, RepoError>;
    async fn comment(&self, id: Uuid) -> Result<Option<Comment>, RepoError>;
    async fn add_comment(&self, comment: &Comment) -> Result<(), RepoError>;
    async fn save_comment(&self, comment: &Comment) -> Result<(), RepoError>;
    async fn delete_comment(&self, comment: &Comment, now: OffsetDateTime)
    -> Result<(), RepoError>;
}

pub struct DbReviews(pub Db);

/// A query of reviews with their counts; `$tail` filters and orders them.
macro_rules! reviews {
    ($tail:literal) => {
        concat!(
            "SELECT r.id, r.project_id, r.repository, r.name, r.base, r.head, r.mode,
             r.session_id, r.session_title, r.created_at, r.updated_at,
             (SELECT f.fork FROM review_forks f WHERE f.review_id = r.id) AS fork,
             (SELECT COUNT(*) FROM review_comments c WHERE c.review_id = r.id) AS comments,
             (SELECT COUNT(*) FROM review_comments c
              WHERE c.review_id = r.id AND c.sent_to IS NULL) AS unsent
             FROM reviews r ",
            $tail
        )
    };
}

fn read_review(row: &sqlx::any::AnyRow) -> Result<Review, RepoError> {
    let session_title: Option<String> = row.value("session_title")?;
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
        comments: row.value("comments")?,
        unsent: row.value("unsent")?,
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
        created_at: row.time("created_at")?,
        updated_at: row.time("updated_at")?,
    })
}

/// A query of comments; `$tail` filters and orders them.
macro_rules! comments {
    ($tail:literal) => {
        concat!(
            "SELECT id, review_id, path, side, start_line, end_line, diff, body,
             head_commit, sent_to, created_at, updated_at FROM review_comments ",
            $tail
        )
    };
}

impl DbReviews {
    async fn touch(&self, review: Uuid, now: OffsetDateTime) -> Result<(), RepoError> {
        sqlx::query("UPDATE reviews SET updated_at=$1 WHERE id=$2")
            .bind(to_unix_micros(now))
            .bind(review.to_string())
            .execute(&self.0)
            .await?;
        Ok(())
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
        read_review(&row)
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
        sqlx::query(reviews!("WHERE r.id=$1"))
            .bind(id.to_string())
            .fetch_optional(&self.0)
            .await?
            .as_ref()
            .map(read_review)
            .transpose()
    }
    async fn list(&self, project: Uuid) -> Result<Vec<Review>, RepoError> {
        sqlx::query(reviews!(
            "WHERE r.project_id=$1 ORDER BY r.updated_at DESC, r.id"
        ))
        .bind(project.to_string())
        .fetch_all(&self.0)
        .await?
        .iter()
        .map(read_review)
        .collect()
    }
    async fn rename(&self, id: Uuid, name: &str, now: OffsetDateTime) -> Result<(), RepoError> {
        sqlx::query("UPDATE reviews SET name=$1, updated_at=$2 WHERE id=$3")
            .bind(name)
            .bind(to_unix_micros(now))
            .bind(id.to_string())
            .execute(&self.0)
            .await?;
        Ok(())
    }
    async fn delete(&self, id: Uuid) -> Result<(), RepoError> {
        sqlx::query("DELETE FROM reviews WHERE id=$1")
            .bind(id.to_string())
            .execute(&self.0)
            .await?;
        Ok(())
    }
    async fn comments(&self, review: Uuid) -> Result<Vec<Comment>, RepoError> {
        sqlx::query(comments!("WHERE review_id=$1 ORDER BY created_at, id"))
            .bind(review.to_string())
            .fetch_all(&self.0)
            .await?
            .iter()
            .map(read_comment)
            .collect()
    }
    async fn comment(&self, id: Uuid) -> Result<Option<Comment>, RepoError> {
        sqlx::query(comments!("WHERE id=$1"))
            .bind(id.to_string())
            .fetch_optional(&self.0)
            .await?
            .as_ref()
            .map(read_comment)
            .transpose()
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
}
