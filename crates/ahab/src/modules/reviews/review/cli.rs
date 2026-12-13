//! A project's reviews from the command line: reading one with its summary,
//! comments and replies, writing its summary, and replying to a comment. In
//! an agent's session, what it writes is marked as the agent's.
use crate::cli::client::{Client, urlencode};
use crate::cli::{exit::Exit, output};
use clap::{Args, Subcommand};
use reqwest::Method;
use serde_json::{Value, json};
use std::path::PathBuf;
use uuid::Uuid;

#[derive(Debug, Args)]
pub struct ReviewsArgs {
    /// A project name or ID. Set automatically in Ahab agent sessions.
    #[arg(long, env = "AHAB_PROJECT", global = true)]
    project: Option<String>,
    #[command(subcommand)]
    command: Option<ReviewsCommand>,
}

#[derive(Debug, Subcommand)]
enum ReviewsCommand {
    /// List the project's reviews, the most recently changed first.
    List,
    /// A review: what it compares, its summary, and its comments with their
    /// replies (questions first get an answer with `ahab reviews reply`).
    /// A review across several repositories lists each one's comparison and
    /// comments too.
    Get { review: Uuid },
    /// Write a review's summary, in Markdown: what the changes do and why,
    /// for the person reviewing them. Empty clears it.
    Summary {
        review: Uuid,
        /// The summary's text.
        #[arg(long, conflicts_with = "file", required_unless_present = "file")]
        body: Option<String>,
        /// A file holding it; `-` reads standard input.
        #[arg(long)]
        file: Option<PathBuf>,
    },
    /// Reply to a review comment: answer a question, or say what was done.
    Reply {
        comment: Uuid,
        /// The reply's text, in Markdown.
        #[arg(long, conflicts_with = "file", required_unless_present = "file")]
        body: Option<String>,
        /// A file holding it; `-` reads standard input.
        #[arg(long)]
        file: Option<PathBuf>,
    },
}

/// `--body`, or what `--file` holds (`-`: standard input).
fn text(client: &Client, body: Option<String>, file: Option<PathBuf>) -> Result<String, Exit> {
    let unreadable = |error: std::io::Error| {
        output::failure(
            client.json(),
            Exit::Usage,
            "Cannot read the text",
            &error.to_string(),
        )
    };
    match (body, file) {
        (Some(body), _) => Ok(body),
        (None, Some(file)) if file.as_os_str() == "-" => {
            std::io::read_to_string(std::io::stdin()).map_err(unreadable)
        }
        (None, Some(file)) => std::fs::read_to_string(file).map_err(unreadable),
        (None, None) => Err(output::failure(
            client.json(),
            Exit::Usage,
            "No text",
            "Pass --body or --file.",
        )),
    }
}

pub async fn run(client: &Client, args: ReviewsArgs) -> Result<(), Exit> {
    match args.command.unwrap_or(ReviewsCommand::List) {
        ReviewsCommand::List => {
            let project = args.project.ok_or_else(|| {
                output::failure(
                    client.json(),
                    Exit::Usage,
                    "Choose a project",
                    "Use --project or set AHAB_PROJECT.",
                )
            })?;
            let answer = client
                .get(&format!("/api/v1/projects/{}/reviews", urlencode(&project)))
                .await?;
            output::print(client.json(), &answer, || {
                let items = answer["items"].as_array().cloned().unwrap_or_default();
                if items.is_empty() {
                    return "No reviews.".into();
                }
                items.iter().map(review_line).collect::<Vec<_>>().join("\n")
            });
        }
        ReviewsCommand::Get { review } => {
            let found = client.get(&format!("/api/v1/reviews/{review}")).await?;
            let comments = client
                .get(&format!("/api/v1/reviews/{review}/comments"))
                .await?;
            // A review across several repositories: each other one's comparison and comments.
            let mut parts = Vec::new();
            for part in found["parts"].as_array().into_iter().flatten() {
                let part = part.as_str().unwrap_or_default();
                let review = client.get(&format!("/api/v1/reviews/{part}")).await?;
                let comments = client
                    .get(&format!("/api/v1/reviews/{part}/comments"))
                    .await?;
                parts.push(json!({"review": review, "comments": comments["items"]}));
            }
            let answer = json!({"review": found, "comments": comments["items"], "parts": parts});
            output::print(client.json(), &answer, || shown(&answer));
        }
        ReviewsCommand::Summary { review, body, file } => {
            let summary = text(client, body, file)?;
            let answer = client
                .send(
                    Method::PATCH,
                    &format!("/api/v1/reviews/{review}"),
                    Some(json!({ "summary": summary })),
                )
                .await?;
            output::print(client.json(), &answer, || {
                if answer["summary"].is_null() {
                    "Summary cleared.".into()
                } else {
                    format!("Summary written: {}", review_line(&answer))
                }
            });
        }
        ReviewsCommand::Reply {
            comment,
            body,
            file,
        } => {
            let body = text(client, body, file)?;
            let answer = client
                .send(
                    Method::POST,
                    &format!("/api/v1/review-comments/{comment}/replies"),
                    Some(json!({ "body": body })),
                )
                .await?;
            output::print(client.json(), &answer, || {
                format!("Replied: {}", answer["id"].as_str().unwrap_or_default())
            });
        }
    }
    Ok(())
}

/// A review in one line: its ID, its repository (inside the project's
/// folder, if not the folder's own), what it compares, and its comments.
fn review_line(review: &Value) -> String {
    let repository = review["repository"]
        .as_str()
        .map(|path| format!("in {path}: "))
        .unwrap_or_default();
    format!(
        "{}  {repository}{} ← {}  {} comments, {} not sent",
        review["id"].as_str().unwrap_or_default(),
        review["base"].as_str().unwrap_or_default(),
        review["head"].as_str().unwrap_or("the files as they are"),
        review["comments"],
        review["unsent"],
    )
}

/// A comment's place: `path:12` or `path:12-15`, or the whole review.
fn place(comment: &Value) -> String {
    let path = comment["path"].as_str().unwrap_or_default();
    if path.is_empty() {
        return "(the whole review)".into();
    }
    let (start, end) = (&comment["startLine"], &comment["endLine"]);
    if start == end {
        format!("{path}:{start}")
    } else {
        format!("{path}:{start}-{end}")
    }
}

fn quoted(text: &str, prefix: &str) -> String {
    format!(
        "{prefix}{}",
        text.trim_end().replace('\n', &format!("\n{prefix}"))
    )
}

/// A review with its summary, comments and replies, as text.
fn shown(answer: &Value) -> String {
    let review = &answer["review"];
    let mut lines = vec![review_line(review)];
    match review["summary"]["body"].as_str() {
        Some(summary) => {
            lines.push(String::new());
            lines.push(summary.trim_end().to_owned());
        }
        None => lines.push("No summary yet.".into()),
    }
    comment_lines(&mut lines, &answer["comments"]);
    for part in answer["parts"].as_array().into_iter().flatten() {
        lines.push(String::new());
        lines.push(format!(
            "Also in this review: {}",
            review_line(&part["review"])
        ));
        comment_lines(&mut lines, &part["comments"]);
    }
    lines.join("\n")
}

/// Comments with their replies, as text.
fn comment_lines(lines: &mut Vec<String>, comments: &Value) {
    for comment in comments.as_array().into_iter().flatten() {
        lines.push(String::new());
        lines.push(format!(
            "[{}] {} {}{}",
            comment["kind"].as_str().unwrap_or("review"),
            comment["id"].as_str().unwrap_or_default(),
            place(comment),
            if comment["sentTo"].is_null() {
                ""
            } else {
                "  (sent)"
            },
        ));
        let diff = comment["diff"].as_str().unwrap_or_default().trim_end();
        if !diff.is_empty() {
            lines.push(diff.to_owned());
        }
        lines.push(quoted(comment["body"].as_str().unwrap_or_default(), "> "));
        for reply in comment["replies"].as_array().into_iter().flatten() {
            lines.push(format!(
                "  ↳ {}:",
                if reply["author"] == "agent" {
                    "agent"
                } else {
                    "person"
                }
            ));
            lines.push(quoted(reply["body"].as_str().unwrap_or_default(), "    "));
        }
    }
}
