import { type IDockviewHeaderActionsProps, type IDockviewPanelProps } from "dockview-react";
import { Bot, Import, Plus, SquareTerminal } from "lucide-react";
import {
	createContext,
	forwardRef,
	type ReactNode,
	useContext,
	useEffect,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
} from "react";
import { createPortal } from "react-dom";

import { WindowTab } from "@/app/shell/window-tabs";
import { AgentsHome } from "@/modules/machines";
import { useFeatureFlags } from "@/modules/platform";
import { PluginWindow, useContributions } from "@/modules/plugins";
import {
	type Comparison,
	comparisonKey,
	keepOpen,
	type ClientClass,
	type OpenTab,
	type Panels,
	readOnlyProjects,
	StartSurface,
	type Tab,
	Tiles,
	type TilesHandle,
	useProjectLayout,
	useProjects,
} from "@/modules/projects";
import { CompareView } from "@/modules/reviews";
import {
	ImportPreview,
	NewSession,
	type PreviewedSession,
	SessionView,
	touchChatTarget,
	useSession,
} from "@/modules/sessions";
import { lastTasksWidth, SessionTaskChips, TasksWindow } from "@/modules/tasks";
import type { Session, SessionFolder, Project } from "@/shared/api/generated/ahab.schemas";
import { i18n, useTranslation } from "@/shared/i18n";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuSeparator,
	DropdownMenuTrigger,
} from "@/shared/ui/dropdown-menu";

/** What windows and empty tiles need; Dockview renders them in its own tree. */
export interface WorkbenchContext {
	linkedTaskNumber?: string;
	onDismissTaskLink?: () => void;
	/** Put the task open in the Tasks panel in the address (`push` adds a history entry). */
	onShowTask?: (number: number, push: boolean) => void;
	project?: Project;
	onBrowse: () => void;
	onCommand: () => void;
	/** A session started in window `from` (or in the empty tiles): show it there. */
	onSessionStarted: (session: Session, from?: string) => void;
	/** Open another New session window. */
	onNewSession: () => void;
	/** Show the agents' own sessions to import, in the Sessions panel. */
	onImportSessions?: () => void;
	/** Show an Ahab session in window `from`'s place (an import preview's). */
	onOpenSessionIn?: (shown: { id: string; title: string }, from: string) => void;
	/** Start a terminal in the project, in a window of its own. */
	/** None while the Terminal feature is off. */
	onNewTerminal?: () => void;
	/** Open a file of the project, at a line. */
	onOpenFileDiff?: (path: string) => Promise<void>;
	/** Open a file of a checkout, `path` relative to its repository (a comparison's). */
	onOpenCheckoutFile?: (repository: string | undefined, path: string) => void;
	/** Open one file's diff of a commit in `repository` (a comparison's commits). */
	onOpenCommitDiff?: (
		repository: string | undefined,
		change: { path: string; oldPath?: string | null },
		commit: string,
	) => void;
	onOpenFile: (path: string, line?: number) => void;
	/** Open a comparison's window: a review (a task's). */
	/** A branch's page in the Git panel (a task's branch); `repository`: its checkout. */
	onOpenBranch?: (repository: string, branch: string) => void;
	/** Open a task's details in a window of its own, beside the others. */
	onOpenTaskWindow?: (projectId: string, task: TaskWindowShown) => void;
	/** One window at a time: a session's tabs show one at a time too. */
	phone?: boolean;
	/** Whether terminals may be started (the Terminal feature is on). */
	terminals?: boolean;
}

export const Workbench = createContext<WorkbenchContext>({
	onBrowse: () => {},
	onCommand: () => {},
	onSessionStarted: () => {},
	onNewSession: () => {},
	onNewTerminal: undefined,
	onOpenFile: () => {},
});

/** A session's window. */
export function sessionTab(session: Pick<Session, "id" | "title">): Tab {
	return {
		id: `session:${session.id}`,
		component: "session",
		title: session.title,
		params: { sessionId: session.id },
	};
}

/**
 * A window for starting a session, perhaps in a folder, perhaps with context
 * already in its composer (`draftKey`); it becomes the session's
 * window.
 */
export function newSessionTab(folder?: SessionFolder, draftKey?: string): Tab {
	return {
		id: `new-session:${Date.now()}`,
		component: "new-session",
		title: i18n.t("windows.newSession", { ns: "shell" }),
		params: {
			...(folder ? { folderId: folder.id, folderName: folder.name } : {}),
			...(draftKey ? { draftKey } : {}),
		},
		keep: Boolean(draftKey),
	};
}

/**
 * A session's window: its chats and terminals as tabs. Brought
 * forward, a session with a chat becomes where context goes (the
 * context target).
 */
function SessionPanel({ api, containerApi, params }: IDockviewPanelProps<{ sessionId: string }>) {
	const session = useSession(params.sessionId);
	const { project, phone, terminals, onOpenFile, onOpenFileDiff } = useContext(Workbench);
	const chatIn =
		session.data && session.data.chats.length > 0 && !session.data.archivedAt
			? session.data.projectId
			: undefined;
	useEffect(() => {
		if (!chatIn) return;
		if (api.isActive) touchChatTarget(chatIn, params.sessionId);
		const watching = api.onDidActiveChange((event) => {
			if (event.isActive) touchChatTarget(chatIn, params.sessionId);
		});
		return () => watching.dispose();
	}, [api, chatIn, params.sessionId]);
	return (
		<SessionView
			sessionId={params.sessionId}
			project={project}
			phone={phone}
			terminals={terminals}
			onOpenFile={onOpenFile}
			onOpenFileDiff={onOpenFileDiff}
			onGone={() => api.close()}
			onActivity={() => {
				const panel = containerApi.getPanel(api.id);
				if (panel) keepOpen(panel);
			}}
		/>
	);
}

/** A New session window: the composer, in the current project. */
function NewSessionPanel({
	api,
	params,
}: IDockviewPanelProps<{ folderId?: string; folderName?: string; draftKey?: string }>) {
	const { project, onSessionStarted, onOpenFile } = useContext(Workbench);
	if (!project) return null;
	return (
		<div className="flex h-full items-start justify-center overflow-auto p-4 pt-[10vh] md:p-8 md:pt-[15vh]">
			<NewSession
				project={project}
				folder={
					params.folderId ? { id: params.folderId, name: params.folderName ?? "" } : undefined
				}
				draftKey={params.draftKey ?? `new:${api.id}`}
				onOpenFile={onOpenFile}
				onStarted={(started) => onSessionStarted(started, api.id)}
			/>
		</div>
	);
}

/**
 * A look at one of an agent's stored sessions before importing it: a
 * preview window, replaced by the next one looked at.
 */
export function importPreviewTab(session: PreviewedSession): Tab {
	return {
		id: `import-preview:${session.agent}:${session.id}`,
		component: "import-preview",
		title: session.name,
		params: {
			session: {
				agent: session.agent,
				id: session.id,
				name: session.name,
				model: session.model ?? null,
				createdAt: session.createdAt,
				updatedAt: session.updatedAt,
				active: Boolean(session.active),
				sessionId: session.sessionId ?? null,
			} satisfies PreviewedSession,
		},
	};
}

/** Two sides of a repository compared, as a review: one window per comparison. */
export function compareTab(projectId: string, comparison: Comparison): Tab {
	const title = comparison.head
		? `${comparison.base} ← ${comparison.head}`
		: `${comparison.base} ← ${comparison.name}`;
	return {
		id: comparisonKey(projectId, comparison),
		component: "git-compare",
		title,
		params: { comparison },
	};
}

/** A project's Tasks window: one per project, brought forward when open. */
export function tasksTab(projectId: string): Tab {
	return {
		id: `tasks:${projectId}`,
		component: "tasks",
		title: i18n.t("windows.tasks", { ns: "shell" }),
		params: { projectId },
		keep: true,
	};
}

/** What a task's window shows of it in its title. */
export interface TaskWindowShown {
	id: string;
	number: number;
	title: string;
}

/** A task's details in a window of its own: one per task, brought forward when open. */
export function taskTab(projectId: string, task: TaskWindowShown): Tab {
	return {
		id: `task:${task.id}`,
		component: "task",
		title: taskWindowTitle(task),
		params: { projectId, taskId: task.id },
	};
}

function taskWindowTitle(task: Pick<TaskWindowShown, "number" | "title">) {
	return `#${task.number} ${task.title}`;
}

/**
 * The project's Tasks, drawn ahead of time: into an element of its own while
 * the browser is idle, hidden, then moved into its window once that opens,
 * already drawn. A long list takes a moment to draw; this way, not on opening.
 */
interface TasksAhead {
	projectId: string;
	element: HTMLDivElement;
	/** Its window shows it (or no longer does). */
	show: (shown: boolean) => void;
}

const TasksAheadContext = createContext<TasksAhead | null>(null);

export function TasksDrawnAhead({
	projectId,
	children,
}: {
	/** The project whose Tasks to draw; none: nothing drawn ahead. */
	projectId?: string;
	children: ReactNode;
}) {
	const [element] = useState(() => document.createElement("div"));
	const [shown, setShown] = useState(false);
	const [idle, setIdle] = useState(false);
	useEffect(() => {
		if (!projectId) return;
		// Once what the page needs first is drawn.
		const id = window.requestIdleCallback
			? window.requestIdleCallback(() => setIdle(true), { timeout: 3000 })
			: window.setTimeout(() => setIdle(true), 1000);
		return () =>
			window.cancelIdleCallback ? window.cancelIdleCallback(id) : window.clearTimeout(id);
	}, [projectId]);
	// Out of sight, they are laid out as they will show, off the screen, so
	// that rows are measured before, not as the window opens.
	useLayoutEffect(() => {
		if (shown) {
			element.setAttribute("class", "flex h-full min-h-0 flex-col");
			element.removeAttribute("style");
			element.removeAttribute("inert");
			return;
		}
		const width = lastTasksWidth() ?? Math.round(window.innerWidth * 0.6);
		element.setAttribute("class", "flex min-h-0 flex-col");
		element.setAttribute(
			"style",
			`position:fixed;top:0;left:-200vw;width:${width}px;height:100vh;visibility:hidden;contain:strict`,
		);
		element.setAttribute("inert", "");
		document.body.append(element);
		// Moved into its window by then, it stays there.
		return () => {
			if (element.parentElement === document.body) element.remove();
		};
	}, [shown, element]);
	const ahead = useMemo(
		() => (projectId ? { projectId, element, show: setShown } : null),
		[projectId, element],
	);
	return (
		<TasksAheadContext.Provider value={ahead}>
			{children}
			{projectId && (idle || shown)
				? createPortal(<TasksView projectId={projectId} />, element)
				: null}
		</TasksAheadContext.Provider>
	);
}

/** The Tasks window of the project it was opened in: the one drawn ahead, when it is that project's. */
function TasksPanel({ params }: IDockviewPanelProps<{ projectId: string }>) {
	const ahead = useContext(TasksAheadContext);
	if (ahead?.projectId === params.projectId) return <TasksMovedIn ahead={ahead} />;
	return <TasksView projectId={params.projectId} />;
}

/** Where the Tasks drawn ahead go while their window shows. */
function TasksMovedIn({ ahead }: { ahead: TasksAhead }) {
	const place = useRef<HTMLDivElement>(null);
	useLayoutEffect(() => {
		place.current?.append(ahead.element);
		ahead.show(true);
		return () => ahead.show(false);
	}, [ahead]);
	return <div ref={place} className="flex h-full min-h-0 flex-col" />;
}

/**
 * A project's Tasks, following the task in the address when it is the
 * address's project: a window's, or a phone's Tasks tab.
 */
export function TasksView({ projectId: wanted }: { projectId?: string }) {
	const {
		project,
		linkedTaskNumber,
		onDismissTaskLink,
		onShowTask,
		onOpenBranch,
		onOpenTaskWindow,
	} = useContext(Workbench);
	// Not before the features say Tasks is on: off, its requests are refused.
	const tasksReady = useFeatureFlags()("tasks", false);
	const projectId = wanted ?? project?.id;
	if (!projectId || !tasksReady) return null;
	const routed = projectId === project?.id;
	return (
		<TasksWindow
			projectId={projectId}
			linkedNumber={routed ? linkedTaskNumber : undefined}
			onDismissLink={onDismissTaskLink}
			onShowTask={routed ? onShowTask : undefined}
			onOpenBranch={routed ? onOpenBranch : undefined}
			onOpenWindow={onOpenTaskWindow ? (task) => onOpenTaskWindow(projectId, task) : undefined}
		/>
	);
}

/** A task's window: its details alone, as in the Tasks panel. */
function TaskPanel({ api, params }: IDockviewPanelProps<{ projectId: string; taskId: string }>) {
	const { project, onOpenBranch, onOpenTaskWindow } = useContext(Workbench);
	const tasksReady = useFeatureFlags()("tasks", false);
	if (!tasksReady || !params.projectId || !params.taskId) return null;
	const { projectId } = params;
	return (
		<TasksWindow
			projectId={projectId}
			only={params.taskId}
			onClose={() => api.close()}
			onTitle={(task) => api.setTitle(taskWindowTitle(task))}
			onOpenBranch={projectId === project?.id ? onOpenBranch : undefined}
			onOpenWindow={onOpenTaskWindow ? (task) => onOpenTaskWindow(projectId, task) : undefined}
		/>
	);
}

/** A comparison's window. */
function ComparePanel({ params }: IDockviewPanelProps<{ comparison: Comparison }>) {
	const { project, onOpenCheckoutFile, onOpenCommitDiff } = useContext(Workbench);
	if (!project || !params.comparison) return null;
	const { repository } = params.comparison;
	// Only a checkout inside the project's folder has files it can open.
	const inside = !repository?.startsWith("../");
	return (
		<CompareView
			projectId={project.id}
			comparison={params.comparison}
			onOpenFile={
				inside && onOpenCheckoutFile ? (path) => onOpenCheckoutFile(repository, path) : undefined
			}
			onOpenDiff={
				onOpenCommitDiff
					? (change, _group, commit) =>
							commit ? onOpenCommitDiff(repository, change, commit) : undefined
					: undefined
			}
		/>
	);
}

/** An import preview's window. */
function ImportPreviewPanel({ api, params }: IDockviewPanelProps<{ session: PreviewedSession }>) {
	const { project, onOpenFile, onOpenSessionIn } = useContext(Workbench);
	if (!project || !params.session) return null;
	return (
		<ImportPreview
			project={project.id}
			session={params.session}
			onOpenFile={onOpenFile}
			onOpenSession={(shown) => onOpenSessionIn?.(shown, api.id)}
		/>
	);
}

/** A plugin's window: its component, from the plugin's web entry. */
function PluginPanel({
	api,
	params,
}: IDockviewPanelProps<{ plugin: string; kind: string; params?: unknown }>) {
	return (
		<PluginWindow
			plugin={params.plugin}
			kind={params.kind}
			params={params.params}
			onClose={() => api.close()}
		/>
	);
}

const panels: Panels = {
	session: SessionPanel as Panels[string],
	"new-session": NewSessionPanel as Panels[string],
	"import-preview": ImportPreviewPanel as Panels[string],
	"git-compare": ComparePanel as Panels[string],
	tasks: TasksPanel as Panels[string],
	task: TaskPanel as Panels[string],
	plugin: PluginPanel as Panels[string],
};

/**
 * Kinds of window that are gone from the tiles: Problems lives in the
 * bottom panel now, and importing sessions in the Sessions panel. Saved
 * layouts holding them load without them.
 */
const RETIRED = ["problems", "import-sessions"] as const;

/**
 * No windows open: the project's home. Start a session right here, and see
 * the machine's coding agents: their versions, and newer ones to install.
 */
function EmptyProject() {
	const { project, onBrowse, onCommand, onSessionStarted } = useContext(Workbench);
	if (!project) return <StartSurface onBrowse={onBrowse} onCommand={onCommand} />;
	return (
		<div className="flex h-full justify-center overflow-auto p-4 pt-[10vh] md:p-8 md:pt-[12vh]">
			<div className="flex w-full max-w-2xl flex-col gap-10">
				<NewSession project={project} onStarted={(started) => onSessionStarted(started)} />
				<AgentsHome machineId={project.machineId} />
			</div>
		</div>
	);
}

/**
 * The end of each tab bar: the tasks of the session in front (while Tasks
 * is on), then + for a new agent session or terminal.
 */
function GroupActions({ activePanel }: IDockviewHeaderActionsProps) {
	const sessionId =
		activePanel?.api.component === "session" ? activePanel.params?.sessionId : undefined;
	return (
		<div className="flex h-full items-center">
			{typeof sessionId === "string" ? <FrontSessionTasks sessionId={sessionId} /> : null}
			<AddWindow />
		</div>
	);
}

/** A session's linked tasks, beside its tab: chips and the Tasks button. */
export function FrontSessionTasks({
	sessionId,
	chips = true,
	triggerClassName,
}: {
	sessionId: string;
	chips?: boolean;
	triggerClassName?: string;
}) {
	const session = useSession(sessionId);
	const tasksOn = useFeatureFlags()("tasks", false);
	const { onShowTask } = useContext(Workbench);
	if (!session.data || !tasksOn) return null;
	return (
		<SessionTaskChips
			projectId={session.data.projectId}
			sessionId={sessionId}
			chips={chips}
			triggerClassName={triggerClassName}
			onOpen={onShowTask ? (task) => onShowTask(task.number, true) : undefined}
		/>
	);
}

/** The + at the end of each tab bar: a new agent session or terminal. */
function AddWindow() {
	const { onNewSession, onNewTerminal, onImportSessions } = useContext(Workbench);
	const { newWindow } = useContributions();
	const { t } = useTranslation("shell");
	return (
		<DropdownMenu>
			<DropdownMenuTrigger
				aria-label={t("windows.add.label")}
				title={t("windows.add.title")}
				className="text-muted-foreground hover:text-foreground hover:bg-accent focus-visible:ring-ring mx-1 my-auto grid size-7 place-items-center rounded-md outline-none focus-visible:ring-2"
			>
				<Plus className="size-4" />
			</DropdownMenuTrigger>
			<DropdownMenuContent align="end">
				<DropdownMenuItem onSelect={onNewSession}>
					<Bot />
					{t("windows.add.agent")}
				</DropdownMenuItem>
				{onNewTerminal ? (
					<DropdownMenuItem onSelect={onNewTerminal}>
						<SquareTerminal />
						{t("windows.add.terminal")}
					</DropdownMenuItem>
				) : null}
				{onImportSessions ? (
					<DropdownMenuItem onSelect={onImportSessions}>
						<Import />
						{t("windows.add.import")}
					</DropdownMenuItem>
				) : null}
				{newWindow.length ? <DropdownMenuSeparator /> : null}
				{newWindow.map((item) => (
					<DropdownMenuItem key={item.key} onSelect={item.run}>
						{item.icon}
						{item.title}
					</DropdownMenuItem>
				))}
			</DropdownMenuContent>
		</DropdownMenu>
	);
}

/**
 * A project's windows: sessions, files and new sessions, tiled and
 * tabbed as last arranged (kept per kind of screen).
 */
export const ProjectTiles = forwardRef<
	TilesHandle,
	{
		project: Project;
		kind: ClientClass;
		onActive: (id: string | undefined, params: Record<string, unknown> | undefined) => void;
		onTabs?: (tabs: OpenTab[]) => void;
		/** Phones list the windows in a sheet instead. */
		hideTabs?: boolean;
		/** A window to open once ready, then `onOpened`. */
		openOnReady?: Tab;
		onOpened?: () => void;
		/** A saved layout held a Problems window: show the panel instead. */
		onProblemsRetired?: () => void;
	}
>(function ProjectTiles(
	{ project, kind, onActive, onTabs, hideTabs, openOnReady, onOpened, onProblemsRetired },
	ref,
) {
	const store = useProjectLayout(project.id, kind);
	// File tabs may hold other projects' files: each is as its own project allows.
	const projects = useProjects().data?.items;
	const readOnly = useMemo(() => readOnlyProjects(project, projects), [project, projects]);
	return (
		<Tiles
			key={store.key}
			ref={ref}
			store={store}
			currentProject={project.id}
			empty={EmptyProject}
			panels={panels}
			headerActions={GroupActions}
			tabComponent={WindowTab}
			onActive={onActive}
			onTabs={onTabs}
			hideTabs={hideTabs}
			openOnReady={openOnReady}
			onOpened={onOpened}
			readOnlyProjects={readOnly}
			retired={RETIRED}
			onRetired={(kinds) => {
				if (kinds.includes("problems")) onProblemsRetired?.();
			}}
		/>
	);
});
