import { cn } from "cn";
import {
	AppWindow,
	ArrowDown,
	ArrowUp,
	CalendarRange,
	CornerDownRight,
	Ellipsis,
	ListChecks,
	Inbox,
	ListPlus,
	PanelRightOpen,
	Trash2,
} from "lucide-react";
import {
	createContext,
	useContext,
	useRef,
	useState,
	useSyncExternalStore,
	type DragEvent,
} from "react";

import type { useTaskActions } from "@/modules/tasks/task/api";
import {
	descendantsOf,
	placeAfter,
	sectionKey,
	type TaskFilters,
} from "@/modules/tasks/task/model";
import type { Task, TaskCycle, TaskPatch, TaskStatus } from "@/shared/api/generated/ahab.schemas";
import { useTranslation } from "@/shared/i18n";
import {
	DropdownMenu,
	DropdownMenuTrigger,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuSeparator,
	DropdownMenuSub,
	DropdownMenuSubContent,
	DropdownMenuSubTrigger,
} from "@/shared/ui/dropdown-menu";

type Actions = ReturnType<typeof useTaskActions> & {
	setDropTarget: (key: string | null) => void;
	items: Task[];
	/** Deleted tasks, when loaded: a sub-task names its deleted parent. */
	deletedTasks: Task[];
	childrenByParent: Map<string, Task[]>;
	open: (id: string) => void;
	/** The project's cycles, in order. */
	cycles: TaskCycle[];
	/** What the window is filtered to, and the search: a task made here may not show. */
	filters: TaskFilters;
	query: string;
	/** Clears the filters and the search. */
	clearFilters: () => void;
	/** Says a task is about to move to another place (`place`, a Module): the view keeps its place. */
	expectMove?: (task: Task, place?: string) => void;
	/**
	 * Deletes a task, asking first whether its sub-tasks go too; `from` (what
	 * asked) gets the focus back if nothing is deleted; `after` hears it done.
	 */
	remove: (task: Task, from: HTMLElement | null, after?: () => void) => void;
	/** Move under…: picks a new parent for a task, or the top level. */
	moveUnder: (task: Task, from: HTMLElement | null) => void;
	/** Selects a task or lets it go (`toggle`), or the tasks from the last one picked to it (`range`). */
	check: (id: string, how: "toggle" | "range") => void;
	/** Opens a review's comparison in its window, where the workbench can. */
	/** Opens a branch's page in the Git panel; absent outside the workbench. */
	openBranch?: (repository: string, branch: string) => void;
	/** Opens a task's details in a window of its own; absent outside the workbench. */
	openWindow?: (id: string) => void;
};
export const TaskActionsContext = createContext<Actions | null>(null);
export function useActions() {
	const value = useContext(TaskActionsContext);
	if (!value) throw new Error("Missing Tasks window");
	return value;
}

/**
 * What marks a few rows and changes often: the task open in the panel, those
 * selected to change together, where a dragged task would drop. Kept apart
 * from the actions, so a row redraws only when its own mark changes.
 */
interface TaskMarks {
	/** The task open in the panel, if any. */
	selected: string | null;
	/** The tasks selected to change together. */
	checked: ReadonlySet<string>;
	/** A task's id, a nest key or a section's key, while a task is dragged over it. */
	dropTarget: string | null;
}

export interface TaskMarksStore {
	get: () => TaskMarks;
	set: (marks: TaskMarks) => void;
	subscribe: (listener: () => void) => () => void;
}

export function createTaskMarks(): TaskMarksStore {
	let marks: TaskMarks = { selected: null, checked: new Set(), dropTarget: null };
	const listeners = new Set<() => void>();
	return {
		get: () => marks,
		set: (next) => {
			if (
				next.selected === marks.selected &&
				next.checked === marks.checked &&
				next.dropTarget === marks.dropTarget
			)
				return;
			marks = next;
			for (const listener of listeners) listener();
		},
		subscribe: (listener) => {
			listeners.add(listener);
			return () => listeners.delete(listener);
		},
	};
}

export const TaskMarksContext = createContext<TaskMarksStore>(createTaskMarks());

/** One answer about the marks, redrawing only when it changes. */
function useMarks<T>(pick: (marks: TaskMarks) => T): T {
	const store = useContext(TaskMarksContext);
	return useSyncExternalStore(store.subscribe, () => pick(store.get()));
}

/** Whether `id` is the task open in the panel. */
export function useIsSelected(id: string) {
	return useMarks((marks) => marks.selected === id);
}

/** Whether `id` is selected to change with others. */
export function useIsChecked(id: string) {
	return useMarks((marks) => marks.checked.has(id));
}

/** Whether any task is selected to change together: every row then has its box. */
export function useChecking() {
	return useMarks((marks) => marks.checked.size > 0);
}

/** Where a dragged task would go, as `key` (before it) or `nest` (under it) say. */
function useDropMark(key: string, nest?: string) {
	return useMarks((marks) =>
		marks.dropTarget === key ? "active" : nest && marks.dropTarget === nest ? "nest" : null,
	);
}

/**
 * A middle click on a task (as on a link, for a new tab) opens it in a
 * window of its own, where the workbench can; spread on what opens a task.
 */
export function useOpenInWindow(id: string) {
	const openWindow = useContext(TaskActionsContext)?.openWindow;
	if (!openWindow) return {};
	return {
		onAuxClick: (event: React.MouseEvent) => {
			if (event.button !== 1) return;
			event.preventDefault();
			openWindow(id);
		},
		// Without this, a middle click may start scrolling instead.
		onMouseDown: (event: React.MouseEvent) => {
			if (event.button === 1) event.preventDefault();
		},
	};
}

/** Opens a task in the panel; absent outside a Tasks window. */
export function useTaskOpener(): ((id: string) => void) | undefined {
	return useContext(TaskActionsContext)?.open;
}

const DRAG_TYPE = "application/x-ahab-task";
// The task being dragged: a drag's data cannot be read until the drop.
let dragging: Task | null = null;
export function startDrag(event: DragEvent, task: Task) {
	event.dataTransfer.setData(DRAG_TYPE, task.id);
	event.dataTransfer.effectAllowed = "move";
	dragging = task;
}

/** The drop target that makes the dragged task a sub-task of `task`. */
function nestKey(task: Task) {
	return `nest:${task.id}`;
}

/**
 * Whether dropping `moved` on `target` at the pointer makes it `target`'s
 * sub-task: over the lower half of a task (the upper half places it
 * before), when that changes its parent and makes no loop.
 */
function nests(event: DragEvent, moved: Task | null | undefined, target: Task, items: Task[]) {
	if (!moved || moved.id === target.id || moved.parentId === target.id) return false;
	const box = (event.currentTarget as Element).getBoundingClientRect();
	if (event.clientY < box.top + box.height / 2) return false;
	return !descendantsOf(moved, items).some((task) => task.id === target.id);
}

/**
 * A Board drop: on a card's upper half, before it (whatever its status); on
 * its lower half, under it; on a column, after the column's `last` card, or
 * (an empty or folded column) only the status, the task keeping its place.
 */
export function useDrop(status: TaskStatus, before?: Task, last?: Task) {
	const { items, update, setDropTarget } = useActions();
	const key = before?.id ?? status;
	const mark = useDropMark(key, before && nestKey(before));
	return {
		"data-drop-active": mark === "active" || undefined,
		"data-drop-nest": mark === "nest" || undefined,
		onDragOver(event: DragEvent) {
			if (event.dataTransfer.types.includes(DRAG_TYPE)) {
				event.preventDefault();
				event.stopPropagation();
				setDropTarget(before && nests(event, dragging, before, items) ? nestKey(before) : key);
				event.dataTransfer.dropEffect = "move";
			}
		},
		onDrop(event: DragEvent) {
			const id = event.dataTransfer.getData(DRAG_TYPE);
			if (!id) return;
			event.preventDefault();
			setDropTarget(null);
			event.stopPropagation();
			dragging = null;
			const item = items.find((task) => task.id === id);
			if (!item || id === before?.id) return;
			if (before && nests(event, item, before, items)) update(item, { parentId: before.id });
			else if (before) update(item, { status, beforeId: before.id });
			else if (last && last.id !== item.id)
				update(item, { status, ...placeAfter(last, item, items) });
			else if (item.status !== status) update(item, { status });
		},
	};
}

/**
 * A List section's drops: a task dropped on the section goes into its cycle
 * (or the Backlog), keeping its place; dropped on a row's upper half, it also
 * goes before that row, whatever their statuses (tasks share one order); on
 * its lower half, it becomes that row's sub-task.
 */
export function useSectionDrop(cycleId: string | null, before?: Task) {
	const { items, update, setDropTarget } = useActions();
	const key = before?.id ?? sectionKey(cycleId);
	const mark = useDropMark(key, before && nestKey(before));
	return {
		"data-drop-active": mark === "active" || undefined,
		"data-drop-nest": mark === "nest" || undefined,
		onDragOver(event: DragEvent) {
			if (event.dataTransfer.types.includes(DRAG_TYPE)) {
				event.preventDefault();
				event.stopPropagation();
				// Over a row's lower half, the row lights up: the task goes under
				// it. Over its upper half, a line marks where it goes; over the
				// section, it only changes cycle, and the section lights up.
				const nesting = before && nests(event, dragging, before, items);
				// A sub-task only leaves its parent's cycle by going under another task.
				if (!nesting && dragging && leavesParentCycle(dragging, cycleId)) {
					setDropTarget(null);
					event.dataTransfer.dropEffect = "none";
					return;
				}
				setDropTarget(nesting ? nestKey(before) : (before?.id ?? sectionKey(cycleId)));
				event.dataTransfer.dropEffect = "move";
			}
		},
		onDrop(event: DragEvent) {
			const id = event.dataTransfer.getData(DRAG_TYPE);
			if (!id) return;
			event.preventDefault();
			event.stopPropagation();
			setDropTarget(null);
			dragging = null;
			const item = items.find((task) => task.id === id);
			if (!item || id === before?.id) return;
			if (before && nests(event, item, before, items)) {
				update(item, { parentId: before.id });
				return;
			}
			if (leavesParentCycle(item, cycleId)) return;
			const patch: Omit<TaskPatch, "revision"> = {};
			if ((item.cycleId ?? null) !== cycleId) patch.cycleId = cycleId;
			if (before) patch.beforeId = before.id;
			if (Object.keys(patch).length) update(item, patch);
		},
	};
}

/** Whether dropping `task` in the section of `cycleId` would take a sub-task out of its parent's cycle. */
function leavesParentCycle(task: Task, cycleId: string | null) {
	return Boolean(task.parentId) && (task.cycleId ?? null) !== cycleId;
}

/**
 * "Move to cycle ▸" (the open cycles it is not in) and "Move to Backlog", for
 * a task's menus; for a sub-task, a line saying it follows its parent.
 */
export function CycleMoves({
	task,
	onMoved,
}: {
	task: Task;
	/** After a move, with the key of the section it went to. */
	onMoved?: (section: string) => void;
}) {
	const { t } = useTranslation("tasks");
	const { update, cycles, items } = useActions();
	const move = (cycleId: string | null) => {
		update(task, { cycleId });
		onMoved?.(sectionKey(cycleId));
	};
	// A sub-task goes where its parent goes.
	const parent = task.parentId ? items.find((item) => item.id === task.parentId) : undefined;
	if (parent)
		return (
			<DropdownMenuItem disabled>
				<CalendarRange />
				{t("cycle.followsParent", { number: parent.number })}
			</DropdownMenuItem>
		);
	const open = cycles.filter((cycle) => cycle.state !== "completed" && cycle.id !== task.cycleId);
	return (
		<>
			{open.length ? (
				<DropdownMenuSub>
					<DropdownMenuSubTrigger>
						<CalendarRange />
						{t("cycle.moveTo")}
					</DropdownMenuSubTrigger>
					<DropdownMenuSubContent>
						{open.map((cycle) => (
							<DropdownMenuItem key={cycle.id} onSelect={() => move(cycle.id)}>
								<span className="truncate">{cycle.name}</span>
							</DropdownMenuItem>
						))}
					</DropdownMenuSubContent>
				</DropdownMenuSub>
			) : null}
			{task.cycleId ? (
				<DropdownMenuItem onSelect={() => move(null)}>
					<Inbox />
					{t("cycle.moveToBacklog")}
				</DropdownMenuItem>
			) : null}
		</>
	);
}

/**
 * After a row moves to another section, the focus follows it there; if it
 * does not show there (folded, or filtered out), it goes to the row that
 * came after it.
 */
function followRow(from: HTMLElement, taskId: string, section: string) {
	const frame = from.closest<HTMLElement>("[data-task-window]");
	if (!frame) return;
	const rows = [...frame.querySelectorAll<HTMLElement>("li[data-task-id]")];
	const at = rows.findIndex((row) => row.dataset.taskId === taskId);
	const next = rows.slice(at + 1).find((row) => row.dataset.taskId !== taskId)?.dataset.taskId;
	let tries = 0;
	const step = () => {
		const row = frame.querySelector<HTMLElement>(
			`[data-section="${CSS.escape(section)}"] [data-task-id="${CSS.escape(taskId)}"] [data-task-open]`,
		);
		if (row) {
			row.focus();
			// The menu, closing as the row moves, may take the focus back: take it again.
			setTimeout(() => {
				if (row.isConnected && document.activeElement !== row) row.focus();
			}, 80);
			return;
		}
		if (++tries < 30) return void requestAnimationFrame(step);
		frame
			.querySelector<HTMLElement>(
				next ? `[data-task-id="${CSS.escape(next)}"] [data-task-open]` : "[data-task-open]",
			)
			?.focus();
	};
	requestAnimationFrame(step);
}

/**
 * After a row is deleted, the focus goes to the row after it (the one before,
 * if it was last) once it has gone. `alsoGone` are rows going with it (its
 * sub-tasks), passed over even while they still show.
 */
export function leaveRow(from: HTMLElement, taskId: string, alsoGone: readonly string[] = []) {
	const frame = from.closest<HTMLElement>("[data-task-window]");
	if (!frame) return;
	const rows = [...frame.querySelectorAll<HTMLElement>("li[data-task-id], article[data-task-id]")];
	const at = rows.findIndex((row) => row.dataset.taskId === taskId);
	const going = new Set([taskId, ...alsoGone]);
	const others = (list: HTMLElement[]) =>
		list.filter((row) => !going.has(row.dataset.taskId ?? ""));
	const near = [...others(rows.slice(at + 1)), ...others(rows.slice(0, at)).toReversed()];
	// With no row left, its section's toggle (the List), or the empty
	// state's first action once nothing is left at all.
	const section = from.closest<HTMLElement>("[data-section]")?.dataset.section;
	const instead = [
		section === undefined ? "" : `[data-section="${CSS.escape(section)}"] [data-section-toggle]`,
		"[data-empty-start]",
	].filter(Boolean);
	const until = performance.now() + 10000;
	const step = () => {
		const gone = [...going].every(
			(id) => !frame.querySelector(`[data-task-id="${CSS.escape(id)}"]`),
		);
		if (!gone) {
			if (performance.now() < until) requestAnimationFrame(step);
			return;
		}
		const target = near
			.map((row) =>
				frame.querySelector<HTMLElement>(
					`[data-task-id="${CSS.escape(row.dataset.taskId ?? "")}"] [data-task-open]`,
				),
			)
			.find(Boolean);
		if (target) return target.focus();
		const fallback = instead
			.map((selector) => frame.querySelector<HTMLElement>(selector))
			.find(Boolean);
		if (fallback) fallback.focus();
		// The empty state may come a frame later.
		else if (performance.now() < until) requestAnimationFrame(step);
	};
	requestAnimationFrame(step);
}

/**
 * A task's actions behind ⋯; `className` places and reveals the trigger.
 * `readOnly` (a completed cycle's task) leaves only Open.
 */
interface TaskMenuProps {
	task: Task;
	peers: Task[];
	className?: string;
	readOnly?: boolean;
	/** Opens a row to add sub-tasks under it, where the menu offers it. */
	onAddSubtask?: () => void;
}

const MENU_BUTTON =
	"text-muted-foreground hover:text-foreground hover:bg-accent focus-visible:ring-ring data-[state=open]:bg-accent grid size-6 shrink-0 place-items-center rounded outline-none focus-visible:ring-2 pointer-coarse:size-8";

/**
 * A task's ⋯: a plain button until first used, then the menu, open. Every
 * row and card has one, and a menu's machinery costs more than the button.
 */
export function TaskMenu(props: TaskMenuProps) {
	const { t } = useTranslation("tasks");
	const { pending } = useActions();
	const [live, setLive] = useState(false);
	if (live) return <OpenedTaskMenu {...props} />;
	return (
		<button
			type="button"
			disabled={pending}
			aria-label={t("task.actions", { title: props.task.title })}
			aria-haspopup="menu"
			aria-expanded={false}
			data-state="closed"
			className={cn(MENU_BUTTON, props.className)}
			onClick={() => setLive(true)}
			onKeyDown={(event) => {
				// As a menu's button does: the arrow opens it too.
				if (event.key !== "ArrowDown") return;
				event.preventDefault();
				setLive(true);
			}}
		>
			<Ellipsis className="size-4" />
		</button>
	);
}

/** The menu itself, open as it first shows: it was asked for. */
function OpenedTaskMenu({ task, peers, className, readOnly = false, onAddSubtask }: TaskMenuProps) {
	const { t } = useTranslation("tasks");
	const { pending, open, remove, moveUnder, check, openWindow } = useActions();
	const checked = useIsChecked(task.id);
	const [menuOpen, setMenuOpen] = useState(true);
	const trigger = useRef<HTMLButtonElement>(null);
	// A move takes the row away (and this menu with it): the focus follows the row.
	const moved = useRef(false);
	// Up and down step through the one order, whatever the status.
	const siblings = menuOpen ? peers : [];
	const index = siblings.findIndex((item) => task.id === item.id);
	return (
		<DropdownMenu open={menuOpen} onOpenChange={setMenuOpen}>
			<DropdownMenuTrigger asChild>
				<button
					ref={trigger}
					type="button"
					disabled={pending}
					aria-label={t("task.actions", { title: task.title })}
					className={cn(MENU_BUTTON, className)}
				>
					<Ellipsis className="size-4" />
				</button>
			</DropdownMenuTrigger>
			<DropdownMenuContent
				onCloseAutoFocus={(event) => {
					if (!moved.current) return;
					moved.current = false;
					event.preventDefault();
				}}
			>
				{readOnly ? (
					<DropdownMenuItem onSelect={() => open(task.id)}>
						<PanelRightOpen />
						{t("task.open")}
					</DropdownMenuItem>
				) : null}
				{openWindow ? (
					<DropdownMenuItem onSelect={() => openWindow(task.id)}>
						<AppWindow />
						{t("task.openWindow")}
					</DropdownMenuItem>
				) : null}
				{readOnly ? null : (
					<>
						{onAddSubtask ? (
							<DropdownMenuItem
								onSelect={() => {
									// The new row takes the focus, not the menu's button.
									moved.current = true;
									onAddSubtask();
								}}
							>
								<ListPlus />
								{t("task.addSubtask")}
							</DropdownMenuItem>
						) : null}
						<DropdownMenuItem onSelect={() => check(task.id, "toggle")}>
							<ListChecks />
							{t(checked ? "selection.deselect" : "selection.select")}
						</DropdownMenuItem>
						<TaskActions
							task={task}
							siblings={siblings}
							index={index}
							onMoved={(section) => {
								moved.current = true;
								if (trigger.current) followRow(trigger.current, task.id, section);
							}}
							onDeleted={() => {
								moved.current = true;
								remove(task, trigger.current);
							}}
							onMoveUnder={() => {
								moved.current = true;
								moveUnder(task, trigger.current);
							}}
						/>
					</>
				)}
			</DropdownMenuContent>
		</DropdownMenu>
	);
}

function TaskActions({
	task,
	siblings,
	index,
	onMoved,
	onDeleted,
	onMoveUnder,
}: {
	task: Task;
	siblings: Task[];
	index: number;
	onMoved: (section: string) => void;
	onDeleted: () => void;
	onMoveUnder: () => void;
}) {
	const { t } = useTranslation("tasks");
	const { update } = useActions();
	return (
		<>
			<CycleMoves task={task} onMoved={onMoved} />
			<DropdownMenuItem
				disabled={index <= 0}
				onSelect={() => update(task, { beforeId: siblings[index - 1]?.id })}
			>
				<ArrowUp />
				{t("task.up")}
			</DropdownMenuItem>
			<DropdownMenuItem
				disabled={index < 0 || index >= siblings.length - 1}
				onSelect={() =>
					update(task, { beforeId: siblings[index + 2]?.id, atEnd: !siblings[index + 2] })
				}
			>
				<ArrowDown />
				{t("task.down")}
			</DropdownMenuItem>
			<DropdownMenuItem onSelect={onMoveUnder}>
				<CornerDownRight />
				{t("move.menu")}
			</DropdownMenuItem>
			<DropdownMenuSeparator />
			<DropdownMenuItem variant="destructive" onSelect={onDeleted}>
				<Trash2 />
				{t("task.delete")}
			</DropdownMenuItem>
		</>
	);
}
