//! `ahab tasks branches …` and `ahab tasks commits …`: the branches (on the
//! project's checkouts: its own folder, a worktree or a repository inside it)
//! and the commits linked to a task. Run in a checkout, they read Git there:
//! `branches link 12` links the branch checked out in this folder.
use crate::cli::client::{Client, urlencode};
use crate::cli::git::{self, git};
use crate::cli::{exit::Exit, output};
use crate::modules::tasks::task::api::{TaskDto, TaskListDto};
use crate::modules::tasks::task::cli::resolve_task;
use clap::Subcommand;
use reqwest::Method;
use serde_json::{Value, json};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use uuid::Uuid;

#[derive(Debug, Subcommand)]
pub enum BranchCommand {
    /// List the branches linked to a task and to the tasks under it.
    List { task: String },
    /// Link a branch to a task: by default, the one checked out in this
    /// folder, on this folder's checkout of the project.
    Link {
        task: String,
        /// The branch; default: the one checked out here.
        #[arg(long)]
        branch: Option<String>,
        /// The checkout's path within the project (`.` for the project's
        /// own folder); default: this folder's.
        #[arg(long)]
        checkout: Option<String>,
    },
    /// Unlink a branch from a task: by default, the one checked out here.
    Unlink {
        task: String,
        #[arg(long)]
        branch: Option<String>,
        #[arg(long)]
        checkout: Option<String>,
    },
}

#[derive(Debug, Subcommand)]
pub enum CommitCommand {
    /// List the commits linked to a task and to the tasks under it.
    List { task: String },
    /// Link commits to a task, read from Git in this folder: a commit
    /// (default `HEAD`) or a range (`abc123..HEAD`, oldest first). Commits
    /// linked before that no local branch holds any more (rebased or
    /// dropped) are unlinked.
    Link {
        task: String,
        /// Commits or ranges, as `git log` takes them.
        #[arg(default_value = "HEAD")]
        revisions: Vec<String>,
        /// The checkout's path within the project (`.` for its own folder);
        /// default: this folder's.
        #[arg(long)]
        checkout: Option<String>,
    },
    /// Unlink a commit from a task, by its hash (or the start of it).
    Unlink { task: String, sha: String },
}

fn here(json: bool) -> Result<PathBuf, Exit> {
    std::env::current_dir().map_err(|error| {
        output::failure(json, Exit::Other, "No current folder", &error.to_string())
    })
}

fn not_a_checkout(json: bool) -> Exit {
    output::failure(
        json,
        Exit::Usage,
        "Not in a Git checkout",
        "Run this in a checkout of the project, or pass --branch and --checkout.",
    )
}

/// This folder's checkout of the project: its path within the project's
/// folder, `""` for the project's own (also when the project's folder is
/// inside the repository).
async fn this_checkout(client: &Client, project: &str, folder: &Path) -> Result<String, Exit> {
    let top = git(folder, &["rev-parse", "--show-toplevel"])
        .await
        .ok_or_else(|| not_a_checkout(client.json()))?;
    let found = client
        .get(&format!("/api/v1/projects/{}", urlencode(project)))
        .await?;
    let root = PathBuf::from(found["path"].as_str().unwrap_or_default());
    let top = PathBuf::from(top);
    let canonical = |path: &Path| std::fs::canonicalize(path).unwrap_or_else(|_| path.to_owned());
    let (root, top) = (canonical(&root), canonical(&top));
    if root.starts_with(&top) {
        return Ok(String::new());
    }
    match top.strip_prefix(&root) {
        Ok(inside) => Ok(inside
            .components()
            .map(|part| part.as_os_str().to_string_lossy().into_owned())
            .collect::<Vec<_>>()
            .join("/")),
        Err(_) => Err(output::failure(
            client.json(),
            Exit::Usage,
            "Outside the project",
            &format!(
                "This checkout ({}) is not in the project's folder ({}): pass --checkout.",
                top.display(),
                root.display()
            ),
        )),
    }
}

/// `--checkout` as the API takes it: `.` (or nothing) is the project's own folder.
fn checkout_arg(checkout: &str) -> String {
    let path = checkout.trim().trim_matches('/');
    if path == "." {
        String::new()
    } else {
        path.trim_start_matches("./").to_owned()
    }
}

/// The checkout a command means: `--checkout`, else this folder's.
async fn which_checkout(
    client: &Client,
    project: &str,
    checkout: Option<&str>,
) -> Result<String, Exit> {
    match checkout {
        Some(checkout) => Ok(checkout_arg(checkout)),
        None => this_checkout(client, project, &here(client.json())?).await,
    }
}

/// The branch a command means: `--branch`, else the one checked out here.
async fn which_branch(client: &Client, branch: Option<String>) -> Result<String, Exit> {
    if let Some(branch) = branch {
        return Ok(branch);
    }
    let folder = here(client.json())?;
    match git(&folder, &["branch", "--show-current"]).await {
        Some(branch) if !branch.is_empty() => Ok(branch),
        Some(_) => Err(output::failure(
            client.json(),
            Exit::Usage,
            "No branch checked out",
            "This checkout is on a detached HEAD: check out a branch, or pass --branch.",
        )),
        None => Err(not_a_checkout(client.json())),
    }
}

/// The project's task numbers, by ID: lists name the task under the one asked about.
async fn numbers(client: &Client, project: &str) -> Result<HashMap<Uuid, i64>, Exit> {
    let list: TaskListDto = client.parse(
        client
            .get(&format!("/api/v1/projects/{}/tasks", urlencode(project)))
            .await?,
    )?;
    Ok(list
        .items
        .into_iter()
        .map(|task| (task.id, task.number))
        .collect())
}

/// Each item of a tree's list with the number of the task it is linked to.
async fn numbered(
    client: &Client,
    project: &str,
    task: &TaskDto,
    mut answer: Value,
) -> Result<Value, Exit> {
    let numbers = numbers(client, project).await?;
    if let Some(items) = answer["items"].as_array_mut() {
        for item in items {
            let number = item["taskId"]
                .as_str()
                .and_then(|id| id.parse::<Uuid>().ok())
                .and_then(|id| numbers.get(&id));
            item["number"] = json!(number);
        }
    }
    answer["taskId"] = json!(task.id);
    answer["number"] = json!(task.number);
    Ok(answer)
}

pub async fn branches(
    client: &Client,
    project: &str,
    command: BranchCommand,
) -> Result<Value, Exit> {
    match command {
        BranchCommand::List { task } => {
            let task = resolve_task(client, project, &task).await?;
            let answer = client
                .get(&format!("/api/v1/tasks/{}/branches", task.id))
                .await?;
            numbered(client, project, &task, answer).await
        }
        BranchCommand::Link {
            task,
            branch,
            checkout,
        } => {
            let task = resolve_task(client, project, &task).await?;
            let branch = which_branch(client, branch).await?;
            let checkout = which_checkout(client, project, checkout.as_deref()).await?;
            client
                .send(
                    Method::POST,
                    &format!("/api/v1/tasks/{}/references", task.id),
                    Some(json!({"kind": "branch", "target": branch, "repository": checkout})),
                )
                .await?;
            Ok(json!({
                "taskId": task.id, "number": task.number, "branch": branch,
                "checkout": checkout, "linked": true,
            }))
        }
        BranchCommand::Unlink {
            task,
            branch,
            checkout,
        } => {
            let task = resolve_task(client, project, &task).await?;
            let branch = which_branch(client, branch).await?;
            let checkout = match checkout {
                Some(checkout) => Some(checkout_arg(&checkout)),
                None => this_checkout(client, project, &here(client.json())?)
                    .await
                    .ok(),
            };
            let references = client
                .get(&format!("/api/v1/tasks/{}/references", task.id))
                .await?;
            let found: Vec<&Value> = references["links"]
                .as_array()
                .into_iter()
                .flatten()
                .filter(|link| link["kind"] == "branch" && link["target"] == branch.as_str())
                .collect();
            // Here, or the only checkout it is linked on.
            let link = found
                .iter()
                .find(|link| {
                    checkout.as_deref().is_some_and(|checkout| {
                        link["repository"].as_str().unwrap_or_default() == checkout
                    })
                })
                .or_else(|| (found.len() == 1).then(|| &found[0]))
                .ok_or_else(|| {
                    output::failure(
                        client.json(),
                        Exit::Rejected,
                        "Branch not linked",
                        &format!("#{} has no link to {branch} on this checkout.", task.number),
                    )
                })?;
            let id = link["id"].as_str().unwrap_or_default();
            client
                .send(
                    Method::DELETE,
                    &format!("/api/v1/tasks/{}/references/{id}", task.id),
                    None,
                )
                .await?;
            Ok(json!({
                "taskId": task.id, "number": task.number, "branch": branch,
                "checkout": link["repository"], "linked": false,
            }))
        }
    }
}

/// Commits read from Git here: each revision or range, oldest first.
async fn read_commits(
    client: &Client,
    folder: &Path,
    revisions: &[String],
) -> Result<Vec<Value>, Exit> {
    let mut commits = Vec::new();
    for revision in revisions {
        let range = revision.contains("..");
        let mut args = vec!["log", "--format=%H%x1f%s"];
        if range {
            args.push("--reverse");
        } else {
            args.push("-1");
        }
        args.push(revision);
        args.push("--");
        let Some(log) = git(folder, &args).await else {
            return Err(output::failure(
                client.json(),
                Exit::Usage,
                "Unknown commit",
                &format!("Git here does not know {revision}."),
            ));
        };
        for line in log.lines() {
            if let Some((sha, summary)) = line.split_once('\u{1f}') {
                commits.push(json!({"sha": sha, "summary": summary}));
            }
        }
    }
    Ok(commits)
}

/// Whether some local branch here still holds the commit.
async fn kept(folder: &Path, sha: &str) -> bool {
    git(
        folder,
        &["for-each-ref", "--count=1", "--contains", sha, "refs/heads"],
    )
    .await
    .is_some_and(|found| !found.is_empty())
}

pub async fn commits(
    client: &Client,
    project: &str,
    command: CommitCommand,
) -> Result<Value, Exit> {
    match command {
        CommitCommand::List { task } => {
            let task = resolve_task(client, project, &task).await?;
            let answer = client
                .get(&format!("/api/v1/tasks/{}/commits", task.id))
                .await?;
            numbered(client, project, &task, answer).await
        }
        CommitCommand::Link {
            task,
            revisions,
            checkout,
        } => {
            let task = resolve_task(client, project, &task).await?;
            let folder = here(client.json())?;
            let checkout = which_checkout(client, project, checkout.as_deref()).await?;
            let found = read_commits(client, &folder, &revisions).await?;
            if found.is_empty() {
                return Err(output::failure(
                    client.json(),
                    Exit::Usage,
                    "No commits",
                    "Nothing in that range.",
                ));
            }
            // Those linked before on this checkout that no branch holds any
            // more (rebased, squashed, dropped) go.
            let before = client
                .get(&format!("/api/v1/tasks/{}/commits", task.id))
                .await?;
            let mut pruned = Vec::new();
            for commit in before["items"].as_array().into_iter().flatten() {
                let sha = commit["sha"].as_str().unwrap_or_default();
                if commit["taskId"] != json!(task.id)
                    || commit["repository"].as_str().unwrap_or_default() != checkout
                    || found.iter().any(|new| new["sha"] == sha)
                    || kept(&folder, sha).await
                {
                    continue;
                }
                client
                    .send(
                        Method::DELETE,
                        &format!("/api/v1/tasks/{}/commits/{sha}", task.id),
                        None,
                    )
                    .await?;
                pruned.push(sha.to_owned());
            }
            client
                .send(
                    Method::POST,
                    &format!("/api/v1/tasks/{}/commits", task.id),
                    Some(json!({"repository": checkout, "commits": found})),
                )
                .await?;
            Ok(json!({
                "taskId": task.id, "number": task.number, "checkout": checkout,
                "linked": found, "pruned": pruned,
            }))
        }
        CommitCommand::Unlink { task, sha } => {
            let task = resolve_task(client, project, &task).await?;
            let start = sha.trim().to_ascii_lowercase();
            let linked = client
                .get(&format!("/api/v1/tasks/{}/commits", task.id))
                .await?;
            let matching: Vec<&str> = linked["items"]
                .as_array()
                .into_iter()
                .flatten()
                .filter(|commit| commit["taskId"] == json!(task.id))
                .filter_map(|commit| commit["sha"].as_str())
                .filter(|sha| start.len() >= 4 && sha.starts_with(&start))
                .collect();
            let [full] = matching.as_slice() else {
                return Err(output::failure(
                    client.json(),
                    Exit::Rejected,
                    if matching.is_empty() {
                        "Commit not linked"
                    } else {
                        "Ambiguous commit"
                    },
                    &format!(
                        "#{} has {} linked commits starting {sha}.",
                        task.number,
                        matching.len()
                    ),
                ));
            };
            client
                .send(
                    Method::DELETE,
                    &format!("/api/v1/tasks/{}/commits/{full}", task.id),
                    None,
                )
                .await?;
            Ok(json!({"taskId": task.id, "number": task.number, "unlinked": full}))
        }
    }
}

/// A checkout as lists show it: the project's own folder is `.`.
fn shown_checkout(value: &Value) -> &str {
    match value.as_str() {
        None | Some("") => ".",
        Some(path) => path,
    }
}

/// Where an item of a tree's list belongs: the task asked about, or `#N` under it.
fn under(answer: &Value, item: &Value) -> String {
    if item["taskId"] == answer["taskId"] {
        String::new()
    } else {
        format!("  (#{})", item["number"])
    }
}

pub fn print_branches(client: &Client, answer: &Value) -> Result<(), Exit> {
    output::print(client.json(), answer, || {
        if let Some(items) = answer["items"].as_array() {
            if items.is_empty() {
                return format!("No branches linked to #{}.", answer["number"]);
            }
            return items
                .iter()
                .map(|item| {
                    format!(
                        "{}  {}{}",
                        item["branch"].as_str().unwrap_or_default(),
                        shown_checkout(&item["repository"]),
                        under(answer, item)
                    )
                })
                .collect::<Vec<_>>()
                .join("\n");
        }
        format!(
            "{} {} ({}) {} #{}.",
            if answer["linked"] == true {
                "Linked"
            } else {
                "Unlinked"
            },
            answer["branch"].as_str().unwrap_or_default(),
            shown_checkout(&answer["checkout"]),
            if answer["linked"] == true {
                "to"
            } else {
                "from"
            },
            answer["number"]
        )
    });
    Ok(())
}

pub fn print_commits(client: &Client, answer: &Value) -> Result<(), Exit> {
    let short = |sha: &Value| {
        sha.as_str()
            .unwrap_or_default()
            .chars()
            .take(10)
            .collect::<String>()
    };
    output::print(client.json(), answer, || {
        if let Some(items) = answer["items"].as_array() {
            if items.is_empty() {
                return format!("No commits linked to #{}.", answer["number"]);
            }
            return items
                .iter()
                .map(|item| {
                    format!(
                        "{}  {}{}",
                        short(&item["sha"]),
                        item["summary"].as_str().unwrap_or_default(),
                        under(answer, item)
                    )
                })
                .collect::<Vec<_>>()
                .join("\n");
        }
        if let Some(sha) = answer.get("unlinked") {
            return format!("Unlinked {} from #{}.", short(sha), answer["number"]);
        }
        let linked = answer["linked"].as_array().map_or(0, Vec::len);
        let pruned = answer["pruned"].as_array().map_or(0, Vec::len);
        let mut said = format!(
            "Linked {linked} commit{} to #{}.",
            if linked == 1 { "" } else { "s" },
            answer["number"]
        );
        if pruned > 0 {
            said.push_str(&format!(" Unlinked {pruned} no branch holds any more."));
        }
        said
    });
    Ok(())
}

#[derive(Debug, Subcommand)]
pub enum ReviewCommand {
    /// List the reviews linked to a task and to the tasks under it.
    List { task: String },
    /// Start a review of a task's work and link it: the branch checked out
    /// here against the branch it left, unless told otherwise. A review
    /// started before for the same comparison is linked again. With
    /// `--linked`: one review of every branch linked to the task and the
    /// tasks under it, across the project's repositories.
    Start {
        task: String,
        /// What it is compared with; default: the branch the work left last,
        /// of the remote's default, `develop`, `main`, `master`… (each
        /// repository's own, with `--linked`).
        #[arg(long)]
        base: Option<String>,
        /// The branch to review; default: the one checked out here.
        #[arg(long)]
        head: Option<String>,
        /// The checkout's path within the project (`.` for its own folder);
        /// default: this folder's.
        #[arg(long)]
        checkout: Option<String>,
        /// One review of every branch linked to the task (`ahab tasks
        /// branches list`), one repository each: this folder's first, the
        /// others taken in as its parts.
        #[arg(long, conflicts_with_all = ["head", "checkout", "since"])]
        linked: bool,
        /// The commit the work starts after, for a branch already merged into
        /// the base; default: where the branch leaves the base, kept so the
        /// review still shows the work once it is merged.
        #[arg(long)]
        since: Option<String>,
    },
    /// Link a review to a task.
    Link { task: String, review: Uuid },
    /// Unlink a review from a task; the review is kept.
    Unlink { task: String, review: Uuid },
    /// A review's comments: the file, the lines, what was said.
    Show { review: Uuid },
}

/// Links a started review to `task`.
async fn link_review(client: &Client, task: &TaskDto, review: Value) -> Result<Value, Exit> {
    let id = review["id"].as_str().unwrap_or_default();
    client
        .send(
            Method::PUT,
            &format!("/api/v1/tasks/{}/reviews/{id}", task.id),
            None,
        )
        .await?;
    Ok(json!({"taskId": task.id, "number": task.number, "review": review, "linked": true}))
}

pub async fn reviews(
    client: &Client,
    project: &str,
    command: ReviewCommand,
) -> Result<Value, Exit> {
    let linked = matches!(command, ReviewCommand::Link { .. });
    match command {
        ReviewCommand::List { task } => {
            let task = resolve_task(client, project, &task).await?;
            let answer = client
                .get(&format!("/api/v1/tasks/{}/reviews", task.id))
                .await?;
            numbered(client, project, &task, answer).await
        }
        ReviewCommand::Start {
            task,
            base,
            head,
            checkout,
            linked: false,
            since,
        } => {
            let task = resolve_task(client, project, &task).await?;
            let head = which_branch(client, head).await?;
            let checkout = which_checkout(client, project, checkout.as_deref()).await?;
            // Git is read here, where the branch is.
            let folder = here(client.json())?;
            let input = git::comparison(client, &folder, &checkout, base, &head, since).await?;
            let input = titled(input, &task);
            let review = client
                .send(
                    Method::POST,
                    &format!("/api/v1/projects/{}/reviews", urlencode(project)),
                    Some(input),
                )
                .await?;
            link_review(client, &task, review).await
        }
        ReviewCommand::Start {
            task,
            base,
            linked: true,
            ..
        } => {
            let task = resolve_task(client, project, &task).await?;
            let branches = client
                .get(&format!("/api/v1/tasks/{}/branches", task.id))
                .await?;
            // One branch per repository: a review compares one in each.
            let mut wanted: Vec<(String, String)> = Vec::new();
            for item in branches["items"].as_array().into_iter().flatten() {
                let checkout = item["repository"].as_str().unwrap_or_default().to_owned();
                let branch = item["branch"].as_str().unwrap_or_default().to_owned();
                match wanted.iter().find(|(other, _)| *other == checkout) {
                    Some((_, other)) if *other != branch => {
                        return Err(output::failure(
                            client.json(),
                            Exit::Usage,
                            "Two branches in one repository",
                            &format!(
                                "#{} has {other} and {branch} linked in {}: a review compares one branch per repository. Start it with --checkout and --head, then `ahab reviews add` the others.",
                                task.number,
                                if checkout.is_empty() {
                                    "the project's folder"
                                } else {
                                    &checkout
                                },
                            ),
                        ));
                    }
                    Some(_) => {}
                    None => wanted.push((checkout, branch)),
                }
            }
            if wanted.is_empty() {
                return Err(output::failure(
                    client.json(),
                    Exit::Usage,
                    "No branches linked",
                    &format!(
                        "#{} has no branches linked: link each with `ahab tasks branches link {}` in its checkout.",
                        task.number, task.number
                    ),
                ));
            }
            // This folder's repository first, when it is one of them; Git is
            // read here for it, and in each other's folder in the project.
            let folder = here(client.json())?;
            let this = this_checkout(client, project, &folder).await.ok();
            if let Some(at) = wanted
                .iter()
                .position(|(checkout, _)| Some(checkout) == this.as_ref())
            {
                let first = wanted.remove(at);
                wanted.insert(0, first);
            }
            let mut inputs = Vec::new();
            for (checkout, branch) in &wanted {
                let folder = if Some(checkout) == this.as_ref() {
                    folder.clone()
                } else {
                    git::checkout_folder(client, project, checkout).await?
                };
                let input =
                    git::comparison(client, &folder, checkout, base.clone(), branch, None).await?;
                inputs.push(titled(input, &task));
            }
            let mut inputs = inputs.into_iter();
            let first = inputs.next().unwrap_or_default();
            let mut review = client
                .send(
                    Method::POST,
                    &format!("/api/v1/projects/{}/reviews", urlencode(project)),
                    Some(first),
                )
                .await?;
            let id = review["id"].as_str().unwrap_or_default().to_owned();
            for input in inputs {
                review = client
                    .send(
                        Method::POST,
                        &format!("/api/v1/reviews/{id}/parts"),
                        Some(input),
                    )
                    .await?;
            }
            link_review(client, &task, review).await
        }
        ReviewCommand::Link { task, review } | ReviewCommand::Unlink { task, review } => {
            let task = resolve_task(client, project, &task).await?;
            client
                .send(
                    if linked { Method::PUT } else { Method::DELETE },
                    &format!("/api/v1/tasks/{}/reviews/{review}", task.id),
                    None,
                )
                .await?;
            let review = client.get(&format!("/api/v1/reviews/{review}")).await?;
            Ok(
                json!({"taskId": task.id, "number": task.number, "review": review, "linked": linked}),
            )
        }
        ReviewCommand::Show { review } => {
            let found = client.get(&format!("/api/v1/reviews/{review}")).await?;
            let comments = client
                .get(&format!("/api/v1/reviews/{review}/comments"))
                .await?;
            Ok(json!({"review": found, "comments": comments["items"]}))
        }
    }
}

/// A review in one line: what it compares, where, and its comments.
fn review_line(review: &Value) -> String {
    let head = review["head"].as_str().unwrap_or("the files as they are");
    format!(
        "{}  {} ← {} ({})  {} comments, {} not sent",
        review["id"]
            .as_str()
            .or_else(|| review["reviewId"].as_str())
            .unwrap_or_default(),
        review["base"].as_str().unwrap_or_default(),
        head,
        shown_checkout(&review["repository"]),
        review["comments"],
        review["unsent"],
    )
}

pub fn print_reviews(client: &Client, answer: &Value) -> Result<(), Exit> {
    output::print(client.json(), answer, || {
        if let Some(items) = answer["items"].as_array() {
            if items.is_empty() {
                return format!("No reviews linked to #{}.", answer["number"]);
            }
            return items
                .iter()
                .map(|item| format!("{}{}", review_line(item), under(answer, item)))
                .collect::<Vec<_>>()
                .join("\n");
        }
        if let Some(comments) = answer["comments"].as_array() {
            let mut lines = vec![review_line(&answer["review"])];
            for comment in comments {
                let (start, end) = (&comment["startLine"], &comment["endLine"]);
                let at = if start == end {
                    format!("{start}")
                } else {
                    format!("{start}-{end}")
                };
                lines.push(String::new());
                lines.push(format!(
                    "{}:{at}{}",
                    comment["path"].as_str().unwrap_or_default(),
                    if comment["sentTo"].is_null() {
                        ""
                    } else {
                        "  (sent)"
                    }
                ));
                lines.push(
                    comment["diff"]
                        .as_str()
                        .unwrap_or_default()
                        .trim_end()
                        .to_owned(),
                );
                lines.push(format!(
                    "> {}",
                    comment["body"]
                        .as_str()
                        .unwrap_or_default()
                        .replace('\n', "\n> ")
                ));
            }
            return lines.join("\n");
        }
        let line = format!(
            "{} #{}: {}",
            if answer["linked"] == true {
                "Linked to"
            } else {
                "Unlinked from"
            },
            answer["number"],
            review_line(&answer["review"])
        );
        // A review linked without a summary yet: the next step, said.
        if answer["linked"] == true && answer["review"]["summary"].is_null() {
            format!(
                "{line}\nNo summary yet: write one with `ahab reviews summary {} --file -`.",
                answer["review"]["id"].as_str().unwrap_or_default()
            )
        } else {
            line
        }
    });
    Ok(())
}

/// A review started from a task takes its title as its name (one still named
/// after its branch is renamed; a name someone chose stays).
fn titled(mut input: Value, task: &TaskDto) -> Value {
    let title: String = task.title.trim().chars().take(200).collect();
    if !title.is_empty() {
        input["name"] = json!(title);
    }
    input
}
