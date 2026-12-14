use std::sync::Arc;

use crate::modules::clients::{ClientService, PairingService};
use crate::modules::machines::{
    AgentService, EnrollmentService, MachineService, MetricsService, Presence, UsageService,
};
use crate::modules::notifications::{NotificationService, PluginNotifications, PushService};
use crate::modules::platform::{CoreSettingService, FeatureService};
use crate::modules::plugins::{CommandService, PluginHostService, PluginService, SettingService};
use crate::modules::projects::{
    FileService, GitService, LayoutService, ProjectService, SearchService,
};
use crate::modules::reviews::ReviewService;
use crate::modules::sessions::{
    ArchiveService, AttachmentService, ChatService, ImportService, SessionService, TerminalService,
};
use crate::modules::tasks::ReferenceService;
use crate::modules::tasks::{CycleService, OrganizationService, TaskService};
use crate::modules::tools::{
    LanguageServerService, ProblemService, RepositoryActivityService, ToolService,
    ToolSettingService,
};

/// The services the routes use. Built once in [`super::start`].
#[derive(Clone)]
pub struct AppState {
    /// Notifications.
    pub notifications: Arc<NotificationService>,
    pub push: Arc<PushService>,
    pub plugin_notifications: Arc<PluginNotifications>,
    /// The names the server answers to.
    pub allowed_hosts: Arc<crate::server::hosts::AllowedHosts>,
    /// The other guards' settings: proxies, origins, connections.
    pub access: Arc<crate::server::access::Access>,
    pub clients: Arc<ClientService>,
    pub pairings: Arc<PairingService>,
    pub machines: Arc<MachineService>,
    pub presence: Arc<Presence>,
    pub enrollment: Arc<EnrollmentService>,
    pub agents: Arc<AgentService>,
    pub usage: Arc<UsageService>,
    pub metrics: Arc<MetricsService>,
    pub projects: Arc<ProjectService>,
    pub files: Arc<FileService>,
    pub search: Arc<SearchService>,
    pub git: Arc<GitService>,
    pub layouts: Arc<LayoutService>,
    /// Comparisons kept with their comments.
    pub reviews: Arc<ReviewService>,
    pub sessions: Arc<SessionService>,
    pub chats: Arc<ChatService>,
    /// Archiving sessions, by hand or after a while without activity.
    pub archiving: Arc<ArchiveService>,
    /// Tasks: each project's work, in cycles and the Backlog.
    pub tasks: Arc<TaskService>,
    pub task_cycles: Arc<CycleService>,
    pub task_references: Arc<ReferenceService>,
    pub task_attachments: Arc<crate::modules::tasks::TaskAttachmentService>,
    pub session_origin: Arc<dyn crate::modules::sessions::SessionStartOrigin>,
    pub task_links: Arc<crate::modules::tasks::TaskLinks>,
    pub task_organization: Arc<OrganizationService>,
    /// Updating Ahab on the server's computer from the web app.
    pub installs: Arc<crate::modules::platform::InstallService>,
    /// Updating Ahab everywhere: the server's computer and each machine.
    pub updates: Arc<crate::modules::machines::UpdateService>,
    /// Importing agents' stored sessions.
    pub imports: Arc<ImportService>,
    pub terminals: Arc<TerminalService>,
    pub attachments: Arc<AttachmentService>,
    pub plugins: Arc<PluginService>,
    pub plugin_host: Arc<PluginHostService>,
    pub commands: Arc<CommandService>,
    pub settings: Arc<SettingService>,
    pub features: Arc<FeatureService>,
    /// Ahab's own settings (the editor's); plugins' are `settings`.
    pub core_settings: Arc<CoreSettingService>,
    /// Language tooling: settings, the registry, language
    /// servers and Problems.
    pub tool_settings: Arc<ToolSettingService>,
    pub tools: Arc<ToolService>,
    pub language_servers: Arc<LanguageServerService>,
    pub problems: Arc<ProblemService>,
    /// Active and pinned repositories per project.
    pub repository_activity: Arc<RepositoryActivityService>,
}
