import { MessagesSquare, Unlink } from "lucide-react";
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
import { useTasks, useTaskActions, useTaskUpdates } from "@/modules/tasks/task";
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

export function TaskSessionStates({ taskId }: { taskId: string }) {
	const { t } = useTranslation("tasks");
	const linked = useSessionIndex().byTask.get(taskId) ?? EMPTY_SESSIONS;
	if (!linked.length) return null;
	// Keep a slim row even when several sessions work on one task.
	const lead =
		linked.find((s) => s.waiting || s.state === "needsYou") ??
		linked.find((s) => s.state === "working") ??
		linked[0];
	if (!lead) return null;
	const state = sessionState(lead);
	const summary = linked
		.map((session) =>
			t("sessions.stateOf", { name: session.title, state: sessionState(session).label }),
		)
		.join("\n");
	return (
		<span
			title={summary}
			aria-label={summary}
			className="text-muted-foreground flex max-w-24 min-w-0 shrink items-center gap-1 text-xs"
		>
			<i aria-hidden className={`size-2 shrink-0 rounded-full ${state.dot}`} />
			<span className="hidden truncate sm:inline">{state.label}</span>
			{linked.length > 1 && <span>{t("sessions.more", { count: linked.length - 1 })}</span>}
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
				...task.criteria.map((item) => `[${item.done ? "x" : " "}] ${item.text}`),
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
			<DialogContent size="lg" aria-describedby={undefined}>
				<DialogHeader>
					<DialogTitle>{label}</DialogTitle>
				</DialogHeader>
				<DialogBody>
					<AgentPanel projectId={projectId} task={task} mode={mode} sessionId={sessionId} />
				</DialogBody>
			</DialogContent>
		</Dialog>
	);
}

export function TaskPlanning({ projectId }: { projectId: string }) {
	const { t } = useTranslation("tasks");
	return <SessionDialog projectId={projectId} label={t("sessions.plan")} mode="plan" />;
}

export function TaskSessions({ projectId, task }: { projectId: string; task: Task }) {
	const { t } = useTranslation("tasks");
	const { byTask, sessions, error } = useSessionIndex();
	const linked = byTask.get(task.id) ?? EMPTY_SESSIONS;
	const ids = new Set(linked.map((session) => session.id));
	const available = sessions.filter((session) => !ids.has(session.id));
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
	return (
		<section className="grid gap-2">
			<h3 className="text-sm font-semibold">{t("sessions.heading")}</h3>
			{linked.map((session) => (
				<div key={session.id} className="flex items-center gap-2">
					<SessionDialog
						projectId={projectId}
						label={session.title}
						sessionId={session.id}
						mode="open"
					/>
					<span className="text-muted-foreground text-xs">{sessionState(session).label}</span>
					<Button
						type="button"
						variant="ghost"
						size="sm"
						aria-label={t("sessions.unlink", { name: session.title })}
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
			<div className="flex flex-wrap items-center gap-2">
				<SessionDialog projectId={projectId} task={task} mode="start" label={t("sessions.start")} />
				<SessionDialog
					projectId={projectId}
					task={task}
					mode="refine"
					label={t("sessions.refine")}
				/>
				{available.length > 0 && (
					<select
						aria-label={t("sessions.link")}
						className="bg-background max-w-full rounded border px-2 py-1 text-sm"
						disabled={change.isPending}
						value=""
						onChange={(event) =>
							change.mutate({ task: task.id, session: event.target.value, link: true })
						}
					>
						<option disabled value="">
							{t("sessions.link")}
						</option>
						{available.map((session) => (
							<option key={session.id} value={session.id}>
								{session.title}
							</option>
						))}
					</select>
				)}
				{suggest && (
					<Button
						variant="outline"
						type="button"
						size="sm"
						onClick={() => actions.update(task, { status: "inReview" })}
					>
						{t("sessions.suggestReview")}
					</Button>
				)}
			</div>
		</section>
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
			<select
				aria-label={t("sessions.linkTask")}
				value=""
				disabled={change.isPending || !links.data}
				className="bg-background rounded border p-2 text-sm"
				onChange={(event) =>
					change.mutate({ task: event.target.value, session: sessionId, link: true })
				}
			>
				<option value="" disabled>
					{t("sessions.linkTask")}
				</option>
				{tasks.data?.items
					.filter((task) => !ids.has(task.id))
					.map((task) => (
						<option value={task.id} key={task.id}>
							#{task.number} {task.title}
						</option>
					))}
			</select>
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
