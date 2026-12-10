//! A repository's worktrees, a checkout at a glance, and comparing two
//! sides (branches, tags, commits, or a checkout's files as they are).

use std::path::{Component, Path, PathBuf};
use std::sync::Arc;

use super::{LOCAL, run};
use crate::modules::projects::git::api::{
    ChangeDto, CompareDto, CompareMode, SummaryDto, WorktreeDto, WorktreesDto,
};
use crate::modules::projects::git::daemon::discover::Discovery;
use crate::modules::projects::git::model::{COMMIT_FORMAT, commit_from, name_status, numstat};
use crate::shared::error::{DaemonError, fail};

/// At most this many of the compared side's commits are listed.
const MOST_COMMITS: usize = 250;

/// `ahead 1, behind 2` (`%(upstream:track,nobracket)`) as counts.
pub fn tracking(track: &str) -> (u32, u32) {
    let mut counts = (0, 0);
    for part in track.split(',') {
        let mut words = part.split_whitespace();
        match (words.next(), words.next().and_then(|n| n.parse().ok())) {
            (Some("ahead"), Some(n)) => counts.0 = n,
            (Some("behind"), Some(n)) => counts.1 = n,
            _ => {}
        }
    }
    counts
}

/// `path` as the project shows it: relative to its folder (`""` for the
/// folder itself), `../app-fix` up to `levels` folders above, else absolute.
pub fn shown_path(project: &Path, path: &Path, levels: u8) -> String {
    let project = project
        .canonicalize()
        .unwrap_or_else(|_| project.to_path_buf());
    let path = path.canonicalize().unwrap_or_else(|_| path.to_path_buf());
    for (up, ancestor) in project
        .ancestors()
        .enumerate()
        .take(usize::from(levels) + 1)
    {
        if let Ok(rest) = path.strip_prefix(ancestor) {
            let rest = rest.to_string_lossy();
            return match (up, rest.is_empty()) {
                (0, _) => rest.into_owned(),
                (_, true) => "../".repeat(up).trim_end_matches('/').to_owned(),
                _ => format!("{}{rest}", "../".repeat(up)),
            };
        }
    }
    path.to_string_lossy().into_owned()
}

/// How many folders above the project's `path` starts (`../../x`: 2), when
/// the rest of it stays put; `None` for a path that is not that.
fn levels_up(path: &str) -> Option<usize> {
    let mut up = 0;
    let mut rest = false;
    for component in Path::new(path).components() {
        match component {
            Component::ParentDir if !rest => up += 1,
            Component::Normal(name) if !name.to_string_lossy().starts_with('-') => rest = true,
            _ => return None,
        }
    }
    (up > 0 && rest && !path.contains('\0') && !path.contains('\\')).then_some(up)
}

/// The Git folder all of `dir`'s worktrees share, absolute.
async fn common_dir(dir: &Path) -> Option<PathBuf> {
    let out = run(
        dir,
        &["rev-parse", "--path-format=absolute", "--git-common-dir"],
        LOCAL,
    )
    .await
    .ok()?;
    let common = PathBuf::from(out.trim());
    Some(common.canonicalize().unwrap_or(common))
}

/// The folder `path` names above the project's (`../app-fix`), when it is a
/// worktree of one of the project's repositories and at most `levels`
/// folders above it: so the project reaches only its own repositories'
/// worktrees, never any folder nearby.
pub async fn outside_worktree(
    discovery: &Arc<Discovery>,
    project: &Path,
    path: &str,
    levels: u8,
) -> Result<PathBuf, DaemonError> {
    let refused = || {
        fail(
            "invalid_path",
            format!("{path} is not a worktree of this project's repositories within reach."),
        )
    };
    let up = levels_up(path).ok_or_else(refused)?;
    if up > usize::from(levels) {
        return Err(refused());
    }
    let root = project
        .canonicalize()
        .unwrap_or_else(|_| project.to_path_buf());
    let reach = root
        .ancestors()
        .nth(usize::from(levels))
        .ok_or_else(refused)?;
    let folder = project.join(path).canonicalize().map_err(|_| refused())?;
    if !folder.is_dir() || !folder.starts_with(reach) {
        return Err(refused());
    }
    let wanted = common_dir(&folder).await.ok_or_else(refused)?;
    // The project's repositories: the one its folder is in, or those found inside it.
    let found = {
        let discovery = Arc::clone(discovery);
        let project = project.to_path_buf();
        tokio::task::spawn_blocking(move || discovery.checkouts(&project))
            .await
            .map_err(|error| fail("git_failed", error.to_string()))?
    };
    let mut places = vec![project.to_path_buf()];
    places.extend(
        found
            .items
            .iter()
            .filter(|checkout| !checkout.path.is_empty())
            .map(|checkout| project.join(&checkout.path)),
    );
    for place in places {
        if common_dir(&place).await.as_ref() == Some(&wanted) {
            return Ok(folder);
        }
    }
    Err(refused())
}

/// The repository's worktrees (`git worktree list`), those further above
/// the project's folder than `levels` left out and counted.
pub async fn worktrees(
    dir: &Path,
    project: &Path,
    levels: u8,
) -> Result<WorktreesDto, DaemonError> {
    let out = run(dir, &["worktree", "list", "--porcelain", "-z"], LOCAL).await?;
    let root = project
        .canonicalize()
        .unwrap_or_else(|_| project.to_path_buf());
    let reach = root
        .ancestors()
        .nth(usize::from(levels))
        .map(Path::to_path_buf);
    let mut list = WorktreesDto::default();
    let mut first = true;
    // Records of NUL-ended lines, an empty line between them.
    for record in out.split("\0\0") {
        let mut folder = None;
        let mut item = WorktreeDto {
            path: String::new(),
            branch: None,
            head: None,
            main: first,
            inside: false,
            locked: false,
            prunable: false,
        };
        let mut bare = false;
        for line in record.split('\0').filter(|line| !line.is_empty()) {
            let (key, value) = line.split_once(' ').unwrap_or((line, ""));
            match key {
                "worktree" => folder = Some(PathBuf::from(value)),
                "HEAD" => item.head = Some(value.chars().take(7).collect()),
                "branch" => {
                    item.branch = Some(value.trim_start_matches("refs/heads/").to_owned());
                }
                "bare" => bare = true,
                "locked" => item.locked = true,
                "prunable" => item.prunable = true,
                _ => {}
            }
        }
        let Some(folder) = folder else { continue };
        first = false;
        if bare {
            continue;
        }
        let absolute = folder.canonicalize().unwrap_or_else(|_| folder.clone());
        item.inside = absolute.starts_with(&root);
        if !reach
            .as_ref()
            .is_some_and(|reach| absolute.starts_with(reach))
        {
            list.hidden += 1;
            continue;
        }
        item.path = shown_path(project, &folder, levels);
        list.items.push(item);
    }
    Ok(list)
}

/// A checkout's branch, sync state and number of changed files, from one
/// `git status`.
pub async fn summary(dir: &Path) -> Result<SummaryDto, DaemonError> {
    let out = run(dir, &["status", "--porcelain=v2", "--branch", "-z"], LOCAL).await?;
    let mut summary = SummaryDto::default();
    let mut records = out.split('\0');
    while let Some(record) = records.next() {
        if let Some(header) = record.strip_prefix("# ") {
            let (key, value) = header.split_once(' ').unwrap_or((header, ""));
            match key {
                "branch.oid" if value != "(initial)" => {
                    summary.head = Some(value.chars().take(7).collect());
                }
                "branch.head" if value != "(detached)" => summary.branch = Some(value.to_owned()),
                "branch.upstream" => summary.upstream = Some(value.to_owned()),
                "branch.ab" => {
                    let mut counts = value.split_whitespace();
                    let mut count = |prefix: char| {
                        counts
                            .next()
                            .and_then(|n| n.trim_start_matches(prefix).parse().ok())
                            .unwrap_or(0)
                    };
                    summary.ahead = count('+');
                    summary.behind = count('-');
                }
                _ => {}
            }
        } else if !record.is_empty() {
            summary.changes += 1;
            // A rename's record is followed by its old path.
            if record.starts_with("2 ") {
                records.next();
            }
        }
    }
    Ok(summary)
}

/// A branch, tag or commit as one side of a comparison, refused when it
/// could be read as an option or a range.
pub(super) fn checked_ref(name: &str) -> Result<&str, DaemonError> {
    let bad = name.is_empty()
        || name.len() > 255
        || name.starts_with('-')
        || name.contains("..")
        || name.contains("@{")
        || name
            .chars()
            .any(|c| c.is_whitespace() || c.is_control() || "~^:?*[\\".contains(c));
    if bad {
        Err(fail(
            "invalid_branch",
            format!("Not a branch, tag or commit: {name}"),
        ))
    } else {
        Ok(name)
    }
}

/// The commit `name` is at, as a full hash.
async fn resolve(dir: &Path, name: &str) -> Result<String, DaemonError> {
    let spec = format!("{}^{{commit}}", checked_ref(name)?);
    run(
        dir,
        &[
            "rev-parse",
            "--verify",
            "--quiet",
            "--end-of-options",
            &spec,
        ],
        LOCAL,
    )
    .await
    .map(|out| out.trim().to_owned())
    .ok()
    .filter(|hash| !hash.is_empty())
    .ok_or_else(|| {
        fail(
            "invalid_branch",
            format!("There is no branch, tag or commit {name}."),
        )
    })
}

/// The branch checked out in `dir`; none when its head is detached.
async fn checked_out(dir: &Path) -> Option<String> {
    run(dir, &["symbolic-ref", "--quiet", "--short", "HEAD"], LOCAL)
        .await
        .ok()
        .map(|out| out.trim().to_owned())
        .filter(|name| !name.is_empty())
}

/// The commit branch `name` was made at (the oldest entry of its reflog),
/// when that is still behind `tip`: where a merged branch's work began.
async fn created_at(dir: &Path, name: &str, tip: &str) -> Option<String> {
    let reference = format!("refs/heads/{}", checked_ref(name).ok()?);
    let out = run(
        dir,
        &[
            "reflog",
            "show",
            "--format=%H",
            "--end-of-options",
            &reference,
        ],
        LOCAL,
    )
    .await
    .ok()?;
    let first = out.lines().map(str::trim).rfind(|line| !line.is_empty())?;
    if first == tip {
        return None;
    }
    run(dir, &["merge-base", "--is-ancestor", first, tip], LOCAL)
        .await
        .ok()?;
    Some(first.to_owned())
}

/// Compares `base` with `head` (absent, or the branch checked out: the
/// checkout's files as they are, uncommitted and new ones too), in `mode`.
/// `since` is where the head left the base before: once the head is merged
/// into it, a pull request's changes are those since then.
pub async fn compare(
    dir: &Path,
    base: &str,
    head: Option<&str>,
    mode: CompareMode,
    since: Option<&str>,
) -> Result<CompareDto, DaemonError> {
    let base_commit = resolve(dir, base).await?;
    let head_commit = match head {
        Some(head) => Some(resolve(dir, head).await?),
        None => run(dir, &["rev-parse", "--verify", "--quiet", "HEAD"], LOCAL)
            .await
            .ok()
            .map(|out| out.trim().to_owned())
            .filter(|hash| !hash.is_empty()),
    };
    // The files as they are: asked for, or the compared branch is the one here.
    let worktree = match head {
        None => true,
        Some(head) => checked_out(dir).await.as_deref() == Some(head),
    };
    let tip = head_commit.clone().unwrap_or_else(|| base_commit.clone());
    let mut since_commit = None;
    let from = match mode {
        CompareMode::Direct => base_commit.clone(),
        CompareMode::PullRequest => {
            let split = run(dir, &["merge-base", &base_commit, &tip], LOCAL)
                .await
                .map(|out| out.trim().to_owned())
                .ok()
                .filter(|hash| !hash.is_empty())
                .ok_or_else(|| {
                    fail(
                        "no_common_history",
                        "These two share no history: compare them directly instead.",
                    )
                })?;
            // Merged into the base: its changes since it left it, as kept.
            if split == tip {
                let kept = match since {
                    Some(since) => Some(resolve(dir, since).await?),
                    // None kept: where the branch was made, if Git still remembers.
                    None => match head {
                        Some(head) => created_at(dir, head, &tip).await,
                        None => None,
                    },
                };
                match kept {
                    Some(at) => {
                        since_commit = Some(at.clone());
                        at
                    }
                    None => split,
                }
            } else {
                split
            }
        }
    };
    // The files: against the compared commit, or the files as they are.
    let mut range = vec![from.as_str()];
    if !worktree {
        range.push(tip.as_str());
    }
    let base_args = ["diff", "-z", "-M"];
    let counts = numstat(
        &run(
            dir,
            &[&base_args[..], &["--numstat"], &range].concat(),
            LOCAL,
        )
        .await?,
    );
    let names = run(
        dir,
        &[&base_args[..], &["--name-status"], &range].concat(),
        LOCAL,
    )
    .await?;
    let mut files: Vec<ChangeDto> = name_status(&names, &counts);
    if worktree {
        let untracked = run(
            dir,
            &["ls-files", "--others", "--exclude-standard", "-z"],
            LOCAL,
        )
        .await?;
        files.extend(
            untracked
                .split('\0')
                .filter(|p| !p.is_empty())
                .map(|path| ChangeDto {
                    path: path.to_owned(),
                    old_path: None,
                    status: "added".to_owned(),
                    added: super::counted(&dir.join(path)),
                    removed: Some(0),
                }),
        );
        files.sort_by(|a, b| a.path.cmp(&b.path));
    }
    let added = files.iter().filter_map(|file| file.added).sum();
    let removed = files.iter().filter_map(|file| file.removed).sum();
    // Merged into the base: the commits since it left it, none behind.
    let left = since_commit.as_deref().unwrap_or(&base_commit);
    let sides = format!("{left}...{tip}");
    let counted = run(dir, &["rev-list", "--left-right", "--count", &sides], LOCAL).await?;
    let mut counts = counted.split_whitespace().map(|n| n.parse().unwrap_or(0));
    let behind = counts.next().unwrap_or(0);
    let ahead = counts.next().unwrap_or(0);
    let format = format!("--format={COMMIT_FORMAT}%x1e");
    let most = (MOST_COMMITS + 1).to_string();
    let only = format!("{left}..{tip}");
    let out = run(dir, &["log", &format, "-n", &most, &only], LOCAL).await?;
    let mut commits: Vec<_> = out
        .split('\u{1e}')
        .filter_map(|record| {
            let fields: Vec<&str> = record.trim_start_matches('\n').split('\0').collect();
            commit_from(&fields)
        })
        .collect();
    let more_commits = commits.len() > MOST_COMMITS;
    commits.truncate(MOST_COMMITS);
    Ok(CompareDto {
        mode,
        base_commit,
        head_commit: head.and(head_commit),
        from,
        worktree,
        ahead,
        behind,
        files,
        added,
        removed,
        commits,
        more_commits,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tracking_reads_ahead_and_behind() {
        assert_eq!(tracking("ahead 2, behind 1"), (2, 1));
        assert_eq!(tracking("behind 3"), (0, 3));
        assert_eq!(tracking("gone"), (0, 0));
        assert_eq!(tracking(""), (0, 0));
    }

    #[test]
    fn only_paths_that_go_up_then_stay_count() {
        assert_eq!(levels_up("../app-fix"), Some(1));
        assert_eq!(levels_up("../../code/app"), Some(2));
        assert_eq!(levels_up("app"), None, "inside: the usual paths");
        assert_eq!(
            levels_up(".."),
            None,
            "a folder above, not a worktree in it"
        );
        assert_eq!(levels_up("../a/../b"), None);
        assert_eq!(levels_up("../-x"), None);
        assert_eq!(levels_up("/abs"), None);
    }

    #[test]
    fn refs_that_could_be_options_or_ranges_are_refused() {
        for ok in ["main", "feat/x", "v1.0", "origin/main", "abc123"] {
            assert!(checked_ref(ok).is_ok(), "{ok}");
        }
        for bad in [
            "", "-x", "a..b", "a...b", "a b", "a:b", "HEAD~1", "x^", "@{-1}",
        ] {
            assert!(checked_ref(bad).is_err(), "{bad}");
        }
    }
}
