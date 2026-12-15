//! What a notification is, its kinds, and the server's settings.

use std::collections::{BTreeMap, BTreeSet};

use serde_json::{Value, json};
use time::OffsetDateTime;
use uuid::Uuid;

use crate::modules::sessions::{Chat, Transition};
use crate::shared::error::FieldError;

/// How important a notification is; it picks its icon and colour.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Level {
    Info,
    Success,
    Warning,
    Error,
}

impl Level {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Info => "info",
            Self::Success => "success",
            Self::Warning => "warning",
            Self::Error => "error",
        }
    }

    /// A level read back; an unknown one is shown as information.
    pub fn parse(value: &str) -> Self {
        match value {
            "success" => Self::Success,
            "warning" => Self::Warning,
            "error" => Self::Error,
            _ => Self::Info,
        }
    }
}

/// A kind of notification, as Settings → Notifications lists it.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Kind {
    pub id: &'static str,
    pub title: &'static str,
    pub description: &'static str,
}

pub const FINISHED: &str = "sessions.finished";
pub const NEEDS_YOU: &str = "sessions.needs-you";
pub const FAILED: &str = "sessions.failed";
pub const MACHINE_OFFLINE: &str = "machines.offline";
pub const MACHINE_BEHIND: &str = "machines.behind";
pub const UPDATE_AVAILABLE: &str = "ahab.update-available";

/// Ahab's own kinds.
pub const KINDS: [Kind; 6] = [
    Kind {
        id: FINISHED,
        title: "An agent finished",
        description: "Its turn ended and it waits for your next message.",
    },
    Kind {
        id: NEEDS_YOU,
        title: "An agent needs you",
        description: "It asks a question or for permission, and waits.",
    },
    Kind {
        id: FAILED,
        title: "An agent stopped",
        description: "It stopped unexpectedly, or with its machine.",
    },
    Kind {
        id: MACHINE_OFFLINE,
        title: "A machine went offline",
        description: "With sessions or terminals running on it, for more than a minute.",
    },
    Kind {
        id: MACHINE_BEHIND,
        title: "A machine runs an older Ahab",
        description: "Parts of Ahab do not work on it until it is updated.",
    },
    Kind {
        id: UPDATE_AVAILABLE,
        title: "A new Ahab is available",
        description: "A newer release of Ahab came out.",
    },
];

/// Something that happened, kept for the inbox.
#[derive(Debug, Clone, PartialEq)]
pub struct Notification {
    pub id: Uuid,
    pub kind: String,
    /// `ahab`, or a plugin's ID.
    pub source: String,
    pub level: Level,
    pub title: String,
    pub body: Option<String>,
    pub project_id: Option<Uuid>,
    /// What opening it shows (`{"type": "session", …}`).
    pub target: Value,
    /// Unread notifications of a group: the newest stands for them all.
    pub group_key: Option<String>,
    pub created_at: OffsetDateTime,
    pub read_at: Option<OffsetDateTime>,
}

/// A notification to send.
#[derive(Debug, Clone, PartialEq)]
pub struct NewNotification {
    pub kind: String,
    pub source: String,
    pub level: Level,
    pub title: String,
    pub body: Option<String>,
    pub project_id: Option<Uuid>,
    pub target: Value,
    pub group_key: Option<String>,
}

/// How long read notifications are kept unless changed.
pub const DEFAULT_KEEP_DAYS: u32 = 30;
/// The longest a person can choose to keep them for, short of forever.
pub const MAX_KEEP_DAYS: u32 = 3650;

/// The server's notification settings (one person per server).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Settings {
    /// Notifications at all.
    pub enabled: bool,
    /// Days read notifications are kept; `None` keeps them forever.
    pub keep_days: Option<u32>,
    /// Kinds turned off (`false`) or on; absent kinds are on.
    pub kinds: BTreeMap<String, bool>,
    /// Shown outside the app too: the browser's, the desktop's, the phone's.
    pub outside: bool,
    /// Kinds shown only inside the app, whatever `outside` says.
    pub inside_only: BTreeSet<String>,
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            enabled: true,
            keep_days: Some(DEFAULT_KEEP_DAYS),
            kinds: BTreeMap::new(),
            outside: true,
            inside_only: BTreeSet::new(),
        }
    }
}

impl Settings {
    /// Whether a notification of `kind` is sent at all.
    pub fn sends(&self, kind: &str) -> bool {
        self.enabled && self.kinds.get(kind).copied().unwrap_or(true)
    }

    /// Whether a notification of `kind` is shown outside the app too (the
    /// system's notifications, phones).
    pub fn goes_outside(&self, kind: &str) -> bool {
        self.outside && self.sends(kind) && !self.inside_only.contains(kind)
    }

    pub fn check(&self) -> Result<(), Vec<FieldError>> {
        match self.keep_days {
            Some(days) if days == 0 || days > MAX_KEEP_DAYS => Err(vec![FieldError::new(
                "keepDays",
                format!("Between 1 and {MAX_KEEP_DAYS} days, or none to keep them."),
            )]),
            _ => Ok(()),
        }
    }
}

/// An agent's name as people know it; for an ACP or custom one whose name
/// is unknown here, its ID, capitalised.
pub fn agent_label(agent: &str) -> String {
    let named = crate::modules::machines::agent_label(agent);
    let Some(id) = named
        .strip_prefix("acp:")
        .or_else(|| named.strip_prefix("custom:"))
    else {
        return named.to_owned();
    };
    let mut chars = id.chars();
    chars
        .next()
        .map(|first| first.to_uppercase().chain(chars).collect())
        .unwrap_or_default()
}

fn machine_target(machine: Uuid) -> Value {
    json!({ "type": "machine", "machineId": machine })
}

/// A machine with work running on it went offline (`work` sessions and
/// terminals).
pub fn machine_offline(machine: Uuid, name: &str, work: usize) -> NewNotification {
    let running = if work == 1 {
        "Its running session or terminal".to_owned()
    } else {
        format!("Its {work} running sessions and terminals")
    };
    NewNotification {
        kind: MACHINE_OFFLINE.to_owned(),
        source: "ahab".to_owned(),
        level: Level::Warning,
        title: format!("{name} is offline"),
        body: Some(format!(
            "{running} cannot be reached until it connects again."
        )),
        project_id: None,
        target: machine_target(machine),
        group_key: Some(offline_group(machine)),
    }
}

pub fn offline_group(machine: Uuid) -> String {
    format!("machine:{machine}:offline")
}

pub fn behind_group(machine: Uuid) -> String {
    format!("machine:{machine}:behind")
}

/// A machine's daemon is older than the server: parts of Ahab do not work
/// there.
pub fn machine_behind(
    machine: Uuid,
    name: &str,
    version: Option<&str>,
    server: &str,
) -> NewNotification {
    let there = version.map_or_else(|| "an older Ahab".to_owned(), |v| format!("Ahab {v}"));
    NewNotification {
        kind: MACHINE_BEHIND.to_owned(),
        source: "ahab".to_owned(),
        level: Level::Info,
        title: format!("{name} runs an older Ahab"),
        body: Some(format!(
            "It runs {there}, this server {server}. Update Ahab there so all of it works on {name}."
        )),
        project_id: None,
        target: machine_target(machine),
        group_key: Some(behind_group(machine)),
    }
}

/// The group a newer release's notification stands for: a later one
/// replaces it.
pub const UPDATE_GROUP: &str = "ahab.update";

/// A newer Ahab release came out.
pub fn update_available(version: &semver::Version, url: &str, current: &str) -> NewNotification {
    NewNotification {
        kind: UPDATE_AVAILABLE.to_owned(),
        source: "ahab".to_owned(),
        level: Level::Info,
        title: format!("Ahab {version} is available"),
        body: Some(format!(
            "This server runs {current}. Update it the way Ahab was installed here; the release notes say what changed."
        )),
        project_id: None,
        target: json!({ "type": "url", "url": url }),
        group_key: Some(UPDATE_GROUP.to_owned()),
    }
}

/// The newest release in GitHub's list of releases that is newer than
/// `current`: its version and page. Drafts never count; prereleases only
/// when `prereleases`.
pub fn newer_release(
    releases: &Value,
    current: &semver::Version,
    prereleases: bool,
) -> Option<(semver::Version, String)> {
    releases
        .as_array()?
        .iter()
        .filter(|release| release["draft"] != true)
        .filter(|release| prereleases || release["prerelease"] != true)
        .filter_map(|release| {
            let tag = release["tag_name"].as_str()?;
            let version = semver::Version::parse(tag.trim_start_matches('v')).ok()?;
            let url = release["html_url"].as_str().unwrap_or_default().to_owned();
            Some((version, url))
        })
        .filter(|(version, _)| version > current)
        .max_by(|a, b| a.0.cmp(&b.0))
}

/// Where a chat is, by the names people read: its project and session (each absent when it could not be read).
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct ChatPlace {
    pub project: Option<String>,
    pub session: Option<String>,
}

impl ChatPlace {
    /// `ahab · Fix the flaky test`, for a line under a notification.
    pub fn line(&self) -> Option<String> {
        let parts: Vec<&str> = [&self.project, &self.session]
            .into_iter()
            .flatten()
            .map(String::as_str)
            .collect();
        (!parts.is_empty()).then(|| parts.join(" · "))
    }
}

/// What a chat's notification is told with, besides the chat: where it is,
/// the names its agent and machine go by, and what the agent last said.
/// Each is absent when it could not be read.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct ChatFacts {
    pub place: ChatPlace,
    /// The name an ACP or custom agent was added under.
    pub agent: Option<String>,
    pub machine: Option<String>,
    /// The name the chat's model goes by ("Opus 5.5" for `opus`).
    pub model: Option<String>,
    /// The agent's newest message, for a finished chat's preview.
    pub reply: Option<String>,
}

/// The longest preview a notification carries.
const PREVIEW: usize = 280;

/// What a waiting request is (`question`, `planApproval`, `form`, or any
/// other), and a preview of it: the question, the plan's first line, the
/// form's message, else its title.
fn asks(request: &Value) -> (String, Option<String>) {
    let kind = &request["kind"];
    let text = |value: &Value| {
        value
            .as_str()
            .map(str::trim)
            .filter(|text| !text.is_empty())
            .map(|text| short(text, PREVIEW))
    };
    let preview = match kind["type"].as_str() {
        Some("question") => {
            let questions = kind["questions"]
                .as_array()
                .map(Vec::as_slice)
                .unwrap_or_default();
            questions
                .first()
                .and_then(|question| text(&question["question"]))
                .map(|first| match questions.len() - 1 {
                    0 => first,
                    1 => format!("{first} (and 1 more question)"),
                    more => format!("{first} (and {more} more questions)"),
                })
        }
        Some("planApproval") => kind["plan"].as_str().and_then(|plan| {
            plan.lines()
                .map(|line| line.trim().trim_start_matches('#').trim())
                .find(|line| !line.is_empty())
                .map(|line| short(line, PREVIEW))
        }),
        Some("form") => text(&kind["message"]),
        _ => text(&request["title"])
            .or_else(|| text(&request["message"]))
            .or_else(|| text(&kind["description"])),
    };
    let what = kind["type"]
        .as_str()
        .filter(|what| matches!(*what, "question" | "planApproval" | "form"))
        .unwrap_or("permission");
    (what.to_owned(), preview)
}

/// `text`, cut to `limit` characters with an ellipsis.
fn short(text: &str, limit: usize) -> String {
    if text.chars().count() <= limit {
        return text.to_owned();
    }
    let cut: String = text.chars().take(limit - 1).collect();
    format!("{}…", cut.trim_end())
}

/// An agent's message as a preview: its prose on one line, without
/// Markdown's marks or code blocks, cut to [`PREVIEW`].
pub fn preview(message: &str) -> Option<String> {
    let mut fenced = false;
    let mut words = Vec::new();
    for line in message.lines() {
        let line = line.trim();
        if line.starts_with("```") || line.starts_with("~~~") {
            fenced = !fenced;
            continue;
        }
        if fenced || line.starts_with('|') {
            continue;
        }
        let line = unlinked(
            line.trim_start_matches(['#', '>', '-', '*', '+'])
                .trim_start(),
        );
        words.extend(
            line.split_whitespace()
                .map(|word| word.replace(['*', '`'], "")),
        );
    }
    let text = words
        .into_iter()
        .filter(|word| !word.is_empty())
        .collect::<Vec<_>>()
        .join(" ");
    (!text.is_empty()).then(|| short(&text, PREVIEW))
}

/// `line` with Markdown's links and images as their text alone:
/// `[Settings](https://…)` as `Settings`, `![a chart](x.png)` as `a chart`.
fn unlinked(line: &str) -> String {
    let mut out = String::with_capacity(line.len());
    let mut rest = line;
    while let Some(open) = rest.find('[') {
        let Some(close) = rest[open..].find("](").map(|at| open + at) else {
            break;
        };
        let Some(end) = rest[close + 2..].find(')').map(|at| close + 2 + at) else {
            break;
        };
        let before = &rest[..open];
        out.push_str(before.strip_suffix('!').unwrap_or(before));
        out.push_str(&rest[open + 1..close]);
        rest = &rest[end + 1..];
    }
    out.push_str(rest);
    out
}

/// The line a chat's notification is introduced with where only text can
/// be shown (a system's notification, a plugin): "Claude Code finished",
/// "Codex asks", …; none for other kinds, or one sent before agents were
/// named in it.
pub fn headline(kind: &str, target: &Value) -> Option<String> {
    let agent = target["agentName"].as_str()?;
    Some(match kind {
        FINISHED => format!("{agent} finished"),
        FAILED => format!("{agent} stopped"),
        NEEDS_YOU => match target["request"].as_str() {
            Some("question") => format!("{agent} asks"),
            Some("planApproval") => format!("{agent} has a plan for you to approve"),
            Some("form") => format!("{agent} asks you to fill in a form"),
            _ => format!("{agent} needs you"),
        },
        _ => return None,
    })
}

/// The line under an agent's title where only text is shown, as the app's
/// card says it beside the agent's icon: "Finished · Opus 5.5", "Asks you";
/// none for other kinds, or one sent before agents were named in it.
pub fn status_line(kind: &str, target: &Value) -> Option<String> {
    target["agentName"].as_str()?;
    let status = match kind {
        FINISHED => "Finished",
        FAILED => "Stopped",
        NEEDS_YOU => match target["request"].as_str() {
            Some("question") => "Asks you",
            Some("planApproval") => "Plan to approve",
            Some("form") => "Form to fill in",
            _ => "Needs you",
        },
        _ => return None,
    };
    let model = (target["model"].as_str() != Some("default"))
        .then(|| {
            target["modelName"]
                .as_str()
                .or_else(|| target["model"].as_str())
        })
        .flatten()
        .filter(|model| !model.is_empty());
    Some(model.map_or_else(|| status.to_owned(), |model| format!("{status} · {model}")))
}

/// What a chat's transition tells: one notification, grouped by the chat,
/// so its newest state stands for it in the inbox. Its title is the
/// session's, its body a preview (the agent's last message, its question,
/// why it stopped); the agent, its model and machine ride along in the
/// target, for the card and [`headline`].
pub fn from_transition(chat: &Chat, transition: &Transition, facts: &ChatFacts) -> NewNotification {
    let agent = facts
        .agent
        .clone()
        .unwrap_or_else(|| agent_label(&chat.agent));
    let (kind, level, request, body) = match transition {
        Transition::Finished => (
            FINISHED,
            Level::Success,
            None,
            facts.reply.as_deref().and_then(preview),
        ),
        Transition::NeedsYou { request } => {
            let (what, body) = asks(request);
            (NEEDS_YOU, Level::Warning, Some(what), body)
        }
        Transition::Failed { reason } => (
            FAILED,
            Level::Error,
            None,
            Some(short(reason, PREVIEW)).filter(|reason| !reason.trim().is_empty()),
        ),
    };
    let title = facts
        .place
        .session
        .clone()
        .filter(|title| !title.trim().is_empty())
        .unwrap_or_else(|| chat.title.clone());
    NewNotification {
        kind: kind.to_owned(),
        source: "ahab".to_owned(),
        level,
        title,
        body,
        project_id: Some(chat.project_id),
        // The names as they were when it was sent: shown with it, even after
        // a rename (the IDs still lead to it).
        target: json!({
            "type": "session",
            "projectId": chat.project_id,
            "sessionId": chat.session_id,
            "chatId": chat.id,
            "projectName": facts.place.project,
            "sessionTitle": facts.place.session,
            "agent": chat.agent,
            "agentName": agent,
            "model": chat.model,
            "modelName": facts.model,
            "machineId": chat.machine_id,
            "machineName": facts.machine,
            "request": request,
        }),
        group_key: Some(format!("chat:{}", chat.id)),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_request_says_what_it_asks() {
        let question = json!({ "id": "r", "kind": { "type": "question", "questions": [
            { "id": "q1", "question": "Which library?", "options": [] },
            { "id": "q2", "question": "Which version?", "options": [] },
        ] } });
        assert_eq!(
            asks(&question),
            (
                "question".to_owned(),
                Some("Which library? (and 1 more question)".to_owned())
            )
        );
        let plan = json!({ "id": "r", "kind": { "type": "planApproval", "plan": "\n# Add dark mode\n\n1. Tokens", "options": [] } });
        assert_eq!(
            asks(&plan),
            ("planApproval".to_owned(), Some("Add dark mode".to_owned()))
        );
        let form = json!({ "id": "r", "kind": { "type": "form", "message": "Your GitHub login?", "fields": [] } });
        assert_eq!(asks(&form).1.as_deref(), Some("Your GitHub login?"));
        let tool = json!({ "id": "r", "kind": { "type": "tool", "name": "Bash", "description": "Run the tests" } });
        assert_eq!(
            asks(&tool),
            ("permission".to_owned(), Some("Run the tests".to_owned()))
        );
        assert_eq!(short(&"a".repeat(400), PREVIEW).chars().count(), PREVIEW);
    }

    #[test]
    fn a_preview_is_the_prose_on_one_line() {
        let reply = "## Done\n\nAll **23** tests pass now.\n\n```sh\ncargo test\n```\n\n- Fixed `flaky.rs`\n| a | b |";
        assert_eq!(
            preview(reply).as_deref(),
            Some("Done All 23 tests pass now. Fixed flaky.rs")
        );
        assert_eq!(preview("```\nonly code\n```"), None);
        assert_eq!(
            preview("Open [Settings → Connections](https://x.internal/settings) and ![a chart](c.png) now [1].")
                .as_deref(),
            Some("Open Settings → Connections and a chart now [1].")
        );
        assert!(preview(&"word ".repeat(200)).unwrap().ends_with('…'));
    }

    #[test]
    fn a_chat_notification_is_titled_by_its_session() {
        let now = OffsetDateTime::UNIX_EPOCH;
        let chat = Chat {
            id: Uuid::nil(),
            session_id: Uuid::nil(),
            project_id: Uuid::nil(),
            machine_id: Uuid::nil(),
            agent: "codex".to_owned(),
            native_id: None,
            model: Some("gpt-5.2".to_owned()),
            effort: None,
            mode: None,
            title: "Chat title".to_owned(),
            state: crate::modules::sessions::ChatState::Live,
            status: crate::modules::sessions::ChatStatus::Idle,
            unrestricted: false,
            current_turn: None,
            open_requests: Vec::new(),
            close_reason: None,
            created_at: now,
            updated_at: now,
            closed_at: None,
            active_at: None,
            side_work: false,
        };
        let facts = ChatFacts {
            place: ChatPlace {
                project: Some("ahab".to_owned()),
                session: Some("Fix the flaky test".to_owned()),
            },
            agent: None,
            machine: Some("rhea".to_owned()),
            model: Some("GPT-5.2".to_owned()),
            reply: Some("All **23** tests pass.".to_owned()),
        };
        let new = from_transition(&chat, &Transition::Finished, &facts);
        assert_eq!(new.title, "Fix the flaky test");
        assert_eq!(new.body.as_deref(), Some("All 23 tests pass."));
        assert_eq!(new.target["agent"], "codex");
        assert_eq!(new.target["machineName"], "rhea");
        assert_eq!(new.target["modelName"], "GPT-5.2");
        assert_eq!(
            headline(&new.kind, &new.target).as_deref(),
            Some("Codex finished")
        );
        let asked = json!({ "id": "r", "kind": { "type": "planApproval", "plan": "Add it", "options": [] } });
        let new = from_transition(
            &chat,
            &Transition::NeedsYou { request: asked },
            &ChatFacts::default(),
        );
        assert_eq!(
            new.title, chat.title,
            "the chat's title without a session's"
        );
        assert_eq!(
            headline(&new.kind, &new.target).as_deref(),
            Some("Codex has a plan for you to approve")
        );
        assert_eq!(headline(&new.kind, &json!({})), None, "an older one");
        assert_eq!(
            status_line(&new.kind, &new.target).as_deref(),
            Some("Plan to approve · gpt-5.2")
        );
        let finished =
            json!({ "agentName": "Claude Code", "model": "opus", "modelName": "Opus 5.5" });
        assert_eq!(
            status_line(FINISHED, &finished).as_deref(),
            Some("Finished · Opus 5.5")
        );
        let default = json!({ "agentName": "Claude Code", "model": "default", "modelName": "Default (recommended)" });
        assert_eq!(status_line(FINISHED, &default).as_deref(), Some("Finished"));
    }

    #[test]
    fn a_kind_kept_inside_never_goes_outside() {
        let mut settings = Settings::default();
        assert!(settings.goes_outside(FINISHED));
        settings.inside_only.insert(FINISHED.to_owned());
        assert!(!settings.goes_outside(FINISHED));
        assert!(settings.sends(FINISHED), "still shown inside");
        assert!(settings.goes_outside(NEEDS_YOU));
        settings.outside = false;
        assert!(!settings.goes_outside(NEEDS_YOU));
    }

    #[test]
    fn kinds_are_on_unless_turned_off_and_all_off_with_notifications() {
        let mut settings = Settings::default();
        assert!(settings.sends(FINISHED));
        settings.kinds.insert(FINISHED.to_owned(), false);
        assert!(!settings.sends(FINISHED));
        assert!(settings.sends(NEEDS_YOU));
        settings.enabled = false;
        assert!(!settings.sends(NEEDS_YOU));
    }

    #[test]
    fn keeping_is_a_number_of_days_or_forever() {
        assert!(Settings::default().check().is_ok());
        let forever = Settings {
            keep_days: None,
            ..Settings::default()
        };
        assert!(forever.check().is_ok());
        for days in [0, MAX_KEEP_DAYS + 1] {
            let wrong = Settings {
                keep_days: Some(days),
                ..Settings::default()
            };
            assert!(wrong.check().is_err(), "{days}");
        }
    }

    #[test]
    fn the_newest_newer_release_counts_and_drafts_never() {
        let releases = json!([
            { "tag_name": "v0.3.0", "draft": true, "html_url": "d" },
            { "tag_name": "v0.2.1-rc.1", "prerelease": true, "html_url": "p" },
            { "tag_name": "v0.2.0", "html_url": "https://github.com/x/releases/v0.2.0" },
            { "tag_name": "v0.1.0", "html_url": "o" },
            { "tag_name": "nightly", "html_url": "n" },
        ]);
        let current = semver::Version::parse("0.1.0").unwrap();
        let (version, url) = newer_release(&releases, &current, false).unwrap();
        assert_eq!(version.to_string(), "0.2.0");
        assert!(url.ends_with("v0.2.0"));
        let (pre, _) = newer_release(&releases, &current, true).unwrap();
        assert_eq!(pre.to_string(), "0.2.1-rc.1");
        let newest = semver::Version::parse("0.2.0").unwrap();
        assert!(newer_release(&releases, &newest, false).is_none());
        assert!(newer_release(&json!({ "message": "Not Found" }), &current, false).is_none());
    }

    #[test]
    fn agents_are_named_as_people_know_them() {
        assert_eq!(agent_label("claude-code"), "Claude Code");
        assert_eq!(agent_label("acp:gemini"), "Gemini");
        assert_eq!(agent_label("custom:my-agent"), "My-agent");
    }
}
