import { cn } from "cn";
import { AppWindow, ChevronDown, MessageSquareText, Play, Plus, X } from "lucide-react";
import {
	type ReactNode,
	useCallback,
	useContext,
	useEffect,
	useId,
	useMemo,
	useRef,
	useState,
} from "react";

import { AgentIcon } from "@/modules/machines";
import { useProject } from "@/modules/projects";
import { ChatView, StartForm, markSessionsSeen, useCreateSession } from "@/modules/sessions";
import {
	type DockPurpose,
	EMPTY_AGENTS,
	TASK_AGENTS,
	TaskDockContext,
	agentLook,
	taskContext,
	useMinute,
	useSessionIndex,
	useStartedToast,
} from "@/modules/tasks/session/components/task-sessions";
import { useTasks } from "@/modules/tasks/task";
import type { Task } from "@/shared/api/generated/ahab.schemas";
import { useChatContext } from "@/shared/chat-context/context";
import { ago } from "@/shared/format";
import { useTranslation } from "@/shared/i18n";
import { rememberTaskDock, taskDock } from "@/shared/preferences/store";
import { Button } from "@/shared/ui/button";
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
const MIN_HEIGHT = 280;
/** Unless moved, the dock takes this share of the panel's height. */
const SHARE = 0.45;
/** Narrower than this, the dock sits below the details rather than beside them. */
const BESIDE = 900;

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
	wide = false,
	onWiden,
	top,
	children,
}: {
	task: Task;
	sheet: boolean;
	/** A completed cycle's task: no new agents, so no dock without one. */
	readOnly?: boolean;
	/**
	 * The panel widened (⤢). A session shown in a narrower panel widens it,
	 * so that the chat sits beside the details; folding the dock narrows it
	 * again, unless it was widened by hand.
	 */
	wide?: boolean;
	onWiden?: (wide: boolean) => void;
	/** The panel's header, above the details and the chat: where Ask an agent goes. */
	top?: ReactNode;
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
	// What a new session would be for: refining the task unless asked to start on it.
	const [purpose, setPurpose] = useState<DockPurpose>("refine");
	const current =
		chosen === NEW ? undefined : (agents.find((agent) => agent.session.id === chosen) ?? agents[0]);
	const [stored] = useState(taskDock);
	const [height, setHeight] = useState<number | undefined>(stored.height);
	// The split's height: the dock's share of it, until moved by hand.
	const [room, setRoom] = useState(0);
	const [across, setAcross] = useState(0);
	const shown = Math.round(
		Math.min(height ?? Math.max(MIN_HEIGHT, room * SHARE), Math.max(MIN_HEIGHT, room - 120)),
	);
	const switcher = useId();
	// Closed until asked for (Ask an agent, in the panel's header), then as left.
	const [folded, setFolded] = useState(stored.collapsed ?? true);
	const [pulled, setPulled] = useState(false);
	const open = sheet ? pulled : !folded;
	const dock = useRef<HTMLElement>(null);
	const split = useRef<HTMLDivElement>(null);
	// The split, measured as it changes size.
	const measured = useCallback((element: HTMLDivElement | null) => {
		split.current = element;
		if (!element) return;
		const observer = new ResizeObserver(() => {
			setRoom(element.clientHeight);
			setAcross(element.clientWidth);
		});
		observer.observe(element);
		return () => observer.disconnect();
	}, []);
	const chat = useChatContext();
	const now = useMinute();

	// Whether the dock widened the panel (not the person, with ⤢).
	const widened = useRef(false);
	const widen = useRef(onWiden);
	useEffect(() => {
		widen.current = onWiden;
	});
	// Narrowed by hand: the panel is theirs again.
	useEffect(() => {
		if (!wide) widened.current = false;
	}, [wide]);
	// Gone (the panel closed): what the dock widened goes back.
	useEffect(
		() => () => {
			if (widened.current) widen.current?.(false);
		},
		[],
	);

	// Beside the details: widen a panel too narrow for that.
	const besideDetails = useCallback(() => {
		if (sheet || wide || across >= BESIDE || !widen.current) return;
		widened.current = true;
		widen.current(true);
	}, [sheet, wide, across]);

	const fold = useCallback(
		(next: boolean) => {
			if (sheet) return setPulled(!next);
			setFolded(next);
			rememberTaskDock({ collapsed: next });
			if (!next) besideDetails();
			else if (widened.current) {
				widened.current = false;
				widen.current?.(false);
			}
		},
		[sheet, besideDetails],
	);
	// The focus goes into the dock at once, and on to that session's composer
	// once it shows (its chat loads, or a new one replaces the first form),
	// unless it has moved on meanwhile.
	const focusComposer = useCallback((sessionId: string) => {
		const until = performance.now() + 8000;
		// What opened it (the panel's Ask an agent) hands the focus on too.
		const from = document.activeElement;
		requestAnimationFrame(() => {
			if (!dock.current?.contains(document.activeElement))
				dock.current?.querySelector<HTMLElement>("button")?.focus();
		});
		const step = () => {
			const active = document.activeElement;
			const here =
				!active || active === document.body || active === from || dock.current?.contains(active);
			if (!here) return;
			const field = dock.current?.querySelector<HTMLElement>(
				`[data-dock-chat="${CSS.escape(sessionId)}"] :is(textarea, [contenteditable=true])`,
			);
			if (field) {
				if (active !== field) field.focus();
				return;
			}
			if (performance.now() < until) requestAnimationFrame(step);
		};
		requestAnimationFrame(step);
	}, []);
	const show = useCallback(
		(target: string | { new: DockPurpose }) => {
			const id = typeof target === "string" ? target : NEW;
			if (typeof target !== "string") setPurpose(target.new);
			setChosen(id);
			setFolded(false);
			setPulled(true);
			besideDetails();
			focusComposer(id);
		},
		[focusComposer, besideDetails],
	);
	const needsYou = agents.some((agent) => agent.state === "needsYou");
	const context = useMemo(
		() => ({
			show,
			open,
			needsYou,
			toggle: () => (open ? fold(true) : show(current?.session.id ?? NEW)),
		}),
		[show, fold, open, needsYou, current],
	);

	// What shows is seen, as it changes.
	const seen = open ? current?.session : undefined;
	useEffect(() => {
		if (seen) markSessionsSeen([seen]);
	}, [seen]);

	// The divider: dragged, or ↑↓ from the keyboard; kept for next time.
	const resize = (next: number) => {
		const space = (split.current?.clientHeight ?? 800) - 120;
		const kept = Math.round(Math.max(MIN_HEIGHT, Math.min(space, next)));
		setHeight(kept);
		return kept;
	};
	const drag = (event: React.PointerEvent<HTMLDivElement>) => {
		const start = event.clientY;
		const from = shown;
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
					id={switcher}
					aria-label={t("dock.switch")}
					className="hover:bg-accent focus-visible:ring-ring data-[state=open]:bg-accent flex h-7 min-w-0 items-center gap-1.5 rounded-md px-1.5 text-sm outline-none focus-visible:ring-2"
				>
					{current ? (
						<AgentIcon agent={current.session.chats[0]?.agent ?? ""} />
					) : (
						<MessageSquareText aria-hidden className="size-4" />
					)}
					<span className="text-heading truncate font-medium">
						{current
							? current.session.title
							: purpose === "start"
								? t("agents.start")
								: t("dock.new")}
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
					<DropdownMenuItem onSelect={() => show({ new: "refine" })}>
						<Plus />
						{t("dock.newChat")}
					</DropdownMenuItem>
					{readOnly ? null : (
						<DropdownMenuItem onSelect={() => show({ new: "start" })}>
							<Play />
							{t("agents.start")}
						</DropdownMenuItem>
					)}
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
							chat.show({ sessionId: current.session.id, title: current.session.title }, true)
						}
					>
						<AppWindow />
					</IconButton>
				) : null}
				<IconButton label={t("dock.fold")} onClick={() => fold(true)}>
					<X />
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
				<DockStart key={purpose} task={task} purpose={purpose} onStarted={show} />
			)}
		</div>
	) : null;

	if (readOnly && !agents.length)
		return (
			<>
				{top}
				<div className="min-h-0 flex-1 overflow-y-auto">{children}</div>
			</>
		);
	if (sheet)
		return (
			<TaskDockContext.Provider value={context}>
				{top}
				<div className="relative flex min-h-0 flex-1 flex-col">
					<div className="min-h-0 flex-1 overflow-y-auto">{children}</div>
					{open ? (
						<section
							ref={dock}
							data-chat-dock
							data-focus-fallback={switcher}
							aria-label={t("dock.label")}
							className="bg-background absolute inset-x-0 bottom-0 z-30 flex h-[80%] flex-col rounded-t-xl border-t shadow-[0_-8px_24px_-8px_rgb(0_0_0/0.35)]"
						>
							{header}
							{body}
						</section>
					) : null}
				</div>
			</TaskDockContext.Provider>
		);
	return (
		<TaskDockContext.Provider value={context}>
			{top}
			<div
				ref={measured}
				className={cn("flex min-h-0 flex-1 flex-col", open && "@[900px]:flex-row")}
			>
				<div className="min-h-0 flex-1 overflow-y-auto">{children}</div>
				{open ? (
					<>
						{/* oxlint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- a splitter is moved from the keyboard */}
						<div
							role="separator"
							aria-orientation="horizontal"
							aria-label={t("dock.resize")}
							aria-valuenow={shown}
							aria-valuemin={MIN_HEIGHT}
							tabIndex={0}
							onPointerDown={drag}
							onKeyDown={(event) => {
								if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
								event.preventDefault();
								rememberTaskDock({ height: resize(shown + (event.key === "ArrowUp" ? 24 : -24)) });
							}}
							className="hover:bg-ring/40 focus-visible:bg-ring h-1 shrink-0 cursor-row-resize border-t outline-none @[900px]:hidden"
						/>
						<section
							ref={dock}
							data-chat-dock
							data-focus-fallback={switcher}
							aria-label={t("dock.label")}
							style={{ "--dock-h": `${shown}px` } as React.CSSProperties}
							className="flex h-(--dock-h) shrink-0 flex-col @[900px]:h-auto @[900px]:w-[45%] @[900px]:border-l"
						>
							{header}
							{body}
						</section>
					</>
				) : null}
			</div>
		</TaskDockContext.Provider>
	);
}

/**
 * The panel header's way into the chat: opens it (beside the details, the
 * panel widened if need be) or closes it. A dot says an agent needs you.
 */
export function AskAgentButton({ className }: { className?: string }) {
	const { t } = useTranslation("tasks");
	const dock = useContext(TaskDockContext);
	if (!dock) return null;
	return (
		<Button
			type="button"
			size="sm"
			variant="ghost"
			aria-pressed={dock.open}
			className={cn("relative", dock.open && "bg-accent", className)}
			onClick={dock.toggle}
		>
			<MessageSquareText aria-hidden />
			{t("dock.new")}
			{dock.needsYou ? (
				<>
					<i aria-hidden className="bg-warning absolute top-1 right-1 size-2 rounded-full" />
					<span className="sr-only">{t("dock.needsYou")}</span>
				</>
			) : null}
		</Button>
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
	return (
		<div data-dock-chat={sessionId} className="h-full">
			<ChatView compact chatId={chatId} sessionId={sessionId} root={project.data?.path} />
		</div>
	);
}

/**
 * No session yet: the first message starts one, linked to the task, with its
 * context. To refine it, what is typed follows the hidden context; to work
 * on it, the context is the message, to read and change before it goes.
 */
function DockStart({
	task,
	purpose,
	onStarted,
}: {
	task: Task;
	purpose: DockPurpose;
	onStarted: (sessionId: string) => void;
}) {
	const { t } = useTranslation("tasks");
	const project = useProject(task.projectId);
	const create = useCreateSession();
	const sayStarted = useStartedToast(task.projectId);
	const all = useTasks(task.projectId).data?.items;
	if (!project.data) return null;
	const refine = purpose === "refine";
	const context = taskContext(
		t(refine ? "sessions.refinePrompt" : "sessions.workPrompt", { number: task.number }),
		task,
		all ?? [],
	);
	return (
		<div data-dock-chat={NEW} className="p-2">
			<StartForm
				autoFocus={false}
				placeholder={refine ? t("dock.ask") : undefined}
				initialMessage={refine ? undefined : context}
				agentNote={(agent) => (TASK_AGENTS.has(agent) ? undefined : t("agents.noTaskTools"))}
				draftKey={`tasks:${task.projectId}:${task.id}:${refine ? "dock" : "start"}`}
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
								chat: refine ? { ...chat, message: `${context}\n\n${chat.message}` } : chat,
								taskId: task.id,
								title: task.title,
							},
						})
						.then((session) => {
							onStarted(session.id);
							void sayStarted(task);
						})
				}
			/>
		</div>
	);
}
