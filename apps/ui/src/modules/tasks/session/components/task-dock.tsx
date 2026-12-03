import { cn } from "cn";
import { AppWindow, ChevronDown, ChevronUp, Plus } from "lucide-react";
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";

import { AgentIcon } from "@/modules/machines";
import { useProject } from "@/modules/projects";
import { ChatView, StartForm, markSessionsSeen, useCreateSession } from "@/modules/sessions";
import {
	EMPTY_AGENTS,
	TASK_AGENTS,
	TaskDockContext,
	agentLook,
	useMinute,
	useSessionIndex,
} from "@/modules/tasks/session/components/task-sessions";
import { subtaskOutline, useTasks } from "@/modules/tasks/task";
import type { Task } from "@/shared/api/generated/ahab.schemas";
import { useChatContext } from "@/shared/chat-context/context";
import { ago } from "@/shared/format";
import { useTranslation } from "@/shared/i18n";
import { rememberTaskDock, taskDock } from "@/shared/preferences/store";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuSeparator,
	DropdownMenuTrigger,
} from "@/shared/ui/dropdown-menu";
import { IconButton } from "@/shared/ui/icon-button";

/** A new session, rather than one of the task's. */
const NEW = "new";
const MIN_HEIGHT = 160;
const FOLDED = 40;

/**
 * The task panel split: the details (`children`, their own scroll) and a
 * chat dock with the task's agents, below them behind a divider whose
 * height is remembered, or beside them once the panel is 900px wide. On a
 * phone (`sheet`) the dock is a bottom sheet, pulled up from a bar that
 * says how its session is. Keys inside it stay in it: the panel's own
 * (`s p m l y`, Esc) don't act there.
 */
export function TaskDock({
	task,
	sheet,
	readOnly = false,
	children,
}: {
	task: Task;
	sheet: boolean;
	/** A completed cycle's task: no new agents, so no dock without one. */
	readOnly?: boolean;
	children: ReactNode;
}) {
	const { t } = useTranslation("tasks");
	const { rollups, numbers } = useSessionIndex();
	const all = rollups.get(task.id)?.agents ?? EMPTY_AGENTS;
	const agents = useMemo(
		() =>
			all.filter(
				(agent) =>
					agent.session.kind === "chat" && agent.session.chats[0] && !agent.session.archivedAt,
			),
		[all],
	);
	const [chosen, setChosen] = useState<string | null>(null);
	const current =
		chosen === NEW ? undefined : (agents.find((agent) => agent.session.id === chosen) ?? agents[0]);
	const [stored] = useState(taskDock);
	const [height, setHeight] = useState(stored.height ?? 320);
	const [folded, setFolded] = useState(stored.collapsed ?? false);
	const [pulled, setPulled] = useState(false);
	const open = sheet ? pulled : !folded;
	const dock = useRef<HTMLElement>(null);
	const split = useRef<HTMLDivElement>(null);
	const chat = useChatContext();
	const now = useMinute();

	const fold = (next: boolean) => {
		if (sheet) return setPulled(!next);
		setFolded(next);
		rememberTaskDock({ collapsed: next });
	};
	// The focus goes into the dock at once, and on to the composer once it
	// shows (a chat loads first), unless it has moved on meanwhile.
	const focusComposer = useCallback(() => {
		const until = performance.now() + 3000;
		requestAnimationFrame(() => dock.current?.querySelector<HTMLElement>("button")?.focus());
		const step = () => {
			if (!dock.current?.contains(document.activeElement)) return;
			const field = dock.current?.querySelector<HTMLElement>("textarea, [contenteditable=true]");
			if (field) return field.focus();
			if (performance.now() < until) requestAnimationFrame(step);
		};
		requestAnimationFrame(step);
	}, []);
	const show = useCallback(
		(sessionId: string) => {
			setChosen(sessionId);
			setFolded(false);
			setPulled(true);
			focusComposer();
		},
		[focusComposer],
	);
	const context = useMemo(() => ({ show }), [show]);

	// What shows is seen, as it changes.
	const seen = open ? current?.session : undefined;
	useEffect(() => {
		if (seen) markSessionsSeen([seen]);
	}, [seen]);

	// The divider: dragged, or ↑↓ from the keyboard; kept for next time.
	const resize = (next: number) => {
		const room = (split.current?.clientHeight ?? 800) - 120;
		const kept = Math.round(Math.max(MIN_HEIGHT, Math.min(room, next)));
		setHeight(kept);
		return kept;
	};
	const drag = (event: React.PointerEvent<HTMLDivElement>) => {
		const start = event.clientY;
		const from = height;
		const handle = event.currentTarget;
		handle.setPointerCapture(event.pointerId);
		let last = from;
		const move = (moved: PointerEvent) => {
			last = resize(from + start - moved.clientY);
		};
		const up = () => {
			handle.removeEventListener("pointermove", move);
			handle.removeEventListener("pointerup", up);
			rememberTaskDock({ height: last });
		};
		handle.addEventListener("pointermove", move);
		handle.addEventListener("pointerup", up);
	};

	const look = current ? agentLook(current) : undefined;
	const number = current && current.taskId !== task.id ? numbers.get(current.taskId) : undefined;
	const header = (
		<div className="flex h-10 shrink-0 items-center gap-1.5 border-b px-2">
			<DropdownMenu>
				<DropdownMenuTrigger
					aria-label={t("dock.switch")}
					className="hover:bg-accent focus-visible:ring-ring data-[state=open]:bg-accent flex h-7 min-w-0 items-center gap-1.5 rounded-md px-1.5 text-sm outline-none focus-visible:ring-2"
				>
					{current ? (
						<AgentIcon agent={current.session.chats[0]?.agent ?? ""} />
					) : (
						<Plus aria-hidden className="size-4" />
					)}
					<span className="text-heading truncate font-medium">
						{current ? current.session.title : t("dock.new")}
					</span>
					<ChevronDown aria-hidden className="text-muted-foreground size-3.5 shrink-0" />
				</DropdownMenuTrigger>
				<DropdownMenuContent align="start" className="w-72">
					{agents.map((agent) => {
						const each = agentLook(agent);
						const on = agent.taskId === task.id ? undefined : numbers.get(agent.taskId);
						return (
							<DropdownMenuItem key={agent.session.id} onSelect={() => show(agent.session.id)}>
								<AgentIcon agent={agent.session.chats[0]?.agent ?? ""} />
								<span className="min-w-0 flex-1 truncate">{agent.session.title}</span>
								<i aria-hidden className={`size-2 shrink-0 rounded-full ${each.dot}`} />
								<span className="text-muted-foreground text-xs">
									{on === undefined
										? each.label
										: `${each.label} ${t("agents.on", { number: on })}`}
								</span>
							</DropdownMenuItem>
						);
					})}
					{agents.length ? <DropdownMenuSeparator /> : null}
					<DropdownMenuItem onSelect={() => show(NEW)}>
						<Plus />
						{t("dock.new")}
					</DropdownMenuItem>
				</DropdownMenuContent>
			</DropdownMenu>
			{current && look ? (
				<span
					data-agent-state={current.state}
					className={cn(
						"flex min-w-0 shrink items-center gap-1.5 truncate text-xs",
						current.state === "needsYou" ? "text-warning font-medium" : "text-muted-foreground",
					)}
				>
					<i aria-hidden className={`size-2 shrink-0 rounded-full ${look.dot}`} />
					{look.label}
					<time dateTime={current.session.updatedAt} className="tabular-nums">
						{ago(current.session.updatedAt, now)}
					</time>
					{number === undefined ? null : (
						<span className="font-mono">{t("agents.on", { number })}</span>
					)}
				</span>
			) : null}
			<span className="ml-auto flex shrink-0 items-center gap-0.5">
				{current && chat ? (
					<IconButton
						label={t("agents.openWindow", { name: current.session.title })}
						onClick={() =>
							chat.show({ sessionId: current.session.id, title: current.session.title })
						}
					>
						<AppWindow />
					</IconButton>
				) : null}
				<IconButton
					label={open ? t("dock.fold") : t("dock.unfold")}
					aria-expanded={open}
					onClick={() => fold(open)}
				>
					{open ? <ChevronDown /> : <ChevronUp />}
				</IconButton>
			</span>
		</div>
	);
	const body = open ? (
		<div className="@container min-h-0 flex-1">
			{current?.session.chats[0] ? (
				<DockChat
					key={current.session.chats[0].id}
					chatId={current.session.chats[0].id}
					sessionId={current.session.id}
					projectId={task.projectId}
				/>
			) : (
				<DockStart task={task} onStarted={show} />
			)}
		</div>
	) : null;

	if (readOnly && !agents.length)
		return <div className="min-h-0 flex-1 overflow-y-auto">{children}</div>;
	if (sheet)
		return (
			<TaskDockContext.Provider value={context}>
				<div className="relative flex min-h-0 flex-1 flex-col">
					<div className="min-h-0 flex-1 overflow-y-auto pb-12">{children}</div>
					<section
						ref={dock}
						data-chat-dock
						aria-label={t("dock.label")}
						className={cn(
							"bg-background absolute inset-x-0 bottom-0 z-30 flex flex-col border-t",
							pulled ? "h-[80%] rounded-t-xl shadow-[0_-8px_24px_-8px_rgb(0_0_0/0.35)]" : "h-12",
						)}
					>
						{header}
						{body}
					</section>
				</div>
			</TaskDockContext.Provider>
		);
	return (
		<TaskDockContext.Provider value={context}>
			<div ref={split} className={cn("flex min-h-0 flex-1 flex-col", open && "@[900px]:flex-row")}>
				<div className="min-h-0 flex-1 overflow-y-auto">{children}</div>
				{open ? (
					// oxlint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- a splitter is moved from the keyboard
					<div
						role="separator"
						aria-orientation="horizontal"
						aria-label={t("dock.resize")}
						aria-valuenow={height}
						aria-valuemin={MIN_HEIGHT}
						tabIndex={0}
						onPointerDown={drag}
						onKeyDown={(event) => {
							if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
							event.preventDefault();
							rememberTaskDock({ height: resize(height + (event.key === "ArrowUp" ? 24 : -24)) });
						}}
						className="hover:bg-ring/40 focus-visible:bg-ring h-1 shrink-0 cursor-row-resize border-t outline-none @[900px]:hidden"
					/>
				) : null}
				<section
					ref={dock}
					data-chat-dock
					aria-label={t("dock.label")}
					style={{ "--dock-h": `${open ? height : FOLDED}px` } as React.CSSProperties}
					className={cn(
						"flex h-(--dock-h) shrink-0 flex-col",
						open ? "@[900px]:h-auto @[900px]:w-[45%] @[900px]:border-l" : "border-t",
					)}
				>
					{header}
					{body}
				</section>
			</div>
		</TaskDockContext.Provider>
	);
}

/** One chat, as a session window shows it, made compact. */
function DockChat({
	chatId,
	sessionId,
	projectId,
}: {
	chatId: string;
	sessionId: string;
	projectId: string;
}) {
	const project = useProject(projectId);
	return <ChatView compact chatId={chatId} sessionId={sessionId} root={project.data?.path} />;
}

/** No session yet: the first message starts one to refine the task, linked to it, with its context. */
function DockStart({ task, onStarted }: { task: Task; onStarted: (sessionId: string) => void }) {
	const { t } = useTranslation("tasks");
	const project = useProject(task.projectId);
	const create = useCreateSession();
	const all = useTasks(task.projectId).data?.items;
	if (!project.data) return null;
	const context = [
		t("sessions.refinePrompt", { number: task.number }),
		task.title,
		task.description,
		subtaskOutline(task, all ?? []).join("\n"),
	]
		.filter(Boolean)
		.join("\n\n");
	return (
		<div className="p-2">
			<StartForm
				autoFocus={false}
				placeholder={t("dock.ask")}
				agentNote={(agent) => (TASK_AGENTS.has(agent) ? undefined : t("agents.noTaskTools"))}
				draftKey={`tasks:${task.projectId}:${task.id}:dock`}
				clearReferencesOnStart
				projectId={task.projectId}
				machineId={project.data.machineId}
				machineName={project.data.machineName}
				offline={project.data.availability !== "available"}
				pending={create.isPending}
				error={create.error?.message}
				onStart={(chat) =>
					create
						.mutateAsync({
							project: task.projectId,
							data: {
								chat: { ...chat, message: `${context}\n\n${chat.message}` },
								taskId: task.id,
								title: task.title,
							},
						})
						.then((session) => onStarted(session.id))
				}
			/>
		</div>
	);
}
