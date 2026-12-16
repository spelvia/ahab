import { cn } from "cn";
import {
	AppWindow,
	ChevronRight,
	GitCommitHorizontal,
	GitCompareArrows,
	Link2,
	MessagesSquare,
	Play,
	PanelBottom,
	PanelLeft,
	PanelRight,
	Plus,
	SquareTerminal,
	Unlink,
	X,
} from "lucide-react";
import {
	createContext,
	useContext,
	useEffect,
	useId,
	useMemo,
	useRef,
	useState,
	type ReactNode,
} from "react";

import { AgentIcon } from "@/modules/machines";
import { SettingsFields, useSettings } from "@/modules/platform";
import { useProject } from "@/modules/projects";
import {
	draftStore,
	SessionView,
	StartForm,
	TitleField,
	lastActive,
	markSessionsSeen,
	seenBefore,
	sessionState,
	useCreateSession,
	useSessions,
	useSessionsSeen,
} from "@/modules/sessions";
import {
	useLinkAction,
	useTaskSessionLinks,
	useSessionLinkUpdates,
} from "@/modules/tasks/session/api";
import {
	type AgentRollup,
	type AgentState,
	type TaskAgent,
	agentState,
	agentsTogether,
	treeAgents,
	type TreeAgent,
	rollUpAgents,
} from "@/modules/tasks/session/model";
import {
	descendantsOf,
	getTask,
	StatusIcon,
	subtaskOutline,
	useTasks,
	useTaskActions,
	useTaskOpener,
} from "@/modules/tasks/task";
import type { Session, Task } from "@/shared/api/generated/ahab.schemas";
import { useChatContext } from "@/shared/chat-context/context";
import { type TaskPurpose, taskReference } from "@/shared/chat-context/model";
import { ago, agoInWords } from "@/shared/format";
import { i18n, useTranslation } from "@/shared/i18n";
import type { TaskGitTab } from "@/shared/preferences/store";
import { Button } from "@/shared/ui/button";
import {
	ContextMenu,
	ContextMenuContent,
	ContextMenuItem,
	ContextMenuTrigger,
} from "@/shared/ui/context-menu";
import {
	Dialog,
	DialogContent,
	DialogBody,
	DialogHeader,
	DialogTitle,
	DialogTrigger,
} from "@/shared/ui/dialog";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuTrigger,
} from "@/shared/ui/dropdown-menu";
import { IconButton } from "@/shared/ui/icon-button";
import { toast } from "@/shared/ui/toast";

const EMPTY_SESSIONS: Session[] = [];
const EMPTY_TASKS: Task[] = [];
const TASK_AGENTS = new Set(["claude-code", "codex"]);

/**
 * Whether `agent` gets Ahab's task tools: Claude Code, Codex, and added (ACP)
 * agents, which are started with the `ahab` CLI and Ahab's instructions. The
 * others only read the task in their first message.
 */
export function hasTaskTools(agent: string): boolean {
	return TASK_AGENTS.has(agent) || /^(?:acp|custom):/.test(agent);
}

/** What the Tasks window knows of its agents: each task's, rolled up from below. */
export interface TaskAgentIndex {
	/** The sessions linked to each task itself. */
	byTask: Map<string, Session[]>;
	/** The project's sessions. */
	sessions: Session[];
	/** Each task's agents with those of every task under it: work, not refining. */
	rollups: Map<string, AgentRollup>;
	/** The sessions refining each task itself (its chat dock's), latest first. */
	refining: Map<string, TaskAgent[]>;
	/** Task numbers by ID ("on #31"). */
	numbers: Map<string, number>;
	error: Error | null;
}

const SessionIndex = createContext<TaskAgentIndex | null>(null);

/** A session's state for Tasks, as this browser has seen it. */
function stateIn(session: Session, seen: ReturnType<typeof useSessionsSeen>): AgentState {
	return agentState(session, {
		waiting: sessionState(session).waiting,
		seen: seenBefore(session, seen),
	});
}

/** The project's agents, by task: for the Tasks window, which hands them on. */
export function useTaskAgents(projectId: string, tasks: readonly Task[] = EMPTY_TASKS) {
	useSessionLinkUpdates(projectId);
	const links = useTaskSessionLinks(projectId);
	const query = useSessions(projectId);
	const seen = useSessionsSeen();
	const sessions = query.data?.items ?? EMPTY_SESSIONS;
	const error = links.error ?? query.error;
	return useMemo<TaskAgentIndex>(() => {
		const byId = new Map(sessions.map((session) => [session.id, session]));
		const byTask = new Map<string, Session[]>();
		const refining = new Map<string, TaskAgent[]>();
		// Refining a task is not work on it: only work counts on cards, cycles and Agents.
		const work = (links.data ?? []).filter((link) => link.purpose !== "refine");
		for (const link of links.data ?? []) {
			if (link.purpose !== "refine") continue;
			const session = byId.get(link.sessionId);
			if (!session) continue;
			const list = refining.get(link.taskId) ?? [];
			list.push({ session, taskId: link.taskId, state: stateIn(session, seen) });
			refining.set(link.taskId, list);
		}
		for (const list of refining.values())
			list.sort((a, b) => lastActive(b.session).localeCompare(lastActive(a.session)));
		for (const link of work) {
			const session = byId.get(link.sessionId);
			if (!session) continue;
			const group = byTask.get(link.taskId);
			if (group) group.push(session);
			else byTask.set(link.taskId, [session]);
		}
		const rollups = rollUpAgents(tasks, work, sessions, (session) => stateIn(session, seen));
		const numbers = new Map(tasks.map((task) => [task.id, task.number]));
		return { sessions, byTask, rollups, refining, numbers, error };
	}, [sessions, links.data, error, tasks, seen]);
}

export function TaskSessionProvider({
	index,
	children,
}: {
	index: TaskAgentIndex;
	children: ReactNode;
}) {
	return <SessionIndex.Provider value={index}>{children}</SessionIndex.Provider>;
}

/** The task panel's chat dock, where the task is refined with an agent. */
export const TaskDockContext = createContext<{
	/** Show one of the task's refining sessions; none: a new one. */
	show: (sessionId?: string) => void;
	/** Whether the chat shows; `toggle` opens it on its session, or closes it. */
	open: boolean;
	toggle: () => void;
	/** One of the agents refining the task waits for an answer. */
	needsYou: boolean;
} | null>(null);

/**
 * A session inside a task (an agent tab, the dock) as its own window shows
 * it. Provided by the app, which composes the session window too; without
 * it, the session's view alone and its tab bare.
 */
export interface TaskSessionParts {
	/** Its chats and terminals, whichever of them shows. */
	pane: (session: {
		sessionId: string;
		taskId?: string;
		compact?: boolean;
		/** Shown in front: where context goes, as a window in front is. */
		active?: boolean;
	}) => ReactNode;
	/**
	 * Its tab, `children`, with the ⌄ its window's tab has: which of its chats
	 * and terminals shows, another started, one closed or shown beside;
	 * `onActivate` brings the tab to the front.
	 */
	tab: (tab: { sessionId: string; children: ReactNode; onActivate?: () => void }) => ReactNode;
	/**
	 * What its window's tab bar ends with while it is in front: its linked
	 * tasks (but `taskId`, the task it is in) and its ⋯ menu.
	 */
	actions: (actions: {
		sessionId: string;
		taskId?: string;
		onRename: () => void;
		/** Archived or deleted: its tab goes. */
		onGone?: () => void;
	}) => ReactNode;
}

export const TaskSessionPane = createContext<TaskSessionParts | null>(null);

/** The task panel's work tabs: an agent working on the task, in full, beside its Overview. */
export const TaskWorkContext = createContext<{
	/** Show a session working on the task (or one under it) in a tab. */
	open: (sessionId: string) => void;
	/** A new tab to start an agent on the task, its brief ready to send. */
	start: () => void;
	/** Show a commit's diff or a review in a tab. */
	openGit: (tab: TaskGitTab) => void;
} | null>(null);

/** What an agent is told of a task as its session starts: `intro`, then the task. */
function taskContext(intro: string, task: Task, all: readonly Task[]): string {
	return [intro, task.title, task.description, subtaskOutline(task, all).join("\n")]
		.filter(Boolean)
		.join("\n\n");
}

/** What an agent given a task for `purpose` is told to do first. */
function purposeIntro(purpose: TaskPurpose, task: Task): string {
	const number = task.number;
	switch (purpose) {
		case "work":
			return i18n.t("tasks:sessions.workPrompt", { number });
		case "refine":
			return i18n.t("tasks:sessions.refinePrompt", { number });
		case "plan":
			return i18n.t("tasks:sessions.planTaskPrompt", { number });
	}
}

/**
 * The task as a chip in the composer under `draftKey`, as a file or an image
 * would be: the agent reads what to do and the task as written, the person
 * only adds what else to say. Put there as the composer shows (replacing
 * another task's), and kept up to date with the task while it stays there.
 */
export function useTaskChip(
	draftKey: string,
	task: Task | undefined,
	purpose: TaskPurpose,
	all: readonly Task[],
) {
	const text = task ? taskContext(purposeIntro(purpose, task), task, all) : undefined;
	const seeded = useRef<string | undefined>(undefined);
	const id = task?.id;
	const number = task?.number;
	const title = task?.title;
	useEffect(() => {
		if (!id || number === undefined || title === undefined || text === undefined) return;
		const held = draftStore.get(draftKey).filter((item) => item.kind === "task");
		const current = held.find(
			(item) =>
				item.taskId === id &&
				item.taskPurpose === purpose &&
				item.text === text &&
				item.label === title,
		);
		const first = seeded.current !== draftKey;
		seeded.current = draftKey;
		// Taken out since it was put there: left out.
		if (!first && held.length === 0) return;
		if (current && held.length === 1) return;
		draftStore.remove(
			draftKey,
			held.map((item) => item.id),
		);
		draftStore.add(draftKey, [taskReference({ id, number, title }, purpose, text)]);
	}, [draftKey, id, number, title, purpose, text]);
}

export function useSessionIndex() {
	const index = useContext(SessionIndex);
	if (!index) throw new Error("Missing Tasks session index");
	return index;
}

/** How a state looks: its dot and its word. */
export function agentLook(agent: TaskAgent): { dot: string; label: string } {
	if (agent.state === "finished")
		return { dot: "bg-heading", label: i18n.t("tasks:agents.finished") };
	const { dot, label } = sessionState(agent.session);
	return { dot, label };
}

/** A task's agents, its sub-tasks' included, the most urgent first, with a line on each. */
function useRollup(taskId: string) {
	const { t } = useTranslation("tasks");
	const { rollups, numbers } = useSessionIndex();
	const rollup = rollups.get(taskId);
	const agents = rollup?.agents ?? [];
	const summary = agents
		.map((agent) => {
			const line = t("sessions.stateOf", {
				name: agent.session.title,
				state: agentLook(agent).label,
			});
			const number = agent.taskId === taskId ? undefined : numbers.get(agent.taskId);
			return number === undefined ? line : `${line} ${t("agents.on", { number })}`;
		})
		.join("\n");
	return { lead: agents[0], agents, state: rollup?.state, summary };
}

/**
 * A task's agents as one state, its sub-tasks' included, as the sessions
 * list shows it (a dot and a word): the most urgent. `active` shows only
 * finished and working (a card says "Needs you" on its first line instead,
 * and idle says nothing).
 */
export function TaskSessionStates({
	taskId,
	only = "any",
	compact = false,
}: {
	taskId: string;
	only?: "any" | "active";
	/** The dot alone (narrow windows); the state stays its name and tooltip. */
	compact?: boolean;
}) {
	const { t } = useTranslation("tasks");
	const { lead, agents, summary } = useRollup(taskId);
	if (!lead) return null;
	if (only === "active" && (lead.state === "needsYou" || lead.state === "idle")) return null;
	const look = agentLook(lead);
	return (
		<span
			role={compact ? "img" : undefined}
			title={summary}
			aria-label={summary}
			data-agent-state={lead.state}
			className="text-muted-foreground flex max-w-28 min-w-0 shrink items-center gap-1 text-xs"
		>
			<i aria-hidden className={`size-2 shrink-0 rounded-full ${look.dot}`} />
			{compact ? null : (
				<>
					<span
						className={
							lead.state === "needsYou"
								? "text-warning truncate font-medium"
								: lead.state === "finished"
									? "text-heading truncate font-medium"
									: "truncate"
						}
					>
						{look.label}
					</span>
					{agents.length > 1 && <span>{t("sessions.more", { count: agents.length - 1 })}</span>}
				</>
			)}
		</span>
	);
}

/** "Needs you" with the amber dot, while an agent of the task or under it waits; else nothing. */
export function TaskSessionNeedsYou({ taskId }: { taskId: string }) {
	const { lead, summary } = useRollup(taskId);
	if (lead?.state !== "needsYou") return null;
	const look = agentLook(lead);
	return (
		<span
			title={summary}
			aria-label={summary}
			className="text-warning flex min-w-0 items-center gap-1 text-xs font-medium"
		>
			<i aria-hidden className={`size-2 shrink-0 rounded-full ${look.dot}`} />
			<span className="truncate">{look.label}</span>
		</span>
	);
}

/** Tasks' agents together, as a cycle's header shows them: the most urgent state's dot and count. */
export function AgentsTogether({ taskIds }: { taskIds: readonly string[] }) {
	const { t } = useTranslation("tasks");
	const { rollups } = useSessionIndex();
	const together = agentsTogether(taskIds, rollups);
	if (!together || together.state === "idle") return null;
	const label = t(`agents.count.${together.state}`, { count: together.count });
	return (
		<span
			role="img"
			aria-label={label}
			title={label}
			data-agent-state={together.state}
			className={`flex items-center gap-1 text-xs tabular-nums ${together.state === "needsYou" ? "text-warning font-medium" : "text-muted-foreground"}`}
		>
			<i aria-hidden className={`size-2 shrink-0 rounded-full ${STATE_DOTS[together.state]}`} />
			{together.count}
		</span>
	);
}

/** Each state's dot, where no one session speaks for it. */
const STATE_DOTS: Record<AgentState, string> = {
	needsYou: "bg-warning",
	finished: "bg-heading",
	working: "bg-success animate-pulse",
	idle: "border border-success",
};

/** How many of the project's agents need you, linked to any task. */
export function agentsNeedingYou(index: TaskAgentIndex): number {
	const together = agentsTogether(index.rollups.keys(), index.rollups);
	return together?.state === "needsYou" ? together.count : 0;
}

function AgentPanel({
	projectId,
	task,
	mode,
	sessionId,
	onStarted,
	className = "h-[50dvh] min-h-48",
	compact = false,
}: {
	projectId: string;
	task?: Task;
	mode: "plan" | "refine" | "start" | "open";
	sessionId?: string;
	/** Started: instead of showing the session here. */
	onStarted?: (sessionId: string) => void;
	/** The session's room, once it shows here. */
	className?: string;
	/** Its chat sized by the panel, with the least around it. */
	compact?: boolean;
}) {
	const { t } = useTranslation("tasks");
	const [active, setActive] = useState(sessionId);
	const pane = useContext(TaskSessionPane);
	const project = useProject(projectId);
	const create = useCreateSession();
	const sayStarted = useStartedToast(projectId);
	const all = useTasks(projectId).data?.items ?? EMPTY_TASKS;
	const draftKey = `tasks:${projectId}:${task?.id ?? "board"}:${mode}`;
	const purpose: TaskPurpose = mode === "refine" ? "refine" : mode === "plan" ? "plan" : "work";
	useTaskChip(draftKey, active ? undefined : task, purpose, all);
	if (project.isError) return <p role="alert">{project.error.message}</p>;
	if (!project.data) return null;
	if (active)
		return (
			<div className={className}>
				{pane ? (
					pane.pane({ sessionId: active, taskId: task?.id, compact, active: true })
				) : (
					<SessionView project={project.data} sessionId={active} compact={compact} />
				)}
			</div>
		);
	return (
		<StartForm
			agentNote={(agent) => (hasTaskTools(agent) ? undefined : t("agents.noTaskTools"))}
			draftKey={draftKey}
			clearReferencesOnStart
			projectId={projectId}
			machineId={project.data.machineId}
			machineName={project.data.machineName}
			offline={project.data.availability !== "available"}
			// The task goes as its chip; planning the board, as words to edit.
			initialMessage={task ? undefined : t("sessions.planPrompt")}
			placeholder={task ? t("sessions.taskPlaceholder") : undefined}
			pending={create.isPending}
			error={create.error?.message}
			onStart={(chat) =>
				create
					.mutateAsync({
						project: projectId,
						data: {
							chat,
							taskId: task?.id,
							taskPurpose: mode === "refine" ? "refine" : "work",
							title: task?.title,
						},
					})
					.then((session) => {
						if (onStarted) onStarted(session.id);
						else setActive(session.id);
						if (task) void sayStarted(task);
					})
			}
		/>
	);
}

/**
 * A work tab of the task panel: an agent working on the task, as a session
 * window shows it; or, before one starts, the form with the task's brief.
 */
export function TaskWork({
	task,
	sessionId,
	onStarted,
}: {
	task: Task;
	sessionId?: string;
	onStarted: (sessionId: string) => void;
}) {
	return sessionId ? (
		<AgentPanel
			key={sessionId}
			projectId={task.projectId}
			task={task}
			mode="open"
			sessionId={sessionId}
			className="h-full min-h-0"
			compact
		/>
	) : (
		<div className="min-h-0 flex-1 overflow-y-auto p-3">
			<AgentPanel projectId={task.projectId} task={task} mode="start" onStarted={onStarted} />
		</div>
	);
}

/** The task panel's views: its Overview, then a tab per agent working on it. */
export const OVERVIEW = "overview";
/** The tab where a new agent is about to start. */
export const NEW_WORK = "new";

/** An agent that can show in a tab: a chat, not archived. */
const usable = (agent: TaskAgent) =>
	agent.session.kind === "chat" && agent.session.chats[0] && !agent.session.archivedAt;
/** A tab of the task panel, selected or not. */
const tab = (selected: boolean) =>
	cn(
		"flex h-7 max-w-56 min-w-0 shrink-0 items-center gap-1.5 rounded-md px-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring",
		selected ? "bg-accent text-heading font-medium" : "text-muted-foreground hover:bg-accent/60",
	);

const NONE_CLOSED: readonly string[] = [];
const NONE_GIT: readonly TaskGitTab[] = [];

/** Where a tab opens in a pane of its own, by the one it splits. */
export type SplitSide = "left" | "right" | "up" | "down";

/** What a dragged tab of a task's panel carries: its view's ID. */
export const DRAGGED_TAB = "application/x-ahab-task-tab";

/**
 * The agents with a tab in a task's panel: its own (unless closed here), any
 * opened from under it, and any a pane shows; in the order they started.
 */
function useAgentTabs(
	task: Task,
	shown: readonly string[],
	opened: readonly string[],
	closed: readonly string[],
) {
	const { rollups } = useSessionIndex();
	const all = rollups.get(task.id)?.agents ?? EMPTY_AGENTS;
	return all
		.filter(
			(agent) =>
				usable(agent) &&
				(shown.includes(agent.session.id) ||
					((agent.taskId === task.id || opened.includes(agent.session.id)) &&
						!closed.includes(agent.session.id))),
		)
		.toSorted((a, b) => a.session.createdAt.localeCompare(b.session.createdAt));
}

/** The tabs of a task's panel, in order: Overview, its agents, then commits and reviews. */
export function useWorkTabIds(
	task: Task,
	shown: readonly string[],
	opened: readonly string[],
	closed: readonly string[],
	gitTabs: readonly TaskGitTab[],
): string[] {
	const agents = useAgentTabs(task, shown, opened, closed);
	return [OVERVIEW, ...agents.map((agent) => agent.session.id), ...gitTabs.map((item) => item.id)];
}

/**
 * The task panel's tabs, once an agent works on the task: Overview, each of
 * its agents (and any opened from under it), and a new one being started.
 * Split into panes, each pane has them: `view` is the one it shows, and
 * those `elsewhere` show in another pane.
 */
export function TaskWorkTabs({
	task,
	view,
	opened,
	closed = NONE_CLOSED,
	onView,
	onClose,
	onDiscard,
	gitTabs = NONE_GIT,
	onCloseGit,
	elsewhere = NONE_CLOSED,
	always = false,
	onSplit,
	actions,
	lead,
	draggable = false,
}: {
	task: Task;
	/** Commits and reviews opened here, after the agents. */
	gitTabs?: readonly TaskGitTab[];
	onCloseGit?: (id: string) => void;
	/** `OVERVIEW`, `NEW_WORK`, a session's ID or a Git tab's. */
	view: string;
	/** Sessions opened here that are not the task's own (a sub-task's). */
	opened: readonly string[];
	/** Agents' tabs closed here: hidden until opened again (from Agent sessions). */
	closed?: readonly string[];
	onView: (view: string) => void;
	/** Closes an agent's tab; the session goes on. */
	onClose?: (sessionId: string) => void;
	/** Closes the new agent's tab, unstarted. */
	onDiscard: () => void;
	/** The tabs other panes show. */
	elsewhere?: readonly string[];
	/** Shown even with Overview alone (a pane among others). */
	always?: boolean;
	/** Opens a tab in a new pane beside this one, or under it (its menu; or drag it). */
	onSplit?: (view: string, side: SplitSide) => void;
	/** Its tabs can be dragged onto a pane: to split it, or show them there. */
	draggable?: boolean;
	/** Buttons at the end, such as Split. */
	actions?: ReactNode;
	/** What comes first, before the tabs (Back, on a phone). */
	lead?: ReactNode;
}) {
	const { t } = useTranslation("tasks");
	const parts = useContext(TaskSessionPane);
	const [renaming, setRenaming] = useState<string>();
	const tabs = useAgentTabs(task, [view, ...elsewhere], opened, closed);
	const front = tabs.find((agent) => agent.session.id === view);
	if (!always && !tabs.length && !gitTabs.length && view !== NEW_WORK) return null;
	const chip = ({
		id,
		title,
		label,
		icon,
		close,
		wrap,
	}: {
		id: string;
		title?: string;
		label: ReactNode;
		icon?: ReactNode;
		close?: { label: string; run: () => void };
		/** Around its button, before its ×: a session's ⌄. */
		wrap?: (button: ReactNode) => ReactNode;
	}) => {
		const selected = view === id;
		const there = elsewhere.includes(id);
		const element = (
			<span
				key={id}
				className={cn(
					tab(selected),
					"group/tab has-[[role=tab]:focus-visible]:ring-ring has-[[role=tab]:focus-visible]:ring-2",
					close && "pr-0.5",
					// Shown in another pane: underlined, a click goes there.
					there && "decoration-muted-foreground/60 underline underline-offset-4",
				)}
				// A middle click closes the tab, as in a browser.
				onAuxClick={(event) => {
					if (event.button !== 1 || !close) return;
					event.preventDefault();
					close.run();
				}}
				onMouseDown={(event) => {
					// No autoscroll on a middle click.
					if (event.button === 1) event.preventDefault();
				}}
				draggable={draggable}
				onDragStart={(event) => {
					event.dataTransfer.setData(DRAGGED_TAB, id);
					event.dataTransfer.effectAllowed = "move";
				}}
			>
				{(wrap ?? ((button) => button))(
					<button
						type="button"
						role="tab"
						aria-selected={selected}
						aria-description={there ? t("work.elsewhere") : undefined}
						title={title}
						className="flex min-w-0 items-center gap-1.5 outline-none"
						onClick={() => onView(id)}
						onKeyDown={(event) => {
							if (close && (event.key === "Delete" || event.key === "Backspace")) {
								event.preventDefault();
								close.run();
							}
						}}
					>
						{icon}
						{label}
					</button>,
				)}
				{close ? (
					<IconButton
						label={close.label}
						className={cn(
							"size-5 opacity-0 group-focus-within/tab:opacity-100 group-hover/tab:opacity-100 pointer-coarse:opacity-100 [&_svg]:size-3.5",
							selected && "opacity-100",
						)}
						onClick={close.run}
					>
						<X />
					</IconButton>
				) : null}
			</span>
		);
		if (!onSplit) return element;
		return (
			<ContextMenu key={id}>
				<ContextMenuTrigger asChild>{element}</ContextMenuTrigger>
				<ContextMenuContent>
					<ContextMenuItem onSelect={() => onSplit(id, "left")}>
						<PanelLeft aria-hidden />
						{t("work.splitLeft")}
					</ContextMenuItem>
					<ContextMenuItem onSelect={() => onSplit(id, "right")}>
						<PanelRight aria-hidden />
						{t("work.splitRight")}
					</ContextMenuItem>
					<ContextMenuItem onSelect={() => onSplit(id, "down")}>
						<PanelBottom aria-hidden />
						{t("work.splitDown")}
					</ContextMenuItem>
				</ContextMenuContent>
			</ContextMenu>
		);
	};
	return (
		<div
			role="tablist"
			aria-label={t("work.tabs")}
			className="flex h-9 shrink-0 items-center gap-1 overflow-x-auto border-b px-2 pointer-coarse:h-12"
		>
			{lead ? (
				<div className="bg-background sticky left-0 z-10 flex shrink-0 items-center gap-0.5 pr-1">
					{lead}
				</div>
			) : null}
			{chip({ id: OVERVIEW, label: t("work.overview") })}
			{tabs.map((agent) => {
				const look = agentLook(agent);
				const id = agent.session.id;
				// Renamed in place, as a session window's tab is.
				if (renaming === id)
					return (
						<span key={id} className={cn(tab(true), "w-56")}>
							<TitleField
								session={agent.session}
								onDone={() => setRenaming(undefined)}
								className="w-full min-w-0"
							/>
						</span>
					);
				return chip({
					id,
					title: `${agent.session.title} · ${look.label}`,
					icon: <AgentIcon agent={agent.session.chats[0]?.agent ?? ""} />,
					label: (
						<>
							<span className="truncate">{agent.session.title}</span>
							<i aria-hidden className={`size-2 shrink-0 rounded-full ${look.dot}`} />
							<span className="sr-only">{look.label}</span>
						</>
					),
					close: onClose
						? { label: t("work.close", { title: agent.session.title }), run: () => onClose(id) }
						: undefined,
					wrap: parts
						? (button) =>
								parts.tab({ sessionId: id, children: button, onActivate: () => onView(id) })
						: undefined,
				});
			})}
			{gitTabs.map((item) => {
				const Icon = item.kind === "commit" ? GitCommitHorizontal : GitCompareArrows;
				return chip({
					id: item.id,
					title: item.title,
					icon: <Icon aria-hidden className="size-3.5 shrink-0" />,
					label: <span className="truncate">{item.title}</span>,
					close: onCloseGit
						? { label: t("work.close", { title: item.title }), run: () => onCloseGit(item.id) }
						: undefined,
				});
			})}
			{view === NEW_WORK ? (
				<span className={cn(tab(true), "pr-0.5")}>
					<button
						type="button"
						role="tab"
						aria-selected
						className="flex items-center gap-1.5 outline-none"
					>
						<Play aria-hidden className="size-3.5" />
						{t("work.new")}
					</button>
					<IconButton label={t("work.discard")} className="size-6" onClick={onDiscard}>
						<X />
					</IconButton>
				</span>
			) : null}
			{actions || (front && parts) ? (
				<div className="bg-background sticky right-0 z-10 ml-auto flex shrink-0 items-center gap-0.5 pl-1">
					{/* The agent in front: its tab bar's end, as in its window. */}
					{front && parts
						? parts.actions({
								sessionId: front.session.id,
								taskId: task.id,
								onRename: () => setRenaming(front.session.id),
								onGone: onClose ? () => onClose(front.session.id) : undefined,
							})
						: null}
					{actions}
				</div>
			) : null}
		</div>
	);
}

function SessionDialog({
	projectId,
	task,
	mode,
	label,
	sessionId,
	icon,
}: {
	projectId: string;
	task?: Task;
	mode: "plan" | "start" | "refine" | "open";
	label: string;
	sessionId?: string;
	icon?: ReactNode;
}) {
	return (
		<Dialog>
			<DialogTrigger asChild>
				<Button type="button" className="max-w-full min-w-0 shrink" size="sm" variant="ghost">
					{icon ?? <MessagesSquare aria-hidden />}
					<span className="truncate">{label}</span>
				</Button>
			</DialogTrigger>
			<AgentDialogContent
				projectId={projectId}
				task={task}
				mode={mode}
				label={label}
				sessionId={sessionId}
			/>
		</Dialog>
	);
}

function AgentDialogContent({
	projectId,
	task,
	mode,
	label,
	sessionId,
	onCloseAutoFocus,
}: {
	projectId: string;
	task?: Task;
	mode: "plan" | "start" | "refine" | "open";
	label: string;
	sessionId?: string;
	onCloseAutoFocus?: (event: Event) => void;
}) {
	return (
		<DialogContent size="lg" aria-describedby={undefined} onCloseAutoFocus={onCloseAutoFocus}>
			<DialogHeader>
				<DialogTitle>{label}</DialogTitle>
			</DialogHeader>
			<DialogBody>
				<AgentPanel projectId={projectId} task={task} mode={mode} sessionId={sessionId} />
			</DialogBody>
		</DialogContent>
	);
}

/** Start agent for a task, opened from elsewhere (a sub-task's ⋯): the same flow as the panel's. */
export function StartAgentDialog({
	task,
	open,
	onOpenChange,
	label,
	onCloseAutoFocus,
}: {
	task: Task;
	open: boolean;
	onOpenChange: (open: boolean) => void;
	/** The title; else "Start agent on #n". */
	label?: string;
	onCloseAutoFocus?: (event: Event) => void;
}) {
	const { t } = useTranslation("tasks");
	return (
		<Dialog open={open} onOpenChange={onOpenChange}>
			<AgentDialogContent
				projectId={task.projectId}
				task={task}
				mode="start"
				label={label ?? t("sessions.startFor", { number: task.number })}
				onCloseAutoFocus={onCloseAutoFocus}
			/>
		</Dialog>
	);
}

/** Planning with an agent, opened from the toolbar's New task menu. */
export function TaskPlanning({
	projectId,
	open,
	onOpenChange,
}: {
	projectId: string;
	open: boolean;
	onOpenChange: (open: boolean) => void;
}) {
	const { t } = useTranslation("tasks");
	return (
		<Dialog open={open} onOpenChange={onOpenChange}>
			<DialogContent size="lg" aria-describedby={undefined}>
				<DialogHeader>
					<DialogTitle>{t("sessions.plan")}</DialogTitle>
				</DialogHeader>
				<DialogBody>
					<AgentPanel projectId={projectId} mode="plan" />
				</DialogBody>
			</DialogContent>
		</Dialog>
	);
}

/**
 * A task's agents: every session linked to it or to a task under it, the
 * most urgent first, each with its state, how long since it last changed,
 * and the sub-task it works on ("on #31"); Start agent starts another here.
 * Opening it sees them all (they no longer show finished-unseen elsewhere);
 * its rows keep saying what was new when it opened.
 */
export function TaskAgents({
	projectId,
	task,
	readOnly = false,
	headingId,
	optional = false,
}: {
	projectId: string;
	task: Task;
	readOnly?: boolean;
	/** The heading's id, where focus goes when the control that had it goes. */
	headingId?: string;
	/** A field not added yet: nothing shows while no agent works on it. */
	optional?: boolean;
}) {
	const { t } = useTranslation("tasks");
	const { rollups, byTask, error } = useSessionIndex();
	const agents = rollups.get(task.id)?.agents ?? EMPTY_AGENTS;
	const own = byTask.get(task.id) ?? EMPTY_SESSIONS;
	const change = useLinkAction(projectId);
	const settings = useSettings("tasks");
	const actions = useTaskActions(projectId);
	const chat = useChatContext();
	const work = useContext(TaskWorkContext);
	const [starting, setStarting] = useState(false);
	const start = useRef<HTMLButtonElement>(null);
	// What was seen as it opened: what was new then still says so here.
	const seenNow = useSessionsSeen();
	const [opened] = useState(seenNow);
	// Each agent once, with the sub-tasks it works on under it.
	const all = useTasks(projectId).data?.items ?? EMPTY_TASKS;
	const tasksById = useMemo(() => new Map(all.map((item) => [item.id, item])), [all]);
	const listed = useMemo(
		() =>
			treeAgents(task.id, descendantsOf(task, all), byTask, (session) => stateIn(session, opened)),
		[task, all, byTask, opened],
	);
	// Seen here: as it opens, and as they change while it shows.
	useEffect(() => {
		if (agents.length) markSessionsSeen(agents.map((agent) => agent.session));
	}, [agents]);
	const now = useMinute();
	const suggest =
		settings.data?.values.suggestReview === true &&
		task.status === "inProgress" &&
		own.length > 0 &&
		own.every(
			(session) =>
				["idle", "ended"].includes(session.state) &&
				!session.waiting &&
				!session.terminals.some((term) => term.state === "running"),
		);
	// One agent's row: open it, its state, since when, and unlink it.
	const row = (agent: TreeAgent) => {
		const { session } = agent;
		const look = agentLook(agent);
		const subtasks = agent.taskIds
			.filter((id) => id !== task.id)
			.flatMap((id) => tasksById.get(id) ?? []);
		return (
			<li
				key={session.id}
				data-agent-state={agent.state}
				className="-ml-2.5 flex min-h-8 min-w-0 flex-wrap items-center gap-x-2"
			>
				{work && session.kind === "chat" && session.chats[0] ? (
					// Open: in a tab of the task panel.
					<Button
						type="button"
						size="sm"
						variant="ghost"
						className="max-w-full min-w-0 shrink"
						onClick={() => work.open(session.id)}
					>
						<AgentIcon agent={session.chats[0].agent} />
						<span className="truncate">{session.title}</span>
					</Button>
				) : (
					<SessionDialog
						projectId={projectId}
						label={session.title}
						sessionId={session.id}
						mode="open"
						icon={
							session.kind === "chat" && session.chats[0] ? (
								<AgentIcon agent={session.chats[0].agent} />
							) : (
								<SquareTerminal aria-hidden />
							)
						}
					/>
				)}
				<span
					className={`flex shrink-0 items-center gap-1.5 text-xs ${agent.state === "needsYou" ? "text-warning font-medium" : agent.state === "finished" ? "text-heading font-medium" : "text-muted-foreground"}`}
				>
					<i aria-hidden className={`size-2 shrink-0 rounded-full ${look.dot}`} />
					{look.label}
				</span>
				<time
					dateTime={lastActive(session)}
					title={t("agents.since", { when: agoInWords(lastActive(session), now) })}
					className="text-muted-foreground shrink-0 text-xs tabular-nums"
				>
					{ago(lastActive(session), now)}
				</time>
				<span className="ml-auto flex shrink-0 items-center">
					{chat ? (
						<Button
							type="button"
							variant="ghost"
							size="icon-xs"
							aria-label={t("agents.openWindow", { name: session.title })}
							title={t("agents.openWindow", { name: session.title })}
							onClick={() => chat.show({ sessionId: session.id, title: session.title }, true)}
						>
							<AppWindow />
						</Button>
					) : null}
					{readOnly ? null : (
						<Button
							type="button"
							variant="ghost"
							size="icon-xs"
							aria-label={t("sessions.unlink", { name: session.title })}
							title={t("sessions.unlink", { name: session.title })}
							disabled={change.isPending}
							onClick={() => {
								// Off this task and every sub-task it is linked to.
								for (const id of agent.taskIds)
									change.mutate({ task: id, session: session.id, link: false });
							}}
						>
							<Unlink />
						</Button>
					)}
				</span>
				{subtasks.length ? <AgentSubtasks session={session.title} tasks={subtasks} /> : null}
			</li>
		);
	};
	if ((readOnly || optional) && !agents.length && !error) return null;
	return (
		<section aria-labelledby={headingId} className="grid grid-cols-1 gap-1">
			<div className="flex min-h-7 items-center gap-2">
				<h3
					id={headingId}
					tabIndex={-1}
					className="text-heading text-sm font-semibold outline-none"
				>
					{t("agents.heading")}
				</h3>
				{readOnly ? null : (
					<span className="ml-auto flex items-center gap-0.5">
						<LinkSession projectId={projectId} task={task} />
						<Button
							ref={start}
							type="button"
							size="sm"
							variant="ghost"
							data-field-focus="sessions"
							// In a tab of the task panel, when it has them.
							onClick={() => (work ? work.start() : setStarting(true))}
						>
							<Plus aria-hidden />
							{t("agents.start")}
						</Button>
					</span>
				)}
			</div>
			{listed.length ? (
				<ul aria-label={t("agents.list", { number: task.number })} className="grid grid-cols-1">
					{listed.map((agent) => row(agent))}
				</ul>
			) : null}
			{error && (
				<p role="alert" className="text-destructive text-xs">
					{error.message}
				</p>
			)}
			{suggest && (
				<Button
					variant="outline"
					type="button"
					size="sm"
					className="justify-self-start"
					onClick={() => actions.update(task, { status: "inReview" })}
				>
					{t("sessions.suggestReview")}
				</Button>
			)}
			<StartAgentDialog
				task={task}
				open={starting}
				onOpenChange={setStarting}
				label={t("agents.start")}
				onCloseAutoFocus={(event) => {
					event.preventDefault();
					start.current?.focus();
				}}
			/>
		</section>
	);
}

export const EMPTY_AGENTS: TaskAgent[] = [];

/** Up to this many, an agent's sub-tasks show unfolded. */
const SUBTASKS_OPEN = 5;

/**
 * The sub-tasks an agent is linked to, under it on a tree line and folding
 * away: each with its status, number and title, opening it on a click.
 */
function AgentSubtasks({ session, tasks }: { session: string; tasks: Task[] }) {
	const { t } = useTranslation("tasks");
	const open = useTaskOpener();
	const [unfolded, setUnfolded] = useState(tasks.length <= SUBTASKS_OPEN);
	const list = useId();
	const done = tasks.filter((item) => item.status === "done").length;
	return (
		<div className="basis-full pb-1 pl-4">
			<button
				type="button"
				aria-expanded={unfolded}
				aria-controls={list}
				onClick={() => setUnfolded(!unfolded)}
				className="text-muted-foreground hover:text-foreground focus-visible:ring-ring flex min-h-7 items-center gap-1 rounded-md px-1 text-xs outline-none focus-visible:ring-2"
			>
				<ChevronRight
					aria-hidden
					className={cn("size-3.5 transition-transform", unfolded && "rotate-90")}
				/>
				{t("agents.worksOn", { count: tasks.length })}
				<span className="tabular-nums">
					· {t("agents.subtasksDone", { done, count: tasks.length })}
				</span>
			</button>
			{unfolded ? (
				<ul
					id={list}
					aria-label={t("agents.subtasksOf", { name: session })}
					className="border-border ml-2.5 grid grid-cols-1 border-l pl-2"
				>
					{tasks.map((item) => {
						const body = (
							<>
								<StatusIcon status={item.status} className="size-3.5 shrink-0" />
								<span className="text-muted-foreground shrink-0 font-mono text-xs tabular-nums">
									#{item.number}
								</span>
								<span
									className={cn(
										"min-w-0 flex-1 truncate",
										item.status === "done" ? "text-muted-foreground line-through" : "text-heading",
									)}
								>
									{item.title}
								</span>
								<span className="text-muted-foreground shrink-0 text-xs @max-[380px]:hidden">
									{t(`status.${item.status}`)}
								</span>
							</>
						);
						return (
							<li key={item.id}>
								{open ? (
									<button
										type="button"
										title={item.title}
										onClick={() => open(item.id)}
										className="hover:bg-accent/50 focus-visible:ring-ring flex min-h-7 w-full min-w-0 items-center gap-2 rounded-md px-1.5 text-left text-xs outline-none focus-visible:ring-2 pointer-coarse:min-h-9"
									>
										{body}
									</button>
								) : (
									<span className="flex min-h-7 min-w-0 items-center gap-2 px-1.5 text-xs">
										{body}
									</span>
								)}
							</li>
						);
					})}
				</ul>
			) : null}
		</div>
	);
}

/**
 * After an agent starts on a task: when that moved the task to In Progress
 * (the startInProgress setting), a toast says so, with Undo.
 */
function useStartedToast(projectId: string) {
	const { t } = useTranslation("tasks");
	const actions = useTaskActions(projectId);
	return async (before: Task) => {
		const now = await getTask(before.id).catch(() => undefined);
		if (!now || now.status === before.status || now.status !== "inProgress") return;
		toast(t("undo.status", { number: now.number, status: t("status.inProgress") }), {
			actions: [
				{
					label: t("undo.action"),
					run: () => void actions.update(now, { status: before.status }),
				},
			],
		});
	};
}

/** The time now, a minute at a time: for "4m" that keeps up. */
export function useMinute() {
	const [now, setNow] = useState(() => Date.now());
	useEffect(() => {
		const id = window.setInterval(() => setNow(Date.now()), 30_000);
		return () => window.clearInterval(id);
	}, []);
	return now;
}

/** Linking a session that already runs: from the Agents field's header. */
function LinkSession({ projectId, task }: { projectId: string; task: Task }) {
	const { t } = useTranslation("tasks");
	const { byTask, sessions } = useSessionIndex();
	const linked = byTask.get(task.id) ?? EMPTY_SESSIONS;
	const ids = new Set(linked.map((session) => session.id));
	const available = sessions.filter((session) => !ids.has(session.id));
	const change = useLinkAction(projectId);
	if (!available.length) return null;
	return (
		<DropdownMenu>
			<DropdownMenuTrigger asChild>
				<Button type="button" size="sm" variant="ghost" disabled={change.isPending}>
					<Link2 aria-hidden />
					{t("sessions.link")}
				</Button>
			</DropdownMenuTrigger>
			<DropdownMenuContent align="end" className="max-h-72 w-64 overflow-y-auto">
				{available.map((session) => (
					<DropdownMenuItem
						key={session.id}
						onSelect={() => change.mutate({ task: task.id, session: session.id, link: true })}
					>
						<i
							aria-hidden
							className={`size-2 shrink-0 rounded-full ${sessionState(session).dot}`}
						/>
						<span className="min-w-0 flex-1 truncate">{session.title}</span>
					</DropdownMenuItem>
				))}
			</DropdownMenuContent>
		</DropdownMenu>
	);
}

export function TaskSessionSettings() {
	const { t } = useTranslation("tasks");
	return (
		<section className="grid gap-2">
			<h3 className="text-sm font-semibold">{t("sessions.settings")}</h3>
			<SettingsFields section="tasks" />
		</section>
	);
}
