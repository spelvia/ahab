//! Updating Ahab everywhere from one place: what each computer runs and
//! needs, updating a machine through its daemon (the server keeps the
//! archive, the daemon installs it and restarts), and Update all (the
//! server first, then its machines once it runs the new version).

use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use serde_json::json;
use time::OffsetDateTime;
use uuid::Uuid;

use crate::modules::machines::machine::model::{Machine, MachineState};
use crate::modules::machines::machine::service::MachineService;
use crate::modules::machines::presence::service::Presence;
use crate::modules::machines::update::api::{
    HowDto, InstallationDto, RoleDto, RunDto, RunStateDto, RunStepDto, UpdateAllDto, UpdatesDto,
};
use crate::modules::machines::update::model::{self, Channel};
use crate::modules::machines::update::store::ChannelRepository;
use crate::modules::platform::InstallService;
use crate::modules::platform::Offer;
use crate::shared::error::ServiceError;
use crate::shared::sync::lock;
use crate::shared::time::Clock;

/// The daemon methods a machine needs to update itself.
const UPDATE: &str = "ahab.update";
const UPDATE_STATUS: &str = "ahab.updateStatus";
/// How long a machine has to say where its update is. Short: a request
/// that meets the daemon as it restarts is never answered, and progress
/// must not stall on it.
const STATUS_WAIT: Duration = Duration::from_secs(2);
/// How long a machine has to come back as the new version.
const COME_BACK: Duration = Duration::from_mins(4);
/// How long a finished machine update is still told.
const TOLD_FOR: time::Duration = time::Duration::hours(1);
/// Where Update all notes that the machines follow the server's update.
const PENDING_FILE: &str = "update-all.json";
/// The server's own updates that are still running.
const RUNNING: [&str; 4] = ["downloading", "verifying", "installing", "restarting"];

pub struct UpdateService {
    machines: Arc<MachineService>,
    presence: Arc<Presence>,
    installs: Arc<InstallService>,
    channels: Arc<dyn ChannelRepository>,
    clock: Arc<dyn Clock>,
    /// Each machine's update running now or finished lately.
    runs: Arc<Mutex<HashMap<Uuid, RunDto>>>,
}

impl UpdateService {
    pub fn new(
        machines: Arc<MachineService>,
        presence: Arc<Presence>,
        installs: Arc<InstallService>,
        channels: Arc<dyn ChannelRepository>,
        clock: Arc<dyn Clock>,
    ) -> Self {
        Self {
            machines,
            presence,
            installs,
            channels,
            clock,
            runs: Arc::new(Mutex::new(HashMap::new())),
        }
    }

    /// The channel of a machine that did not choose one.
    fn default_channel(&self) -> Channel {
        Channel::from_prereleases(self.installs.prereleases())
    }

    /// `machine`'s channel, and whether it chose it.
    async fn channel_of(&self, machine: Uuid) -> Result<(Channel, bool), ServiceError> {
        Ok(match self.channels.all().await?.get(&machine) {
            Some(channel) => (*channel, true),
            None => (self.default_channel(), false),
        })
    }

    /// Sets which releases `id` is updated to; none follows the server's.
    pub async fn set_channel(
        &self,
        id: Uuid,
        channel: Option<Channel>,
    ) -> Result<(), ServiceError> {
        let machine = self.machines.get(id).await?;
        self.channels
            .set(machine.id, channel, self.clock.now())
            .await?;
        Ok(())
    }

    /// Every computer running Ahab: the server's (with its own daemon),
    /// then each machine, with the release it would be updated to.
    pub async fn overview(&self) -> Result<UpdatesDto, ServiceError> {
        let machines: Vec<Machine> = self
            .machines
            .list()
            .await?
            .into_iter()
            .filter(|machine| machine.state == MachineState::Active)
            .collect();
        let online = self.presence.online();
        let chosen = self.channels.all().await?;
        let default_channel = self.default_channel();
        let channel_of = |machine: Option<&Machine>| {
            machine
                .and_then(|machine| chosen.get(&machine.id))
                .map_or((default_channel, false), |channel| (*channel, true))
        };
        let local = machines.iter().find(|machine| machine.is_local);
        let mut check_failed = None;
        // The newest release per platform and channel, each asked once.
        let mut newest: HashMap<(String, String, Channel), Option<Offer>> = HashMap::new();
        let wanted = std::iter::once((
            std::env::consts::OS.to_owned(),
            std::env::consts::ARCH.to_owned(),
            default_channel,
        ))
        .chain(std::iter::once((
            std::env::consts::OS.to_owned(),
            std::env::consts::ARCH.to_owned(),
            channel_of(local).0,
        )))
        .chain(machines.iter().filter_map(|machine| {
            Some((
                machine.os.clone()?,
                machine.arch.clone()?,
                channel_of(Some(machine)).0,
            ))
        }));
        for key in wanted {
            if newest.contains_key(&key) || check_failed.is_some() {
                continue;
            }
            match self
                .installs
                .newest_for(&key.0, &key.1, key.2.prereleases())
                .await
            {
                Ok(offer) => {
                    newest.insert(key, offer);
                }
                Err(error) => check_failed = Some(error.to_string()),
            }
        }
        let offer_for = |os: Option<&str>, arch: Option<&str>, channel: Channel| {
            newest
                .get(&(os?.to_owned(), arch?.to_owned(), channel))
                .cloned()
                .flatten()
        };
        let os = Some(std::env::consts::OS);
        let arch = Some(std::env::consts::ARCH);
        let here = offer_for(os, arch, default_channel);
        let (server_channel, server_chosen) = channel_of(local);
        let server_offer = offer_for(os, arch, server_channel);

        let version = env!("CARGO_PKG_VERSION");
        let status = self.installs.status();
        let target = model::target(
            Some(version),
            server_offer.as_ref().map(|offer| &offer.version),
        );
        let (target_notes, target_url) = notes_of(target.as_ref(), server_offer.as_ref());
        let mut installations = vec![InstallationDto {
            machine_id: local.map(|machine| machine.id),
            name: local.map_or_else(|| "server".to_owned(), |machine| machine.name.to_string()),
            role: match local {
                Some(machine) if !self.machines.is_server_only(machine) => {
                    RoleDto::ServerAndMachine
                }
                _ => RoleDto::Server,
            },
            version: Some(version.to_owned()),
            online: true,
            how: match (&target, status.can_install) {
                (None, _) if check_failed.is_some() => HowDto::Unknown,
                (None, _) => HowDto::UpToDate,
                (Some(_), true) => HowDto::Here,
                (Some(_), false) => HowDto::Command,
            },
            command: (target.is_some() && !status.can_install).then(|| {
                "Run `ahab update` where the server runs (or pull its new image).".to_owned()
            }),
            target,
            target_notes,
            target_url,
            channel: server_channel.into(),
            channel_chosen: server_chosen,
            run: status.last.as_ref().and_then(|last| {
                let state = serde_json::to_value(last.state).ok()?;
                let state = state.as_str()?;
                (self.clock.now() - last.at < TOLD_FOR).then(|| RunDto {
                    state: if RUNNING.contains(&state) {
                        RunStateDto::Running
                    } else if state == "done" {
                        RunStateDto::Done
                    } else {
                        RunStateDto::Failed
                    },
                    to: last.to.clone(),
                    message: last.message.clone(),
                    step: RunStepDto::of_state(state),
                    downloaded: last.downloaded,
                    total: last.total,
                    at: last.at,
                })
            }),
        }];
        let runs = self.recent_runs();
        for machine in machines.iter().filter(|machine| !machine.is_local) {
            let is_online = online.contains(&machine.id);
            let (channel, channel_chosen) = channel_of(Some(machine));
            let offer = offer_for(machine.os.as_deref(), machine.arch.as_deref(), channel);
            let target = model::target(
                machine.version.as_deref(),
                offer.as_ref().map(|offer| &offer.version),
            );
            let (target_notes, target_url) = notes_of(target.as_ref(), offer.as_ref());
            let supports = self.presence.supports(machine.id, UPDATE);
            let how = match &target {
                // No release for its channel yet is up to date; an unknown
                // platform is not.
                None if check_failed.is_some()
                    || machine.os.is_none()
                    || machine.arch.is_none() =>
                {
                    HowDto::Unknown
                }
                None => HowDto::UpToDate,
                Some(_) if !is_online => HowDto::Offline,
                Some(_) if supports => HowDto::Here,
                Some(_) => HowDto::Command,
            };
            installations.push(InstallationDto {
                machine_id: Some(machine.id),
                name: machine.name.to_string(),
                role: RoleDto::Machine,
                version: machine.version.clone(),
                online: is_online,
                command: (how == HowDto::Command).then(|| {
                    format!(
                        "{} runs an Ahab too old to update itself: run the install script on it, \
                         or `ahab machines add <its SSH address>` here, once.",
                        machine.name
                    )
                }),
                how,
                target,
                target_notes,
                target_url,
                channel: channel.into(),
                channel_chosen,
                run: runs.get(&machine.id).cloned(),
            });
        }
        Ok(UpdatesDto {
            newest: here.as_ref().map(|offer| offer.version.to_string()),
            newest_url: here.map(|offer| offer.page),
            check_failed,
            default_channel: default_channel.into(),
            installations,
        })
    }

    /// Updates the server to the newest release of `channel`.
    async fn update_server(&self, channel: Channel) -> Result<RunDto, ServiceError> {
        let offer = self
            .installs
            .newest_for(
                std::env::consts::OS,
                std::env::consts::ARCH,
                channel.prereleases(),
            )
            .await?;
        let Some(to) = model::target(
            Some(env!("CARGO_PKG_VERSION")),
            offer.as_ref().map(|offer| &offer.version),
        ) else {
            return Err(ServiceError::Conflict {
                code: "up_to_date",
                message: "The server runs the newest release.".to_owned(),
            });
        };
        self.installs.start(Some(channel.prereleases()))?;
        Ok(RunDto {
            state: RunStateDto::Running,
            to,
            message: None,
            step: Some(RunStepDto::Downloading),
            downloaded: None,
            total: None,
            at: self.clock.now(),
        })
    }

    fn recent_runs(&self) -> HashMap<Uuid, RunDto> {
        let now = self.clock.now();
        let mut runs = lock(&self.runs);
        runs.retain(|_, run| run.state == RunStateDto::Running || now - run.at < TOLD_FOR);
        runs.clone()
    }

    /// Updates `id` to the newest release for it, in the background: the
    /// server keeps the archive, the machine's daemon installs it and
    /// restarts, and its run follows until it is back as the new version.
    pub async fn update_machine(&self, id: Uuid) -> Result<RunDto, ServiceError> {
        let machine = self.machines.get(id).await?;
        let (channel, _) = self.channel_of(machine.id).await?;
        if machine.is_local {
            // The server's own machine: the server updates, and its page
            // follows it through its restart.
            return self.update_server(channel).await;
        }
        if !self.presence.online().contains(&id) {
            return Err(ServiceError::Unavailable {
                code: "machine_offline",
                message: format!("{} is offline.", machine.name),
            });
        }
        if !self.presence.supports(id, UPDATE) {
            return Err(ServiceError::Conflict {
                code: "machine_outdated",
                message: format!(
                    "{} runs an Ahab too old to update itself: run the install script on it, or \
                     `ahab machines add` again.",
                    machine.name
                ),
            });
        }
        if lock(&self.runs)
            .get(&id)
            .is_some_and(|run| run.state == RunStateDto::Running)
        {
            return Err(ServiceError::Conflict {
                code: "update_running",
                message: format!("{} is being updated already.", machine.name),
            });
        }
        let (Some(os), Some(arch)) = (machine.os.clone(), machine.arch.clone()) else {
            return Err(ServiceError::Conflict {
                code: "release_not_found",
                message: format!("{} did not say which computer it is.", machine.name),
            });
        };
        let offer = self
            .installs
            .newest_for(&os, &arch, channel.prereleases())
            .await?
            .ok_or_else(|| ServiceError::NotFound {
                code: "release_not_found",
                message: format!("No release has an Ahab for {os} on {arch}."),
            })?;
        let to = offer.version.to_string();
        if model::target(machine.version.as_deref(), Some(&offer.version)).is_none() {
            return Err(ServiceError::Conflict {
                code: "up_to_date",
                message: format!("{} runs the newest release.", machine.name),
            });
        }
        let run = RunDto {
            state: RunStateDto::Running,
            to: to.clone(),
            message: None,
            step: Some(RunStepDto::Preparing),
            downloaded: None,
            total: None,
            at: self.clock.now(),
        };
        lock(&self.runs).insert(id, run.clone());
        let follower = Follower {
            machines: Arc::clone(&self.machines),
            presence: Arc::clone(&self.presence),
            installs: Arc::clone(&self.installs),
            clock: Arc::clone(&self.clock),
            runs: Arc::clone(&self.runs),
        };
        let name = format!("ahab-{os}-{arch}.tar.gz");
        tokio::spawn(async move { follower.run(id, to, name).await });
        Ok(run)
    }

    /// Updates everything: the server first when it is behind (its
    /// machines follow once it runs the new version, see
    /// [`Self::resume_after_restart`]), else every machine that can be
    /// updated from here.
    pub async fn update_all(&self) -> Result<UpdateAllDto, ServiceError> {
        let overview = self.overview().await?;
        let server = overview.installations.first();
        if let Some(server) = server.filter(|server| server.how == HowDto::Here)
            && let (Some(to), Some(data_dir)) = (&server.target, self.installs.data_dir())
        {
            let pending = json!({ "to": to, "at": self.clock.now().unix_timestamp() });
            std::fs::write(data_dir.join(PENDING_FILE), pending.to_string())
                .map_err(|error| ServiceError::Internal(error.to_string()))?;
            let (channel, _) = match server.machine_id {
                Some(id) => self.channel_of(id).await?,
                None => (self.default_channel(), false),
            };
            if let Err(error) = self.installs.start(Some(channel.prereleases())) {
                let _ = std::fs::remove_file(data_dir.join(PENDING_FILE));
                return Err(error);
            }
            return Ok(UpdateAllDto {
                server: true,
                machines: Vec::new(),
            });
        }
        let mut started = Vec::new();
        for installation in overview.installations.iter().skip(1) {
            if installation.how == HowDto::Here
                && let Some(id) = installation.machine_id
                && self.update_machine(id).await.is_ok()
            {
                started.push(id);
            }
        }
        Ok(UpdateAllDto {
            server: false,
            machines: started,
        })
    }

    /// After the server restarts: when Update all updated it, its machines
    /// follow now that it runs the new version (each once it is back
    /// online, for a few minutes).
    pub fn resume_after_restart(self: &Arc<Self>) {
        let Some(data_dir) = self.installs.data_dir() else {
            return;
        };
        let path = data_dir.join(PENDING_FILE);
        let Ok(text) = std::fs::read_to_string(&path) else {
            return;
        };
        let _ = std::fs::remove_file(&path);
        let pending: serde_json::Value = serde_json::from_str(&text).unwrap_or_default();
        if pending["to"] != env!("CARGO_PKG_VERSION") {
            // The server's update did not take: the machines stay.
            return;
        }
        let service = Arc::clone(self);
        tokio::spawn(async move {
            let deadline = tokio::time::Instant::now() + COME_BACK;
            let mut tried = std::collections::HashSet::new();
            while tokio::time::Instant::now() < deadline {
                tokio::time::sleep(Duration::from_secs(5)).await;
                let Ok(overview) = service.overview().await else {
                    continue;
                };
                let waiting: Vec<_> = overview
                    .installations
                    .iter()
                    .skip(1)
                    .filter(|installation| {
                        installation.target.is_some()
                            && installation
                                .machine_id
                                .is_some_and(|id| !tried.contains(&id))
                    })
                    .collect();
                if waiting.is_empty() {
                    return;
                }
                for installation in waiting {
                    if installation.how == HowDto::Here
                        && let Some(id) = installation.machine_id
                    {
                        tried.insert(id);
                        if let Err(error) = service.update_machine(id).await {
                            tracing::info!(machine = %id, %error, "cannot update a machine after the server");
                        }
                    }
                }
            }
        });
    }
}

/// Follows one machine's update in the background.
struct Follower {
    machines: Arc<MachineService>,
    presence: Arc<Presence>,
    installs: Arc<InstallService>,
    clock: Arc<dyn Clock>,
    runs: Arc<Mutex<HashMap<Uuid, RunDto>>>,
}

impl Follower {
    fn set(&self, id: Uuid, state: RunStateDto, to: &str, message: Option<String>) {
        self.set_step(id, state, to, message, None, None, None);
    }

    #[expect(clippy::too_many_arguments, reason = "one run's every field")]
    fn set_step(
        &self,
        id: Uuid,
        state: RunStateDto,
        to: &str,
        message: Option<String>,
        step: Option<RunStepDto>,
        downloaded: Option<u64>,
        total: Option<u64>,
    ) {
        lock(&self.runs).insert(
            id,
            RunDto {
                state,
                to: to.to_owned(),
                message,
                step,
                downloaded,
                total,
                at: self.clock.now(),
            },
        );
    }

    async fn run(self, id: Uuid, to: String, name: String) {
        let started = OffsetDateTime::now_utc().unix_timestamp();
        // The server gets the release first (once; machines share it).
        let preparing = |downloaded: u64, total: Option<u64>| {
            self.set_step(
                id,
                RunStateDto::Running,
                &to,
                None,
                Some(RunStepDto::Preparing),
                Some(downloaded),
                total,
            );
        };
        let (_, sha256) = match self
            .installs
            .archive_with_progress(&to, &name, &preparing)
            .await
        {
            Ok(archive) => archive,
            Err(error) => return self.set(id, RunStateDto::Failed, &to, Some(error.to_string())),
        };
        let request = json!({
            "version": to,
            "archive": format!("/api/v1/updates/ahab/archives/{to}/{name}"),
            "sha256": sha256,
        });
        if let Err(error) = self
            .presence
            .request(id, UPDATE, request, Duration::from_secs(30))
            .await
        {
            return self.set(id, RunStateDto::Failed, &to, Some(error.to_string()));
        }
        self.set_step(
            id,
            RunStateDto::Running,
            &to,
            None,
            Some(RunStepDto::Downloading),
            None,
            None,
        );
        let deadline = tokio::time::Instant::now() + COME_BACK;
        while tokio::time::Instant::now() < deadline {
            tokio::time::sleep(Duration::from_millis(700)).await;
            let online = self.presence.online().contains(&id);
            if online
                && let Ok(machine) = self.machines.get(id).await
                && machine.version.as_deref() == Some(to.as_str())
            {
                return self.set(id, RunStateDto::Done, &to, None);
            }
            // Ask it where its update is, and why it failed if it did.
            if online
                && self.presence.supports(id, UPDATE_STATUS)
                && let Ok(status) = self
                    .presence
                    .request(id, UPDATE_STATUS, json!({}), STATUS_WAIT)
                    .await
            {
                if let Some(why) = model::failed_since(&status, &to, started) {
                    return self.set(id, RunStateDto::Failed, &to, Some(why));
                }
                if let Some(step) = model::step_since(&status, &to, started) {
                    self.set_step(
                        id,
                        RunStateDto::Running,
                        &to,
                        None,
                        RunStepDto::of_state(step.state),
                        step.downloaded,
                        step.total,
                    );
                }
            }
        }
        self.set(
            id,
            RunStateDto::Failed,
            &to,
            Some(format!("It did not come back as {to} within four minutes.")),
        );
    }
}

/// The notes and page of the release an installation would be updated to.
fn notes_of(target: Option<&String>, offer: Option<&Offer>) -> (Option<String>, Option<String>) {
    match (target, offer) {
        (Some(_), Some(offer)) => (
            offer.notes.clone(),
            Some(offer.page.clone()).filter(|page| !page.is_empty()),
        ),
        _ => (None, None),
    }
}
