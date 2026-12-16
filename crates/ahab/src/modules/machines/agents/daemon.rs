//! The daemon's side: `agents.detect`, answered through Stubb's probe. It only
//! runs status commands; it never starts an agent or sends a prompt.

use std::collections::HashMap;
use std::sync::{LazyLock, Mutex, PoisonError};
use std::time::Duration;

use stubb::discovery::update::{InstallMethod, Package};
use stubb::discovery::{Auth, Report};
use time::OffsetDateTime;

use crate::modules::machines::agents::api::{
    AddedToDetect, AgentSkillDto, AgentSkillsDto, AgentSkillsListDto, AgentStateDto,
    AgentUpdateDto, AgentUpdateListDto, AgentUpdatedDto, AhabSkillStateDto, DetectRequest,
    Detected, DetectedAgent,
};
use crate::modules::machines::agents::model::{agent_id, harness, label};
use crate::shared::error::{DaemonError, fail};

/// How long an added agent may take to answer `initialize` when detected
/// (an `npx` agent may first download its package).
const INITIALIZE_TIMEOUT: Duration = Duration::from_secs(60);

/// The added agents this daemon was last told about: their name and how to
/// start them, for sessions.
static ADDED: LazyLock<Mutex<HashMap<String, (String, stubb::providers::acp::Launch)>>> =
    LazyLock::new(|| Mutex::new(HashMap::new()));

/// How to start an added agent (`acp:…`, `custom:…`), as last detected.
pub fn added_launch(agent: &str) -> Option<(String, stubb::providers::acp::Launch)> {
    ADDED
        .lock()
        .unwrap_or_else(PoisonError::into_inner)
        .get(agent)
        .cloned()
}

/// Detects every agent Stubb supports on this computer, and the added ones
/// (over ACP: found, and answering `initialize`).
pub async fn detect(request: DetectRequest) -> Detected {
    let (native, added, candidates) = tokio::join!(
        stubb::discovery::probe_all(),
        futures_util::future::join_all(request.added.into_iter().map(detect_added)),
        futures_util::future::join_all(request.candidates.into_iter().map(detect_candidate)),
    );
    let mut agents: Vec<DetectedAgent> = native.into_iter().map(to_detected).collect();
    agents.extend(added);
    let found: Vec<DetectedAgent> = candidates.into_iter().flatten().collect();
    Detected {
        found: found.iter().map(|agent| agent.agent.clone()).collect(),
        agents: agents.into_iter().chain(found).collect(),
    }
}

/// A registry agent found installed by hand (its binary, by its command's
/// name): reported only when it answers `initialize`, so a program that
/// shares the name but is not the agent is left alone.
async fn detect_candidate(candidate: AddedToDetect) -> Option<DetectedAgent> {
    let entry: stubb::providers::acp::registry::Entry =
        serde_json::from_value(candidate.entry?).ok()?;
    let launch = entry.installed().await?;
    let detected = probe_launch(candidate.agent, candidate.name, &launch).await;
    if detected.state != AgentStateDto::Ready {
        return None;
    }
    ADDED.lock().unwrap_or_else(PoisonError::into_inner).insert(
        detected.agent.clone(),
        (detected.label.clone().unwrap_or_default(), launch),
    );
    Some(detected)
}

async fn detect_added(added: AddedToDetect) -> DetectedAgent {
    let missing = |detail: String| DetectedAgent {
        agent: added.agent.clone(),
        label: Some(added.name.clone()),
        state: AgentStateDto::NotInstalled,
        version: None,
        path: None,
        account: None,
        detail: Some(detail),
    };
    let launch = match (&added.launch, &added.entry) {
        (Some(custom), _) => {
            let mut launch =
                stubb::providers::acp::Launch::new(&custom.program).args(custom.args.clone());
            for (name, value) in &custom.env {
                launch = launch.env(name, value);
            }
            launch
        }
        (None, Some(entry)) => {
            let entry = match serde_json::from_value::<stubb::providers::acp::registry::Entry>(
                entry.clone(),
            ) {
                Ok(entry) => entry,
                Err(error) => return missing(format!("Its registry entry is unreadable: {error}")),
            };
            match entry.resolve(None).await {
                Ok(launch) => launch,
                Err(error) => return missing(error.to_string()),
            }
        }
        (None, None) => return missing("Ahab knows no way to start it.".to_owned()),
    };
    ADDED
        .lock()
        .unwrap_or_else(PoisonError::into_inner)
        .insert(added.agent.clone(), (added.name.clone(), launch.clone()));
    probe_launch(added.agent, added.name, &launch).await
}

/// An added agent's status: whether `launch` starts it and it answers
/// `initialize`.
async fn probe_launch(
    agent: String,
    name: String,
    launch: &stubb::providers::acp::Launch,
) -> DetectedAgent {
    let report = stubb::providers::acp::probe(
        launch,
        &stubb::process::Environment::inherit(),
        Some(INITIALIZE_TIMEOUT),
    )
    .await;
    let state = if !report.installed() {
        AgentStateDto::NotInstalled
    } else if report.initialized {
        AgentStateDto::Ready
    } else {
        AgentStateDto::Error
    };
    DetectedAgent {
        agent,
        label: Some(name),
        state,
        version: report.agent.map(|agent| agent.version),
        path: report.path.map(|path| path.display().to_string()),
        account: None,
        // ACP cannot tell whether an agent is signed in; say how it signs in.
        detail: report.detail.or_else(|| {
            (!report.auth_methods.is_empty()).then(|| {
                let ways: Vec<&str> = report
                    .auth_methods
                    .iter()
                    .map(|method| method.name.as_str())
                    .collect();
                format!(
                    "It starts; whether it is signed in shows when a session starts. It signs in with: {}.",
                    ways.join(", ")
                )
            })
        }),
    }
}

fn to_detected(report: Report) -> DetectedAgent {
    let state = match (&report.path, &report.auth) {
        (None, _) => AgentStateDto::NotInstalled,
        (Some(_), Auth::SignedIn { .. }) => AgentStateDto::Ready,
        (Some(_), Auth::SignedOut) => AgentStateDto::NotSignedIn,
        // Unknown, or a state a newer Stubb adds: Ahab cannot tell.
        (Some(_), _) => AgentStateDto::Error,
    };
    let account = match &report.auth {
        Auth::SignedIn { account } => account.clone(),
        _ => None,
    };
    DetectedAgent {
        agent: agent_id(report.cli).to_owned(),
        label: None,
        state,
        version: report.version,
        path: report.path.map(|path| path.display().to_string()),
        account,
        detail: match state {
            // A missing agent needs no explanation beyond its state.
            AgentStateDto::NotInstalled => None,
            _ => report.detail,
        },
    }
}

/// `agents.updates`: for each installed agent, the newest release on its
/// channel (from npm) and whether Ahab can install it here.
pub async fn updates() -> AgentUpdateListDto {
    let reports = stubb::discovery::probe_all().await;
    let checks = reports
        .iter()
        .filter(|report| report.installed())
        .map(|report| async move {
            let plan = stubb::discovery::update::plan(report);
            let latest = latest(&plan.package).await;
            let agent = agent_id(report.cli);
            let (latest, lookup) = match latest {
                Ok(version) => (Some(version), None),
                Err(why) => (None, Some(why)),
            };
            AgentUpdateDto {
                agent: agent.to_owned(),
                label: label(agent).to_owned(),
                available: match (&latest, &report.version) {
                    (Some(latest), Some(installed)) => {
                        stubb::discovery::update::is_newer(latest, installed)
                    }
                    _ => false,
                },
                installed: report.version.clone(),
                latest,
                channel: plan.package.tag.clone(),
                method: method_name(&plan.method).to_owned(),
                can_update: plan.can_update,
                command: plan.command,
                reason: plan.reason.or(lookup),
                checked_at: OffsetDateTime::now_utc(),
                run: None,
            }
        });
    AgentUpdateListDto {
        items: futures_util::future::join_all(checks).await,
    }
}

/// `agents.update`: updates one agent with its own updater, then reads its
/// version again.
pub async fn update(agent: &str) -> Result<AgentUpdatedDto, DaemonError> {
    let Some(harness) = harness(agent) else {
        return Err(fail(
            "not_found",
            format!("Ahab does not know the agent {agent}."),
        ));
    };
    let report = stubb::discovery::probe(harness.cli(), None).await;
    let outcome = stubb::discovery::update::update(&report)
        .await
        .map_err(|error| fail("update_failed", error.to_string()))?;
    Ok(AgentUpdatedDto {
        agent: agent.to_owned(),
        before: outcome.before,
        after: outcome.after,
        success: outcome.success,
        output: outcome.output,
    })
}

static REGISTRY: LazyLock<reqwest::Client> = LazyLock::new(|| {
    reqwest::Client::builder()
        .timeout(Duration::from_secs(10))
        .build()
        .unwrap_or_default()
});

/// The version `package`'s channel points at, from the npm registry.
async fn latest(package: &Package) -> Result<String, String> {
    let response = REGISTRY
        .get(package.registry_url())
        // The abbreviated document: dist-tags without every version's details.
        .header(
            reqwest::header::ACCEPT,
            "application/vnd.npm.install-v1+json",
        )
        .send()
        .await
        .map_err(|error| format!("npm cannot be reached: {error}"))?;
    if !response.status().is_success() {
        return Err(format!("npm answered {}", response.status()));
    }
    let body: serde_json::Value = response
        .json()
        .await
        .map_err(|error| format!("npm's answer is unreadable: {error}"))?;
    body.get("dist-tags")
        .and_then(|tags| tags.get(&package.tag))
        .and_then(serde_json::Value::as_str)
        .map(str::to_owned)
        .ok_or_else(|| format!("npm names no `{}` release of {}", package.tag, package.npm))
}

fn method_name(method: &InstallMethod) -> &'static str {
    match method {
        InstallMethod::Native => "native",
        InstallMethod::Npm { .. } => "npm",
        InstallMethod::Homebrew => "homebrew",
        InstallMethod::Nix => "nix",
        _ => "unknown",
    }
}

/// Ahab's own skill: how an agent works with Ahab through its CLI.
pub const AHAB_SKILL: &str = include_str!("../../../../skills/ahab/SKILL.md");
/// Ahab's skills, each with the folder it goes in, in an agent's skills
/// folder: its own, and those for a review's summary, its questions and an
/// agent's own review of the changes. Installed and removed together.
const AHAB_SKILLS: [(&str, &str); 4] = [
    ("ahab", AHAB_SKILL),
    (
        "ahab-summarize",
        include_str!("../../../../skills/ahab-summarize/SKILL.md"),
    ),
    (
        "ahab-answer",
        include_str!("../../../../skills/ahab-answer/SKILL.md"),
    ),
    (
        "ahab-review",
        include_str!("../../../../skills/ahab-review/SKILL.md"),
    ),
];
/// The agents with personal skills folders Ahab knows.
const SKILLED: [&str; 3] = ["claude-code", "codex", "pi"];

/// An agent's personal skills folders under `home`, the one Ahab's skill
/// goes in first; `None` for an agent Ahab knows none of.
/// `variable` reads the environment (Claude's and Codex's own homes).
fn skill_folders(
    agent: &str,
    home: &std::path::Path,
    variable: impl Fn(&str) -> Option<String>,
) -> Option<Vec<std::path::PathBuf>> {
    let own = |name: &str, default: &str| {
        variable(name)
            .filter(|value| !value.is_empty())
            .map_or_else(|| home.join(default), std::path::PathBuf::from)
    };
    match agent {
        "claude-code" => Some(vec![own("CLAUDE_CONFIG_DIR", ".claude").join("skills")]),
        // Codex reads the shared `~/.agents/skills`, and its older own folder.
        "codex" => Some(vec![
            home.join(".agents").join("skills"),
            own("CODEX_HOME", ".codex").join("skills"),
        ]),
        "pi" => Some(vec![home.join(".pi").join("agent").join("skills")]),
        _ => None,
    }
}

/// A `SKILL.md`'s `name` and `description`, from its frontmatter.
fn frontmatter(text: &str) -> (Option<String>, Option<String>) {
    let mut lines = text.lines();
    if lines.next().map(str::trim_end) != Some("---") {
        return (None, None);
    }
    let block: Vec<&str> = lines.take_while(|line| line.trim_end() != "---").collect();
    let value = |key: &str| -> Option<String> {
        let at = block.iter().position(|line| {
            line.strip_prefix(key)
                .is_some_and(|rest| rest.starts_with(':'))
        })?;
        let first = block[at][key.len() + 1..].trim();
        let text = if first.is_empty() || first.starts_with('>') || first.starts_with('|') {
            // A folded or literal block: its indented lines.
            block[at + 1..]
                .iter()
                .take_while(|line| line.starts_with(' ') || line.starts_with('\t'))
                .map(|line| line.trim())
                .collect::<Vec<_>>()
                .join(" ")
        } else {
            first.trim_matches(|c| c == '"' || c == '\'').to_owned()
        };
        (!text.is_empty()).then_some(text)
    };
    (value("name"), value("description"))
}

/// The skills in `folders`, by name: each folder with a `SKILL.md`.
fn skills_in(folders: &[std::path::PathBuf]) -> Vec<AgentSkillDto> {
    let mut skills: Vec<AgentSkillDto> = folders
        .iter()
        .filter_map(|folder| std::fs::read_dir(folder).ok())
        .flatten()
        .flatten()
        .filter_map(|entry| {
            let path = entry.path();
            let text = std::fs::read_to_string(path.join("SKILL.md")).ok()?;
            let (name, description) = frontmatter(&text);
            Some(AgentSkillDto {
                name: name.unwrap_or_else(|| entry.file_name().to_string_lossy().into_owned()),
                description,
                path: path.display().to_string(),
            })
        })
        .collect();
    skills.sort_by(|a, b| a.name.cmp(&b.name).then_with(|| a.path.cmp(&b.path)));
    skills
}

fn agent_skills(agent: &str, folders: &[std::path::PathBuf]) -> Option<AgentSkillsDto> {
    let folder = folders.first()?;
    // Installed: every one as Ahab has it; Missing: none; else Outdated.
    let found: Vec<bool> = AHAB_SKILLS
        .iter()
        .filter_map(|(name, skill)| {
            let text = std::fs::read_to_string(folder.join(name).join("SKILL.md")).ok()?;
            Some(text == *skill)
        })
        .collect();
    let ahab = if found.is_empty() {
        AhabSkillStateDto::Missing
    } else if found.len() == AHAB_SKILLS.len() && found.iter().all(|same| *same) {
        AhabSkillStateDto::Installed
    } else {
        AhabSkillStateDto::Outdated
    };
    Some(AgentSkillsDto {
        agent: agent.to_owned(),
        label: label(agent).to_owned(),
        folder: folder.display().to_string(),
        ahab,
        skills: skills_in(folders),
    })
}

fn home() -> Result<std::path::PathBuf, DaemonError> {
    directories::BaseDirs::new()
        .map(|dirs| dirs.home_dir().to_path_buf())
        .ok_or_else(|| fail("no_home", "This machine's user has no home folder."))
}

fn folders_of(agent: &str) -> Result<Vec<std::path::PathBuf>, DaemonError> {
    skill_folders(agent, &home()?, |name| std::env::var(name).ok()).ok_or_else(|| {
        fail(
            "not_found",
            format!("Ahab knows no skills folder of the agent {agent}."),
        )
    })
}

/// `agents.skills`: each agent's personal skills on this machine, and
/// whether Ahab's is among them.
pub fn skills() -> Result<AgentSkillsListDto, DaemonError> {
    let mut items = Vec::new();
    for agent in SKILLED {
        if let Some(skills) = agent_skills(agent, &folders_of(agent)?) {
            items.push(skills);
        }
    }
    Ok(AgentSkillsListDto { items })
}

/// `agents.installSkill`: puts (or refreshes) Ahab's skills in `agent`'s
/// skills folder.
pub fn install_skill(agent: &str) -> Result<AgentSkillsDto, DaemonError> {
    let folders = folders_of(agent)?;
    let failed = |error: std::io::Error| fail("install_failed", error.to_string());
    if let Some(folder) = folders.first() {
        for (name, skill) in AHAB_SKILLS {
            let target = folder.join(name);
            std::fs::create_dir_all(&target).map_err(failed)?;
            // Written whole, then renamed: an agent never reads half of it.
            let partial = target.join(".SKILL.md.partial");
            std::fs::write(&partial, skill).map_err(failed)?;
            std::fs::rename(&partial, target.join("SKILL.md")).map_err(failed)?;
        }
    }
    agent_skills(agent, &folders).ok_or_else(|| fail("not_found", "No skills folder."))
}

/// `agents.removeSkill`: takes Ahab's skills out of `agent`'s skills folder.
/// Only a folder that is one of Ahab's (its skill named as the folder) is
/// removed.
pub fn remove_skill(agent: &str) -> Result<AgentSkillsDto, DaemonError> {
    let folders = folders_of(agent)?;
    if let Some(folder) = folders.first() {
        for (name, _) in AHAB_SKILLS {
            let target = folder.join(name);
            let ours = std::fs::read_to_string(target.join("SKILL.md"))
                .is_ok_and(|text| frontmatter(&text).0.as_deref() == Some(name));
            if ours {
                std::fs::remove_dir_all(&target)
                    .map_err(|error| fail("remove_failed", error.to_string()))?;
            }
        }
    }
    agent_skills(agent, &folders).ok_or_else(|| fail("not_found", "No skills folder."))
}

#[cfg(test)]
mod tests {
    use std::path::PathBuf;

    use crate::modules::machines::Harness;

    use super::*;

    #[tokio::test]
    async fn a_candidate_not_installed_is_not_found() {
        let candidate = |cmd: &str| AddedToDetect {
            agent: "acp:nowhere".into(),
            name: "Nowhere".into(),
            entry: Some(serde_json::json!({
                "id": "nowhere", "name": "Nowhere", "version": "1", "description": "d",
                "distribution": { "binary": {
                    "linux-x86_64": { "archive": "https://example.com/a.tar.gz", "cmd": cmd },
                    "linux-aarch64": { "archive": "https://example.com/a.tar.gz", "cmd": cmd },
                    "darwin-aarch64": { "archive": "https://example.com/a.tar.gz", "cmd": cmd },
                    "darwin-x86_64": { "archive": "https://example.com/a.tar.gz", "cmd": cmd },
                } },
            })),
            launch: None,
        };
        assert_eq!(
            detect_candidate(candidate("./ahab-no-such-agent-x7")).await,
            None
        );
        // Installed, but not an ACP agent: `true` exits without answering.
        assert_eq!(detect_candidate(candidate("./true")).await, None);
        let no_entry = AddedToDetect {
            entry: None,
            ..candidate("./true")
        };
        assert_eq!(detect_candidate(no_entry).await, None);
    }

    fn report(path: Option<&str>, auth: Auth) -> Report {
        let mut report = Report::new(Harness::Claude.cli());
        report.path = path.map(PathBuf::from);
        report.version = Some("2.1.322".into());
        report.auth = auth;
        report.detail = Some("why".into());
        report
    }

    #[test]
    fn readiness_follows_the_probe() {
        let ready = to_detected(report(
            Some("/bin/claude"),
            Auth::SignedIn {
                account: Some("a@example.com".into()),
            },
        ));
        assert_eq!(ready.agent, "claude-code");
        assert_eq!(ready.state, AgentStateDto::Ready);
        assert_eq!(ready.account.as_deref(), Some("a@example.com"));
        assert_eq!(
            to_detected(report(Some("/bin/claude"), Auth::SignedOut)).state,
            AgentStateDto::NotSignedIn
        );
        assert_eq!(
            to_detected(report(Some("/bin/claude"), Auth::Unknown)).state,
            AgentStateDto::Error
        );
        let missing = to_detected(report(None, Auth::Unknown));
        assert_eq!(missing.state, AgentStateDto::NotInstalled);
        assert_eq!(missing.detail, None);
    }

    #[test]
    fn skills_are_read_from_their_frontmatter() {
        let (name, description) = frontmatter(
            "---\nname: ahab\ndescription: >\n  Works with Ahab.\n  Its CLI.\n---\nBody",
        );
        assert_eq!(name.as_deref(), Some("ahab"));
        assert_eq!(description.as_deref(), Some("Works with Ahab. Its CLI."));
        let (name, description) =
            frontmatter("---\nname: \"pdf\"\ndescription: Reads PDFs.\n---\n");
        assert_eq!(name.as_deref(), Some("pdf"));
        assert_eq!(description.as_deref(), Some("Reads PDFs."));
        assert_eq!(frontmatter("# No frontmatter"), (None, None));
        // Ahab's own have both, each named as its folder.
        for (folder, skill) in AHAB_SKILLS {
            let (name, description) = frontmatter(skill);
            assert_eq!(name.as_deref(), Some(folder));
            assert!(description.is_some_and(|text| text.len() <= 1024));
        }
    }

    #[test]
    fn each_agent_has_its_skills_folders() {
        let home = std::path::Path::new("/home/me");
        let none = |_: &str| None;
        assert_eq!(
            skill_folders("claude-code", home, none),
            Some(vec![PathBuf::from("/home/me/.claude/skills")])
        );
        assert_eq!(
            skill_folders("claude-code", home, |_| Some("/cfg".into())),
            Some(vec![PathBuf::from("/cfg/skills")])
        );
        assert_eq!(
            skill_folders("codex", home, none).and_then(|folders| folders.first().cloned()),
            Some(PathBuf::from("/home/me/.agents/skills"))
        );
        assert_eq!(skill_folders("acp:gemini", home, none), None);
    }

    #[test]
    fn ahab_skill_installs_and_removes() {
        let dir = tempfile::tempdir().unwrap_or_else(|error| panic!("{error}"));
        let folders = vec![dir.path().join("skills")];
        let state = |folders: &[PathBuf]| agent_skills("claude-code", folders).map(|s| s.ahab);
        assert_eq!(state(&folders), Some(AhabSkillStateDto::Missing));
        let target = folders[0].join("ahab");
        std::fs::create_dir_all(&target).unwrap_or_else(|error| panic!("{error}"));
        std::fs::write(target.join("SKILL.md"), AHAB_SKILL)
            .unwrap_or_else(|error| panic!("{error}"));
        // One of them, as before the others came: to be refreshed.
        assert_eq!(state(&folders), Some(AhabSkillStateDto::Outdated));
        for (name, skill) in AHAB_SKILLS {
            let target = folders[0].join(name);
            std::fs::create_dir_all(&target).unwrap_or_else(|error| panic!("{error}"));
            std::fs::write(target.join("SKILL.md"), skill)
                .unwrap_or_else(|error| panic!("{error}"));
        }
        let listed = agent_skills("claude-code", &folders);
        assert_eq!(
            listed.as_ref().map(|s| s.ahab),
            Some(AhabSkillStateDto::Installed)
        );
        assert_eq!(
            listed.map(|s| s
                .skills
                .into_iter()
                .map(|skill| skill.name)
                .collect::<Vec<_>>()),
            Some(
                ["ahab", "ahab-answer", "ahab-review", "ahab-summarize"]
                    .map(str::to_owned)
                    .to_vec()
            )
        );
    }
}
