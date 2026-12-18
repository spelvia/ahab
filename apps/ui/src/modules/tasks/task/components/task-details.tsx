import { cn } from "cn";
import {
	AppWindow,
	ArrowLeft,
	ArrowRight,
	Bot,
	ChevronDown,
	CircleCheck,
	CornerDownRight,
	CornerLeftUp,
	Ellipsis,
	Link2,
	Maximize2,
	Minimize2,
	Plus,
	Trash2,
	Undo2,
	User,
	X,
} from "lucide-react";
import {
	type RefObject,
	useEffect,
	useId,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
	type ReactNode,
} from "react";

import { useFeatureFlags } from "@/modules/platform";
import { attachToTask } from "@/modules/tasks/attachment";
import { useEditCycles } from "@/modules/tasks/cycle";
import {
	TaskBranches,
	TaskExternalLinks,
	TaskGitView,
	TaskReviews,
	useReferences,
} from "@/modules/tasks/integration";
import {
	AskAgentButton,
	NEW_WORK,
	OVERVIEW,
	TaskAgents,
	TaskDock,
	TaskWork,
	TaskWorkContext,
	TaskWorkTabs,
	type SplitSide,
	useSessionIndex,
	useWorkTabIds,
} from "@/modules/tasks/session";
import { useRefreshTasks, useTaskHistory } from "@/modules/tasks/task/api";
import { PriorityIcon } from "@/modules/tasks/task/components/priority-icon";
import { StatusIcon } from "@/modules/tasks/task/components/status-icon";
import { CycleMoves, useActions } from "@/modules/tasks/task/components/task-actions";
import { type PaneDrop, PaneDropZone, TaskPanes } from "@/modules/tasks/task/components/task-panes";
import {
	CycleChip,
	OrganizationChips,
	PriorityChip,
	StatusChip,
} from "@/modules/tasks/task/components/task-properties";
import { ReadOnlyChips } from "@/modules/tasks/task/components/task-property-chip";
import { TaskSubtasks } from "@/modules/tasks/task/components/task-subtasks";
import {
	type DraftField,
	type PanelLayout,
	type TaskDraft,
	ancestorsOf,
	closePane,
	draftConflicts,
	dropView,
	editDraft,
	focusedView,
	freeView,
	moveView,
	onePane,
	panelBounds,
	paneList,
	PRIORITIES,
	pruneDraft,
	showView,
	splitView,
	STATUSES,
	TITLE_MAX,
	titleLength,
} from "@/modules/tasks/task/model";
import type {
	Task,
	TaskActivity,
	TaskActivityChange,
	TaskCycle,
	TaskPriority,
	TaskStatus,
} from "@/shared/api/generated/ahab.schemas";
import { MarkdownEditor } from "@/shared/editor/markdown-editor";
import { agoInWords } from "@/shared/format";
import { formatDate, formatList, useTranslation } from "@/shared/i18n";
import {
	rememberTaskWork,
	type TaskGitTab,
	type TaskPanes as Panes,
	taskWork,
} from "@/shared/preferences/store";
import { Button } from "@/shared/ui/button";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuSeparator,
	DropdownMenuTrigger,
} from "@/shared/ui/dropdown-menu";
import { IconButton } from "@/shared/ui/icon-button";
import { toastRefusal } from "@/shared/ui/toast";

/** Unsaved titles and descriptions by task, kept while the panel moves between tasks. */
export type TaskDrafts = Map<string, TaskDraft>;

/**
 * A task's details beside the board or list (or over it, in a narrow
 * window): everything about the task in one column, saved as you leave each
 * field. Esc closes it; a draft is saved first, or kept when someone else
 * changed the same field meanwhile.
 */
export function TaskDetails({
	task,
	drafts,
	layout,
	close,
	wide = false,
	onWiden,
	window: windowWidth,
	onResize,
}: {
	task: Task;
	drafts: TaskDrafts;
	/** Beside the tasks, over them, or covering the window, and how wide. */
	layout: PanelLayout;
	close: () => void;
	/** Widened (⤢) over the tasks; `onWiden` turns it on or off. */
	wide?: boolean;
	onWiden?: (wide: boolean) => void;
	/** The Tasks window's width, which bounds a dragged panel. */
	window?: number;
	/** Dragged by its edge (`done` as the drag ends); `undefined`: back to fitting the window. */
	onResize?: (width: number | undefined, done: boolean) => void;
}) {
	const { t } = useTranslation("tasks");
	const { cycles, openWindow } = useActions();
	const root = useRef<HTMLElement>(null);
	const full = layout.mode === "full";
	// A window of its own: the workbench's tab closes and sizes it.
	const inWindow = layout.mode === "window";
	useEffect(() => {
		// Focus comes in when the panel opens, not each time it changes task.
		if (!root.current?.contains(document.activeElement))
			root.current?.focus({ preventScroll: true });
	}, []);
	useFocusRescue(root);

	// Its views: the Overview (details, and the chat refining them) or an agent working on it.
	// Kept per task on this client: coming back, its tabs are as they were left.
	// The panel splits into panes, each showing one of them.
	const [panes, setPanes] = useState<Panes>(() => storedPanes(task.id));
	const [opened, setOpened] = useState<string[]>(() => taskWork(task.id).opened ?? []);
	const [closed, setClosed] = useState<string[]>(() => taskWork(task.id).closed ?? []);
	const [gitTabs, setGitTabs] = useState<TaskGitTab[]>(() => taskWork(task.id).git ?? []);
	const [viewsOf, setViewsOf] = useState(task.id);
	if (viewsOf !== task.id) {
		setViewsOf(task.id);
		setPanes(storedPanes(task.id));
		setOpened(taskWork(task.id).opened ?? []);
		setClosed(taskWork(task.id).closed ?? []);
		setGitTabs(taskWork(task.id).git ?? []);
	}
	useEffect(() => {
		if (viewsOf !== task.id) return;
		// An agent being started is not kept.
		const kept = dropView(panes, NEW_WORK, freeView(panes, [OVERVIEW]));
		rememberTaskWork(task.id, {
			view: focusedView(kept),
			panes: kept,
			opened,
			closed,
			git: gitTabs,
		});
	}, [task.id, viewsOf, panes, opened, closed, gitTabs]);
	const leaves = paneList(panes);
	const shown = leaves.map((leaf) => leaf.view);
	const view = focusedView(panes);
	// The tabs there are, for a pane that needs another: the latest, for the handlers below.
	const tabIds = useWorkTabIds(task, shown, opened, closed, gitTabs);
	const latestIds = useRef(tabIds);
	useEffect(() => {
		latestIds.current = tabIds;
	}, [tabIds]);
	// An agent's tab keeps the panel's width: widening it (⤢) is the person's
	// choice, so that the tasks beside it stay in view.
	const work = useMemo(() => {
		/** A tab no pane shows, other than `but`. */
		const other = (from: Panes, but: string) =>
			freeView(
				from,
				latestIds.current.filter((id) => id !== but),
			);
		/** The tab `gone` goes away: its pane shows another, or closes. */
		const drop = (gone: string) => setPanes((from) => dropView(from, gone, other(from, gone)));
		const go = (to: string) => setPanes((from) => showView(from, from.focused, to));
		return {
			go,
			/** Shows `to` in pane `at`. */
			show: (at: string, to: string) => setPanes((from) => showView(from, at, to)),
			/** Moves `to` into pane `at` (dropped there), from any pane showing it. */
			move: (at: string, to: string) => setPanes((from) => moveView(from, at, to, other(from, to))),
			/** Opens `to` in a new pane beside pane `at`, or under it. */
			split: (at: string, to: string, side: SplitSide) =>
				setPanes((from) =>
					splitView(from, at, side, to, crypto.randomUUID().slice(0, 8), other(from, to)),
				),
			closePane: (at: string) => setPanes((from) => closePane(from, at)),
			drop,
			open: (sessionId: string) => {
				setOpened((ids) => (ids.includes(sessionId) ? ids : [...ids, sessionId]));
				setClosed((ids) => ids.filter((id) => id !== sessionId));
				go(sessionId);
			},
			/** Takes an agent's tab away (the session goes on). */
			close: (sessionId: string) => {
				drop(sessionId);
				setOpened((ids) => ids.filter((id) => id !== sessionId));
				setClosed((ids) => (ids.includes(sessionId) ? ids : [...ids, sessionId]));
			},
			start: () => go(NEW_WORK),
			openGit: (tab: TaskGitTab) => {
				setGitTabs((tabs) => (tabs.some((item) => item.id === tab.id) ? tabs : [...tabs, tab]));
				go(tab.id);
			},
			closeGit: (id: string) => {
				drop(id);
				setGitTabs((tabs) => tabs.filter((item) => item.id !== id));
			},
		};
	}, []);
	// On a phone the panel covers the window: one pane, the focused one.
	const split = leaves.length > 1 && !full;
	const away = split ? !shown.includes(OVERVIEW) : view !== OVERVIEW;
	const tabsOf = (
		at: string,
		showing: string,
		alone: boolean,
		header?: { lead: ReactNode; end: ReactNode },
	) => {
		return (
			<TaskWorkTabs
				task={task}
				view={showing}
				opened={opened}
				closed={closed}
				onView={(to) => work.show(at, to)}
				onClose={work.close}
				onDiscard={() => work.drop(NEW_WORK)}
				gitTabs={gitTabs}
				onCloseGit={work.closeGit}
				elsewhere={shown.filter((item) => item !== showing)}
				always={!alone}
				onSplit={full ? undefined : (to, side) => work.split(at, to, side)}
				draggable={!full}
				actions={
					<>
						{alone || full ? null : (
							<IconButton
								label={t("work.closePane")}
								className="size-6 [&_svg]:size-3.5"
								onClick={() => work.closePane(at)}
							>
								<X />
							</IconButton>
						)}
						{header?.end}
					</>
				}
				lead={header?.lead}
			/>
		);
	};
	const content = (showing: string, scroll: boolean) => {
		const gitView = gitTabs.find((item) => item.id === showing);
		if (gitView)
			return <TaskGitView projectId={task.projectId} tab={gitView} onOpenSession={work.open} />;
		if (showing !== OVERVIEW)
			return (
				<TaskWork
					task={task}
					sessionId={showing === NEW_WORK ? undefined : showing}
					onStarted={work.open}
				/>
			);
		const body = <TaskBody key={task.id} task={task} drafts={drafts} />;
		return scroll ? <div className="min-h-0 flex-1 overflow-y-auto">{body}</div> : body;
	};
	const focusedLeaf = leaves.find((leaf) => leaf.pane === panes.focused) ?? leaves[0];
	// With tabs, the header is their row, on every tab alike: its controls at
	// the end, the panel's height for what the tab shows the same throughout.
	// Ask an agent and ⋯ (cycle, Move under, Delete) are the task's own: on its
	// Overview only, so the other tabs' row stays light.
	const taskActions = !away;
	const tabbed = !split && (tabIds.length > 1 || view === NEW_WORK);
	const back = full ? (
		<IconButton label={t("panel.back")} onClick={close} className={COARSE}>
			<ArrowLeft />
		</IconButton>
	) : null;
	const widen =
		full || inWindow || !onWiden ? null : (
			<IconButton
				label={wide ? t("dock.narrow") : t("dock.widen")}
				aria-pressed={wide}
				className={COARSE}
				onClick={() => onWiden(!wide)}
			>
				{wide ? <Minimize2 /> : <Maximize2 />}
			</IconButton>
		);
	const number = (
		<h2 className="text-muted-foreground px-1 font-mono text-xs font-normal tracking-normal">
			#{task.number}
		</h2>
	);
	/** A tab dropped on pane `at`: on an edge it splits the pane, in the middle it shows there. */
	const dropOn = (at: string, to: string, where: PaneDrop) =>
		where === "center" ? work.move(at, to) : work.split(at, to, where);
	// Beside another task in the workbench, as a window of its own.
	const windowButton =
		openWindow && !inWindow ? (
			<IconButton
				label={t("task.openWindow")}
				className={COARSE}
				onClick={() => openWindow(task.id)}
			>
				<AppWindow />
			</IconButton>
		) : null;
	const closeButton =
		full || inWindow ? null : (
			<IconButton label={t("panel.close")} onClick={close} className={COARSE}>
				<X />
			</IconButton>
		);

	return (
		<aside
			ref={root}
			tabIndex={-1}
			data-task-panel
			aria-label={t("task.details", { number: task.number })}
			onKeyDown={(event) => {
				// Keys from menus and dialogs opened here bubble through their
				// portals; they close themselves, not the panel.
				if (
					// A window of its own stays open: its tab closes it.
					inWindow ||
					event.key !== "Escape" ||
					event.defaultPrevented ||
					!event.currentTarget.contains(event.target as Node) ||
					// The chat dock keeps its keys.
					(event.target as HTMLElement).closest?.("[data-chat-dock]")
				)
					return;
				event.preventDefault();
				close();
			}}
			style={full || inWindow ? undefined : { width: layout.width }}
			className={cn(
				"bg-background @container flex min-h-0 min-w-0 flex-col outline-none",
				layout.mode === "full" && "absolute inset-0 z-20",
				inWindow && "relative flex-1",
				layout.mode === "over" &&
					"absolute inset-y-0 right-0 z-20 max-w-full border-l shadow-[-8px_0_24px_-8px_rgb(0_0_0/0.35)]",
				layout.mode === "beside" && "relative shrink-0 border-l",
			)}
		>
			{full || inWindow || wide || !onResize || windowWidth === undefined ? null : (
				<ResizeHandle width={layout.width} window={windowWidth} onResize={onResize} />
			)}
			<TaskWorkContext.Provider value={work}>
				<TaskDock
					task={task}
					sheet={full}
					readOnly={completedCycle(cycles, task) !== undefined}
					away={away}
					onReturn={() => work.go(OVERVIEW)}
					top={
						tabbed && focusedLeaf ? (
							tabsOf(focusedLeaf.pane, view, true, {
								lead: (
									<>
										{back}
										{number}
									</>
								),
								end: (
									<>
										{taskActions ? <AskAgentButton iconOnly className={COARSE} /> : null}
										{windowButton}
										{widen}
										{taskActions ? <PanelMenu task={task} close={close} /> : null}
										{closeButton}
									</>
								),
							})
						) : (
							<header className="flex h-10 shrink-0 items-center gap-1 border-b px-2 pointer-coarse:h-12">
								{back}
								{number}
								<div className="ml-auto flex items-center gap-0.5">
									{taskActions ? <AskAgentButton className="mr-1" /> : null}
									{windowButton}
									{widen}
									{taskActions ? <PanelMenu task={task} close={close} /> : null}
									{closeButton}
								</div>
							</header>
						)
					}
					fill
				>
					{split ? (
						<TaskPanes
							panes={panes}
							onChange={setPanes}
							renderPane={(leaf, focused) => (
								<>
									<div
										aria-label={t("work.pane", {
											number: leaves.findIndex((each) => each.pane === leaf.pane) + 1,
										})}
										role="group"
										aria-current={focused || undefined}
										className={cn(
											"border-t-2",
											focused ? "border-primary/70" : "border-transparent",
										)}
									>
										{tabsOf(leaf.pane, leaf.view, false)}
									</div>
									<PaneDropZone onDrop={(to, where) => dropOn(leaf.pane, to, where)}>
										{content(leaf.view, true)}
									</PaneDropZone>
								</>
							)}
						/>
					) : focusedLeaf ? (
						<PaneDropZone onDrop={(to, where) => dropOn(focusedLeaf.pane, to, where)}>
							{content(view, true)}
						</PaneDropZone>
					) : null}
				</TaskDock>
			</TaskWorkContext.Provider>
		</aside>
	);
}

/** The panes a task's panel last showed here. */
function storedPanes(task: string): Panes {
	const kept = taskWork(task);
	return kept.panes ?? onePane(kept.view ?? OVERVIEW);
}

/**
 * The panel's left edge: drag it, or focus it and use ← and →, to make the
 * panel wider or narrower; double-click it to fit the window again.
 */
function ResizeHandle({
	width,
	window: windowWidth,
	onResize,
}: {
	width: number;
	window: number;
	onResize: (width: number | undefined, done: boolean) => void;
}) {
	const { t } = useTranslation("tasks");
	const { min, max } = panelBounds(windowWidth);
	const clamp = (value: number) => Math.round(Math.min(max, Math.max(min, value)));
	return (
		// oxlint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- a focusable separator is the ARIA way to resize
		<div
			role="separator"
			aria-orientation="vertical"
			aria-label={t("panel.resize")}
			aria-valuemin={min}
			aria-valuemax={max}
			aria-valuenow={width}
			tabIndex={0}
			data-panel-resize
			onPointerDown={(event) => {
				if (event.button !== 0) return;
				event.preventDefault();
				const handle = event.currentTarget;
				const start = event.clientX;
				let last = width;
				handle.setPointerCapture(event.pointerId);
				const move = (moved: PointerEvent) => {
					last = clamp(width + start - moved.clientX);
					onResize(last, false);
				};
				const up = () => {
					handle.removeEventListener("pointermove", move);
					handle.removeEventListener("pointerup", up);
					handle.removeEventListener("pointercancel", up);
					onResize(last, true);
				};
				handle.addEventListener("pointermove", move);
				handle.addEventListener("pointerup", up);
				handle.addEventListener("pointercancel", up);
			}}
			onDoubleClick={() => onResize(undefined, true)}
			onKeyDown={(event) => {
				const step = event.shiftKey ? 64 : 16;
				const next =
					event.key === "ArrowLeft"
						? width + step
						: event.key === "ArrowRight"
							? width - step
							: event.key === "Home"
								? max
								: event.key === "End"
									? min
									: undefined;
				if (next === undefined) return;
				event.preventDefault();
				onResize(clamp(next), true);
			}}
			className="group/resize focus-visible:ring-ring absolute inset-y-0 -left-1 z-10 w-2 cursor-col-resize touch-none outline-none focus-visible:ring-2"
		>
			<span
				aria-hidden
				className="bg-ring/60 absolute inset-y-0 left-[3px] w-0.5 opacity-0 transition-opacity duration-150 group-hover/resize:opacity-100 group-focus-visible/resize:opacity-100 group-active/resize:opacity-100"
			/>
		</div>
	);
}

function PanelMenu({ task, close }: { task: Task; close: () => void }) {
	const { t } = useTranslation("tasks");
	const { remove, moveUnder, pending, cycles } = useActions();
	const frozen = completedCycle(cycles, task) !== undefined;
	const trigger = useRef<HTMLButtonElement>(null);
	// Move under… and Delete open dialogs of their own: the menu leaves the focus to them.
	const handedOn = useRef(false);
	return (
		<DropdownMenu>
			<DropdownMenuTrigger asChild>
				<button
					ref={trigger}
					type="button"
					disabled={pending}
					aria-label={t("task.actions", { title: task.title })}
					title={t("panel.more")}
					className="text-muted-foreground hover:text-foreground hover:bg-accent focus-visible:ring-ring data-[state=open]:bg-accent grid size-6 shrink-0 place-items-center rounded outline-none focus-visible:ring-2 disabled:opacity-40 pointer-coarse:size-8 [&_svg]:size-3.5"
				>
					<Ellipsis />
				</button>
			</DropdownMenuTrigger>
			<DropdownMenuContent
				onCloseAutoFocus={(event) => {
					if (!handedOn.current) return;
					handedOn.current = false;
					event.preventDefault();
				}}
			>
				<CycleMoves task={task} />
				{frozen ? null : (
					<>
						<DropdownMenuItem
							onSelect={() => {
								handedOn.current = true;
								moveUnder(task, trigger.current);
							}}
						>
							<CornerDownRight />
							{t("move.menu")}
						</DropdownMenuItem>
						<DropdownMenuSeparator />
						<DropdownMenuItem
							variant="destructive"
							onSelect={() => {
								handedOn.current = true;
								remove(task, trigger.current, close);
							}}
						>
							<Trash2 />
							{t("task.delete")}
						</DropdownMenuItem>
					</>
				)}
			</DropdownMenuContent>
		</DropdownMenu>
	);
}

/** Header icons take a finger's width on touch screens. */
const COARSE = "pointer-coarse:size-8";

/**
 * Focus never drops to the page when what held it goes (a form closes, a
 * button disappears or is disabled): it moves to the element named by the
 * nearest `data-focus-fallback` around it (an id), else its section's
 * heading, else the panel.
 */
function useFocusRescue(root: RefObject<HTMLElement | null>) {
	useEffect(() => {
		const panel = root.current;
		if (!panel) return;
		let last: HTMLElement | null = null;
		let fallback: string | null = null;
		let heading: HTMLElement | null = null;
		const remember = (element: EventTarget | null) => {
			if (!(element instanceof HTMLElement) || element === panel) return;
			last = element;
			fallback = last.closest("[data-focus-fallback]")?.getAttribute("data-focus-fallback") ?? null;
			heading = last.closest("section")?.querySelector<HTMLElement>("h3[tabindex]") ?? null;
		};
		const focusin = (event: FocusEvent) => remember(event.target);
		// A menu's trigger keeps no focus while its menu is open; it is still
		// where focus belongs when the menu closes.
		const press = (event: PointerEvent) =>
			remember(
				event.target instanceof Element
					? event.target.closest("button, a[href], input, textarea, [tabindex]")
					: null,
			);
		const rescue = () => {
			const active = document.activeElement;
			if (!last || (active && active !== document.body)) return;
			if (last.isConnected && !last.matches(":disabled")) return;
			last = null;
			for (const target of [fallback ? document.getElementById(fallback) : null, heading, panel]) {
				if (!target?.isConnected) continue;
				target.focus();
				if (document.activeElement === target) return;
			}
		};
		const observer = new MutationObserver(rescue);
		observer.observe(panel, {
			childList: true,
			subtree: true,
			attributes: true,
			attributeFilter: ["disabled"],
		});
		panel.addEventListener("focusin", focusin);
		panel.addEventListener("pointerdown", press);
		return () => {
			observer.disconnect();
			panel.removeEventListener("focusin", focusin);
			panel.removeEventListener("pointerdown", press);
		};
	}, [root]);
}

/** Grows a text field with what it holds, so it never scrolls inside the panel. */
function useAutoGrow() {
	const field = useRef<HTMLTextAreaElement>(null);
	// After every render: the text, the panel's width or the font may have changed.
	useLayoutEffect(() => {
		const element = field.current;
		if (!element) return;
		element.style.height = "auto";
		element.style.height = `${element.scrollHeight}px`;
	});
	return field;
}

function TaskBody({ task, drafts }: { task: Task; drafts: TaskDrafts }) {
	const { t } = useTranslation("tasks");
	const { update, cycles, undo, pending } = useActions();
	const frozen = completedCycle(cycles, task) !== undefined;
	const agentEdit = useAgentEdit(task);
	// What an agent just changed is lit for a moment.
	const lit = (...fields: string[]) =>
		cn(
			"transition-colors duration-1000",
			agentEdit && fields.some((field) => agentEdit.fields.includes(field)) && "bg-accent",
		);
	const [stored, setDraft] = useState<TaskDraft>(() => drafts.get(task.id) ?? {});
	// A field that now reads as its draft was saved: the draft is done.
	const draft = pruneDraft(stored, task);
	if (draft !== stored) setDraft(draft);
	const conflicts = draftConflicts(draft, task);

	useEffect(() => {
		if (Object.keys(draft).length) drafts.set(task.id, draft);
		else drafts.delete(task.id);
	}, [draft, drafts, task.id]);

	// What the saves below read: the latest task and draft, even from cleanup.
	const latest = useRef({ task, draft });
	useLayoutEffect(() => {
		latest.current = { task, draft };
	});
	const sent = useRef<Partial<Record<DraftField, { value: string; revision: number }>>>({});
	const save = (field: DraftField) => {
		const { task: current, draft: now } = latest.current;
		const entry = now[field];
		if (!entry || draftConflicts(now, current).includes(field)) return;
		if (field === "title" && !entry.value.trim()) return;
		const last = sent.current[field];
		if (last?.value === entry.value && last.revision === current.revision) return;
		sent.current[field] = { value: entry.value, revision: current.revision };
		update(current, { [field]: entry.value }, () => {
			// Saved: forget the draft even if the panel has moved on.
			const kept = drafts.get(current.id);
			if (kept?.[field]?.value !== entry.value) return;
			const rest = { ...kept };
			delete rest[field];
			if (Object.keys(rest).length) drafts.set(current.id, rest);
			else drafts.delete(current.id);
		});
	};
	const saveRef = useRef(save);
	useLayoutEffect(() => {
		saveRef.current = save;
	});
	// Leaving the task (Esc, another task, closing) saves what can be saved.
	useEffect(
		() => () => {
			saveRef.current("title");
			saveRef.current("description");
		},
		[],
	);

	const edit = (field: DraftField, value: string) =>
		setDraft((previous) => editDraft(previous, field, value, task[field]));
	const resolve = (field: DraftField, keep: boolean) => {
		const entry = draft[field];
		if (!entry) return;
		const next = { ...draft };
		if (keep) next[field] = { value: entry.value, base: task[field] };
		else delete next[field];
		latest.current = { task, draft: next };
		setDraft(next);
		if (keep) save(field);
	};

	const title = draft.title?.value ?? task.title;
	const titleCount = titleLength(title);
	const titleTooLong = titleCount > TITLE_MAX;
	const description = draft.description?.value ?? task.description;
	const titleField = useAutoGrow();
	const [uploading, setUploading] = useState(0);
	const attach = (files: File[]) => {
		setUploading((count) => count + files.length);
		return attachToTask(task.id, files)
			.catch((error: Error) => {
				toastRefusal(error);
				return [];
			})
			.finally(() => setUploading((count) => count - files.length));
	};
	const id = useId();
	const ids = {
		title: `${id}-title`,
		subtaskEntry: `${id}-subtask-entry`,
		link: `${id}-link`,
		sessions: `${id}-sessions`,
		branches: `${id}-branches`,
	};

	return (
		<div className="grid grid-cols-1 gap-6 p-6 @max-[560px]:p-4">
			<div className="grid grid-cols-1 gap-3">
				{frozen ? <FrozenLine task={task} /> : null}
				{agentEdit ? (
					<div
						role="status"
						className="bg-accent flex min-h-8 items-center gap-2 rounded-md px-2 text-xs"
					>
						<span className="min-w-0 flex-1">
							{t("dock.edited", { fields: fieldNames(agentEdit, t) })}
						</span>
						<Button
							size="sm"
							variant="ghost"
							className="h-6 px-2 aria-disabled:opacity-50"
							aria-disabled={pending || agentEdit.revision !== task.revision || undefined}
							onClick={() => {
								if (!pending && agentEdit.revision === task.revision) undo(task);
							}}
						>
							{t("undo.action")}
						</Button>
					</div>
				) : null}
				<Ancestors task={task} />
				{conflicts.includes("title") ? (
					<div data-focus-fallback={ids.title}>
						<Conflict field="title" saved={task.title} resolve={resolve} />
					</div>
				) : null}
				{frozen ? (
					<h2
						id={ids.title}
						className="font-heading text-heading text-xl leading-7 font-bold tracking-[-0.011em] break-words"
					>
						{task.title}
					</h2>
				) : (
					<textarea
						ref={titleField}
						id={ids.title}
						rows={1}
						aria-label={t("task.title")}
						required
						value={title}
						aria-invalid={!title.trim() || titleTooLong || undefined}
						aria-describedby={titleTooLong ? `${ids.title}-too-long` : undefined}
						onChange={(event) => {
							const value = event.target.value;
							// A phone's Enter may come as a new line rather than a key: it saves, as Enter does.
							if (value.includes("\n")) {
								edit("title", value.replace(/\n/g, " ").trimEnd());
								// Once the title has it: leaving the field saves it.
								const field = event.target;
								requestAnimationFrame(() => field.blur());
							} else edit("title", value);
						}}
						onKeyDown={(event) => {
							// Enter saves and stays: a title has one line.
							if (event.key === "Enter" && !event.nativeEvent.isComposing) {
								event.preventDefault();
								if (title.trim() && !titleTooLong) save("title");
							}
						}}
						onBlur={() => {
							// An empty title is never saved: it goes back to the saved one.
							// One too long stays, unsaved, saying so.
							if (!title.trim()) edit("title", task.title);
							else if (!titleTooLong) save("title");
						}}
						className={cn(
							"font-heading text-heading placeholder:text-muted-foreground focus-visible:ring-ring/40 -mx-1 block w-[calc(100%+0.5rem)] resize-none overflow-hidden rounded-md bg-transparent px-1 text-xl leading-7 font-bold tracking-[-0.011em] outline-none focus-visible:ring-2",
							lit("title"),
						)}
					/>
				)}
				{!frozen && titleTooLong ? (
					<p id={`${ids.title}-too-long`} role="alert" className="text-destructive text-xs">
						{t("titleTooLong", { max: TITLE_MAX, count: titleCount })}
					</p>
				) : null}
				{/* Set values in the heading colour; unset ones stay muted. */}
				<div
					className={cn(
						"*:text-heading -mx-1.5 flex flex-wrap items-center gap-1 rounded-md",
						lit("status", "priority", "cycleId", "module", "labels"),
					)}
				>
					{/* In a completed cycle only the cycle changes: moving the task out. */}
					<ReadOnlyChips.Provider value={frozen}>
						<StatusChip task={task} />
						<PriorityChip task={task} />
						<OrganizationChips task={task} />
					</ReadOnlyChips.Provider>
					<CycleChip task={task} />
				</div>
			</div>
			<div className="grid grid-cols-1 gap-2">
				{conflicts.includes("description") ? (
					<div data-focus-fallback={`${id}-description`}>
						<Conflict field="description" saved={task.description} resolve={resolve} />
					</div>
				) : null}
				{frozen && !task.description ? null : (
					<MarkdownEditor
						id={`${id}-description`}
						label={t("task.description")}
						placeholder={t("panel.describe")}
						readOnly={frozen}
						value={frozen ? task.description : description}
						onChange={(value) => edit("description", value)}
						onBlur={() => save("description")}
						onFiles={frozen ? undefined : attach}
						className={cn(
							// Editing, it gets room and a quiet surface; reading, it is just text.
							"-mx-2 min-h-6 rounded-lg border border-transparent px-2 py-1 text-sm leading-6 transition-[background-color,border-color] duration-150",
							!frozen &&
								"hover:bg-accent/30 has-[.cm-focused]:border-border has-[.cm-focused]:bg-muted/30 has-[.cm-focused]:py-2 [&_.cm-focused_.cm-content]:min-h-36",
							lit("description"),
						)}
					/>
				)}
			</div>
			{uploading ? (
				<p role="status" className="text-muted-foreground -mt-4 text-xs">
					{t("panel.attaching", { count: uploading })}
				</p>
			) : null}
			<TaskFields task={task} frozen={frozen} ids={ids} />
			<Activity task={task} />
		</div>
	);
}

type FieldKind = "links";

/**
 * A task's fields below its description. Sub-tasks (with their add row) and
 * agent sessions always show; links show with something in them, or once
 * added from "Add field". Plugins' fields will join the same menu.
 */
function TaskFields({
	task,
	frozen,
	ids,
}: {
	task: Task;
	frozen: boolean;
	ids: { subtaskEntry: string; link: string; sessions: string; branches: string };
}) {
	const { t } = useTranslation("tasks");
	const { openBranch } = useActions();
	const flag = useFeatureFlags();
	// Off, Reviews' requests are refused: the task lists none.
	const reviewsOn = flag("git") && flag("reviews", false);
	const references = useReferences(task.id).list.data;
	const [added, setAdded] = useState<FieldKind | null>(null);
	const [addingLink, setAddingLink] = useState(false);
	const has: Record<FieldKind, boolean> = {
		// Branches show in their own field.
		links: Boolean(references?.source || references?.links.some((link) => link.kind !== "branch")),
	};
	const shown = (kind: FieldKind) =>
		has[kind] || added === kind || (kind === "links" && addingLink);
	// Sub-tasks, branches and agent sessions are always there: any task can be
	// split, or worked on.
	const missing = (["links"] as const).filter((kind) => !shown(kind));
	const focusNext = useRef<FieldKind | null>(null);
	const add = (kind: FieldKind) => {
		focusNext.current = kind;
		setAdded(kind);
		if (kind === "links") setAddingLink(true);
	};
	return (
		<div role="group" aria-label={t("fields.label")} className="grid grid-cols-1 gap-6">
			<div data-focus-fallback={ids.subtaskEntry} className="contents">
				<TaskSubtasks task={task} frozen={frozen} entryId={ids.subtaskEntry} />
			</div>
			<TaskBranches
				key={`branches-${task.id}`}
				task={task}
				readOnly={frozen}
				headingId={ids.branches}
				onOpenBranch={openBranch}
			/>
			{reviewsOn ? <TaskReviews key={`reviews-${task.id}`} task={task} readOnly={frozen} /> : null}
			<div data-focus-fallback={ids.link} className="contents">
				<TaskExternalLinks
					taskId={task.id}
					adding={addingLink}
					onAddingChange={(adding) => {
						setAddingLink(adding);
						if (!adding && added === "links") setAdded(null);
					}}
					readOnly={frozen}
				/>
			</div>
			<TaskAgents
				key={task.id}
				projectId={task.projectId}
				task={task}
				readOnly={frozen}
				headingId={ids.sessions}
				optional={false}
			/>
			{frozen || !missing.length ? null : (
				<div className="-mx-2.5" data-focus-fallback={ids.link}>
					<DropdownMenu>
						<DropdownMenuTrigger asChild>
							<Button
								id={ids.link}
								size="sm"
								variant="ghost"
								className="text-muted-foreground"
								title={t("fields.hint")}
							>
								<Plus aria-hidden />
								{t("fields.add")}
							</Button>
						</DropdownMenuTrigger>
						<DropdownMenuContent
							align="start"
							// The new field takes the focus, not the menu's button.
							onCloseAutoFocus={(event) => {
								const kind = focusNext.current;
								if (!kind) return;
								focusNext.current = null;
								event.preventDefault();
								requestAnimationFrame(() =>
									document.querySelector<HTMLElement>(`[data-field-focus="${kind}"]`)?.focus(),
								);
							}}
						>
							{missing.map((kind) => {
								const Icon = FIELD_ICONS[kind];
								return (
									<DropdownMenuItem key={kind} onSelect={() => add(kind)}>
										<Icon />
										{t(`fields.${kind}`)}
									</DropdownMenuItem>
								);
							})}
						</DropdownMenuContent>
					</DropdownMenu>
				</div>
			)}
		</div>
	);
}

const FIELD_ICONS = { links: Link2 } as const;

/** The completed cycle a task stays in, if it is in one: then it only reads. */
function completedCycle(cycles: TaskCycle[], task: Task) {
	return cycles.find((cycle) => cycle.id === task.cycleId && cycle.state === "completed");
}

/** Says why the panel only reads, with the way back: reopening the cycle. */
function FrozenLine({ task }: { task: Task }) {
	const { t } = useTranslation("tasks");
	const { cycles } = useActions();
	const edit = useEditCycles(task.projectId, useRefreshTasks(task.projectId));
	const cycle = completedCycle(cycles, task);
	if (!cycle) return null;
	return (
		<p className="text-muted-foreground flex flex-wrap items-center gap-x-1.5 text-xs">
			<CircleCheck aria-hidden className="size-3.5 shrink-0" />
			<span>{t("cycle.inCompleted", { name: cycle.name })}</span>
			<span aria-hidden>·</span>
			<button
				type="button"
				disabled={edit.isPending}
				onClick={() => edit.mutate({ kind: "reopen", id: cycle.id })}
				className="text-heading focus-visible:ring-ring rounded font-medium underline-offset-2 outline-none hover:underline focus-visible:ring-2 disabled:opacity-60"
			>
				{t("cycle.reopen")}
			</button>
		</p>
	);
}

/**
 * The panel's breadcrumb: every task above this one, the top first
 * (`#4 › #12 › #31`); a long path folds its middle into "…", which unfolds.
 */
function Ancestors({ task }: { task: Task }) {
	const { t } = useTranslation("tasks");
	const { items, open } = useActions();
	const [full, setFull] = useState(false);
	const path = ancestorsOf(task, items);
	if (!path.length) return null;
	const folded = !full && path.length > 3;
	const shown = folded ? [path[0], null, ...path.slice(-2)] : path;
	const last = path.at(-1);
	return (
		<nav aria-label={t("panel.ancestors")} className="min-w-0">
			<ol className="text-muted-foreground flex min-w-0 items-center gap-1 text-xs">
				<CornerLeftUp aria-hidden className="size-3.5 shrink-0" />
				{shown.map((item, index) => (
					<li key={item?.id ?? "fold"} className="flex min-w-0 items-center gap-1">
						{index > 0 ? <span aria-hidden>›</span> : null}
						{item ? (
							<button
								type="button"
								onClick={() => open(item.id)}
								title={item.title}
								aria-label={t("panel.parent", { number: item.number, title: item.title })}
								className="hover:text-foreground focus-visible:ring-ring flex min-w-0 items-center gap-1.5 rounded outline-none focus-visible:ring-2"
							>
								<span className="font-mono">#{item.number}</span>
								{/* The nearest parent says its title too, as far as it fits. */}
								{item === last ? <span className="truncate">{item.title}</span> : null}
							</button>
						) : (
							<button
								type="button"
								onClick={() => setFull(true)}
								aria-label={t("panel.showAncestors", { count: path.length - 3 })}
								title={t("panel.showAncestors", { count: path.length - 3 })}
								className="hover:text-foreground focus-visible:ring-ring rounded px-0.5 outline-none focus-visible:ring-2"
							>
								…
							</button>
						)}
					</li>
				))}
			</ol>
		</nav>
	);
}

/** Someone else saved the field meanwhile: their version, and a choice. */
function Conflict({
	field,
	saved,
	resolve,
}: {
	field: DraftField;
	saved: string;
	resolve: (field: DraftField, keep: boolean) => void;
}) {
	const { t } = useTranslation("tasks");
	return (
		<div role="alert" className="border-border grid gap-2 rounded-lg border p-3 text-sm">
			<p>{t(field === "title" ? "panel.conflictTitle" : "panel.conflictDescription")}</p>
			<p className="text-muted-foreground max-h-32 overflow-auto break-words whitespace-pre-wrap">
				{saved || t("panel.empty")}
			</p>
			<div className="flex flex-wrap gap-2">
				<Button size="sm" variant="outline" onClick={() => resolve(field, true)}>
					{t("task.keepDraft")}
				</Button>
				<Button size="sm" variant="ghost" onClick={() => resolve(field, false)}>
					{t("panel.takeTheirs")}
				</Button>
			</div>
		</div>
	);
}

/** Changes by one actor within a few minutes read as one entry. */
const GROUP_WITHIN = 5 * 60_000;
/** Entries shown before "Show more". */
const SHOWN = 3;

interface ActivityGroup {
	actor: TaskActivity["actor"];
	events: TaskActivity[];
}

function groupActivity(events: readonly TaskActivity[]): ActivityGroup[] {
	const groups: ActivityGroup[] = [];
	for (const event of events) {
		const last = groups.at(-1);
		const previous = last?.events.at(-1);
		if (
			last &&
			previous &&
			last.actor.kind === event.actor.kind &&
			last.actor.id === event.actor.id &&
			Date.parse(previous.at) - Date.parse(event.at) < GROUP_WITHIN
		)
			last.events.push(event);
		else groups.push({ actor: event.actor, events: [event] });
	}
	return groups;
}

/**
 * The task's activity, newest first: who did what, a quiet timeline. Close
 * changes by the same person or agent read as one entry; the latest few
 * show, the rest unfold. Undo takes back the latest change.
 */
function Activity({ task }: { task: Task }) {
	const { t } = useTranslation("tasks");
	const { pending, undo } = useActions();
	const [expanded, setExpanded] = useState(false);
	const history = useTaskHistory(task.id);
	const events = history.data ?? [];
	const latest = events[0];
	const undoable = latest && (latest.fields.length > 0 || latest.kind === "created");
	const blocked = pending || latest?.revision !== task.revision;
	const groups = groupActivity(events);
	const shown = expanded ? groups : groups.slice(0, SHOWN);
	const hidden = groups.length - shown.length;
	const now = useNow();
	const heading = `task-activity-${task.id}`;
	return (
		<section aria-labelledby={heading} className="grid grid-cols-1 gap-3 border-t pt-5">
			<div className="flex min-h-7 items-center gap-2">
				<h3 id={heading} tabIndex={-1} className="text-heading text-sm font-semibold outline-none">
					{t("task.history")}
				</h3>
				{undoable ? (
					// Never disabled while it works: focus stays on it.
					<Button
						size="sm"
						variant="ghost"
						className="text-muted-foreground ml-auto aria-disabled:opacity-50"
						aria-disabled={blocked || undefined}
						onClick={() => {
							if (!blocked) undo(task);
						}}
					>
						<Undo2 aria-hidden />
						{t("task.undo")}
					</Button>
				) : null}
			</div>
			{history.error && (
				<p role="alert" className="text-destructive text-xs">
					{history.error.message}
				</p>
			)}
			<ol data-focus-fallback={heading} className="relative grid grid-cols-1 gap-4">
				{/* The timeline's thread, behind the avatars. */}
				{shown.length > 1 ? (
					<span aria-hidden className="absolute inset-y-3 left-[11px] border-l" />
				) : null}
				{shown.map((group) => (
					<ActivityEntry key={group.events[0]?.revision} group={group} now={now} />
				))}
			</ol>
			{hidden > 0 || expanded ? (
				<button
					type="button"
					aria-expanded={expanded}
					onClick={() => setExpanded(!expanded)}
					className="text-muted-foreground hover:text-foreground focus-visible:ring-ring flex min-h-6 items-center gap-1 justify-self-start rounded pr-1 pl-8 text-xs outline-none focus-visible:ring-2 pointer-coarse:min-h-8"
				>
					<ChevronDown
						aria-hidden
						className={cn("size-3.5 transition-transform", expanded && "rotate-180")}
					/>
					{expanded ? t("activity.showLess") : t("activity.showAll", { count: hidden })}
				</button>
			) : null}
		</section>
	);
}

function ActivityEntry({ group, now }: { group: ActivityGroup; now: number }) {
	const { t } = useTranslation("tasks");
	const { sessions } = useSessionIndex();
	const first = group.events[0];
	if (!first) return null;
	const agent = group.actor.kind === "session";
	const session = agent ? sessions.find((each) => each.id === group.actor.id) : undefined;
	const name = agent ? (session?.title ?? t("activity.agent")) : t("activity.you");
	return (
		<li className="relative flex min-w-0 gap-2.5">
			<span
				aria-hidden
				className={cn(
					"bg-background relative grid size-6 shrink-0 place-items-center rounded-full border",
					agent ? "text-heading" : "text-muted-foreground",
				)}
			>
				{agent ? <Bot className="size-3.5" /> : <User className="size-3.5" />}
			</span>
			<div className="grid min-w-0 flex-1 gap-1 pt-0.5">
				<p className="flex min-w-0 items-baseline gap-2 text-xs">
					<span className="text-heading min-w-0 truncate font-medium" title={name}>
						{name}
					</span>
					<time
						dateTime={first.at}
						title={formatDate(first.at, {
							dateStyle: "medium",
							timeStyle: "short",
						})}
						className="text-muted-foreground ml-auto shrink-0 tabular-nums"
					>
						{agoInWords(first.at, now)}
					</time>
				</p>
				<ul className="grid gap-1">
					{group.events.map((event) => (
						<li key={event.revision} className="text-muted-foreground min-w-0 text-xs leading-5">
							{event.changes?.length ? (
								<span className="flex flex-wrap items-center gap-x-3 gap-y-1">
									{event.changes.map((change) => (
										<ChangeLine key={change.field} change={change} />
									))}
									{otherFields(event, t)}
								</span>
							) : (
								describe(event, t)
							)}
						</li>
					))}
				</ul>
			</div>
		</li>
	);
}

/** "Status: ◌ To Do → ◐ In Progress", as chips. */
function ChangeLine({ change }: { change: TaskActivityChange }) {
	const { t } = useTranslation("tasks");
	const chip = (value: string) => (
		<span className="bg-muted/60 text-heading inline-flex h-5 items-center gap-1 rounded px-1.5">
			{change.field === "status" && isStatus(value) ? <StatusIcon status={value} /> : null}
			{change.field === "priority" && isPriority(value) ? <PriorityIcon priority={value} /> : null}
			{change.field === "status" && isStatus(value)
				? t(`status.${value}`)
				: change.field === "priority" && isPriority(value)
					? t(`priority.${value}`)
					: value}
		</span>
	);
	return (
		<span className="inline-flex flex-wrap items-center gap-1">
			<span>{change.field === "status" ? t("task.status") : t("task.priority")}</span>
			{chip(change.from)}
			<ArrowRight aria-label="→" className="size-3" />
			{chip(change.to)}
		</span>
	);
}

/** The rest of what an event with value changes changed: "and the title". */
function otherFields(event: TaskActivity, t: ReturnType<typeof useTranslation<"tasks">>["t"]) {
	// A status change moves the task in its new column too: that says nothing more.
	const covered = new Set(["sortKey", ...(event.changes?.map((change) => change.field) ?? [])]);
	const rest = { ...event, fields: event.fields.filter((field) => !covered.has(field)) };
	return rest.fields.length ? <span>{describe(rest, t)}</span> : null;
}

const isStatus = (value: string): value is TaskStatus =>
	(STATUSES as readonly string[]).includes(value);
const isPriority = (value: string): value is TaskPriority =>
	(PRIORITIES as readonly string[]).includes(value);

/** The time now, kept to the half minute: for "5 min ago" that keeps up. */
function useNow() {
	const [now, setNow] = useState(() => Date.now());
	useEffect(() => {
		const id = window.setInterval(() => setNow(Date.now()), 30_000);
		return () => window.clearInterval(id);
	}, []);
	return now;
}

const FIELDS = [
	"title",
	"description",
	"status",
	"priority",
	"cycleId",
	"sortKey",
	"module",
	"labels",
	"criteria",
	"parentId",
	"links",
	"sessions",
	"deleted",
] as const;

/** The fields an activity changed, in words: "status and priority". */
function fieldNames(
	event: TaskActivity,
	t: ReturnType<typeof useTranslation<"tasks">>["t"],
): string {
	return formatList(
		event.fields
			.filter((field): field is (typeof FIELDS)[number] =>
				(FIELDS as readonly string[]).includes(field),
			)
			.map((field) => t(`history.field.${field}`)),
	);
}

/**
 * The latest change an agent made to the task since it opened here, for a
 * few seconds: the details light what changed and offer Undo.
 */
function useAgentEdit(task: Task): TaskActivity | undefined {
	const history = useTaskHistory(task.id);
	const latest = history.data?.[0];
	// What agents did before the task opened is history, not news.
	const [since] = useState(task.revision);
	const [faded, setFaded] = useState<number>();
	const fresh =
		latest &&
		latest.actor.kind === "session" &&
		latest.kind === "edited" &&
		latest.revision > since &&
		latest.revision !== faded
			? latest
			: undefined;
	useEffect(() => {
		if (!fresh) return;
		const id = window.setTimeout(() => setFaded(fresh.revision), 8000);
		return () => window.clearTimeout(id);
	}, [fresh]);
	return fresh;
}

/** An activity line in words: "Changed status and priority". */
function describe(event: TaskActivity, t: ReturnType<typeof useTranslation<"tasks">>["t"]): string {
	// A move between cycles names where it went, as it was called then.
	if (event.kind === "edited" && event.cycle && event.fields.join() === "cycleId")
		return event.cycle.id
			? t("history.movedTo", { name: event.cycle.name ?? "" })
			: t("history.movedToBacklog");
	const fields = fieldNames(event, t);
	switch (event.kind) {
		case "created":
			return t("history.created");
		case "deleted":
			return t("history.deleted");
		case "restored":
			return t("history.restored");
		case "linked":
			return t("history.linked");
		case "unlinked":
			return t("history.unlinked");
		case "undone":
			return fields ? t("history.undone", { fields }) : t("history.undoneSome");
		default:
			return fields ? t("history.edited", { fields }) : t("history.editedSome");
	}
}
