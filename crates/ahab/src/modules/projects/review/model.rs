//! What a review and its comments are, and what they may hold.
use crate::shared::error::{DomainError, FieldError};
use time::OffsetDateTime;
use uuid::Uuid;

fn invalid(field: &'static str, message: impl Into<String>) -> DomainError {
    DomainError::Invalid(vec![FieldError::new(field, message)])
}

/// How a review compares: a pull request's changes (from where the head
/// left the base), or the two sides directly.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ReviewMode {
    PullRequest,
    Direct,
}

impl ReviewMode {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::PullRequest => "pullRequest",
            Self::Direct => "direct",
        }
    }

    /// A stored mode; one a newer release wrote reads as a pull request's.
    pub fn parse(text: &str) -> Self {
        match text {
            "direct" => Self::Direct,
            _ => Self::PullRequest,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Review {
    pub id: Uuid,
    pub project_id: Uuid,
    /// The checkout's path within the project; empty for the project's own.
    pub repository: String,
    pub name: String,
    pub base: String,
    /// A branch, tag or commit; empty for the files as they are.
    pub head: String,
    pub mode: ReviewMode,
    /// Where the head left the base, last seen while it had changes of its
    /// own: the review shows its changes since then once it is merged.
    pub fork: Option<String>,
    pub session: Option<(Uuid, String)>,
    /// Its comments, and those not sent to a chat yet.
    pub comments: i64,
    pub unsent: i64,
    pub created_at: OffsetDateTime,
    pub updated_at: OffsetDateTime,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Side {
    New,
    Old,
}

impl Side {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::New => "new",
            Self::Old => "old",
        }
    }

    pub fn parse(text: &str) -> Self {
        if text == "old" { Self::Old } else { Self::New }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Comment {
    pub id: Uuid,
    pub review_id: Uuid,
    pub path: String,
    pub side: Side,
    pub start_line: i64,
    pub end_line: i64,
    pub diff: String,
    pub body: String,
    pub head_commit: Option<String>,
    pub sent_to: Option<String>,
    pub created_at: OffsetDateTime,
    pub updated_at: OffsetDateTime,
}

/// A checkout's path within the project: empty for the project's own.
pub fn repository(value: &str) -> Result<String, DomainError> {
    let path = value.trim().trim_matches('/');
    if path == "." {
        return Ok(String::new());
    }
    if path.len() > 1024
        || path.contains('\\')
        || path.chars().any(char::is_control)
        || (!path.is_empty()
            && path
                .split('/')
                .any(|part| part.is_empty() || matches!(part, ".." | ".")))
    {
        return Err(invalid(
            "repository",
            "Choose a checkout within this project.",
        ));
    }
    Ok(path.to_owned())
}

/// A name, a base or a head: trimmed, up to `max` characters.
pub fn text(
    field: &'static str,
    value: &str,
    max: usize,
    required: bool,
) -> Result<String, DomainError> {
    let value = value.trim();
    if (required && value.is_empty())
        || value.chars().count() > max
        || value.chars().any(char::is_control)
    {
        return Err(invalid(
            field,
            format!("Use up to {max} characters, on one line."),
        ));
    }
    Ok(value.to_owned())
}

/// A comment's text: 1 to 20 000 characters.
pub fn body(value: &str) -> Result<String, DomainError> {
    let value = value.trim();
    if value.is_empty() || value.chars().count() > 20_000 {
        return Err(invalid("body", "Write between 1 and 20000 characters."));
    }
    Ok(value.to_owned())
}

/// The lines a comment is on: from the first, at least 1, to the last.
pub fn lines(start: i64, end: i64) -> Result<(i64, i64), DomainError> {
    if start < 1 || end < start {
        return Err(invalid(
            "startLine",
            "Choose lines from 1 on, the first before the last.",
        ));
    }
    Ok((start, end))
}

/// The diff text a comment quotes: up to 200 kB.
pub fn diff(value: &str) -> Result<String, DomainError> {
    if value.len() > 200_000 {
        return Err(invalid("diff", "The lines chosen are too long to keep."));
    }
    Ok(value.to_owned())
}

/// A commit's full hash, lowercase; none when absent or empty.
pub fn commit(value: Option<&str>) -> Result<Option<String>, DomainError> {
    let Some(value) = value.map(str::trim).filter(|value| !value.is_empty()) else {
        return Ok(None);
    };
    let value = value.to_ascii_lowercase();
    if !matches!(value.len(), 40 | 64) || !value.bytes().all(|c| c.is_ascii_hexdigit()) {
        return Err(invalid("headCommit", "Give the commit's full hash."));
    }
    Ok(Some(value))
}

/// A commit's hash, as a review's fork: 7 to 64 hexadecimal digits.
pub fn fork(text: &str) -> Result<String, DomainError> {
    let ok = (7..=64).contains(&text.len()) && text.chars().all(|c| c.is_ascii_hexdigit());
    if ok {
        Ok(text.to_ascii_lowercase())
    } else {
        Err(invalid("fork", "A commit's hash."))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn checkouts_stay_inside_the_project() {
        assert_eq!(repository(".").unwrap(), "");
        assert_eq!(repository("wt-a/").unwrap(), "wt-a");
        assert!(repository("../x").is_err());
        assert!(repository("a//b").is_err());
    }

    #[test]
    fn lines_run_forward_from_one() {
        assert!(lines(1, 1).is_ok());
        assert!(lines(0, 2).is_err());
        assert!(lines(5, 4).is_err());
    }

    #[test]
    fn commits_are_full_hashes() {
        assert_eq!(commit(Some("")).unwrap(), None);
        assert!(commit(Some("abc")).is_err());
        assert_eq!(commit(Some(&"A".repeat(40))).unwrap(), Some("a".repeat(40)));
    }
}
