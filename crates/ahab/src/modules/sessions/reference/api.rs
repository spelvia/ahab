//! Context references on the wire: what a message may carry besides its
//! text.

use serde::{Deserialize, Serialize};
use utoipa::ToSchema;

use uuid::Uuid;

use crate::modules::sessions::reference::model::{Kind, Reference, TaskPurpose, TaskRef};

/// What a reference holds.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "camelCase")]
#[schema(as = ContextReferenceKind)]
pub enum ReferenceKindDto {
    /// Lines of a file, as they were seen.
    #[default]
    Lines,
    /// A whole file: its path only; the agent reads it itself.
    File,
    /// A hunk of a file's diff.
    DiffHunk,
    /// Output selected in a terminal.
    TerminalOutput,
    /// Results of a search.
    SearchResults,
    /// An earlier conversation, as a transcript: how a fork carries a
    /// chat's history to any agent and model.
    ChatHistory,
    /// A comment on lines of a diff (`label`), with those lines (`text`),
    /// as in a review.
    ReviewComment,
    /// A task (`taskId`, `taskNumber`, `taskPurpose`; its title the
    /// `label`), with what the agent is to do of it (`text`): how starting
    /// an agent from a task gives it the task.
    Task,
    /// Text quoted from this chat's transcript (`text`), with who said it
    /// (`label`: `the agent` or `the user`).
    ChatQuote,
    /// A kind from a newer web app: sent as its label and text.
    #[serde(other)]
    Other,
}

/// What an agent is to do with a task reference's task.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "camelCase")]
#[schema(as = ContextReferenceTaskPurpose)]
pub enum ReferenceTaskPurposeDto {
    /// Work on it.
    Work,
    /// Refine it: its description, its sub-tasks.
    Refine,
    /// Plan the work it holds.
    Plan,
    /// A purpose from a newer web app: not said.
    #[serde(other)]
    Other,
}

/// Context for the agent, sent with a message.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "camelCase")]
#[schema(as = ContextReference)]
pub struct ReferenceDto {
    #[serde(default)]
    pub kind: ReferenceKindDto,
    /// The file, relative to the project (lines, files, diff hunks).
    #[serde(default)]
    #[schema(example = "src/join.rs")]
    pub path: Option<String>,
    /// The first line, from 1.
    #[serde(default)]
    #[schema(example = 40)]
    pub start_line: Option<u32>,
    /// The last line, included.
    #[serde(default)]
    #[schema(example = 58)]
    pub end_line: Option<u32>,
    /// The text as it was seen; empty for a whole file.
    #[serde(default)]
    pub text: String,
    /// The file's version when it was selected (`FileContent.version`): a
    /// file changed since is said to have changed.
    #[serde(default)]
    pub version: Option<String>,
    /// What it is, for terminal output (the terminal's title), search
    /// results (the query), chat history (the chat's title) and a chat
    /// quote (who said it).
    #[serde(default)]
    pub label: Option<String>,
    /// The code block's language, when known.
    #[serde(default)]
    #[schema(example = "rust")]
    pub language: Option<String>,
    /// The task, for a task reference.
    #[serde(default)]
    pub task_id: Option<Uuid>,
    /// The task's number in its project, for a task reference.
    #[serde(default)]
    #[schema(example = 22)]
    pub task_number: Option<u32>,
    /// What the agent is to do with the task, for a task reference.
    #[serde(default)]
    pub task_purpose: Option<ReferenceTaskPurposeDto>,
}

impl ReferenceDto {
    /// The reference to render, `stale` when its file changed since.
    pub fn to_model(&self, stale: bool) -> Reference {
        Reference {
            kind: match self.kind {
                ReferenceKindDto::Lines => Kind::Lines,
                ReferenceKindDto::File => Kind::File,
                ReferenceKindDto::DiffHunk => Kind::DiffHunk,
                ReferenceKindDto::TerminalOutput => Kind::TerminalOutput,
                ReferenceKindDto::SearchResults => Kind::SearchResults,
                ReferenceKindDto::ChatHistory => Kind::ChatHistory,
                ReferenceKindDto::ReviewComment => Kind::ReviewComment,
                ReferenceKindDto::Task => Kind::Task,
                ReferenceKindDto::ChatQuote => Kind::ChatQuote,
                ReferenceKindDto::Other => Kind::Other,
            },
            path: self.path.clone(),
            lines: match (self.start_line, self.end_line) {
                (Some(start), Some(end)) => Some((start.min(end), start.max(end))),
                (Some(line), None) | (None, Some(line)) => Some((line, line)),
                (None, None) => None,
            },
            text: self.text.clone(),
            label: self.label.clone(),
            language: self.language.clone(),
            stale,
            task: match (self.task_id, self.task_number) {
                (Some(id), Some(number)) => Some(TaskRef {
                    id,
                    number,
                    purpose: match self.task_purpose {
                        Some(ReferenceTaskPurposeDto::Work) => Some(TaskPurpose::Work),
                        Some(ReferenceTaskPurposeDto::Refine) => Some(TaskPurpose::Refine),
                        Some(ReferenceTaskPurposeDto::Plan) => Some(TaskPurpose::Plan),
                        Some(ReferenceTaskPurposeDto::Other) | None => None,
                    },
                }),
                _ => None,
            },
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_kind_from_a_newer_web_app_reads_as_other() {
        let reference: ReferenceDto =
            serde_json::from_str(r#"{"kind":"fromTheFuture","text":"x"}"#).unwrap();
        assert_eq!(reference.kind, ReferenceKindDto::Other);
        let lines: ReferenceDto = serde_json::from_str(r#"{"path":"a.rs","startLine":3}"#).unwrap();
        assert_eq!(lines.kind, ReferenceKindDto::Lines);
        assert_eq!(lines.to_model(false).lines, Some((3, 3)));
        let quote: ReferenceDto =
            serde_json::from_str(r#"{"kind":"chatQuote","text":"Use a pool","label":"the agent"}"#)
                .unwrap();
        assert_eq!(quote.kind, ReferenceKindDto::ChatQuote);
        assert_eq!(quote.to_model(false).kind, Kind::ChatQuote);
        assert_eq!(
            serde_json::to_value(quote.kind).unwrap(),
            serde_json::json!("chatQuote")
        );
    }

    #[test]
    fn a_task_reference_reads_its_task() {
        let reference: ReferenceDto = serde_json::from_str(
            r#"{"kind":"task","text":"Work on it","label":"Fix","taskId":"0190f5a3-7c1e-7d2a-9b4f-2a1c3d4e5f60","taskNumber":22,"taskPurpose":"someday"}"#,
        )
        .unwrap();
        assert_eq!(reference.kind, ReferenceKindDto::Task);
        assert_eq!(reference.task_purpose, Some(ReferenceTaskPurposeDto::Other));
        let task = reference.to_model(false).task.unwrap();
        assert_eq!(task.number, 22);
        assert_eq!(task.purpose, None);
    }
}
