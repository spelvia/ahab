//! Importing the sessions coding agents keep on a project's machine: listing
//! them for a person to choose from, and bringing the chosen ones into Ahab
//! in the background, each as an ended session that continues the agent's
//! own.

use std::collections::{HashMap, HashSet};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use serde_json::{Value, json};
use time::OffsetDateTime;
use uuid::Uuid;

use crate::modules::machines::{AgentService, AgentState, Presence};
use crate::modules::projects::{Availability, Project, ProjectMode, ProjectService};
use crate::modules::sessions::chat::model::{self as chat_model, Chat, ChatState, ChatStatus};
use crate::modules::sessions::chat::store::ChatRepository;
use crate::modules::sessions::import::api::{
    ImportAgentStateDto, ImportFailureDto, ImportJobDto, ImportSessionsDto, ImportableAgentDto,
    ImportableDto, ImportableQuery, ImportableSessionDto, ImportedSessionDto, StoredEventDto,
    StoredSession, StoredSessions, StoredTurns, StoredTurnsDto,
};
use crate::modules::sessions::import::model::{self, Order, SortKey};
use crate::modules::sessions::session::service::SessionService;
use crate::shared::error::{FieldError, ServiceError};
use crate::shared::sync::lock;
use crate::shared::time::Clock;

/// Listing reads every session file of the folder; large stores take a while.
const LIST_TIMEOUT: Duration = Duration::from_secs(120);
/// One page of a session's history.
const HISTORY_TIMEOUT: Duration = Duration::from_secs(120);
/// How long a listing is used before it is read again.
const LIST_FRESH: Duration = Duration::from_mins(5);
/// How long a finished import's result is kept for whoever asks.
const JOB_KEPT: Duration = Duration::from_hours(1);
const DEFAULT_PAGE: u32 = 25;
const MAX_PAGE: u32 = 200;

/// The daemon methods importing needs.
const STORED: &str = "chats.stored";
const STORED_TURNS: &str = "chats.storedTurns";

/// One agent's sessions in a project's folder, as last read.
#[derive(Debug, Clone)]
struct AgentListing {
    agent: String,
    label: Option<String>,
    state: ImportAgentStateDto,
    history: bool,
    truncated: bool,
    sessions: Vec<StoredSession>,
    error: Option<String>,
}

#[derive(Debug, Clone)]
struct Listing {
    listed_at: OffsetDateTime,
    agents: Vec<AgentListing>,
}

struct Job {
    status: ImportJobDto,
    finished_at: Option<OffsetDateTime>,
}

pub struct ImportService {
    chats: Arc<dyn ChatRepository>,
    projects: Arc<ProjectService>,
    sessions: Arc<SessionService>,
    agents: Arc<AgentService>,
    presence: Arc<Presence>,
    clock: Arc<dyn Clock>,
    /// Each project's last listing, so pages and orders do not read every
    /// session file again.
    listings: tokio::sync::Mutex<HashMap<Uuid, Listing>>,
    /// Imports running or recently finished. Kept in memory: a restart
    /// stops a running import, and those already imported stay.
    jobs: Arc<Mutex<HashMap<Uuid, Job>>>,
    /// History pages lately looked at, by project, agent, session and cursor.
    pages: Mutex<HashMap<PageKey, (OffsetDateTime, StoredTurnsDto)>>,
}

type PageKey = (Uuid, String, String, Option<String>);

/// At most this many history pages are kept.
const MAX_PAGES: usize = 64;

impl ImportService {
    pub fn new(
        chats: Arc<dyn ChatRepository>,
        projects: Arc<ProjectService>,
        sessions: Arc<SessionService>,
        agents: Arc<AgentService>,
        presence: Arc<Presence>,
        clock: Arc<dyn Clock>,
    ) -> Self {
        Self {
            chats,
            projects,
            sessions,
            agents,
            presence,
            clock,
            listings: tokio::sync::Mutex::new(HashMap::new()),
            jobs: Arc::new(Mutex::new(HashMap::new())),
            pages: Mutex::new(HashMap::new()),
        }
    }

    /// A page of each agent's sessions in the project's folder, in the
    /// asked order, marking those already in Ahab.
    pub async fn importable(
        &self,
        project: Uuid,
        query: &ImportableQuery,
    ) -> Result<ImportableDto, ServiceError> {
        let project = self.projects.get(project).await?;
        let listing = self.listing(&project, query.refresh).await?;
        let sort = query.sort.unwrap_or_default();
        let order = query.order.unwrap_or_default();
        let offset = query.offset.unwrap_or(0);
        let limit = query.limit.unwrap_or(DEFAULT_PAGE).min(MAX_PAGE) as usize;
        let mut agents = Vec::new();
        for found in &listing.agents {
            if query
                .agent
                .as_ref()
                .is_some_and(|agent| *agent != found.agent)
            {
                continue;
            }
            let in_ahab = self.in_ahab(project.machine_id, &found.agent).await?;
            agents.push(page(
                found,
                &in_ahab,
                sort,
                order,
                offset,
                limit,
                query.pending,
            ));
        }
        if let Some(agent) = &query.agent
            && agents.is_empty()
        {
            return Err(ServiceError::Invalid(vec![FieldError::new(
                "agent",
                format!("{agent} is not ready on the project's machine."),
            )]));
        }
        Ok(ImportableDto {
            agents,
            listed_at: listing.listed_at,
        })
    }

    /// Starts importing the chosen sessions into the project, in the
    /// background; those already in Ahab are left out.
    pub async fn import(
        &self,
        project: Uuid,
        request: &ImportSessionsDto,
    ) -> Result<ImportJobDto, ServiceError> {
        let project = self.projects.get(project).await?;
        self.check_available(&project)?;
        if lock(&self.jobs)
            .values()
            .any(|job| job.status.project_id == project.id && !job.status.finished)
        {
            return Err(ServiceError::Conflict {
                code: "import_running",
                message: "Sessions are being imported into this project already.".to_owned(),
            });
        }
        let listing = self.listing(&project, false).await?;
        let mut chosen = Vec::new();
        for selection in &request.agents {
            let found = listing
                .agents
                .iter()
                .find(|found| found.agent == selection.agent)
                .filter(|found| found.state == ImportAgentStateDto::Available)
                .ok_or_else(|| {
                    ServiceError::Invalid(vec![FieldError::new(
                        "agents",
                        format!("Ahab cannot import {}'s sessions here.", selection.agent),
                    )])
                })?;
            let in_ahab = self.in_ahab(project.machine_id, &found.agent).await?;
            let in_ahab: HashSet<String> = in_ahab.into_keys().collect();
            chosen.extend(
                model::selected(selection, &found.sessions, &in_ahab)
                    .into_iter()
                    .map(|session| (found.agent.clone(), found.history, session.clone())),
            );
        }
        let id = Uuid::now_v7();
        let status = ImportJobDto {
            id,
            project_id: project.id,
            total: u32::try_from(chosen.len()).unwrap_or(u32::MAX),
            imported: 0,
            sessions: Vec::new(),
            failed: Vec::new(),
            finished: chosen.is_empty(),
        };
        {
            let now = self.clock.now();
            let mut jobs = lock(&self.jobs);
            let kept = time::Duration::try_from(JOB_KEPT).unwrap_or(time::Duration::MAX);
            jobs.retain(|_, job| job.finished_at.is_none_or(|at| now - at < kept));
            jobs.insert(
                id,
                Job {
                    status: status.clone(),
                    finished_at: status.finished.then_some(now),
                },
            );
        }
        if !chosen.is_empty() {
            let worker = Worker {
                chats: Arc::clone(&self.chats),
                sessions: Arc::clone(&self.sessions),
                agents: Arc::clone(&self.agents),
                presence: Arc::clone(&self.presence),
                clock: Arc::clone(&self.clock),
                jobs: Arc::clone(&self.jobs),
            };
            tokio::spawn(async move { worker.run(id, project, chosen).await });
        }
        Ok(status)
    }

    /// A page of one of the agent's stored sessions, as chat events, to
    /// look at before importing it. Pages are kept for a few minutes.
    pub async fn turns(
        &self,
        project: Uuid,
        agent: &str,
        id: &str,
        cursor: Option<&str>,
    ) -> Result<StoredTurnsDto, ServiceError> {
        let project = self.projects.get(project).await?;
        let listing = self.listing(&project, false).await?;
        let found = listing
            .agents
            .iter()
            .find(|found| found.agent == agent && found.state == ImportAgentStateDto::Available)
            .ok_or_else(|| ServiceError::NotFound {
                code: "agent_session_not_found",
                message: format!("Ahab cannot read {agent}'s sessions here."),
            })?;
        let stored = found
            .sessions
            .iter()
            .find(|session| session.id == id)
            .ok_or_else(|| ServiceError::NotFound {
                code: "agent_session_not_found",
                message: "The agent has no such session in this folder.".to_owned(),
            })?;
        if !found.history {
            return Ok(StoredTurnsDto {
                events: Vec::new(),
                next_cursor: None,
            });
        }
        let key = (
            project.id,
            agent.to_owned(),
            id.to_owned(),
            cursor.map(str::to_owned),
        );
        let now = self.clock.now();
        let fresh = time::Duration::try_from(LIST_FRESH).unwrap_or(time::Duration::MAX);
        if let Some((at, page)) = lock(&self.pages).get(&key)
            && now - *at < fresh
        {
            return Ok(page.clone());
        }
        let created_at = at(stored.created_at);
        let page = read_turns(&self.presence, &self.agents, &project, agent, id, cursor).await?;
        let page = StoredTurnsDto {
            events: page
                .events
                .into_iter()
                .map(|event| StoredEventDto {
                    created_at: event.at.map_or(created_at, at),
                    event: event.event,
                })
                .collect(),
            next_cursor: page.next_cursor,
        };
        let mut pages = lock(&self.pages);
        pages.retain(|_, (at, _)| now - *at < fresh);
        if pages.len() >= MAX_PAGES {
            pages.clear();
        }
        pages.insert(key, (now, page.clone()));
        Ok(page)
    }

    /// An import's progress, while it runs and for an hour after.
    pub fn job(&self, project: Uuid, id: Uuid) -> Result<ImportJobDto, ServiceError> {
        lock(&self.jobs)
            .get(&id)
            .map(|job| job.status.clone())
            .filter(|status| status.project_id == project)
            .ok_or_else(|| ServiceError::NotFound {
                code: "import_not_found",
                message: "No such import is running or finished lately.".to_owned(),
            })
    }

    /// The agent's session IDs already in Ahab on `machine`, with the Ahab
    /// session holding each.
    async fn in_ahab(
        &self,
        machine: Uuid,
        agent: &str,
    ) -> Result<HashMap<String, Uuid>, ServiceError> {
        Ok(self
            .chats
            .native_ids(machine, agent)
            .await?
            .into_iter()
            .collect())
    }

    /// The project's listing: the one read lately, else read now.
    async fn listing(&self, project: &Project, refresh: bool) -> Result<Listing, ServiceError> {
        let mut listings = self.listings.lock().await;
        let fresh = time::Duration::try_from(LIST_FRESH).unwrap_or(time::Duration::MAX);
        if !refresh
            && let Some(listing) = listings.get(&project.id)
            && self.clock.now() - listing.listed_at < fresh
        {
            return Ok(listing.clone());
        }
        self.check_available(project)?;
        if !self.presence.supports(project.machine_id, STORED) {
            return Err(ServiceError::Conflict {
                code: "machine_outdated",
                message: "Update Ahab on this project's machine to import sessions.".to_owned(),
            });
        }
        let ready: Vec<_> = self
            .agents
            .list(project.machine_id)
            .await?
            .into_iter()
            .filter(|status| status.state == AgentState::Ready)
            .collect();
        let reads = ready.iter().map(async |status| {
            let added = self
                .agents
                .launch_for(project.machine_id, &status.agent)
                .await?;
            self.presence
                .request(
                    project.machine_id,
                    STORED,
                    json!({ "project": project.id, "agent": status.agent, "added": added }),
                    LIST_TIMEOUT,
                )
                .await
        });
        let answers = futures_util::future::join_all(reads).await;
        let agents = ready
            .into_iter()
            .zip(answers)
            .map(|(status, answer)| agent_listing(status.agent, status.label, answer))
            .collect();
        let listing = Listing {
            listed_at: self.clock.now(),
            agents,
        };
        listings.insert(project.id, listing.clone());
        Ok(listing)
    }

    fn check_available(&self, project: &Project) -> Result<(), ServiceError> {
        match self.projects.availability(project) {
            Availability::Available => Ok(()),
            Availability::MachineOffline => Err(ServiceError::Unavailable {
                code: "machine_offline",
                message: "The project's machine is offline.".to_owned(),
            }),
            Availability::Missing => Err(ServiceError::NotFound {
                code: "folder_missing",
                message: "The project's folder is gone from its machine.".to_owned(),
            }),
        }
    }
}

fn agent_listing(
    agent: String,
    label: Option<String>,
    answer: Result<Value, ServiceError>,
) -> AgentListing {
    let read = answer.and_then(|value| {
        serde_json::from_value::<StoredSessions>(value)
            .map_err(|error| ServiceError::Internal(format!("unreadable {STORED} answer: {error}")))
    });
    match read {
        Ok(stored) => AgentListing {
            agent,
            label,
            state: if stored.supported {
                ImportAgentStateDto::Available
            } else {
                ImportAgentStateDto::Unsupported
            },
            history: stored.history,
            truncated: stored.truncated,
            sessions: stored.sessions,
            error: None,
        },
        Err(error) => AgentListing {
            agent,
            label,
            state: ImportAgentStateDto::Failed,
            history: false,
            truncated: false,
            sessions: Vec::new(),
            error: Some(error.to_string()),
        },
    }
}

/// One agent's page, in `order`.
fn page(
    found: &AgentListing,
    in_ahab: &HashMap<String, Uuid>,
    sort: SortKey,
    order: Order,
    offset: u32,
    limit: usize,
    pending: bool,
) -> ImportableAgentDto {
    let mut sessions = found.sessions.clone();
    model::sort(&mut sessions, sort, order);
    let shown: Vec<&StoredSession> = sessions
        .iter()
        .filter(|session| !pending || !in_ahab.contains_key(&session.id))
        .collect();
    let count = |n: usize| u32::try_from(n).unwrap_or(u32::MAX);
    let importable = sessions
        .iter()
        .filter(|session| !in_ahab.contains_key(&session.id))
        .count();
    ImportableAgentDto {
        agent: found.agent.clone(),
        label: found.label.clone(),
        state: found.state,
        history: found.history,
        total: count(shown.len()),
        importable: count(importable),
        truncated: found.truncated,
        offset,
        sessions: shown
            .into_iter()
            .skip(offset as usize)
            .take(limit)
            .map(|session| ImportableSessionDto {
                session_id: in_ahab.get(&session.id).copied(),
                created_at: at(session.created_at),
                updated_at: at(session.updated_at),
                name: model::shown_title(session),
                title: session.title.clone(),
                preview: session.preview.clone(),
                model: session.model.clone(),
                active: session.active,
                id: session.id.clone(),
            })
            .collect(),
        error: found.error.clone(),
    }
}

/// A page of a stored session's history as chat events, from its machine.
async fn read_turns(
    presence: &Presence,
    agents: &AgentService,
    project: &Project,
    agent: &str,
    id: &str,
    cursor: Option<&str>,
) -> Result<StoredTurns, ServiceError> {
    if !presence.supports(project.machine_id, STORED_TURNS) {
        return Err(ServiceError::Conflict {
            code: "machine_outdated",
            message: "Update Ahab on this project's machine to import sessions.".to_owned(),
        });
    }
    let added = agents.launch_for(project.machine_id, agent).await?;
    let answer = presence
        .request(
            project.machine_id,
            STORED_TURNS,
            json!({
                "project": project.id, "agent": agent, "added": added, "nativeId": id, "cursor": cursor,
            }),
            HISTORY_TIMEOUT,
        )
        .await?;
    serde_json::from_value(answer).map_err(|error| {
        ServiceError::Internal(format!("unreadable {STORED_TURNS} answer: {error}"))
    })
}

/// A time in seconds since the Unix epoch.
fn at(seconds: i64) -> OffsetDateTime {
    OffsetDateTime::from_unix_timestamp(seconds).unwrap_or(OffsetDateTime::UNIX_EPOCH)
}

/// Imports a job's sessions one after another.
struct Worker {
    chats: Arc<dyn ChatRepository>,
    sessions: Arc<SessionService>,
    agents: Arc<AgentService>,
    presence: Arc<Presence>,
    clock: Arc<dyn Clock>,
    jobs: Arc<Mutex<HashMap<Uuid, Job>>>,
}

impl Worker {
    async fn run(self, id: Uuid, project: Project, chosen: Vec<(String, bool, StoredSession)>) {
        for (agent, history, stored) in chosen {
            let result = self.import_one(&project, &agent, history, &stored).await;
            let mut jobs = lock(&self.jobs);
            let Some(job) = jobs.get_mut(&id) else {
                return;
            };
            match result {
                Ok(session_id) => {
                    job.status.imported += 1;
                    job.status.sessions.push(ImportedSessionDto {
                        agent,
                        id: stored.id,
                        session_id,
                    });
                }
                Err(error) => {
                    tracing::info!(project = %project.id, agent, session = stored.id, %error, "cannot import a session");
                    job.status.failed.push(ImportFailureDto {
                        agent,
                        id: stored.id,
                        message: error.to_string(),
                    });
                }
            }
        }
        if let Some(job) = lock(&self.jobs).get_mut(&id) {
            job.status.finished = true;
            job.finished_at = Some(self.clock.now());
        }
    }

    async fn import_one(
        &self,
        project: &Project,
        agent: &str,
        history: bool,
        stored: &StoredSession,
    ) -> Result<Uuid, ServiceError> {
        let created_at = at(stored.created_at);
        let updated_at = at(stored.updated_at);
        let mut events = Vec::new();
        if history {
            let mut cursor: Option<String> = None;
            loop {
                let page = read_turns(
                    &self.presence,
                    &self.agents,
                    project,
                    agent,
                    &stored.id,
                    cursor.as_deref(),
                )
                .await?;
                events.extend(
                    page.events
                        .into_iter()
                        .map(|event| (event.event, event.at.map_or(created_at, at))),
                );
                cursor = page.next_cursor;
                if cursor.is_none() {
                    break;
                }
            }
        }
        let chat = Chat {
            id: Uuid::now_v7(),
            session_id: Uuid::now_v7(),
            project_id: project.id,
            machine_id: project.machine_id,
            agent: agent.to_owned(),
            native_id: Some(stored.id.clone()),
            model: stored.model.clone(),
            effort: stored.effort.clone(),
            mode: chat_model::mode(agent, None, project.mode == ProjectMode::ReadOnly)?,
            title: model::shown_title(stored),
            state: ChatState::Closed,
            status: ChatStatus::Idle,
            unrestricted: agent == "pi",
            current_turn: None,
            open_requests: Vec::new(),
            close_reason: None,
            created_at,
            updated_at,
            closed_at: Some(updated_at),
            // When the agent last worked in it.
            active_at: Some(updated_at),
            side_work: false,
        };
        self.chats.save_import(&chat, &events).await?;
        self.sessions.announce(project.id, chat.session_id);
        Ok(chat.session_id)
    }
}
