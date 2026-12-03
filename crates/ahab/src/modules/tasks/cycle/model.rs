//! A cycle, its state, and what its name may be.

use time::OffsetDateTime;
use uuid::Uuid;

use crate::shared::error::{DomainError, FieldError};

/// The name a cycle made for `onBoard: true` gets, and the backfill's.
pub const CURRENT: &str = "Current";

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Cycle {
    pub id: Uuid,
    pub project_id: Uuid,
    pub name: String,
    pub description: String,
    pub state: CycleState,
    /// Its place among the project's cycles, compared as bytes.
    pub sort_key: String,
    pub created_at: OffsetDateTime,
    pub updated_at: OffsetDateTime,
    pub completed_at: Option<OffsetDateTime>,
    /// When a task last went into it.
    pub used_at: OffsetDateTime,
}

/// A cycle with how many of its tasks (not deleted) there are, and are done.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CycleSummary {
    pub cycle: Cycle,
    pub tasks: i64,
    pub done: i64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum CycleState {
    Open,
    Completed,
}

impl CycleState {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Open => "open",
            Self::Completed => "completed",
        }
    }

    /// A state a newer Ahab wrote reads as open, where its tasks stay editable.
    pub fn parse(text: &str) -> Self {
        match text {
            "completed" => Self::Completed,
            _ => Self::Open,
        }
    }
}

/// A cycle's name: 1 to 100 characters, on one line.
pub fn name(value: &str) -> Result<String, DomainError> {
    let value = value.split_whitespace().collect::<Vec<_>>().join(" ");
    if value.is_empty() || value.chars().count() > 100 {
        return Err(DomainError::Invalid(vec![FieldError::new(
            "name",
            "Enter a name between 1 and 100 characters.",
        )]));
    }
    Ok(value)
}

/// A cycle's description: at most 10 000 characters.
pub fn description(value: &str) -> Result<String, DomainError> {
    let value = value.trim();
    if value.chars().count() > 10_000 {
        return Err(DomainError::Invalid(vec![FieldError::new(
            "description",
            "Use at most 10 000 characters.",
        )]));
    }
    Ok(value.to_owned())
}

/// Cycles in their order: by key compared as bytes, then by age.
pub fn in_order(cycles: &mut [CycleSummary]) {
    cycles.sort_by(|a, b| {
        a.cycle
            .sort_key
            .as_bytes()
            .cmp(b.cycle.sort_key.as_bytes())
            .then_with(|| a.cycle.created_at.cmp(&b.cycle.created_at))
            .then_with(|| a.cycle.id.cmp(&b.cycle.id))
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names_are_one_trimmed_line() {
        assert_eq!(name("  Release\n 0.2 ").unwrap(), "Release 0.2");
        assert!(name("  ").is_err());
        assert!(name(&"x".repeat(101)).is_err());
    }

    #[test]
    fn unknown_states_read_as_open() {
        assert_eq!(CycleState::parse("archived"), CycleState::Open);
        assert_eq!(CycleState::parse("completed"), CycleState::Completed);
    }
}
