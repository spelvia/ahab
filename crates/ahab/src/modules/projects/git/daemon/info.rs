//! A repository at a glance for its page: its remotes, its last commit,
//! how much history it has, and when it was last fetched; and the branch
//! others are compared with.

use std::path::Path;

use super::{LOCAL, has_head, run};
use crate::modules::projects::git::api::{InfoDto, LastCommitDto, RemoteDto};
use crate::shared::error::DaemonError;

/// The branch work goes into: what `origin/HEAD` names (as the local
/// branch when there is one), else `main` or `master`, local before remote.
pub async fn default_branch(dir: &Path, local: &[&str], remote: &[&str]) -> Option<String> {
    let named = run(
        dir,
        &[
            "symbolic-ref",
            "--quiet",
            "--short",
            "refs/remotes/origin/HEAD",
        ],
        LOCAL,
    )
    .await
    .ok()
    .map(|out| out.trim().to_owned())
    .filter(|name| !name.is_empty());
    if let Some(name) = named {
        let short = name.split_once('/').map_or(name.as_str(), |(_, rest)| rest);
        if local.contains(&short) {
            return Some(short.to_owned());
        }
        if remote.contains(&name.as_str()) {
            return Some(name);
        }
    }
    ["main", "master"]
        .iter()
        .find(|name| local.contains(name))
        .or_else(|| {
            ["origin/main", "origin/master"]
                .iter()
                .find(|name| remote.contains(name))
        })
        .map(|name| (*name).to_owned())
}

/// The local branches whose last commit `base` already has.
pub async fn merged_into(dir: &Path, base: &str) -> Vec<String> {
    run(
        dir,
        &[
            "for-each-ref",
            "--format=%(refname:short)",
            &format!("--merged={base}"),
            "refs/heads",
        ],
        LOCAL,
    )
    .await
    .map(|out| out.lines().map(str::to_owned).collect())
    .unwrap_or_default()
}

/// A remote's address without what could be a password or a token in it
/// (`https://user:token@host/…`), and the page a browser opens for it, for
/// the usual hosts' addresses (`git@host:group/app.git`).
pub fn remote_urls(url: &str) -> (String, Option<String>) {
    let shown = match url.split_once("://") {
        Some((scheme, rest)) => match rest.split_once('/') {
            Some((authority, path)) => {
                let host = authority
                    .rsplit_once('@')
                    .map_or(authority, |(_, host)| host);
                format!("{scheme}://{host}/{path}")
            }
            None => format!(
                "{scheme}://{}",
                rest.rsplit_once('@').map_or(rest, |(_, host)| host)
            ),
        },
        None => url.to_owned(),
    };
    let trimmed = |path: &str| {
        path.trim_end_matches('/')
            .trim_end_matches(".git")
            .to_owned()
    };
    let web = if let Some(rest) = shown
        .strip_prefix("https://")
        .or_else(|| shown.strip_prefix("http://"))
    {
        Some(format!("https://{}", trimmed(rest)))
    } else if let Some(rest) = shown.strip_prefix("ssh://") {
        // ssh://git@host:22/group/app.git
        let (authority, path) = rest.split_once('/').unwrap_or((rest, ""));
        let host = authority
            .rsplit_once('@')
            .map_or(authority, |(_, host)| host);
        let host = host.split(':').next().unwrap_or(host);
        Some(format!("https://{host}/{}", trimmed(path)))
    } else if let Some((user_host, path)) = shown.split_once(':')
        && !shown.starts_with('/')
        && !user_host.contains('/')
        // Not a Windows drive (`C:\\…`).
        && user_host.len() > 1
    {
        // git@host:group/app.git
        let host = user_host
            .rsplit_once('@')
            .map_or(user_host, |(_, host)| host);
        Some(format!("https://{host}/{}", trimmed(path)))
    } else {
        None
    };
    (shown, web.filter(|web| web.len() > "https://".len()))
}

/// The repository at a glance.
pub async fn info(dir: &Path) -> Result<InfoDto, DaemonError> {
    let mut info = InfoDto::default();
    let remotes = run(dir, &["remote", "-v"], LOCAL).await?;
    for line in remotes.lines() {
        let mut parts = line.split_whitespace();
        let (Some(name), Some(url), Some("(fetch)")) = (parts.next(), parts.next(), parts.next())
        else {
            continue;
        };
        let (url, web) = remote_urls(url);
        info.remotes.push(RemoteDto {
            name: name.to_owned(),
            url,
            web,
        });
    }
    let count = |out: Result<String, DaemonError>| {
        out.map_or(0, |out| {
            u32::try_from(out.lines().count()).unwrap_or(u32::MAX)
        })
    };
    info.tags = count(run(dir, &["for-each-ref", "--format=x", "refs/tags"], LOCAL).await);
    info.stashes = count(run(dir, &["stash", "list", "--format=x"], LOCAL).await);
    if has_head(dir).await {
        let last = run(
            dir,
            &["log", "-1", "--format=%h%x00%s%x00%an%x00%ct"],
            LOCAL,
        )
        .await?;
        let mut fields = last.trim_end().split('\0');
        if let (Some(short), Some(subject), Some(author), Some(time)) =
            (fields.next(), fields.next(), fields.next(), fields.next())
        {
            info.last_commit = Some(LastCommitDto {
                short: short.to_owned(),
                subject: subject.to_owned(),
                author: author.to_owned(),
                time: time.parse().unwrap_or(0),
            });
        }
        info.commits = run(dir, &["rev-list", "--count", "HEAD"], LOCAL)
            .await
            .ok()
            .and_then(|out| out.trim().parse().ok())
            .unwrap_or(0);
        info.contributors = count(run(dir, &["shortlog", "-s", "HEAD"], LOCAL).await);
        info.first_commit = run(
            dir,
            &["log", "--max-parents=0", "--format=%ct", "HEAD"],
            LOCAL,
        )
        .await
        .ok()
        .and_then(|out| out.lines().filter_map(|line| line.parse().ok()).min());
    }
    // When it last heard from a remote: `FETCH_HEAD` is written by every fetch and pull.
    if let Ok(out) = run(dir, &["rev-parse", "--git-path", "FETCH_HEAD"], LOCAL).await {
        let path = dir.join(out.trim());
        info.fetched = std::fs::metadata(path)
            .and_then(|meta| meta.modified())
            .ok()
            .and_then(|time| time.duration_since(std::time::UNIX_EPOCH).ok())
            .and_then(|since| i64::try_from(since.as_secs()).ok());
    }
    Ok(info)
}

#[cfg(test)]
mod tests {
    use super::remote_urls;

    #[test]
    fn remotes_show_without_secrets_and_link_to_their_page() {
        assert_eq!(
            remote_urls("git@github.com:org/app.git"),
            (
                "git@github.com:org/app.git".to_owned(),
                Some("https://github.com/org/app".to_owned())
            )
        );
        assert_eq!(
            remote_urls("https://oauth2:secret@gitlab.example.com/group/app.git"),
            (
                "https://gitlab.example.com/group/app.git".to_owned(),
                Some("https://gitlab.example.com/group/app".to_owned())
            )
        );
        assert_eq!(
            remote_urls("ssh://git@gitlab.example.com:2222/group/app.git").1,
            Some("https://gitlab.example.com/group/app".to_owned())
        );
        assert_eq!(
            remote_urls("/srv/git/app.git"),
            ("/srv/git/app.git".to_owned(), None)
        );
        assert_eq!(remote_urls("../other").1, None);
    }
}
