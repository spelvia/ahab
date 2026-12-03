import { Link2, MessagesSquare, Unlink } from "lucide-react";
import { createContext, useContext, useMemo, useState, type ReactNode } from "react";

import { SettingsFields, useSettings } from "@/modules/platform";
import { useProject } from "@/modules/projects";
import {
	SessionView,
	StartForm,
	sessionState,
	useCreateSession,
	useSessions,
} from "@/modules/sessions";
import {
	useLinkAction,
	useTaskSessionLinks,
	useSessionLinkUpdates,
} from "@/modules/tasks/session/api";
import {
	TaskPropertyChip,
	subtaskOutline,
	useTasks,
	useTaskActions,
	useTaskUpdates,
} from "@/modules/tasks/task";
import type { Session, Task } from "@/shared/api/generated/ahab.schemas";
import { useTranslation } from "@/shared/i18n";
import { Button } from "@/shared/ui/button";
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

const EMPTY_SESSIONS: Session[] = [];
const SessionIndex = createContext<{
	byTask: Map<string, Session[]>;
	sessions: Session[];
	error: Error | null;
} | null>(null);

export function TaskSessionProvider({
	projectId,
	children,
}: {
	projectId: string;
	children: ReactNode;
}) {
	useSessionLinkUpdates(projectId);
	const links = useTaskSessionLinks(projectId);
	const query = useSessions(projectId);
	const sessions = query.data?.items ?? EMPTY_SESSIONS;
	const error = links.error ?? query.error;
	const index = useMemo(() => {
		const byId = new Map(sessions.map((session) => [session.id, session]));
		const byTask = new Map<string, Session[]>();
		for (const link of links.data ?? []) {
			const session = byId.get(link.sessionId);
			if (!session) continue;
			const group = byTask.get(link.taskId);
			if (group) group.push(session);
			else byTask.set(link.taskId, [session]);
		}
		return { sessions, byTask, error };
	}, [sessions, links.data, error]);
	return <SessionIndex.Provider value={index}>{children}</SessionIndex.Provider>;
}

function useSessionIndex() {
	const index = useContext(SessionIndex);
	if (!index) throw new Error("Missing Tasks session index");
	return index;
}

/** The linked session that speaks for a task: one that needs you, else one working, else the first. */
function useLeadSession(taskId: string) {
	const { t } = useTranslation("tasks");
	const linked = useSessionIndex().byTask.get(taskId) ?? EMPTY_SESSIONS;
	const lead =
		linked.find((s) => s.waiting || s.state === "needsYou") ??
		linked.find((s) => s.state === "working") ??
		linked[0];
	const summary = linked
		.map((session) =>
			t("sessions.stateOf", { name: session.title, state: sessionState(session).label }),
		)
		.join("\n");
	return { lead, linked, summary };
}

/**
 * A task's linked sessions as one state, as the sessions list shows it (a
 * dot and a word). `working` shows it only while the lead session works:
 * a card says "Needs you" on its first line instead, and idle says nothing.
 */
export function TaskSessionStates({
	taskId,
	only = "any",
	compact = false,
}: {
	taskId: string;
	only?: "any" | "working";
	/** The dot alone (narrow windows); the state stays its name and tooltip. */
	compact?: boolean;
}) {
	const { t } = useTranslation("tasks");
	const { lead, linked, summary } = useLeadSession(taskId);
	if (!lead) return null;
	const state = sessionState(lead);
	if (only === "working" && (state.waiting || lead.state !== "working")) return null;
	return (
		<span
			role={compact ? "img" : undefined}
			title={summary}
			aria-label={summary}
			className="text-muted-foreground flex max-w-28 min-w-0 shrink items-center gap-1 text-xs"
		>
			<i aria-hidden className={`size-2 shrink-0 rounded-full ${state.dot}`} />
			{compact ? null : (
				<>
					<span className={state.waiting ? "text-warning truncate font-medium" : "truncate"}>
						{state.label}
					</span>
					{linked.length > 1 && <span>{t("sessions.more", { count: linked.length - 1 })}</span>}
				</>
			)}
		</span>
	);
}

/** "Needs you" with the amber dot, as the sessions list says it, while a linked session waits; else nothing. */
export function TaskSessionNeedsYou({ taskId }: { taskId: string }) {
	const { lead, summary } = useLeadSession(taskId);
	const state = lead ? sessionState(lead) : undefined;
	if (!state?.waiting) return null;
	return (
		<span
			title={summary}
			aria-label={summary}
			className="text-warning flex min-w-0 items-center gap-1 text-xs font-medium"
		>
			<i aria-hidden className={`size-2 shrink-0 rounded-full ${state.dot}`} />
			<span className="truncate">{state.label}</span>
		</span>
	);
}

function AgentPanel({
	projectId,
	task,
	mode,
	sessionId,
}: {
	projectId: string;
	task?: Task;
	mode: "plan" | "refine" | "start" | "open";
	sessionId?: string;
}) {
	const { t } = useTranslation("tasks");
	const [active, setActive] = useState(sessionId);
	const project = useProject(projectId);
	const create = useCreateSession();
	const all = useTasks(projectId).data?.items;
	if (project.isError) return <p role="alert">{project.error.message}</p>;
	if (!project.data) return null;
	if (active)
		return (
			<div className="h-[50dvh] min-h-48">
				<SessionView project={project.data} sessionId={active} />
			</div>
		);
	const context = task
		? [
				t(mode === "refine" ? "sessions.refinePrompt" : "sessions.workPrompt", {
					number: task.number,
				}),
				task.title,
				task.description,
				subtaskOutline(task, all ?? []).join("\n"),
			]
				.filter(Boolean)
				.join("\n\n")
		: t("sessions.planPrompt");
	return (
		<StartForm
			draftKey={`tasks:${projectId}:${task?.id ?? "board"}:${mode}`}
			clearReferencesOnStart
			projectId={projectId}
			machineId={project.data.machineId}
			machineName={project.data.machineName}
			offline={project.data.availability !== "available"}
			initialMessage={context}
			pending={create.isPending}
			error={create.error?.message}
			onStart={(chat) =>
				create.mutateAsync(
					{ project: projectId, data: { chat, taskId: task?.id, title: task?.title } },
					{ onSuccess: (session) => setActive(session.id) },
				)
			}
		/>
	);
}

function SessionDialog({
	projectId,
	task,
	mode,
	label,
	sessionId,
}: {
	projectId: string;
	task?: Task;
	mode: "plan" | "start" | "refine" | "open";
	label: string;
	sessionId?: string;
}) {
	return (
		<Dialog>
			<DialogTrigger asChild>
				<Button type="button" className="max-w-full" size="sm" variant="ghost">
					<MessagesSquare aria-hidden />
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
	onCloseAutoFocus,
}: {
	task: Task;
	open: boolean;
	onOpenChange: (open: boolean) => void;
	onCloseAutoFocus?: (event: Event) => void;
}) {
	const { t } = useTranslation("tasks");
	return (
		<Dialog open={open} onOpenChange={onOpenChange}>
			<AgentDialogContent
				projectId={task.projectId}
				task={task}
				mode="start"
				label={t("sessions.startFor", { number: task.number })}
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
 * The sessions linked to a task, with Unlink; nothing while there are none
 * (the panel's action row starts or links one).
 */
export function TaskSessions({
	projectId,
	task,
	headingId,
}: {
	projectId: string;
	task: Task;
	/** The heading's id, where focus goes when the control that had it goes. */
	headingId?: string;
}) {
	const { t } = useTranslation("tasks");
	const { byTask, error } = useSessionIndex();
	const linked = byTask.get(task.id) ?? EMPTY_SESSIONS;
	const change = useLinkAction(projectId);
	const settings = useSettings("tasks");
	const actions = useTaskActions(projectId);
	const suggest =
		settings.data?.values.suggestReview === true &&
		task.status === "inProgress" &&
		linked.length > 0 &&
		linked.every(
			(session) =>
				["idle", "ended"].includes(session.state) &&
				!session.waiting &&
				!session.terminals.some((term) => term.state === "running"),
		);
	if (!linked.length && !error) return null;
	return (
		<section className="grid grid-cols-1 gap-1">
			<h3 id={headingId} tabIndex={-1} className="text-heading text-sm font-semibold outline-none">
				{t("sessions.heading")}
			</h3>
			{linked.map((session) => (
				<div key={session.id} className="-ml-2.5 flex min-w-0 items-center gap-2">
					<SessionDialog
						projectId={projectId}
						label={session.title}
						sessionId={session.id}
						mode="open"
					/>
					<span className="text-muted-foreground flex items-center gap-1.5 text-xs">
						<i
							aria-hidden
							className={`size-2 shrink-0 rounded-full ${sessionState(session).dot}`}
						/>
						{sessionState(session).label}
					</span>
					<Button
						type="button"
						variant="ghost"
						size="icon-xs"
						className="ml-auto"
						aria-label={t("sessions.unlink", { name: session.title })}
						title={t("sessions.unlink", { name: session.title })}
						disabled={change.isPending}
						onClick={() => change.mutate({ task: task.id, session: session.id, link: false })}
					>
						<Unlink />
					</Button>
				</div>
			))}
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
		</section>
	);
}

/** Starting, refining with, or linking a session: for the panel's action row. */
export function TaskSessionActions({ projectId, task }: { projectId: string; task: Task }) {
	const { t } = useTranslation("tasks");
	const { byTask, sessions } = useSessionIndex();
	const linked = byTask.get(task.id) ?? EMPTY_SESSIONS;
	const ids = new Set(linked.map((session) => session.id));
	const available = sessions.filter((session) => !ids.has(session.id));
	const change = useLinkAction(projectId);
	return (
		<>
			<SessionDialog projectId={projectId} task={task} mode="start" label={t("sessions.start")} />
			<SessionDialog projectId={projectId} task={task} mode="refine" label={t("sessions.refine")} />
			{available.length > 0 && (
				<DropdownMenu>
					<DropdownMenuTrigger asChild>
						<Button type="button" size="sm" variant="ghost" disabled={change.isPending}>
							<Link2 aria-hidden />
							{t("sessions.link")}
						</Button>
					</DropdownMenuTrigger>
					<DropdownMenuContent align="start" className="max-h-72 w-64 overflow-y-auto">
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
			)}
		</>
	);
}

export function SessionTaskPicker({
	projectId,
	sessionId,
}: {
	projectId: string;
	sessionId: string;
}) {
	const { t } = useTranslation("tasks");
	return (
		<Dialog>
			<DialogTrigger asChild>
				<Button variant="ghost" size="sm">
					{t("sessions.linked")}
				</Button>
			</DialogTrigger>
			<DialogContent aria-describedby={undefined}>
				<DialogHeader>
					<DialogTitle>{t("sessions.linked")}</DialogTitle>
				</DialogHeader>
				<DialogBody>
					<SessionTasks projectId={projectId} sessionId={sessionId} />
				</DialogBody>
			</DialogContent>
		</Dialog>
	);
}

function SessionTasks({ projectId, sessionId }: { projectId: string; sessionId: string }) {
	const { t } = useTranslation("tasks");
	useTaskUpdates(projectId);
	useSessionLinkUpdates(projectId);
	const tasks = useTasks(projectId);
	const links = useTaskSessionLinks(projectId);
	const change = useLinkAction(projectId);
	const ids = new Set(
		links.data?.filter((link) => link.sessionId === sessionId).map((link) => link.taskId),
	);
	return (
		<>
			{(tasks.error || links.error) && <p role="alert">{(tasks.error || links.error)?.message}</p>}
			{tasks.data?.items
				.filter((task) => ids.has(task.id))
				.map((task) => (
					<div className="flex items-center justify-between gap-2" key={task.id}>
						<span>
							#{task.number} {task.title}
						</span>
						<Button
							variant="ghost"
							size="sm"
							disabled={change.isPending}
							aria-label={t("sessions.unlink", { name: task.title })}
							onClick={() => change.mutate({ task: task.id, session: sessionId, link: false })}
						>
							<Unlink />
						</Button>
					</div>
				))}
			<TaskPropertyChip
				property={t("sessions.linkTask")}
				valueLabel=""
				label={t("sessions.linkTask")}
				disabled={change.isPending || !links.data}
				selected={[]}
				options={
					tasks.data?.items
						.filter((task) => !ids.has(task.id) && !task.deletedAt)
						.map((task) => ({ value: task.id, label: `#${task.number} ${task.title}` })) ?? []
				}
				onSelect={(task) => change.mutate({ task, session: sessionId, link: true })}
				// As wide as its dialog, as is its list.
				className="border-input text-muted-foreground h-8 w-full max-w-none px-2"
				contentClassName="w-(--radix-popover-trigger-width)"
			>
				<Link2 aria-hidden />
				<span>{t("sessions.linkTask")}</span>
			</TaskPropertyChip>
		</>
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
