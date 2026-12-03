//! A task, its status and priority, who did something to it, and the keys
//! that keep tasks in order within a status.

use serde::{Deserialize, Serialize};
use time::OffsetDateTime;
use uuid::Uuid;

use crate::shared::error::{DomainError, FieldError};

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Task {
    pub id: Uuid,
    pub project_id: Uuid,
    /// Per project, never reused: `#42`.
    pub number: i64,
    /// The task it is a sub-task of.
    pub parent_id: Option<Uuid>,
    /// The cycle it is in; none: the Backlog.
    pub cycle_id: Option<Uuid>,
    pub title: String,
    /// Markdown.
    pub description: String,
    /// "Done when".
    pub criteria: Vec<Criterion>,
    pub status: TaskStatus,
    /// A built-in type's key or a custom type's ID.
    pub type_id: String,
    pub priority: Priority,
    /// Its place within its status ([`key_between`]).
    pub sort_key: String,
    /// Raised on every change.
    pub revision: i64,
    pub created_by: Actor,
    pub created_at: OffsetDateTime,
    pub updated_at: OffsetDateTime,
    /// Deleted tasks are kept a while, to be restored.
    pub deleted_at: Option<OffsetDateTime>,
}

/// One "done when" item.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Criterion {
    pub id: Uuid,
    pub text: String,
    pub done: bool,
}

/// An edit to one completion criterion. Items retain their IDs when renamed
/// or checked so delayed edits can never target a different item by position.
#[derive(Debug, Clone, serde::Deserialize, serde::Serialize, utoipa::ToSchema)]
#[serde(tag = "action", rename_all = "camelCase")]
pub enum CriterionChange {
    Add { text: String },
    Edit { item: Uuid, text: String },
    Check { item: Uuid },
    Uncheck { item: Uuid },
    Remove { item: Uuid },
}

impl CriterionChange {
    pub fn apply(self, criteria: &mut Vec<Criterion>) -> Result<(), DomainError> {
        fn text(value: &str) -> Result<String, DomainError> {
            let value = value.trim();
            if value.is_empty() || value.chars().count() > 1000 {
                return Err(DomainError::Invalid(vec![FieldError::new(
                    "criterion.text",
                    "Use between 1 and 1000 characters.",
                )]));
            }
            Ok(value.to_owned())
        }
        let find = |id| {
            criteria.iter().position(|row| row.id == id).ok_or_else(|| {
                DomainError::Invalid(vec![FieldError::new(
                    "criterion.item",
                    "This checklist item no longer exists.",
                )])
            })
        };
        match self {
            Self::Add { text: value } => {
                if criteria.len() >= 200 {
                    return Err(DomainError::Invalid(vec![FieldError::new(
                        "criterion",
                        "Use at most 200 completion criteria.",
                    )]));
                }
                criteria.push(Criterion {
                    id: Uuid::now_v7(),
                    text: text(&value)?,
                    done: false,
                });
            }
            Self::Edit { item, text: value } => {
                let index = find(item)?;
                criteria[index].text = text(&value)?;
            }
            Self::Check { item } | Self::Uncheck { item } => {
                let index = find(item)?;
                criteria[index].done = matches!(self, Self::Check { .. });
            }
            Self::Remove { item } => {
                let index = find(item)?;
                criteria.remove(index);
            }
        }
        Ok(())
    }
}

/// Where a task is in its work: To Do, In Progress, In Review or Done.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum TaskStatus {
    Todo,
    InProgress,
    InReview,
    Done,
}

impl TaskStatus {
    pub const ALL: [Self; 4] = [Self::Todo, Self::InProgress, Self::InReview, Self::Done];

    pub fn as_str(self) -> &'static str {
        match self {
            Self::Todo => "todo",
            Self::InProgress => "inProgress",
            Self::InReview => "inReview",
            Self::Done => "done",
        }
    }

    /// A status a newer Ahab wrote reads as To Do, where it stays visible.
    pub fn parse(text: &str) -> Self {
        match text {
            "inProgress" => Self::InProgress,
            "inReview" => Self::InReview,
            "done" => Self::Done,
            _ => Self::Todo,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Priority {
    None,
    Low,
    Medium,
    High,
    Urgent,
}

impl Priority {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::None => "none",
            Self::Low => "low",
            Self::Medium => "medium",
            Self::High => "high",
            Self::Urgent => "urgent",
        }
    }

    /// Unknown priorities read as none.
    pub fn parse(text: &str) -> Self {
        match text {
            "low" => Self::Low,
            "medium" => Self::Medium,
            "high" => Self::High,
            "urgent" => Self::Urgent,
            _ => Self::None,
        }
    }
}

/// Who did something: a person (through a paired client) or an agent in a
/// session.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Actor {
    /// The client's ID, when known.
    Person(Option<Uuid>),
    Session(Uuid),
}

impl Actor {
    pub fn kind(self) -> &'static str {
        match self {
            Self::Person(_) => "person",
            Self::Session(_) => "session",
        }
    }

    pub fn id(self) -> Option<Uuid> {
        match self {
            Self::Person(id) => id,
            Self::Session(id) => Some(id),
        }
    }

    /// Unknown kinds, and sessions without an ID, read as people.
    pub fn parse(kind: &str, id: Option<Uuid>) -> Self {
        match (kind, id) {
            ("session", Some(id)) => Self::Session(id),
            _ => Self::Person(id),
        }
    }
}

/// The built-in type every task has unless another is chosen.
pub const DEFAULT_TYPE: &str = "task";

/// A task's title: 1 to 200 characters, on one line.
pub fn title(value: &str) -> Result<String, DomainError> {
    let value = value.split_whitespace().collect::<Vec<_>>().join(" ");
    if value.is_empty() {
        return Err(DomainError::Invalid(vec![FieldError::new(
            "title",
            "Give the task a title.",
        )]));
    }
    if value.chars().count() > 200 {
        return Err(DomainError::Invalid(vec![FieldError::new(
            "title",
            "Use at most 200 characters.",
        )]));
    }
    Ok(value)
}

/// A task's description: markdown, at most 100 000 characters.
pub fn description(value: &str) -> Result<String, DomainError> {
    let value = value.trim_end();
    if value.chars().count() > 100_000 {
        return Err(DomainError::Invalid(vec![FieldError::new(
            "description",
            "Use at most 100 000 characters.",
        )]));
    }
    Ok(value.to_owned())
}

/// The digits of sort keys, in the order they compare as text (ASCII).
const DIGITS: &[u8] = b"0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";

/// Keys longer than this are a sign a status should be spread out again
/// ([`spread_keys`]).
pub const LONG_KEY: usize = 24;

fn digit(byte: u8) -> usize {
    DIGITS.iter().position(|d| *d == byte).unwrap_or(0)
}

/// A key that sorts after `before` and before `after` (either may be
/// absent: the start or the end). Keys use [`DIGITS`] and never end in
/// `0`, so there is always room between two of them. `before` must sort
/// before `after`.
pub fn key_between(before: Option<&str>, after: Option<&str>) -> String {
    midpoint(before.unwrap_or("").as_bytes(), after.map(str::as_bytes))
}

fn midpoint(a: &[u8], b: Option<&[u8]>) -> String {
    if let Some(b) = b {
        // The common prefix, with `a` read as padded with zeros.
        let mut n = 0;
        while n < b.len() && a.get(n).copied().unwrap_or(DIGITS[0]) == b[n] {
            n += 1;
        }
        if n > 0 {
            let prefix = String::from_utf8_lossy(&b[..n]).into_owned();
            let rest_a = a.get(n..).unwrap_or(&[]);
            return prefix + &midpoint(rest_a, Some(&b[n..]));
        }
    }
    let digit_a = a.first().map_or(0, |d| digit(*d));
    let digit_b = b
        .and_then(|b| b.first())
        .map_or(DIGITS.len(), |d| digit(*d));
    if digit_b - digit_a > 1 {
        let middle = (digit_a + digit_b).div_ceil(2);
        return char::from(DIGITS[middle]).to_string();
    }
    match b {
        Some(b) if b.len() > 1 => char::from(b[0]).to_string(),
        _ => {
            let first = char::from(DIGITS[digit_a]).to_string();
            first + &midpoint(a.get(1..).unwrap_or(&[]), None)
        }
    }
}

/// `count` short keys, evenly apart, in order: for putting a whole status
/// in order again when its keys grew long.
pub fn spread_keys(count: usize) -> Vec<String> {
    const WIDTH: usize = 4;
    let base = DIGITS.len();
    let space = base * base * base * base;
    let step = (space / (count + 1)).max(1);
    (1..=count)
        .map(|i| {
            let mut value = i * step;
            let mut digits = [DIGITS[0]; WIDTH];
            for slot in digits.iter_mut().rev() {
                *slot = DIGITS[value % base];
                value /= base;
            }
            let text = String::from_utf8_lossy(&digits).into_owned();
            text.trim_end_matches('0').to_owned()
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keys_fall_between_their_neighbours() {
        let first = key_between(None, None);
        let after = key_between(Some(&first), None);
        let before = key_between(None, Some(&first));
        let middle = key_between(Some(&first), Some(&after));
        assert!(before < first && first < middle && middle < after);
        for key in [&first, &after, &before, &middle] {
            assert!(!key.ends_with('0'), "{key}");
        }
    }

    #[test]
    fn there_is_always_room_between_two_keys() {
        let mut low = key_between(None, None);
        let high = key_between(Some(&low), None);
        for _ in 0..200 {
            let next = key_between(Some(&low), Some(&high));
            assert!(low < next && next < high, "{low} < {next} < {high}");
            low = next;
        }
        let mut high = key_between(None, None);
        for _ in 0..200 {
            let next = key_between(None, Some(&high));
            assert!(next < high, "{next} < {high}");
            assert!(!next.ends_with('0'));
            high = next;
        }
    }

    #[test]
    fn appending_keeps_order() {
        let mut keys = vec![key_between(None, None)];
        for _ in 0..500 {
            let last = keys.last().unwrap().clone();
            keys.push(key_between(Some(&last), None));
        }
        assert!(keys.windows(2).all(|pair| pair[0] < pair[1]));
    }

    #[test]
    fn spread_keys_are_short_ordered_and_distinct() {
        let keys = spread_keys(1000);
        assert!(keys.windows(2).all(|pair| pair[0] < pair[1]));
        assert!(keys.iter().all(|key| key.len() <= 4 && !key.ends_with('0')));
        let between = key_between(Some(&keys[0]), Some(&keys[1]));
        assert!(keys[0] < between && between < keys[1]);
    }

    #[test]
    fn titles_are_one_trimmed_line() {
        assert_eq!(
            title("  Fix the\n flaky   test ").unwrap(),
            "Fix the flaky test"
        );
        assert!(title(" \n ").is_err());
        assert!(title(&"x".repeat(201)).is_err());
    }

    #[test]
    fn unknown_values_read_safely() {
        assert_eq!(TaskStatus::parse("archived"), TaskStatus::Todo);
        assert_eq!(Priority::parse("blocker"), Priority::None);
        let id = Uuid::now_v7();
        assert_eq!(Actor::parse("robot", Some(id)), Actor::Person(Some(id)));
        assert_eq!(Actor::parse("session", Some(id)), Actor::Session(id));
    }
}
