//! `ahab machines agents <machine>`: which coding agents a machine can run.

use reqwest::Method;
use serde_json::json;
use time::macros::format_description;

use crate::cli::client::Client;
use crate::cli::exit::Exit;
use crate::cli::output;
use crate::modules::machines::agents::api::{
    AgentSkillsDto, AgentSkillsListDto, AgentStateDto, AgentStatusDto, AgentStatusListDto,
    AhabSkillStateDto,
};
use crate::modules::machines::agents::model::AGENTS;
use crate::shared::time::display;

/// Prints the agents on the machine with this ID, detecting them again first
/// when `refresh` is set.
pub async fn run(
    client: &Client,
    machine: uuid::Uuid,
    name: &str,
    refresh: bool,
) -> Result<(), Exit> {
    let path = format!("/api/v1/machines/{machine}/agents");
    let answer = if refresh {
        client
            .send(Method::POST, &format!("{path}/refresh"), Some(json!({})))
            .await?
    } else {
        client.get(&path).await?
    };
    let list: AgentStatusListDto = client.parse(answer.clone())?;
    output::print(client.json(), &answer, || table(name, &list.items));
    Ok(())
}

fn state(agent: &AgentStatusDto) -> &'static str {
    match agent.state {
        AgentStateDto::Ready => "ready",
        AgentStateDto::NotSignedIn => "not signed in",
        AgentStateDto::UnsupportedVersion => "unsupported version",
        AgentStateDto::NotInstalled => "not installed",
        AgentStateDto::Error => "cannot tell",
    }
}

fn table(machine: &str, agents: &[AgentStatusDto]) -> String {
    if agents.is_empty() {
        return format!(
            "No agents detected on {machine} yet. Run `ahab machines agents {machine} --refresh`."
        );
    }
    let mut lines = vec![format!(
        "{:<13} {:<15} {:<10} {}",
        "AGENT", "STATE", "VERSION", "DETAIL"
    )];
    for agent in agents {
        let detail = agent
            .account
            .clone()
            .or_else(|| agent.detail.clone())
            .unwrap_or_default();
        lines.push(format!(
            "{:<13} {:<15} {:<10} {}",
            agent.label,
            state(agent),
            agent.version.as_deref().unwrap_or("-"),
            detail
        ));
    }
    if let Some(checked) = agents.iter().map(|agent| agent.checked_at).max() {
        lines.push(format!(
            "\nChecked {}.",
            display(
                checked,
                format_description!("[year]-[month]-[day] [hour]:[minute] UTC")
            )
        ));
    }
    lines.join("\n")
}

/// `ahab machines skills`: each agent's skills on the machine, after
/// installing or removing Ahab's for `install` or `remove` (`all`: each).
pub async fn skills(
    client: &Client,
    machine: uuid::Uuid,
    install: Option<&str>,
    remove: Option<&str>,
) -> Result<(), Exit> {
    let base = format!("/api/v1/machines/{machine}/agents");
    if let Some((agent, method)) = install
        .map(|agent| (agent, Method::PUT))
        .or_else(|| remove.map(|agent| (agent, Method::DELETE)))
    {
        let agents: Vec<&str> = if agent == "all" {
            AGENTS.to_vec()
        } else {
            vec![agent]
        };
        for agent in agents {
            client
                .send(
                    method.clone(),
                    &format!(
                        "{base}/{}/skills/ahab",
                        crate::cli::client::urlencode(agent)
                    ),
                    None,
                )
                .await?;
        }
    }
    let answer = client.get(&format!("{base}/skills")).await?;
    let list: AgentSkillsListDto = client.parse(answer.clone())?;
    output::print(client.json(), &answer, || skills_text(&list.items));
    Ok(())
}

fn skills_text(agents: &[AgentSkillsDto]) -> String {
    let mut blocks = Vec::new();
    for agent in agents {
        let ahab = match agent.ahab {
            AhabSkillStateDto::Installed => "Ahab skill installed",
            AhabSkillStateDto::Outdated => "Ahab skill outdated: install it again",
            AhabSkillStateDto::Missing => "Ahab skill not installed",
        };
        let mut lines = vec![format!("{}  ({ahab})  {}", agent.label, agent.folder)];
        if agent.skills.is_empty() {
            lines.push("  no skills".to_owned());
        }
        for skill in &agent.skills {
            lines.push(format!("  {}", skill.name));
        }
        blocks.push(lines.join("\n"));
    }
    blocks.join("\n\n")
}
