//! Git in a checkout of the project, as commands read it: the branch
//! checked out there, its default branch, where a branch leaves its base,
//! and what a review of it is started with.
use crate::cli::client::{Client, urlencode};
use crate::cli::{exit::Exit, output};
use serde_json::{Value, json};
use std::path::{Path, PathBuf};
use tokio::process::Command;

/// Git's answer in `folder`, trimmed; `None` when it fails (not a checkout,
/// an unknown revision).
pub async fn git(folder: &Path, args: &[&str]) -> Option<String> {
    Some(git_raw(folder, args).await?.trim().to_owned())
}

/// Git's output in `folder`, as it is; `None` when it fails.
pub async fn git_raw(folder: &Path, args: &[&str]) -> Option<String> {
    let output = Command::new("git")
        .arg("-C")
        .arg(folder)
        .args(args)
        .output()
        .await
        .ok()?;
    output
        .status
        .success()
        .then(|| String::from_utf8_lossy(&output.stdout).into_owned())
}

/// `--checkout` as the API takes it: `.` (or nothing) is the project's own folder.
pub fn checkout_arg(checkout: &str) -> String {
    let path = checkout.trim().trim_matches('/');
    if path == "." {
        String::new()
    } else {
        path.trim_start_matches("./").to_owned()
    }
}

/// A checkout's folder on this computer: the project's folder, and its path in it.
pub async fn checkout_folder(
    client: &Client,
    project: &str,
    checkout: &str,
) -> Result<PathBuf, Exit> {
    let found = client
        .get(&format!("/api/v1/projects/{}", urlencode(project)))
        .await?;
    let root = PathBuf::from(found["path"].as_str().unwrap_or_default());
    let folder = if checkout.is_empty() {
        root
    } else {
        root.join(checkout)
    };
    if git(&folder, &["rev-parse", "--git-dir"]).await.is_none() {
        return Err(output::failure(
            client.json(),
            Exit::Usage,
            "Not a checkout here",
            &format!(
                "{} is not a Git checkout on this computer.",
                folder.display()
            ),
        ));
    }
    Ok(folder)
}

/// The branch checked out in `folder`.
pub async fn checked_out(client: &Client, folder: &Path) -> Result<String, Exit> {
    match git(folder, &["branch", "--show-current"]).await {
        Some(branch) if !branch.is_empty() => Ok(branch),
        _ => Err(output::failure(
            client.json(),
            Exit::Usage,
            "No branch checked out",
            &format!(
                "{} has no branch checked out: pass --head.",
                folder.display()
            ),
        )),
    }
}

/// The branches work is usually based on, after the remote's default.
const BASES: [&str; 6] = ["develop", "development", "dev", "main", "master", "trunk"];

/// The branch a review of `head` compares with by default: of the remote's
/// default branch and the usual ones here (`develop`, `main`, `master`…),
/// the one `head` leaves last, with the fewest commits of its own on top
/// (a branch made from `develop` is compared with `develop`, not the
/// `master` behind it). Without `head`, or on a tie, the remote's default
/// comes first, then that order. A branch only on `origin` is
/// `origin/<name>`.
pub async fn default_base(folder: &Path, head: Option<&str>) -> Option<String> {
    let mut names: Vec<String> = Vec::new();
    if let Some(remote) = git(folder, &["rev-parse", "--abbrev-ref", "origin/HEAD"]).await
        && let Some(branch) = remote.strip_prefix("origin/")
    {
        names.push(branch.to_owned());
    }
    names.extend(BASES.map(str::to_owned));
    let mut candidates: Vec<String> = Vec::new();
    for name in names {
        if Some(name.as_str()) == head {
            continue;
        }
        let exists = |reference: String| async move {
            git(folder, &["show-ref", "--verify", "--quiet", &reference])
                .await
                .is_some()
        };
        let found = if exists(format!("refs/heads/{name}")).await {
            name
        } else if exists(format!("refs/remotes/origin/{name}")).await {
            format!("origin/{name}")
        } else {
            continue;
        };
        if !candidates.contains(&found) {
            candidates.push(found);
        }
    }
    let Some(head) = head else {
        return candidates.into_iter().next();
    };
    let mut best: Option<(u64, String)> = None;
    for candidate in candidates {
        let range = format!("{candidate}..{head}");
        let Some(count) = git(folder, &["rev-list", "--count", "--end-of-options", &range])
            .await
            .and_then(|count| count.parse::<u64>().ok())
        else {
            continue;
        };
        if best.as_ref().is_none_or(|(fewest, _)| count < *fewest) {
            best = Some((count, candidate));
        }
    }
    best.map(|(_, base)| base)
}

/// Where `head` leaves `base`, while it has work of its own there: kept with
/// the review, so it still shows that work once `head` is merged.
pub async fn fork_point(folder: &Path, base: &str, head: &str) -> Option<String> {
    let split = git(folder, &["merge-base", "--end-of-options", base, head]).await?;
    let tip = git(
        folder,
        &[
            "rev-parse",
            "--verify",
            "--end-of-options",
            &format!("{head}^{{commit}}"),
        ],
    )
    .await?;
    (split != tip).then_some(split)
}

/// What the review of `head` in `checkout` (its folder `folder`) is started
/// with: against `base` (default: its default branch), from `since` (default:
/// where `head` leaves the base), as a pull request shows it.
pub async fn comparison(
    client: &Client,
    folder: &Path,
    checkout: &str,
    base: Option<String>,
    head: &str,
    since: Option<String>,
) -> Result<Value, Exit> {
    let base = match base {
        Some(base) => base,
        None => default_base(folder, Some(head)).await.ok_or_else(|| {
            output::failure(
                client.json(),
                Exit::Usage,
                "No default branch",
                &format!(
                    "{} has no default branch: pass --base, the branch to compare with.",
                    folder.display()
                ),
            )
        })?,
    };
    let fork = match since {
        Some(since) => Some(
            git(
                folder,
                &[
                    "rev-parse",
                    "--verify",
                    "--end-of-options",
                    &format!("{since}^{{commit}}"),
                ],
            )
            .await
            .ok_or_else(|| {
                output::failure(
                    client.json(),
                    Exit::Usage,
                    "Unknown commit",
                    &format!("There is no commit {since} in {}.", folder.display()),
                )
            })?,
        ),
        None => fork_point(folder, &base, head).await,
    };
    let mut input = json!({
        "repository": checkout, "name": head, "base": base,
        "head": head, "mode": "pullRequest",
    });
    if let Some(fork) = fork {
        input["fork"] = json!(fork);
    }
    Ok(input)
}
