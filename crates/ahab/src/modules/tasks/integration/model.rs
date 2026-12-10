use super::api::{TaskCommitsInput, TaskExternalLinkInput, TaskIssueImport};
use crate::modules::tasks::task::model::{self, TaskStatus};
use crate::shared::error::{DomainError, FieldError};
use serde::Deserialize;
use url::Url;

fn invalid(field: &'static str, message: impl Into<String>) -> DomainError {
    DomainError::Invalid(vec![FieldError::new(field, message)])
}

fn web_url(value: &str) -> Result<Url, DomainError> {
    let parsed = Url::parse(value.trim())
        .map_err(|_| invalid("url", "Enter a valid issue or review URL."))?;
    if !matches!(parsed.scheme(), "http" | "https")
        || !parsed.has_host()
        || !parsed.username().is_empty()
        || parsed.password().is_some()
        || parsed.query().is_some()
        || parsed.fragment().is_some()
    {
        return Err(invalid(
            "url",
            "Enter an HTTP or HTTPS URL without credentials, query parameters or a fragment.",
        ));
    }
    Ok(parsed)
}

pub fn validated_link(link: TaskExternalLinkInput) -> Result<TaskExternalLinkInput, DomainError> {
    let target = link.target.trim();
    if target.is_empty() || target.len() > 2048 {
        return Err(invalid(
            "target",
            "Enter a link or branch up to 2048 bytes long.",
        ));
    }
    let repository = link.repository.unwrap_or_default();
    match link.kind.as_str() {
        "branch" => {
            if target.starts_with('-')
                || target == "@"
                || target.ends_with('.')
                || target.contains("..")
                || target.contains("@{")
                || target
                    .chars()
                    .any(|c| c.is_control() || " ~^:?*[\\".contains(c))
                || target
                    .split('/')
                    .any(|p| p.is_empty() || p.starts_with('.') || p.as_bytes().ends_with(b".lock"))
            {
                return Err(invalid("target", "Enter a valid local branch name."));
            }
            Ok(TaskExternalLinkInput {
                kind: link.kind,
                target: target.into(),
                repository: checkout(&repository)?,
            })
        }
        "pullRequest" => {
            let url = web_url(target)?;
            let parts = url
                .path()
                .trim_end_matches('/')
                .rsplit('/')
                .collect::<Vec<_>>();
            if parts.len() < 4
                || !matches!(parts[1], "pull" | "merge_requests")
                || parts[0].parse::<u64>().unwrap_or(0) == 0
            {
                return Err(invalid(
                    "target",
                    "Enter a pull request or merge request URL ending with its number.",
                ));
            }
            Ok(TaskExternalLinkInput {
                kind: link.kind,
                target: url.as_str().trim_end_matches('/').into(),
                repository: None,
            })
        }
        // An issue, page or item anywhere (GitHub, GitLab, Jira…), by its URL.
        "url" => {
            let url = web_url(target)?;
            Ok(TaskExternalLinkInput {
                kind: link.kind,
                target: url.as_str().trim_end_matches('/').into(),
                repository: None,
            })
        }
        _ => Err(invalid("kind", "Choose a branch, pull request or link.")),
    }
}

/// A checkout's path within the project: none for the project's own folder.
fn checkout(repository: &str) -> Result<Option<String>, DomainError> {
    if repository.len() > 1024
        || repository.contains('\\')
        || repository.chars().any(char::is_control)
        || (!repository.is_empty()
            && repository
                .split('/')
                .any(|p| p.is_empty() || matches!(p, ".." | ".")))
    {
        return Err(invalid(
            "repository",
            "Choose a checkout within this project.",
        ));
    }
    Ok((!repository.is_empty()).then(|| repository.to_owned()))
}

/// The most commits linked in one go.
pub const COMMITS_MAX: usize = 500;

/// Commits to link: their checkout (none for the project's own folder), and
/// each commit's hash and first line.
pub struct CommitLinks {
    pub repository: Option<String>,
    pub commits: Vec<(String, String)>,
}

/// Commits to link, checked: full hashes (lowercase), first lines up to 500
/// characters, each once, and the checkout they are in.
pub fn validated_commits(input: TaskCommitsInput) -> Result<CommitLinks, DomainError> {
    let repository = checkout(input.repository.as_deref().unwrap_or_default())?;
    if input.commits.is_empty() || input.commits.len() > COMMITS_MAX {
        return Err(invalid(
            "commits",
            format!("Link between 1 and {COMMITS_MAX} commits at a time."),
        ));
    }
    let mut seen = std::collections::HashSet::new();
    let mut commits = Vec::new();
    for commit in input.commits {
        let sha = commit.sha.trim().to_ascii_lowercase();
        if !matches!(sha.len(), 40 | 64) || !sha.bytes().all(|c| c.is_ascii_hexdigit()) {
            return Err(invalid("sha", "Give each commit's full hash."));
        }
        let summary: String = commit
            .summary
            .lines()
            .next()
            .unwrap_or_default()
            .trim()
            .chars()
            .take(500)
            .collect();
        if seen.insert(sha.clone()) {
            commits.push((sha, summary));
        }
    }
    Ok(CommitLinks {
        repository,
        commits,
    })
}

/// A commit's full hash, as `DELETE /tasks/{id}/commits/{sha}` takes it.
pub fn commit_sha(sha: &str) -> Result<String, DomainError> {
    let sha = sha.trim().to_ascii_lowercase();
    if !matches!(sha.len(), 40 | 64) || !sha.bytes().all(|c| c.is_ascii_hexdigit()) {
        return Err(invalid("sha", "Give the commit's full hash."));
    }
    Ok(sha)
}

pub struct Issue {
    pub title: String,
    pub description: String,
    pub status: TaskStatus,
    pub url: String,
}
impl Issue {
    fn new(
        title: &str,
        description: &str,
        status: &str,
        url: &str,
        provider: &str,
    ) -> Result<Self, DomainError> {
        let url = web_url(url)?;
        let parts = url
            .path()
            .trim_end_matches('/')
            .rsplit('/')
            .collect::<Vec<_>>();
        let valid = match provider {
            "jira" => parts.len() >= 3 && parts[1] == "browse" && issue_key(parts[0]),
            _ => {
                parts.len() >= 4 && parts[1] == "issues" && parts[0].parse::<u64>().unwrap_or(0) > 0
            }
        };
        if !valid {
            return Err(invalid(
                "url",
                "The issue URL does not identify an issue from this provider.",
            ));
        }
        let status = match status.trim().to_ascii_lowercase().as_str() {
            "done" | "closed" | "resolved" | "complete" | "completed" => TaskStatus::Done,
            "in progress" | "inprogress" | "started" => TaskStatus::InProgress,
            "in review" | "inreview" | "review" => TaskStatus::InReview,
            _ => TaskStatus::Todo,
        };
        Ok(Self {
            title: model::title(title)?,
            description: model::description(description)?,
            status,
            url: url.as_str().trim_end_matches('/').into(),
        })
    }
}
fn issue_key(value: &str) -> bool {
    value.rsplit_once('-').is_some_and(|(key, n)| {
        !key.is_empty()
            && key.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'_')
            && n.parse::<u64>().unwrap_or(0) > 0
    })
}
#[derive(Deserialize)]
struct GitHubIssue {
    title: String,
    #[serde(default)]
    body: Option<String>,
    #[serde(default)]
    state: String,
    url: String,
}
/// Parse and validate the entire export before taking the project's import lock.
pub fn parse(input: &TaskIssueImport) -> Result<Vec<Issue>, DomainError> {
    let content = input.content.trim_start_matches('\u{feff}');
    if content.len() > 1_000_000 {
        return Err(invalid("content", "Choose an export smaller than 1 MB."));
    }
    let rows = match input.provider.as_str() {
        "github" => {
            let items: Vec<GitHubIssue> = serde_json::from_str(content)
                .map_err(|e| invalid("content", format!("Invalid GitHub issue export: {e}")))?;
            items
                .into_iter()
                .map(|row| {
                    Issue::new(
                        &row.title,
                        row.body.as_deref().unwrap_or(""),
                        &row.state,
                        &row.url,
                        "github",
                    )
                })
                .collect::<Result<Vec<_>, _>>()?
        }
        "gitlab" | "jira" => parse_csv(content, input)?,
        _ => return Err(invalid("provider", "Choose GitHub, GitLab or Jira.")),
    };
    if rows.is_empty() || rows.len() > 250 {
        return Err(invalid(
            "content",
            "Import between 1 and 250 issues at a time.",
        ));
    }
    Ok(rows)
}

fn parse_csv(content: &str, input: &TaskIssueImport) -> Result<Vec<Issue>, DomainError> {
    let mut csv = csv::ReaderBuilder::new()
        .flexible(false)
        .from_reader(content.as_bytes());
    let headers = csv
        .headers()
        .map_err(|e| invalid("content", e.to_string()))?
        .clone();
    let column = |names: &[&str]| {
        headers
            .iter()
            .position(|header| names.iter().any(|n| header.trim().eq_ignore_ascii_case(n)))
    };
    let jira = input.provider == "jira";
    let required = |names: &[&str]| {
        column(names)
            .ok_or_else(|| invalid("content", format!("The CSV needs a {} column.", names[0])))
    };
    let title = required(if jira { &["Summary"] } else { &["Title"] })?;
    let description = column(&["Description"]);
    let state = column(&["Status", "State"]);
    let url = column(&["URL", "Issue URL"]);
    let key = if jira && url.is_none() {
        Some(required(&["Issue key", "Work item key", "Key"])?)
    } else {
        None
    };
    if !jira && url.is_none() {
        return Err(invalid("content", "The CSV needs a URL column."));
    }
    let site = if key.is_some() {
        Some(web_url(input.site.as_deref().unwrap_or(""))?)
    } else {
        None
    };
    let mut issues = Vec::new();
    for (index, row) in csv.records().enumerate() {
        let row = row.map_err(|e| invalid("content", e.to_string()))?;
        let link = match (&site, key, url) {
            (Some(site), Some(key), _) if issue_key(row[key].trim()) => format!(
                "{}/browse/{}",
                site.as_str().trim_end_matches('/'),
                row[key].trim()
            ),
            (_, _, Some(i)) => row[i].to_owned(),
            _ => {
                return Err(invalid(
                    "content",
                    format!("Invalid issue key in row {}.", index + 2),
                ));
            }
        };
        issues.push(Issue::new(
            &row[title],
            description.map_or("", |i| &row[i]),
            state.map_or("", |i| &row[i]),
            &link,
            &input.provider,
        )?);
    }
    Ok(issues)
}
