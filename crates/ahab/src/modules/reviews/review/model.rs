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
    /// What its changes do, in Markdown; none until one is written.
    pub summary: Option<Summary>,
    /// The chat about it: where its agent summarises and answers.
    pub chat: Option<ReviewChat>,
    /// Its comments, and those not sent to a chat yet (questions are for its
    /// own agent, never sent).
    pub comments: i64,
    pub unsent: i64,
    /// Its questions the agent has not answered yet.
    pub questions: i64,
    /// The reviews of other repositories' comparisons it takes in, in order:
    /// a review across several repositories.
    pub parts: Vec<Uuid>,
    /// The review this one is a part of, if it is one.
    pub part_of: Option<Uuid>,
    /// When it was archived, if it is: listed apart until brought back.
    pub archived: Option<Archived>,
    pub created_at: OffsetDateTime,
    pub updated_at: OffsetDateTime,
}

/// A review's archiving: when, and whether Ahab did it by itself.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Archived {
    pub at: OffsetDateTime,
    pub automatic: bool,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Summary {
    pub body: String,
    pub updated_at: OffsetDateTime,
}

/// The chat about a review, and its session.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ReviewChat {
    pub session_id: Uuid,
    pub chat_id: Uuid,
}

/// What a comment asks: feedback or a change, or a question about the code.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum CommentKind {
    Review,
    Question,
}

impl CommentKind {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Review => "review",
            Self::Question => "question",
        }
    }

    /// A stored kind; none, or one a newer release wrote, reads as a review.
    pub fn parse(text: Option<&str>) -> Self {
        if text == Some("question") {
            Self::Question
        } else {
            Self::Review
        }
    }

    /// A kind asked for: `review` or `question`, a review when absent.
    pub fn input(text: Option<&str>) -> Result<Self, DomainError> {
        match text.map(str::trim) {
            None | Some("" | "review") => Ok(Self::Review),
            Some("question") => Ok(Self::Question),
            Some(_) => Err(invalid("kind", "Choose review or question.")),
        }
    }
}

/// Who wrote a reply: a person, or the agent of a session.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Author {
    Person,
    Agent(Uuid),
}

impl Author {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Person => "person",
            Self::Agent(_) => "agent",
        }
    }

    pub fn session(self) -> Option<Uuid> {
        match self {
            Self::Person => None,
            Self::Agent(session) => Some(session),
        }
    }

    /// A stored author; an agent's without its session reads as a person's.
    pub fn parse(text: &str, session: Option<Uuid>) -> Self {
        match (text, session) {
            ("agent", Some(session)) => Self::Agent(session),
            _ => Self::Person,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Reply {
    pub id: Uuid,
    pub comment_id: Uuid,
    pub author: Author,
    pub body: String,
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
    pub kind: CommentKind,
    /// The person, or an agent reviewing the changes from its session.
    pub author: Author,
    /// In the order they were written.
    pub replies: Vec<Reply>,
    pub created_at: OffsetDateTime,
    pub updated_at: OffsetDateTime,
}

impl Comment {
    /// On the review as a whole, not on lines of a file.
    pub fn general(&self) -> bool {
        self.path.is_empty()
    }
}

/// Who did something to a review: a person, the agent of a session, or
/// Ahab by itself (archiving a review left alone).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Actor {
    Person,
    Agent(Uuid),
    Ahab,
}

impl Actor {
    /// The person, or the agent of `session`.
    pub fn of(session: Option<Uuid>) -> Self {
        session.map_or(Self::Person, Self::Agent)
    }

    pub fn as_str(self) -> &'static str {
        match self {
            Self::Person => "person",
            Self::Agent(_) => "agent",
            Self::Ahab => "ahab",
        }
    }

    pub fn session(self) -> Option<Uuid> {
        match self {
            Self::Agent(session) => Some(session),
            _ => None,
        }
    }

    /// A stored actor; an agent's without its session reads as a person's.
    pub fn parse(text: &str, session: Option<Uuid>) -> Self {
        match (text, session) {
            ("agent", Some(session)) => Self::Agent(session),
            ("ahab", _) => Self::Ahab,
            _ => Self::Person,
        }
    }
}

/// What happened to a review besides its comments and replies.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum EventKind {
    /// Its summary written (`written`: false, cleared).
    Summary,
    /// Renamed (`from`, `to`).
    Renamed,
    /// Compared with another base (`from`, `to`).
    Base,
    /// Comparing another head (`from`, `to`).
    Head,
    /// A repository taken in (`added`) or out (`removed`), with its `review`.
    Part,
    /// Archived (by Ahab: left alone for long).
    Archived,
    Unarchived,
    /// A comment sent to an agent (`comment`, `to`: the chat).
    Sent,
}

impl EventKind {
    pub fn as_str(&self) -> &'static str {
        match self {
            Self::Summary => "summary",
            Self::Renamed => "renamed",
            Self::Base => "base",
            Self::Head => "head",
            Self::Part => "part",
            Self::Archived => "archived",
            Self::Unarchived => "unarchived",
            Self::Sent => "sent",
        }
    }

    /// A stored kind; one of a later release is none.
    pub fn parse(text: &str) -> Option<Self> {
        Some(match text {
            "summary" => Self::Summary,
            "renamed" => Self::Renamed,
            "base" => Self::Base,
            "head" => Self::Head,
            "part" => Self::Part,
            "archived" => Self::Archived,
            "unarchived" => Self::Unarchived,
            "sent" => Self::Sent,
            _ => return None,
        })
    }
}

#[derive(Debug, Clone, PartialEq)]
pub struct Event {
    pub id: Uuid,
    pub review_id: Uuid,
    pub kind: EventKind,
    pub actor: Actor,
    /// Its details, by kind (see [`EventKind`]).
    pub data: serde_json::Value,
    pub created_at: OffsetDateTime,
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

/// What a comment is on: a file's lines (from the first, at least 1, to the
/// last), or the review as a whole (no path, lines 0).
pub fn anchor(path: &str, start: i64, end: i64) -> Result<(String, i64, i64), DomainError> {
    let path = path.trim();
    if path.is_empty() {
        return Ok((String::new(), 0, 0));
    }
    let path = text("path", path, 4096, true)?;
    // No lines: the file (or, ending in `/`, the folder) as a whole.
    if start == 0 && end == 0 {
        return Ok((path, 0, 0));
    }
    if path.ends_with('/') {
        return Err(invalid("startLine", "A folder's comment is on no lines."));
    }
    let (start, end) = lines(start, end)?;
    Ok((path, start, end))
}

/// A review's summary, in Markdown: up to 100 000 characters; none when empty.
pub fn summary(value: &str) -> Result<Option<String>, DomainError> {
    let value = value.trim();
    if value.chars().count() > 100_000 {
        return Err(invalid("summary", "Write up to 100000 characters."));
    }
    Ok((!value.is_empty()).then(|| value.to_owned()))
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

/// The settings section that holds [`ARCHIVE_DAYS`].
pub const SETTINGS: &str = "reviews";
/// How many days without activity before a review is archived (0: never).
pub const ARCHIVE_DAYS: &str = "autoArchiveDays";

/// Whether Ahab archives review `review` (with its `parts`) now: it is not
/// archived or a part of another, nothing in it waits on you (comments to
/// send, questions unanswered), and nothing happened in it for `days` days
/// (0: never).
pub fn due(review: &Review, parts: &[Review], now: OffsetDateTime, days: i64) -> bool {
    let all = || std::iter::once(review).chain(parts);
    days > 0
        && review.archived.is_none()
        && review.part_of.is_none()
        && all().all(|one| one.unsent == 0 && one.questions == 0)
        && all()
            .map(|one| one.updated_at)
            .max()
            .is_some_and(|at| now - at > time::Duration::days(days))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn review(days_ago: i64) -> Review {
        let at = time::macros::datetime!(2026-12-16 12:00 UTC) - time::Duration::days(days_ago);
        Review {
            id: Uuid::now_v7(),
            project_id: Uuid::now_v7(),
            repository: String::new(),
            name: "main".into(),
            base: "main".into(),
            head: "feature".into(),
            mode: ReviewMode::PullRequest,
            fork: None,
            session: None,
            summary: None,
            chat: None,
            comments: 0,
            unsent: 0,
            questions: 0,
            parts: Vec::new(),
            part_of: None,
            archived: None,
            created_at: at,
            updated_at: at,
        }
    }

    #[test]
    fn only_reviews_left_alone_long_enough_are_archived() {
        let now = time::macros::datetime!(2026-12-16 12:00 UTC);
        assert!(due(&review(8), &[], now, 7));
        assert!(!due(&review(6), &[], now, 7));
        // 0 turns it off.
        assert!(!due(&review(400), &[], now, 0));
        // A part's activity counts for the review across repositories.
        assert!(!due(&review(30), &[review(1)], now, 7));
        // Something waiting on you keeps it: comments to send, questions.
        let mut unsent = review(30);
        unsent.unsent = 1;
        assert!(!due(&unsent, &[], now, 7));
        let mut asked = review(30);
        asked.questions = 1;
        assert!(!due(&review(30), &[asked], now, 7));
        // Archived already, or a part (archived with its review).
        let mut archived = review(30);
        archived.archived = Some(Archived {
            at: now,
            automatic: false,
        });
        assert!(!due(&archived, &[], now, 7));
        let mut part = review(30);
        part.part_of = Some(Uuid::now_v7());
        assert!(!due(&part, &[], now, 7));
    }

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
    fn a_comment_is_on_lines_a_file_a_folder_or_the_whole_review() {
        assert_eq!(anchor("", 4, 9).unwrap(), (String::new(), 0, 0));
        assert_eq!(anchor("src/a.rs", 2, 3).unwrap(), ("src/a.rs".into(), 2, 3));
        assert_eq!(anchor("src/a.rs", 0, 0).unwrap(), ("src/a.rs".into(), 0, 0));
        assert!(anchor("src/a.rs", 0, 2).is_err());
        assert_eq!(anchor("src/", 0, 0).unwrap(), ("src/".into(), 0, 0));
        assert!(anchor("src/", 1, 2).is_err());
    }

    #[test]
    fn kinds_default_to_review() {
        assert_eq!(CommentKind::parse(None), CommentKind::Review);
        assert_eq!(CommentKind::parse(Some("later")), CommentKind::Review);
        assert_eq!(
            CommentKind::input(Some("question")).unwrap(),
            CommentKind::Question
        );
        assert!(CommentKind::input(Some("praise")).is_err());
    }

    #[test]
    fn an_empty_summary_is_none() {
        assert_eq!(summary("  ").unwrap(), None);
        assert_eq!(summary(" # Hi ").unwrap(), Some("# Hi".into()));
    }

    #[test]
    fn commits_are_full_hashes() {
        assert_eq!(commit(Some("")).unwrap(), None);
        assert!(commit(Some("abc")).is_err());
        assert_eq!(commit(Some(&"A".repeat(40))).unwrap(), Some("a".repeat(40)));
    }
}
