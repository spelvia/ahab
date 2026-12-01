//! Importing an agent's stored sessions: ordering them, and which ones a
//! selection means.

use std::cmp::Ordering;
use std::collections::HashSet;

use serde::{Deserialize, Serialize};
use utoipa::ToSchema;

use crate::modules::sessions::import::api::{ImportSelectionDto, StoredSession};

/// What sessions are ordered by.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "camelCase")]
#[schema(as = ImportSort)]
pub enum SortKey {
    /// When it last changed.
    #[default]
    Updated,
    Created,
    /// Its title, or its first message when it has none.
    Title,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "camelCase")]
#[schema(as = ImportOrder)]
pub enum Order {
    Asc,
    #[default]
    Desc,
}

/// The name a session is shown and sorted by: its title, else its first
/// message's first line that says something.
pub fn shown_title(session: &StoredSession) -> String {
    session
        .title
        .as_deref()
        .map(str::trim)
        .filter(|title| !title.is_empty())
        .map_or_else(
            || {
                first_line(&session.preview).map_or_else(
                    || UNTITLED.to_owned(),
                    crate::modules::sessions::chat::model::title,
                )
            },
            str::to_owned,
        )
}

/// The first line of `text` that is not blank or only a markup tag, such as
/// the `<chat-history-summary>` an agent wraps a continued conversation in.
fn first_line(text: &str) -> Option<&str> {
    text.lines().map(str::trim).find(|line| {
        let tag = line.starts_with('<')
            && line.ends_with('>')
            && line[1..line.len() - 1]
                .trim_start_matches('/')
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | ':'));
        !line.is_empty() && !tag
    })
}

/// The title of a session with neither a title nor a first message.
pub const UNTITLED: &str = "Untitled session";

/// Orders `sessions` by `key`; ties are broken by the most recent change,
/// then the agent's ID, so pages never overlap.
pub fn sort(sessions: &mut [StoredSession], key: SortKey, order: Order) {
    let compare = |a: &StoredSession, b: &StoredSession| -> Ordering {
        match key {
            SortKey::Updated => a.updated_at.cmp(&b.updated_at),
            SortKey::Created => a.created_at.cmp(&b.created_at),
            SortKey::Title => shown_title(a)
                .to_lowercase()
                .cmp(&shown_title(b).to_lowercase()),
        }
    };
    sessions.sort_by(|a, b| {
        let primary = match order {
            Order::Asc => compare(a, b),
            Order::Desc => compare(b, a),
        };
        primary
            .then_with(|| b.updated_at.cmp(&a.updated_at))
            .then_with(|| a.id.cmp(&b.id))
    });
}

/// The IDs a selection means among an agent's `available` sessions, in
/// their order, leaving out those already in Ahab and IDs it does not have.
pub fn selected<'a>(
    selection: &ImportSelectionDto,
    available: &'a [StoredSession],
    in_ahab: &HashSet<String>,
) -> Vec<&'a StoredSession> {
    let except: HashSet<&str> = selection.except.iter().map(String::as_str).collect();
    let ids: HashSet<&str> = selection.ids.iter().map(String::as_str).collect();
    available
        .iter()
        .filter(|session| {
            if selection.all {
                !except.contains(session.id.as_str())
            } else {
                ids.contains(session.id.as_str())
            }
        })
        .filter(|session| !in_ahab.contains(&session.id))
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn stored(
        id: &str,
        title: Option<&str>,
        preview: &str,
        created: i64,
        updated: i64,
    ) -> StoredSession {
        StoredSession {
            id: id.to_owned(),
            title: title.map(str::to_owned),
            preview: preview.to_owned(),
            model: None,
            effort: None,
            created_at: created,
            updated_at: updated,
            active: false,
        }
    }

    fn ids(sessions: &[StoredSession]) -> Vec<&str> {
        sessions.iter().map(|session| session.id.as_str()).collect()
    }

    #[test]
    fn sorts_by_date_or_title() {
        let mut sessions = vec![
            stored("a", Some("beta"), "", 1, 30),
            stored("b", None, "Alpha\nmore", 3, 10),
            stored("c", Some("  "), "gamma", 2, 20),
        ];
        sort(&mut sessions, SortKey::Updated, Order::Desc);
        assert_eq!(ids(&sessions), ["a", "c", "b"]);
        sort(&mut sessions, SortKey::Created, Order::Asc);
        assert_eq!(ids(&sessions), ["a", "c", "b"]);
        sort(&mut sessions, SortKey::Created, Order::Desc);
        assert_eq!(ids(&sessions), ["b", "c", "a"]);
        // A missing or blank title sorts by the first message's first line,
        // ignoring case.
        sort(&mut sessions, SortKey::Title, Order::Asc);
        assert_eq!(ids(&sessions), ["b", "a", "c"]);
        sort(&mut sessions, SortKey::Title, Order::Desc);
        assert_eq!(ids(&sessions), ["c", "a", "b"]);
    }

    #[test]
    fn names_skip_blank_lines_and_bare_tags() {
        let named = |preview: &str| shown_title(&stored("a", None, preview, 1, 1));
        assert_eq!(
            named("<chat-history-summary>\nGo on with the parser\n</chat-history-summary>"),
            "Go on with the parser"
        );
        assert_eq!(named("\n  <b>bold</b> start"), "<b>bold</b> start");
        assert_eq!(named("<command-name>\n</command-name>"), UNTITLED);
        assert_eq!(named(""), UNTITLED);
        assert_eq!(
            shown_title(&stored("a", Some("Named"), "<x>", 1, 1)),
            "Named"
        );
    }

    #[test]
    fn ties_keep_a_stable_order() {
        let mut sessions = vec![
            stored("b", Some("same"), "", 1, 5),
            stored("a", Some("same"), "", 1, 5),
            stored("c", Some("same"), "", 1, 9),
        ];
        sort(&mut sessions, SortKey::Title, Order::Asc);
        assert_eq!(ids(&sessions), ["c", "a", "b"]);
    }

    #[test]
    fn selects_all_but_some_or_only_some() {
        let available = vec![
            stored("a", None, "", 1, 1),
            stored("b", None, "", 1, 1),
            stored("c", None, "", 1, 1),
            stored("d", None, "", 1, 1),
        ];
        let in_ahab: HashSet<String> = ["d".to_owned()].into();
        let all = ImportSelectionDto {
            agent: "claude-code".into(),
            all: true,
            except: vec!["b".into()],
            ids: vec!["ignored".into()],
        };
        let chosen: Vec<_> = selected(&all, &available, &in_ahab)
            .into_iter()
            .map(|session| session.id.as_str())
            .collect();
        assert_eq!(chosen, ["a", "c"]);
        let some = ImportSelectionDto {
            agent: "claude-code".into(),
            all: false,
            except: Vec::new(),
            ids: vec!["c".into(), "d".into(), "gone".into()],
        };
        let chosen: Vec<_> = selected(&some, &available, &in_ahab)
            .into_iter()
            .map(|session| session.id.as_str())
            .collect();
        assert_eq!(chosen, ["c"]);
    }
}
