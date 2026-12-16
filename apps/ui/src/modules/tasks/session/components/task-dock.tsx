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
import {
	ChatView,
	StartForm,
	TitleField,
	lastActive,
	markSessionsSeen,
	useCreateSession,
} from "@/modules/sessions";
import {
	EMPTY_AGENTS,
	TaskDockContext,
	TaskSessionPane,
	TaskWorkContext,
	agentLook,
	hasTaskTools,
	useMinute,
	useSessionIndex,
	useTaskChip,
} from "@/modules/tasks/session/components/task-sessions";
import { useTasks } from "@/modules/tasks/task";
import type { Task } from "@/shared/api/generated/ahab.schemas";

const EMPTY_TASKS: Task[] = [];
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
	top,
	away = false,
	onReturn,
	fill = false,
	children,
}: {
	task: Task;
	sheet: boolean;
	/** A completed cycle's task: no new agents, so no dock without one. */
	readOnly?: boolean;
	/** The panel's header, above the details and the chat: where Ask an agent goes. */
	top?: ReactNode;
	/** A work tab shows in the details' place (`children`); `onReturn` goes back to them. */
	away?: boolean;
	onReturn?: () => void;
	/** `children` fill their place and scroll themselves (the panel split into panes). */
	fill?: boolean;
	children: ReactNode;
}) {
	const { t } = useTranslation("tasks");
	const { refining, numbers } = useSessionIndex();
	const all = refining.get(task.id) ?? EMPTY_AGENTS;
	const agents = useMemo(
		() =>
			all.filter(
				(agent) =>
					agent.session.kind === "chat" && agent.session.chats[0] && !agent.session.archivedAt,
			),
		[all],
	);
	const [chosen, setChosen] = useState<string | null>(null);
	const work = useContext(TaskWorkContext);
	const current =
		chosen === NEW ? undefined : (agents.find((agent) => agent.session.id === chosen) ?? agents[0]);
	const [stored] = useState(taskDock);
	const [height, setHeight] = useState<number | undefined>(stored.height);
	// The split's height: the dock's share of it, until moved by hand.
	const [room, setRoom] = useState(0);
	const shown = Math.round(
		Math.min(height ?? Math.max(MIN_HEIGHT, room * SHARE), Math.max(MIN_HEIGHT, room - 120)),
	);
	const switcher = useId();
	const pane = useContext(TaskSessionPane);
	const [renaming, setRenaming] = useState(false);
	// Closed until asked for (Ask an agent, in the panel's header), then as left.
	const [folded, setFolded] = useState(stored.collapsed ?? true);
	const [pulled, setPulled] = useState(false);
	// A work tab shows instead of the details: no dock beside it.
	const open = !away && (sheet ? pulled : !folded);
	const dock = useRef<HTMLElement>(null);
	const split = useRef<HTMLDivElement>(null);
	// The split, measured as it changes size.
	const measured = useCallback((element: HTMLDivElement | null) => {
		split.current = element;
		if (!element) return;
		const observer = new ResizeObserver(() => setRoom(element.clientHeight));
		observer.observe(element);
		return () => observer.disconnect();
	}, []);
	const chat = useChatContext();
	const now = useMinute();

	const fold = useCallback(
		(next: boolean) => {
			if (sheet) return setPulled(!next);
			setFolded(next);
			rememberTaskDock({ collapsed: next });
		},
		[sheet],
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
		(sessionId?: string) => {
			const id = sessionId ?? NEW;
			onReturn?.();
			setChosen(id);
			setFolded(false);
			setPulled(true);
			focusComposer(id);
		},
		[focusComposer, onReturn],
	);
	const needsYou = agents.some((agent) => agent.state === "needsYou");
	const context = useMemo(
		() => ({
			show,
			open,
			needsYou,
			toggle: () => (open ? fold(true) : show(current?.session.id)),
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
	const switcherMenu = (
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
								{on === undefined ? each.label : `${each.label} ${t("agents.on", { number: on })}`}
							</span>
						</DropdownMenuItem>
					);
				})}
				{agents.length ? <DropdownMenuSeparator /> : null}
				<DropdownMenuItem onSelect={() => show()}>
					<Plus />
					{t("dock.newChat")}
				</DropdownMenuItem>
			</DropdownMenuContent>
		</DropdownMenu>
	);
	const header = (
		<div className="flex h-10 shrink-0 items-center gap-1.5 border-b px-2">
			{current && renaming ? (
				<TitleField
					session={current.session}
					onDone={() => setRenaming(false)}
					className="w-64 max-w-full min-w-0"
				/>
			) : current && pane ? (
				// Its ⌄, as on its window's tab: which of its chats and terminals shows.
				pane.tab({ sessionId: current.session.id, children: switcherMenu })
			) : (
				switcherMenu
			)}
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
					<time dateTime={lastActive(current.session)} className="tabular-nums">
						{ago(lastActive(current.session), now)}
					</time>
					{number === undefined ? null : (
						<span className="font-mono">{t("agents.on", { number })}</span>
					)}
				</span>
			) : null}
			<span className="ml-auto flex shrink-0 items-center gap-0.5">
				{/* Its window's tab bar's end: its linked tasks and ⋯. */}
				{current && pane
					? pane.actions({
							sessionId: current.session.id,
							taskId: task.id,
							onRename: () => setRenaming(true),
						})
					: null}
				{/* Refined: an agent works on it, from what the task now says, in a tab. */}
				{work && !readOnly && current ? (
					<Button type="button" size="sm" variant="ghost" onClick={work.start}>
						<Play aria-hidden />
						{t("dock.startWork")}
					</Button>
				) : null}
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
					taskId={task.id}
				/>
			) : (
				<DockStart task={task} onStarted={show} />
			)}
		</div>
	) : null;

	if (away)
		return (
			<TaskDockContext.Provider value={context}>
				{top}
				<div className="flex min-h-0 flex-1 flex-col">{children}</div>
			</TaskDockContext.Provider>
		);
	if (readOnly && !agents.length)
		return (
			<>
				{top}
				<div className={fill ? "flex min-h-0 flex-1 flex-col" : "min-h-0 flex-1 overflow-y-auto"}>
					{children}
				</div>
			</>
		);
	if (sheet)
		return (
			<TaskDockContext.Provider value={context}>
				{top}
				<div className="relative flex min-h-0 flex-1 flex-col">
					<div className={fill ? "flex min-h-0 flex-1 flex-col" : "min-h-0 flex-1 overflow-y-auto"}>
						{children}
					</div>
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
				<div className={fill ? "flex min-h-0 flex-1 flex-col" : "min-h-0 flex-1 overflow-y-auto"}>
					{children}
				</div>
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
 * The panel header's way into the chat: opens it (below the details, or
 * beside them in a wide panel) or closes it. A dot says an agent needs you.
 */
export function AskAgentButton({
	className,
	iconOnly = false,
}: {
	className?: string;
	/** Its icon alone, its words for assistive technology (in a row of tabs). */
	iconOnly?: boolean;
}) {
	const { t } = useTranslation("tasks");
	const dock = useContext(TaskDockContext);
	if (!dock) return null;
	return (
		<Button
			type="button"
			size={iconOnly ? "icon-sm" : "sm"}
			variant="ghost"
			title={iconOnly ? t("dock.new") : undefined}
			aria-pressed={dock.open}
			className={cn("relative", dock.open && "bg-accent", className)}
			onClick={dock.toggle}
		>
			<MessageSquareText aria-hidden />
			<span className={iconOnly ? "sr-only" : undefined}>{t("dock.new")}</span>
			{dock.needsYou ? (
				<>
					<i aria-hidden className="bg-warning absolute top-1 right-1 size-2 rounded-full" />
					<span className="sr-only">{t("dock.needsYou")}</span>
				</>
			) : null}
		</Button>
	);
}

/** The session, as its window shows it, made compact; without the app's pane, its first chat. */
function DockChat({
	chatId,
	sessionId,
	projectId,
	taskId,
}: {
	chatId: string;
	sessionId: string;
	projectId: string;
	taskId: string;
}) {
	const project = useProject(projectId);
	const pane = useContext(TaskSessionPane);
	return (
		<div data-dock-chat={sessionId} className="h-full">
			{pane ? (
				pane.pane({ sessionId, taskId, compact: true, active: false })
			) : (
				<ChatView compact chatId={chatId} sessionId={sessionId} root={project.data?.path} />
			)}
		</div>
	);
}

/** No session yet: the first message starts one to refine the task, linked to it, with its context. */
function DockStart({ task, onStarted }: { task: Task; onStarted: (sessionId: string) => void }) {
	const { t } = useTranslation("tasks");
	const project = useProject(task.projectId);
	const create = useCreateSession();
	const all = useTasks(task.projectId).data?.items ?? EMPTY_TASKS;
	const draftKey = `tasks:${task.projectId}:${task.id}:dock`;
	useTaskChip(draftKey, task, "refine", all);
	if (!project.data) return null;
	return (
		<div data-dock-chat={NEW} className="p-2">
			<StartForm
				autoFocus={false}
				placeholder={t("dock.ask")}
				agentNote={(agent) => (hasTaskTools(agent) ? undefined : t("agents.noTaskTools"))}
				draftKey={draftKey}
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
								chat,
								taskId: task.id,
								taskPurpose: "refine",
								title: task.title,
							},
						})
						.then((session) => onStarted(session.id))
				}
			/>
		</div>
	);
}
