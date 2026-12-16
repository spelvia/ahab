//! A project's reviews from the command line: reading one with its summary,
//! comments and replies, writing its summary, commenting on its changes, and
//! replying to a comment. In an agent's session, what it writes is marked as
//! the agent's.
use crate::cli::client::{Client, urlencode};
use crate::cli::git::{
    checked_out, checkout_arg, checkout_folder, comparison, fork_point, git, git_raw,
};
use crate::cli::{exit::Exit, output};
use clap::{Args, Subcommand};
use reqwest::Method;
use serde_json::{Value, json};
use std::path::{Path, PathBuf};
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
    /// replies: `[person]` or `[agent]` wrote it; each of the person's gets a
    /// reply with `ahab reviews reply`.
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
    /// Take another repository of the project into a review: one review
    /// across several repositories, each compared on its own. Its branch:
    /// `--head`, else the one checked out there.
    Add {
        review: Uuid,
        /// The repository's checkout: its path within the project's folder.
        #[arg(long)]
        checkout: String,
        /// The branch to review there; default: the one checked out there.
        #[arg(long)]
        head: Option<String>,
        /// What it is compared with; default: the branch the work left there.
        #[arg(long)]
        base: Option<String>,
        /// The commit the work starts after, for a branch already merged into
        /// the base; default: where the branch leaves the base.
        #[arg(long)]
        since: Option<String>,
    },
    /// Compare a review (or one repository's part of it) with another base:
    /// a review started on the wrong branch, say `master` when the work
    /// left `develop`. Its comments stay; where the work starts is read
    /// again from Git in its checkout (or `--since`).
    Base {
        review: Uuid,
        /// The branch to compare with.
        base: String,
        /// The commit the work starts after, for a branch already merged
        /// into the base; default: where the branch leaves it.
        #[arg(long)]
        since: Option<String>,
    },
    /// Archive a review: listed apart until brought back, with its parts.
    Archive { review: Uuid },
    /// Bring an archived review back to the list.
    Unarchive { review: Uuid },
    /// Take a repository out of a review across several (its part's ID, as
    /// `ahab reviews get` lists it), with its comments; or delete a whole
    /// review. In an agent's session, a whole review holding the person's
    /// comments is refused: archive it instead.
    Remove { review: Uuid },
    /// Comment on a review's changes, as the person reviewing them would:
    /// on lines of a file (`--path` and `--lines`), a file as a whole
    /// (`--path` alone) or the review as a whole (neither). In an agent's
    /// session it is marked as the agent's. A review across several
    /// repositories: comment on the review of the repository the file is in
    /// (`ahab reviews get` lists each one's ID).
    Comment {
        review: Uuid,
        /// The file, relative to its repository's checkout; a folder ends
        /// in `/` (`src/cache/`).
        #[arg(long)]
        path: Option<String>,
        /// The line or lines, `12` or `12-15`: the head's, or with `--old`
        /// the base's (for removed lines).
        #[arg(long, requires = "path")]
        lines: Option<String>,
        /// The lines are the base's: removed ones.
        #[arg(long, requires = "lines")]
        old: bool,
        /// Marks it a question, as earlier releases did; one kind of comment
        /// now, its words say what it asks.
        #[arg(long, hide = true)]
        question: bool,
        /// The comment, in Markdown.
        #[arg(long, conflicts_with = "file", required_unless_present = "file")]
        body: Option<String>,
        /// A file holding it; `-` reads standard input.
        #[arg(long)]
        file: Option<PathBuf>,
    },
    /// Reply to a review comment: say what you changed, or answer it.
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
        ReviewsCommand::Add {
            review,
            checkout,
            head,
            base,
            since,
        } => {
            let found = client.get(&format!("/api/v1/reviews/{review}")).await?;
            let project = found["projectId"].as_str().unwrap_or_default();
            let checkout = checkout_arg(&checkout);
            let folder = checkout_folder(client, project, &checkout).await?;
            let head = match head {
                Some(head) => head,
                None => checked_out(client, &folder).await?,
            };
            let input = comparison(client, &folder, &checkout, base, &head, since).await?;
            let answer = client
                .send(
                    Method::POST,
                    &format!("/api/v1/reviews/{review}/parts"),
                    Some(input),
                )
                .await?;
            output::print(client.json(), &answer, || {
                format!("Taken in: {}", review_line(&answer))
            });
        }
        ReviewsCommand::Base {
            review,
            base,
            since,
        } => {
            let found = client.get(&format!("/api/v1/reviews/{review}")).await?;
            let mut patch = json!({ "base": base });
            // Where the work starts on the new base, read from Git in its checkout.
            let project = found["projectId"].as_str().unwrap_or_default();
            let checkout = checkout_arg(found["repository"].as_str().unwrap_or_default());
            let folder = checkout_folder(client, project, &checkout).await;
            let fork = match (&since, &folder, found["head"].as_str()) {
                (Some(since), Ok(folder), _) => {
                    let commit = format!("{since}^{{commit}}");
                    let fork = git(
                        folder,
                        &["rev-parse", "--verify", "--end-of-options", &commit],
                    )
                    .await;
                    if fork.is_none() {
                        return Err(output::failure(
                            client.json(),
                            Exit::Usage,
                            "Unknown commit",
                            &format!("There is no commit {since} in {}.", folder.display()),
                        ));
                    }
                    fork
                }
                (None, Ok(folder), Some(head)) => {
                    let known = git(
                        folder,
                        &["rev-parse", "--verify", "--end-of-options", &base],
                    )
                    .await;
                    if known.is_none() {
                        return Err(output::failure(
                            client.json(),
                            Exit::Usage,
                            "Unknown branch",
                            &format!("There is no {base} in {}.", folder.display()),
                        ));
                    }
                    fork_point(folder, &base, head).await
                }
                _ => None,
            };
            if let Some(fork) = fork {
                patch["fork"] = json!(fork);
            }
            let answer = client
                .send(
                    Method::PATCH,
                    &format!("/api/v1/reviews/{review}"),
                    Some(patch),
                )
                .await?;
            output::print(client.json(), &answer, || {
                format!("Now compared with {base}: {}", review_line(&answer))
            });
        }
        ReviewsCommand::Archive { review } => {
            let answer = client
                .send(
                    Method::POST,
                    &format!("/api/v1/reviews/{review}/archive"),
                    None,
                )
                .await?;
            output::print(client.json(), &answer, || {
                format!("Archived: {}", review_line(&answer))
            });
        }
        ReviewsCommand::Unarchive { review } => {
            let answer = client
                .send(
                    Method::POST,
                    &format!("/api/v1/reviews/{review}/unarchive"),
                    None,
                )
                .await?;
            output::print(client.json(), &answer, || {
                format!("Back in the list: {}", review_line(&answer))
            });
        }
        ReviewsCommand::Remove { review } => {
            let found = client.get(&format!("/api/v1/reviews/{review}")).await?;
            client
                .send(Method::DELETE, &format!("/api/v1/reviews/{review}"), None)
                .await?;
            let answer = json!({ "removed": review, "partOf": found["partOf"] });
            output::print(client.json(), &answer, || {
                if found["partOf"].is_string() {
                    format!(
                        "Taken out of review {}: {}",
                        found["partOf"].as_str().unwrap_or_default(),
                        review_line(&found)
                    )
                } else {
                    format!("Deleted: {}", review_line(&found))
                }
            });
        }
        ReviewsCommand::Comment {
            review,
            path,
            lines,
            old,
            question,
            body,
            file,
        } => {
            let body = text(client, body, file)?;
            let (start, end) = match &lines {
                Some(lines) => line_range(lines).ok_or_else(|| {
                    output::failure(
                        client.json(),
                        Exit::Usage,
                        "Not lines",
                        &format!("{lines} is not a line or lines: use 12 or 12-15."),
                    )
                })?,
                None => (0, 0),
            };
            let side = if old { "old" } else { "new" };
            let found = client.get(&format!("/api/v1/reviews/{review}")).await?;
            let path = path.map(|path| path.trim_start_matches("./").to_owned());
            // The lines' diff, and the head's commit, from Git here when it can.
            let (mut diff, mut head_commit) = (String::new(), None);
            if let Some(path) = path.as_deref() {
                let project = found["projectId"].as_str().unwrap_or_default();
                let checkout = checkout_arg(found["repository"].as_str().unwrap_or_default());
                if let Ok(folder) = checkout_folder(client, project, &checkout).await {
                    if start > 0 {
                        diff = excerpt(&folder, &found, path, old, start, end).await;
                    }
                    if let Some(head) = found["head"].as_str() {
                        head_commit = git(
                            &folder,
                            &["rev-parse", "--verify", "--end-of-options", head],
                        )
                        .await;
                    }
                }
            }
            let answer = client
                .send(
                    Method::POST,
                    &format!("/api/v1/reviews/{review}/comments"),
                    Some(json!({
                        "path": path.unwrap_or_default(), "side": side,
                        "startLine": start, "endLine": end, "diff": diff,
                        "kind": if question { "question" } else { "review" },
                        "body": body, "headCommit": head_commit,
                    })),
                )
                .await?;
            output::print(client.json(), &answer, || {
                format!(
                    "Commented: {} {}",
                    answer["id"].as_str().unwrap_or_default(),
                    place(&answer)
                )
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

/// A comment's place: `path:12` or `path:12-15`, a file as a whole, or the
/// whole review.
fn place(comment: &Value) -> String {
    let path = comment["path"].as_str().unwrap_or_default();
    if path.is_empty() {
        return "(the whole review)".into();
    }
    let (start, end) = (&comment["startLine"], &comment["endLine"]);
    if path.ends_with('/') {
        format!("{path} (the folder)")
    } else if start == 0 {
        format!("{path} (the whole file)")
    } else if start == end {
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
        // One kind of comment: what it asks or requests is read from its words.
        let replied = comment["replies"]
            .as_array()
            .into_iter()
            .flatten()
            .any(|reply| reply["author"] == "agent");
        lines.push(format!(
            "[{}] {} {}{}{}",
            if comment["author"] == "agent" {
                "agent"
            } else {
                "person"
            },
            comment["id"].as_str().unwrap_or_default(),
            place(comment),
            if comment["sentTo"].is_null() {
                ""
            } else {
                "  (sent)"
            },
            if replied { "  (replied)" } else { "" },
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

/// `12` or `12-15`, as the first and last line.
fn line_range(lines: &str) -> Option<(i64, i64)> {
    let (start, end) = if let Some((start, end)) = lines.split_once('-') {
        (start.trim().parse().ok()?, end.trim().parse().ok()?)
    } else {
        let line = lines.trim().parse().ok()?;
        (line, line)
    };
    (1 <= start && start <= end).then_some((start, end))
}

/// Lines `start`–`end` of `path` (the head's, or with `old` the base's) as
/// the review shows them: unified diff text, ` ` unchanged, `-` removed and
/// `+` added. Empty when Git cannot tell.
async fn excerpt(
    folder: &Path,
    review: &Value,
    path: &str,
    old: bool,
    start: i64,
    end: i64,
) -> String {
    let base = review["base"].as_str().unwrap_or_default();
    let head = review["head"].as_str();
    // What the review compares with: a pull request's from where its work
    // starts, a direct comparison's from the base itself.
    let from = match (review["fork"].as_str(), review["mode"].as_str(), head) {
        (Some(fork), _, _) => Some(fork.to_owned()),
        (None, Some("pullRequest"), Some(head)) => {
            git(folder, &["merge-base", "--end-of-options", base, head]).await
        }
        _ => None,
    }
    .unwrap_or_else(|| base.to_owned());
    let mut args = vec!["diff", "--no-color", "--unified=1000000", &from];
    if let Some(head) = head {
        args.push(head);
    }
    args.extend(["--", path]);
    let diff = git_raw(folder, &args).await.unwrap_or_default();
    let lines = if diff.trim().is_empty() {
        // Not changed: the file as it is, every line unchanged.
        let revision = if old {
            Some(from)
        } else {
            head.map(str::to_owned)
        };
        let text = match revision {
            Some(revision) => git_raw(folder, &["show", &format!("{revision}:{path}")]).await,
            None => std::fs::read_to_string(folder.join(path)).ok(),
        };
        text.unwrap_or_default()
            .lines()
            .map(|line| format!(" {line}"))
            .collect::<Vec<_>>()
    } else {
        diff.lines()
            .skip_while(|line| !line.starts_with("@@"))
            .filter(|line| !line.starts_with("@@") && !line.starts_with('\\'))
            .map(str::to_owned)
            .collect()
    };
    let within = |line: i64| start <= line && line <= end;
    let (mut before, mut now) = (1, 1);
    let mut chosen = Vec::new();
    for line in lines {
        match line.chars().next() {
            Some('-') => {
                if within(before) && old || within(now) && !old {
                    chosen.push(line);
                }
                before += 1;
            }
            Some('+') => {
                if within(now) && !old || within(before) && old {
                    chosen.push(line);
                }
                now += 1;
            }
            _ => {
                if within(if old { before } else { now }) {
                    chosen.push(line);
                }
                before += 1;
                now += 1;
            }
        }
    }
    chosen.join("\n")
}
