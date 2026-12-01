//! `ahab machines update`: every computer running Ahab and its update;
//! updating one machine, or all of them (the server first).

use reqwest::Method;
use serde_json::json;
use uuid::Uuid;

use crate::cli::client::Client;
use crate::cli::exit::Exit;
use crate::cli::{output, prompt};
use crate::modules::machines::update::api::{
    HowDto, InstallationDto, RoleDto, RunStateDto, UpdateAllDto, UpdatesDto,
};

/// Prints every computer running Ahab and what it could be updated to.
pub async fn list(client: &Client) -> Result<(), Exit> {
    let answer = client.get("/api/v1/updates").await?;
    let updates: UpdatesDto = client.parse(answer.clone())?;
    output::print(client.json(), &answer, || table(&updates));
    Ok(())
}

/// Updates the machine `id` (`name`), after asking unless `yes`.
pub async fn one(client: &Client, id: Uuid, name: &str, yes: bool) -> Result<(), Exit> {
    if !yes
        && !prompt::confirm(
            client.json(),
            &format!(
                "Update Ahab on {name}? It restarts there; its agents stop until you write to them."
            ),
            true,
            "--yes",
        )?
    {
        return Err(Exit::Other);
    }
    let answer = client
        .send(
            Method::POST,
            &format!("/api/v1/updates/machines/{id}"),
            Some(json!({})),
        )
        .await?;
    output::print(client.json(), &answer, || {
        format!(
            "{name} is being updated to {}. Follow it with `ahab machines update`.",
            answer["to"].as_str().unwrap_or("the newest release")
        )
    });
    Ok(())
}

/// Updates everything: the server first, then its machines.
pub async fn all(client: &Client, yes: bool) -> Result<(), Exit> {
    if !yes
        && !prompt::confirm(
            client.json(),
            "Update Ahab everywhere (the server first, then its machines)? Each restarts; agents stop \
             until you write to them.",
            true,
            "--yes",
        )?
    {
        return Err(Exit::Other);
    }
    let answer = client
        .send(Method::POST, "/api/v1/updates/all", Some(json!({})))
        .await?;
    let started: UpdateAllDto = client.parse(answer.clone())?;
    output::print(client.json(), &answer, || {
        if started.server {
            "The server is being updated; its machines follow once it runs the new version."
                .to_owned()
        } else if started.machines.is_empty() {
            "Nothing to update from here.".to_owned()
        } else {
            format!("{} machine(s) are being updated.", started.machines.len())
        }
    });
    Ok(())
}

fn table(updates: &UpdatesDto) -> String {
    let mut rows = vec![vec![
        "NAME".to_owned(),
        "RUNS".to_owned(),
        "VERSION".to_owned(),
        "NEWEST".to_owned(),
        "UPDATE".to_owned(),
    ]];
    rows.extend(updates.installations.iter().map(|row| {
        vec![
            row.name.clone(),
            match row.role {
                RoleDto::ServerAndMachine => "server and machine",
                RoleDto::Server => "server",
                RoleDto::Machine => "machine",
            }
            .to_owned(),
            row.version.clone().unwrap_or_else(|| "-".to_owned()),
            row.target.clone().unwrap_or_else(|| "-".to_owned()),
            status(row),
        ]
    }));
    let mut text = output::table(&rows);
    if let Some(why) = &updates.check_failed {
        text.push_str(&format!("\nReleases could not be read: {why}"));
    }
    text
}

fn status(row: &InstallationDto) -> String {
    if let Some(run) = &row.run {
        match run.state {
            RunStateDto::Running => return format!("updating to {}", run.to),
            RunStateDto::Failed if row.target.is_some() => {
                return format!(
                    "failed: {}",
                    run.message.as_deref().unwrap_or("see the web app")
                );
            }
            _ => {}
        }
    }
    match row.how {
        HowDto::Here if row.role == RoleDto::Machine => {
            format!("ready: `ahab machines update {}`", row.name)
        }
        HowDto::Here => "ready: `ahab update` there, or `--all`".to_owned(),
        HowDto::Command => row.command.clone().unwrap_or_default(),
        HowDto::Offline => "when it is back online".to_owned(),
        HowDto::UpToDate => "up to date".to_owned(),
        HowDto::Unknown => "newest release unknown".to_owned(),
    }
}
