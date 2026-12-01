//! `ahab update`: install the newest Ahab release on this computer and
//! restart Ahab on it, going back to this version when the new one does not
//! start.

use std::process::ExitCode;
use std::time::{Duration, Instant};

use serde_json::json;

use crate::cli::command::runtime;
use crate::cli::exit::Exit;
use crate::cli::lifecycle::local_url;
use crate::cli::service::{Backend, Runner, SystemRunner};
use crate::cli::{output, prompt};
use crate::config::{self, Flags, Settings};
use crate::modules::platform::release::api::InstallStateDto;
use crate::modules::platform::release::service::Updater;

/// How long the new version has to answer after the restart.
const START_WAIT: Duration = Duration::from_secs(90);

/// How Ahab is restarted once the new binary is in place.
enum Restart {
    /// A systemd user unit, by name (the one the server runs in).
    Unit(String),
    /// The service `ahab up` manages.
    Service(Backend),
    /// Nothing runs Ahab in the background: whoever started it restarts it.
    ByHand,
}

/// A release handed over by the server (a machine updating through it):
/// its archive's address, SHA-256 and version. Downloads carry
/// `AHAB_UPDATE_TOKEN`, the machine's credential for its server.
pub struct Given {
    pub archive: String,
    pub sha256: String,
    pub to: String,
}

pub fn run(
    check: bool,
    yes: bool,
    restart_unit: Option<String>,
    given: Option<Given>,
    channel: Option<&str>,
    json: bool,
) -> ExitCode {
    match update(check, yes, restart_unit, given, channel, json) {
        Ok(()) => ExitCode::SUCCESS,
        Err(exit) => exit.into(),
    }
}

fn update(
    check: bool,
    yes: bool,
    restart_unit: Option<String>,
    given: Option<Given>,
    channel: Option<&str>,
    json: bool,
) -> Result<(), Exit> {
    let settings = config::load(&Flags::default(), &config::process_env)
        .map(|loaded| loaded.settings)
        .map_err(|error| {
            output::failure(json, Exit::Usage, "Invalid settings", &error.to_string())
        })?;
    let exe = std::env::current_exe()
        .and_then(|exe| exe.canonicalize())
        .map_err(|error| {
            output::failure(
                json,
                Exit::Other,
                "Cannot find the ahab binary",
                &error.to_string(),
            )
        })?;
    let updater = Updater::new(
        settings.update.url.clone(),
        channel.map_or(settings.update.prereleases, |channel| channel == "pre"),
        exe.clone(),
        settings.paths.data_dir.clone(),
    )
    .with_token(
        std::env::var("AHAB_UPDATE_TOKEN")
            .ok()
            .filter(|token| !token.is_empty()),
    );
    let runtime = runtime(false)
        .map_err(|error| output::failure(json, Exit::Other, "Cannot start", &error))?;
    let current = env!("CARGO_PKG_VERSION");

    let offer = match given {
        Some(given) => {
            let version = semver::Version::parse(&given.to).map_err(|error| {
                output::failure(json, Exit::Usage, "Not a release", &error.to_string())
            })?;
            Ok(Some(crate::modules::platform::release::model::Offer {
                version,
                page: String::new(),
                checksum: given.archive.clone(),
                archive: given.archive,
                sha256: Some(given.sha256),
                notes: None,
            }))
        }
        None => runtime.block_on(updater.offer()),
    }
    .map_err(|error| {
        output::failure(
            json,
            Exit::Temporary,
            "Cannot look for a newer Ahab",
            &error.to_string(),
        )
    })?;
    let Some(offer) = offer else {
        output::print(json, &json!({ "version": current, "newer": null }), || {
            format!("Ahab {current} is the newest release.")
        });
        return Ok(());
    };
    let to = offer.version.to_string();
    if check {
        output::print(
            json,
            &json!({ "version": current, "newer": { "version": to, "url": offer.page } }),
            || {
                format!(
                    "Ahab {to} is out (this is {current}): {}\nRun `ahab update` to install it.",
                    offer.page
                )
            },
        );
        return Ok(());
    }
    if !yes
        && !prompt::confirm(
            json,
            &format!("Install Ahab {to} (this is {current}) and restart Ahab here?"),
            true,
            "--yes",
        )?
    {
        return Err(Exit::Other);
    }

    let fail = |state: InstallStateDto, title: &str, error: &dyn std::fmt::Display| {
        updater.note(state, &to, Some(error.to_string()));
        output::failure(json, Exit::Other, title, &error.to_string())
    };
    updater.note(InstallStateDto::Downloading, &to, None);
    let staged = runtime
        .block_on(updater.stage(&offer))
        .map_err(|error| fail(InstallStateDto::Failed, "Ahab was not updated", &error))?;
    updater.note(InstallStateDto::Installing, &to, None);
    let backup = updater
        .swap(&staged)
        .map_err(|error| fail(InstallStateDto::Failed, "Ahab was not updated", &error))?;

    let runner = SystemRunner;
    let restart = how_to_restart(&runner, restart_unit, &exe);
    if matches!(restart, Restart::ByHand) {
        let message = format!(
            "{} is now Ahab {to}. Nothing runs it in the background here: restart it where it runs.",
            exe.display()
        );
        updater.note(InstallStateDto::Done, &to, Some(message.clone()));
        output::print(
            json,
            &json!({ "from": current, "to": to, "restarted": false }),
            || message,
        );
        return Ok(());
    }
    updater.note(InstallStateDto::Restarting, &to, None);
    let restarted_at = time::OffsetDateTime::now_utc().unix_timestamp();
    let started = restart_with(&runner, &restart)
        .map_err(|error| error.to_string())
        .and_then(|()| runtime.block_on(answers_as(&settings, &to, restarted_at)));
    match started {
        Ok(()) => {
            updater.note(InstallStateDto::Done, &to, None);
            output::print(
                json,
                &json!({ "from": current, "to": to, "restarted": true }),
                || {
                    format!(
                        "Ahab {to} runs here now (it was {current}; the old binary is kept in {}).",
                        backup.display()
                    )
                },
            );
            Ok(())
        }
        Err(why) => {
            // The new version does not start: the old one goes back.
            let restored = updater.restore(&backup);
            let back = restored.is_ok()
                && restart_with(&runner, &restart).is_ok()
                && runtime
                    .block_on(answers_as(&settings, current, restarted_at))
                    .is_ok();
            let message = match restored {
                Ok(()) if back => {
                    format!("Ahab {to} did not start ({why}), so Ahab {current} runs again.")
                }
                Ok(()) => format!(
                    "Ahab {to} did not start ({why}). Ahab {current} is back in place but did not                      answer yet; start it with `ahab up`."
                ),
                Err(error) => format!(
                    "Ahab {to} did not start ({why}), and Ahab {current} could not be put back ({error}); \
                     its binary is kept in {}.",
                    backup.display()
                ),
            };
            Err(fail(
                InstallStateDto::RolledBack,
                "Ahab was not updated",
                &message,
            ))
        }
    }
}

/// How to restart the Ahab that runs `exe`: the unit given, or the service
/// `ahab up` manages when that service runs this very binary (another
/// install's service is left alone).
fn how_to_restart(runner: &dyn Runner, unit: Option<String>, exe: &std::path::Path) -> Restart {
    if let Some(unit) = unit {
        return Restart::Unit(unit);
    }
    match Backend::detect(runner) {
        Some(backend) if backend.state(runner).running && runs_binary(&backend, exe) => {
            Restart::Service(backend)
        }
        _ => Restart::ByHand,
    }
}

/// Whether the service's definition starts `exe` (systemd's `%h` read as
/// the home folder).
fn runs_binary(backend: &Backend, exe: &std::path::Path) -> bool {
    let Ok(definition) = std::fs::read_to_string(backend.path()) else {
        return false;
    };
    let home = directories::BaseDirs::new()
        .map(|dirs| dirs.home_dir().to_string_lossy().into_owned())
        .unwrap_or_default();
    definition
        .replace("%h", &home)
        .contains(&*exe.to_string_lossy())
}

fn restart_with(runner: &dyn Runner, restart: &Restart) -> std::io::Result<()> {
    match restart {
        Restart::Unit(unit) => {
            let ran = runner.run("systemctl", &["--user", "restart", unit])?;
            if ran.success {
                Ok(())
            } else {
                Err(std::io::Error::other(format!(
                    "systemctl could not restart {unit}"
                )))
            }
        }
        Restart::Service(backend) => backend.start(runner, true),
        Restart::ByHand => Ok(()),
    }
}

/// Waits until Ahab here runs as `version`: its server answers as it, or,
/// on a machine without a server of its own, its daemon connected to its
/// server as it after `since` (Unix seconds).
async fn answers_as(settings: &Settings, version: &str, since: i64) -> Result<(), String> {
    if settings.joined.is_none() {
        return server_answers_as(settings, version).await;
    }
    let deadline = Instant::now() + START_WAIT;
    let mut last = String::from("its daemon did not connect to its server");
    while Instant::now() < deadline {
        tokio::time::sleep(Duration::from_secs(1)).await;
        match crate::modules::platform::release::service::last_connected(&settings.paths.data_dir) {
            Some((connected, at)) if connected == version && at >= since => return Ok(()),
            Some((connected, at)) if at >= since => {
                last = format!("its daemon connected as {connected}");
            }
            _ => {}
        }
    }
    Err(last)
}

/// Waits until this computer's server answers as `version`.
async fn server_answers_as(settings: &Settings, version: &str) -> Result<(), String> {
    let url = format!("{}/api/v1/health", local_url(settings));
    let client = reqwest::Client::new();
    let deadline = Instant::now() + START_WAIT;
    let mut last = String::from("it did not answer");
    while Instant::now() < deadline {
        tokio::time::sleep(Duration::from_secs(1)).await;
        match client
            .get(&url)
            .timeout(Duration::from_secs(3))
            .send()
            .await
        {
            Ok(response) => match response.json::<serde_json::Value>().await {
                Ok(health) if health["version"] == version => return Ok(()),
                Ok(health) => last = format!("it answers as {}", health["version"]),
                Err(error) => last = error.to_string(),
            },
            Err(error) => last = error.to_string(),
        }
    }
    Err(last)
}
