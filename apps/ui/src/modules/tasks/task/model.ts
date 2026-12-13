import type {
	Task,
	TaskCycle,
	TaskPriority,
	TaskStatus,
} from "@/shared/api/generated/ahab.schemas";
import type { TaskPanes, TaskPaneTree } from "@/shared/preferences/store";

/** The board's columns, in order. */
/** The most characters a task's title has (the server's limit). */
export const TITLE_MAX = 500;

/** How many characters `title` has as the server counts them (its spaces collapsed); over `TITLE_MAX`, too long. */
export function titleLength(title: string): number {
	return [...title.trim().replace(/\s+/g, " ")].length;
}

export const STATUSES = [
	"todo",
	"inProgress",
	"inReview",
	"done",
] as const satisfies readonly TaskStatus[];

/** Priorities, lowest first. */
export const PRIORITIES = [
	"none",
	"low",
	"medium",
	"high",
	"urgent",
] as const satisfies readonly TaskPriority[];

/**
 * Sort keys compare by code point, as the server compares them: never with
 * `localeCompare`, which orders digits and letters differently.
 */
function byPlace(a: Task, b: Task): number {
	if (a.sortKey !== b.sortKey) return a.sortKey < b.sortKey ? -1 : 1;
	return a.number - b.number;
}

/**
 * A project's tasks in their one order, the List's and the Board's: a status
 * change keeps a task's place, and the Board shows the same order by status.
 */
export function inOrder(tasks: readonly Task[]): Task[] {
	return tasks.filter((task) => !task.deletedAt).toSorted(byPlace);
}

/**
 * Where a task goes to land just after `last` in the one order (skipping
 * `moved` itself): before the task that follows, or at the end.
 */
export function placeAfter(
	last: Task,
	moved: Task,
	all: readonly Task[],
): { beforeId: string } | { atEnd: true } {
	const order = inOrder(all).filter((task) => task.id !== moved.id);
	const next = order[order.findIndex((task) => task.id === last.id) + 1];
	return next ? { beforeId: next.id } : { atEnd: true };
}

/** Tasks by status, each status in the one order. */
export function columns(tasks: readonly Task[]): Record<TaskStatus, Task[]> {
	const grouped: Record<TaskStatus, Task[]> = { todo: [], inProgress: [], inReview: [], done: [] };
	for (const task of tasks) {
		if (task.deletedAt) continue;
		// A status a newer server knows goes in To Do, where it stays visible.
		(grouped[task.status] ?? grouped.todo).push(task);
	}
	for (const status of STATUSES) grouped[status].sort(byPlace);
	return grouped;
}

/** What a person has typed into a task's title or description but not yet saved. */
interface FieldDraft {
	/** The saved value the draft started from. */
	base: string;
	value: string;
}
export type DraftField = "title" | "description";
export type TaskDraft = Partial<Record<DraftField, FieldDraft>>;
const DRAFT_FIELDS = ["title", "description"] as const satisfies readonly DraftField[];

/** A draft after typing `value`: a field typed back to its saved value is no draft. */
export function editDraft(
	draft: TaskDraft,
	field: DraftField,
	value: string,
	saved: string,
): TaskDraft {
	const next = { ...draft };
	if (value === saved) delete next[field];
	else next[field] = { base: draft[field]?.base ?? saved, value };
	return next;
}

/**
 * The fields someone else changed while this draft was open, to a value
 * other than the draft's: saving them would overwrite that change unseen.
 */
export function draftConflicts(draft: TaskDraft, task: Pick<Task, DraftField>): DraftField[] {
	return DRAFT_FIELDS.filter((field) => {
		const entry = draft[field];
		return entry !== undefined && entry.base !== task[field] && entry.value !== task[field];
	});
}

/** A draft without the fields that now match what is saved (they were saved). */
export function pruneDraft(draft: TaskDraft, task: Pick<Task, DraftField>): TaskDraft {
	let next = draft;
	for (const field of DRAFT_FIELDS) {
		if (draft[field]?.value !== task[field]) continue;
		if (next === draft) next = { ...draft };
		delete next[field];
	}
	return next;
}

/**
 * Which tasks show their sub-tasks folded: all of them or none (`all`), but
 * for those toggled since (`except`). Tasks made later follow `all`.
 */
export interface TaskFold {
	all: boolean;
	except: ReadonlySet<string>;
}

export const UNFOLDED: TaskFold = { all: false, except: new Set() };

export function isFolded(state: TaskFold, id: string): boolean {
	return state.all !== state.except.has(id);
}

/** `id` folded or unfolded, the rest as they were. */
export function toggleFold(state: TaskFold, id: string, folded = !isFolded(state, id)): TaskFold {
	if (isFolded(state, id) === folded) return state;
	const except = new Set(state.except);
	if (!except.delete(id)) except.add(id);
	return { ...state, except };
}

/** Of `tasks`, those folded: what `nestTasks` takes. */
export function foldedOf(state: TaskFold, tasks: readonly Task[]): ReadonlySet<string> {
	return new Set(tasks.filter((task) => isFolded(state, task.id)).map((task) => task.id));
}

/**
 * The options whose label holds every word of `query`, those starting with
 * it first; case and accents do not matter.
 */
export function matchOptions<Option extends { label: string }>(
	options: readonly Option[],
	query: string,
): Option[] {
	const words = fold(query).split(/\s+/).filter(Boolean);
	if (!words.length) return [...options];
	const found = options.filter((option) => {
		const label = fold(option.label);
		return words.every((word) => label.includes(word));
	});
	const start = words.join(" ");
	return [
		...found.filter((option) => fold(option.label).startsWith(start)),
		...found.filter((option) => !fold(option.label).startsWith(start)),
	];
}

function fold(text: string) {
	return text
		.normalize("NFD")
		.replace(/\p{Diacritic}/gu, "")
		.toLowerCase();
}

/**
 * Where a list's active option goes for a key: arrows wrap, Home and End
 * jump; `undefined` for any other key.
 */
export function moveActive(index: number, count: number, key: string): number | undefined {
	if (!count) return undefined;
	switch (key) {
		case "ArrowDown":
			return index < 0 ? 0 : (index + 1) % count;
		case "ArrowUp":
			return index <= 0 ? count - 1 : index - 1;
		case "Home":
			return 0;
		case "End":
			return count - 1;
		default:
			return undefined;
	}
}

/** A board column's narrowest width, which the panel beside the board leaves for each. */
const BOARD_COLUMN = 168;
/** The board's rules and the panel's border, between the columns and the panel. */
const BOARD_GAPS = 8;
const PANEL_MIN = 380;
const PANEL_MAX = 720;

export interface PanelLayout {
	/**
	 * `beside` the tasks; `over` them from the right, leaving a strip of
	 * them in view; covering the `full` window (a phone's); or a `window` of
	 * its own in the workbench, the task alone.
	 */
	mode: "beside" | "over" | "full" | "window";
	width: number;
}

/** How wide the panel can be dragged in a window `window` pixels wide. */
export function panelBounds(window: number) {
	return { min: PANEL_MIN, max: Math.max(PANEL_MIN, Math.floor(window * 0.7)) };
}

/**
 * Where the task panel goes in a Tasks window `window` pixels wide: beside
 * the tasks from 760px (on the Board, only while all four columns keep
 * their width), over them from the right from 560px, else the whole window.
 * A `preferred` width (dragged) holds, within bounds, and goes over the
 * tasks when they would not keep their room beside it.
 */
export function panelLayout(window: number, board: boolean, preferred?: number): PanelLayout {
	if (window < 560) return { mode: "full", width: window };
	if (preferred !== undefined) {
		const { min, max } = panelBounds(window);
		const width = Math.round(Math.min(max, Math.max(min, preferred)));
		const needs = board ? STATUSES.length * BOARD_COLUMN + BOARD_GAPS : PANEL_MIN;
		return { mode: window >= 760 && window - width >= needs ? "beside" : "over", width };
	}
	if (window >= 760) {
		const width = board
			? Math.min(PANEL_MAX, window - STATUSES.length * BOARD_COLUMN - BOARD_GAPS)
			: Math.min(PANEL_MAX, Math.max(PANEL_MIN, window / 2));
		if (width >= PANEL_MIN) return { mode: "beside", width: Math.floor(width) };
	}
	return { mode: "over", width: Math.max(PANEL_MIN, window - 240) };
}

/** What rows and cards can show besides the title and status, in the Display menu's order. */
export const TASK_PROPERTIES = [
	"priority",
	"type",
	"labels",
	"module",
	"subtasks",
	"sessions",
] as const;
type TaskProperty = (typeof TASK_PROPERTIES)[number];
export type TaskProperties = Record<TaskProperty, boolean>;
export const DEFAULT_PROPERTIES: TaskProperties = {
	priority: true,
	type: true,
	labels: true,
	module: true,
	subtasks: true,
	sessions: true,
};

/** How a project's tasks show: the Display menu's choices. */
export interface DisplayChoices {
	/** Sections with no tasks show; the board's columns always do. */
	showEmpty: boolean;
	/** The Board shows sub-tasks as cards of their own (else top-level tasks only). */
	boardSubtasks: boolean;
	properties: TaskProperties;
}

/** Display choices from what was stored: anything unknown falls back to the default. */
export function readDisplay(stored?: {
	showEmpty?: boolean;
	boardSubtasks?: boolean;
	hidden?: readonly string[];
}): DisplayChoices {
	const hidden = new Set(stored?.hidden ?? []);
	return {
		showEmpty: stored?.showEmpty === true,
		boardSubtasks: stored?.boardSubtasks !== false,
		properties: Object.fromEntries(
			TASK_PROPERTIES.map((property) => [property, !hidden.has(property)]),
		) as TaskProperties,
	};
}

/** Display choices as stored: the properties hidden, rather than every one. */
export function storedDisplay(display: DisplayChoices) {
	return {
		showEmpty: display.showEmpty,
		boardSubtasks: display.boardSubtasks,
		hidden: TASK_PROPERTIES.filter((property) => !display.properties[property]),
	};
}

/**
 * Filters: for each property, the values a task may have. Properties:
 * `status`, `priority`, `module` (`none` for no Module), `cycle` (a
 * cycle's ID, or `backlog`), and labels as `labels:<group>` (`labels:` for
 * ungrouped). A task
 * shows when it matches every property (AND), any value of each (OR).
 */
export type TaskFilters = Readonly<Record<string, readonly string[]>>;

/** What filters see of a task's organization. */
export interface TaskPlacement {
	moduleId?: string | null;
	labelIds: readonly string[];
}

export const NO_MODULE = "none";
/** The cycle filter's value for tasks in no cycle. */
export const BACKLOG = "backlog";
export const LABELS = "labels:";

/** The Agents filter's value for tasks with no agents, under them or theirs. */
const NO_AGENTS = "none";

/**
 * Whether a task matches the filters; `agents` is the most urgent state of
 * its agents and its sub-tasks' (the Agents filter, "Needs you").
 */
export function matchesFilters(
	task: Task,
	filters: TaskFilters,
	placement: TaskPlacement | undefined,
	agents?: string,
): boolean {
	for (const [property, values] of Object.entries(filters)) {
		if (!values.length) continue;
		let value: readonly string[];
		if (property === "status") value = [task.status];
		else if (property === "priority") value = [task.priority ?? "none"];
		else if (property === "cycle") value = [task.cycleId ?? BACKLOG];
		else if (property === "module") value = [placement?.moduleId ?? NO_MODULE];
		else if (property.startsWith(LABELS)) value = placement?.labelIds ?? [];
		else if (property === "agents") value = [agents ?? NO_AGENTS];
		else continue;
		if (!value.some((item) => values.includes(item))) return false;
	}
	return true;
}

/** `filters` with `value` of `property` picked or, if it was, dropped; a property with none goes. */
export function toggleFilter(filters: TaskFilters, property: string, value: string): TaskFilters {
	const current = filters[property] ?? [];
	const values = current.includes(value)
		? current.filter((item) => item !== value)
		: [...current, value];
	return withFilter(filters, property, values);
}

/** `filters` with `property` set to `values`, or gone when there are none. */
export function withFilter(
	filters: TaskFilters,
	property: string,
	values: readonly string[],
): TaskFilters {
	const next = { ...filters };
	if (values.length) next[property] = values;
	else delete next[property];
	return next;
}

/** The one value picked, if exactly one is. */
function one(values: readonly string[] | undefined) {
	return values?.length === 1 ? values[0] : undefined;
}

/**
 * What a task made under these filters takes from them, so that it shows:
 * the Module, the type and a label, each only when exactly one is picked.
 */
export function filterDefaults(
	filters: TaskFilters,
	typeGroupId: string | null | undefined,
): { moduleId?: string; typeLabelId?: string; labelId?: string } {
	const module = one(filters.module);
	const typeKey = typeGroupId ? LABELS + typeGroupId : undefined;
	const labels = Object.entries(filters).filter(
		([property]) => property.startsWith(LABELS) && property !== typeKey,
	);
	const label = labels.length === 1 ? one(labels[0]?.[1]) : undefined;
	return {
		moduleId: module && module !== NO_MODULE ? module : undefined,
		typeLabelId: typeKey ? one(filters[typeKey]) : undefined,
		labelId: label,
	};
}

/** Whether a task shows under the search words (lower case) and the filters. */
export function showsUnder(
	task: Task,
	words: string,
	filters: TaskFilters,
	placement: TaskPlacement | undefined,
	agents?: string,
): boolean {
	return (
		(!words || `#${task.number} ${task.title} ${task.description}`.toLowerCase().includes(words)) &&
		matchesFilters(task, filters, placement, agents)
	);
}

/** Filters as stored: only properties with values, and only strings. */
export function readFilters(stored: unknown): TaskFilters {
	if (!stored || typeof stored !== "object") return {};
	const filters: Record<string, string[]> = {};
	for (const [property, values] of Object.entries(stored)) {
		// The board's old filter: cycles took its place.
		if (!Array.isArray(values) || property === "board") continue;
		const kept = values.filter((value): value is string => typeof value === "string");
		if (kept.length) filters[property] = kept;
	}
	return filters;
}

/** A section of the List: an open or completed cycle, or the Backlog (`cycle: null`). */
export interface TaskSection {
	key: string;
	cycle: TaskCycle | null;
	/** In the one order, whatever their status. */
	tasks: Task[];
}

/** A section's key, for remembering it collapsed: `cycle:<id>`, or `backlog`. */
export function sectionKey(cycleId: string | null | undefined): string {
	return cycleId ? `cycle:${cycleId}` : BACKLOG;
}

/**
 * The List's sections: each open cycle in order, then the Backlog, then
 * (when shown) the completed cycles. A task in a cycle this list does not
 * know shows in the Backlog rather than nowhere.
 */
export function taskSections(
	tasks: readonly Task[],
	cycles: readonly TaskCycle[],
	showCompleted: boolean,
): TaskSection[] {
	const byCycle = new Map<string | null, Task[]>();
	const known = new Set(cycles.map((cycle) => cycle.id));
	for (const task of inOrder(tasks)) {
		const cycle = task.cycleId && known.has(task.cycleId) ? task.cycleId : null;
		const list = byCycle.get(cycle);
		if (list) list.push(task);
		else byCycle.set(cycle, [task]);
	}
	const section = (cycle: TaskCycle | null): TaskSection => ({
		key: sectionKey(cycle?.id),
		cycle,
		tasks: byCycle.get(cycle?.id ?? null) ?? [],
	});
	return [
		...cycles.filter((cycle) => cycle.state !== "completed").map(section),
		section(null),
		...(showCompleted ? cycles.filter((cycle) => cycle.state === "completed").map(section) : []),
	];
}

/**
 * A section's tasks in two parts, each in the order given: those still open,
 * and the finished ones, which the List keeps out of the way. A task is
 * finished when it and every sub-task under it (at any depth) are done; a
 * sub-task goes with the task it sits under in the section. So a done task
 * with an open sub-task stays among the open, and so does a done sub-task
 * of an open task.
 */
export function splitDone(
	tasks: readonly Task[],
	all: readonly Task[],
): { open: Task[]; done: Task[] } {
	const live = all.filter((task) => !task.deletedAt);
	const byId = new Map(live.map((task) => [task.id, task]));
	for (const task of tasks) byId.set(task.id, task);
	const children = childrenOf([...byId.values()]);
	const finished = new Map<string, boolean>();
	const isFinished = (task: Task): boolean => {
		const known = finished.get(task.id);
		if (known !== undefined) return known;
		// A loop (which the server prevents) counts as unfinished.
		finished.set(task.id, false);
		const result =
			task.status === "done" && (children.get(task.id) ?? []).every((child) => isFinished(child));
		finished.set(task.id, result);
		return result;
	};
	const here = new Set(tasks.map((task) => task.id));
	const rootOf = (task: Task): Task => {
		const seen = new Set<string>();
		let current = task;
		while (current.parentId && here.has(current.parentId) && !seen.has(current.id)) {
			seen.add(current.id);
			current = byId.get(current.parentId) ?? current;
		}
		return current;
	};
	const open: Task[] = [];
	const done: Task[] = [];
	for (const task of tasks) (isFinished(rootOf(task)) ? done : open).push(task);
	return { open, done };
}

/**
 * What completing a cycle moves on, as the server decides it: every task of
 * a tree (a top-level task and the sub-tasks that share its cycle) with
 * anything unfinished in it, done ones included. A tree all done stays.
 */
export function unfinishedTrees(tasks: readonly Task[]): Task[] {
	const byId = new Map(tasks.map((task) => [task.id, task]));
	const rootOf = (task: Task) => {
		const seen = new Set<string>();
		let current = task;
		for (
			let parent = current.parentId ? byId.get(current.parentId) : undefined;
			parent && !seen.has(current.id);
			parent = current.parentId ? byId.get(current.parentId) : undefined
		) {
			seen.add(current.id);
			current = parent;
		}
		return current.id;
	};
	const unfinished = new Set(
		tasks.filter((task) => !task.deletedAt && task.status !== "done").map(rootOf),
	);
	return tasks.filter((task) => unfinished.has(rootOf(task)));
}

/** The tasks of `tasks` not under another of them: moving these moves the rest. */
export function topsOf(tasks: readonly Task[]): Task[] {
	const here = new Set(tasks.map((task) => task.id));
	return tasks.filter((task) => !task.parentId || !here.has(task.parentId));
}

/** A section's tasks by state: to do, under way (in progress or in review), done. */
export function statusCounts(tasks: readonly Task[]) {
	let todo = 0;
	let active = 0;
	let done = 0;
	for (const task of tasks) {
		if (task.status === "done") done++;
		else if (task.status === "inProgress" || task.status === "inReview") active++;
		else todo++;
	}
	return { todo, active, done };
}

/**
 * The cycle the Board shows: the one remembered while it is open (or the
 * Backlog), else the first open cycle, else the Backlog (`null`).
 */
export function boardCycle(
	remembered: string | undefined,
	cycles: readonly TaskCycle[],
): string | null {
	const open = cycles.filter((cycle) => cycle.state !== "completed");
	if (remembered === BACKLOG) return null;
	if (remembered && open.some((cycle) => cycle.id === remembered)) return remembered;
	return open[0]?.id ?? null;
}

/** A list row: a task, how deep it sits under its parents, and what it shows of them. */
export interface TaskRowEntry {
	task: Task;
	depth: number;
	/** It has sub-tasks in this list (they follow it unless collapsed). */
	children: number;
	/** Its parent's number, when the parent is not in this list. */
	parentNumber?: number;
}

/**
 * A list's rows: each sub-task under its parent when both are in the list
 * (unless the parent is collapsed), else at its own place marked with its
 * parent's number. Order otherwise as given.
 */
export function nestTasks(
	tasks: readonly Task[],
	all: readonly Task[],
	collapsed: ReadonlySet<string> = new Set(),
): TaskRowEntry[] {
	const here = new Set(tasks.map((task) => task.id));
	const children = new Map<string, Task[]>();
	for (const task of tasks) {
		if (!task.parentId || !here.has(task.parentId)) continue;
		const siblings = children.get(task.parentId);
		if (siblings) siblings.push(task);
		else children.set(task.parentId, [task]);
	}
	const numbers = new Map(all.map((task) => [task.id, task.number]));
	const rows: TaskRowEntry[] = [];
	const seen = new Set<string>();
	const visit = (task: Task, depth: number) => {
		// A cycle (which the server prevents) must not loop here.
		if (seen.has(task.id)) return;
		seen.add(task.id);
		const below = children.get(task.id) ?? [];
		rows.push({
			task,
			depth,
			children: below.length,
			parentNumber: depth === 0 && task.parentId ? numbers.get(task.parentId) : undefined,
		});
		if (collapsed.has(task.id)) {
			for (const child of below) markSeen(child);
			return;
		}
		for (const child of below) visit(child, depth + 1);
	};
	const markSeen = (task: Task) => {
		seen.add(task.id);
		for (const child of children.get(task.id) ?? []) markSeen(child);
	};
	for (const task of tasks) if (!task.parentId || !here.has(task.parentId)) visit(task, 0);
	// Anything left sits in a cycle: shown flat rather than lost.
	for (const task of tasks) if (!seen.has(task.id)) visit(task, 0);
	return rows;
}

/** A row with the rows under it, as `nestTasks` placed them: a board's stacked cards. */
export interface TaskRowNode {
	row: TaskRowEntry;
	below: TaskRowNode[];
}

/** `nestTasks`' rows as a tree, by their depths. */
export function rowTree(rows: readonly TaskRowEntry[]): TaskRowNode[] {
	const roots: TaskRowNode[] = [];
	const path: TaskRowNode[] = [];
	for (const row of rows) {
		const node = { row, below: [] };
		path.length = Math.min(path.length, row.depth);
		(path.at(-1)?.below ?? roots).push(node);
		path.push(node);
	}
	return roots;
}

/**
 * How many chips of `widths` fit in `space` pixels with `gap` between
 * them, keeping room for a "+N" chip `more` wide when some do not fit.
 */
export function fittingChips(
	widths: readonly number[],
	space: number,
	gap: number,
	more: number,
): number {
	const total =
		widths.reduce((sum, width) => sum + width, 0) + gap * Math.max(0, widths.length - 1);
	if (total <= space) return widths.length;
	let used = more;
	let count = 0;
	for (const width of widths) {
		if (used + gap + width > space) break;
		used += gap + width;
		count++;
	}
	return count;
}

/** A change that moves a task out of where it shows, and so can be undone from a toast. */
export type TaskMove =
	| {
			kind: "status";
			to: TaskStatus;
			undo: { status: TaskStatus; beforeId?: string; atEnd?: boolean };
	  }
	| { kind: "cycle"; to: string | null; undo: { cycleId: string | null } }
	| { kind: "parent"; to: string | null; undo: { parentId: string | null } }
	| { kind: "delete"; subtasks: boolean; undo: { deleted: false; withSubtasks?: boolean } };

/**
 * What a change to `task` moves, if anything, and the change that puts it
 * back: its status (back before the task it was before, among `peers`, the
 * project's tasks in their one order), its cycle, its parent, or deletion (with its sub-tasks:
 * Undo brings them all back).
 */
export function taskMove(
	task: Task,
	patch: {
		status?: TaskStatus | null;
		cycleId?: string | null;
		parentId?: string | null;
		deleted?: boolean | null;
		withSubtasks?: boolean | null;
	},
	peers: readonly Task[] = [],
): TaskMove | undefined {
	if (patch.deleted === true && !task.deletedAt)
		return patch.withSubtasks
			? { kind: "delete", subtasks: true, undo: { deleted: false, withSubtasks: true } }
			: { kind: "delete", subtasks: false, undo: { deleted: false } };
	if (patch.parentId !== undefined && (patch.parentId ?? null) !== (task.parentId ?? null))
		return {
			kind: "parent",
			to: patch.parentId ?? null,
			undo: { parentId: task.parentId ?? null },
		};
	if (patch.status && patch.status !== task.status) {
		const index = peers.findIndex((peer) => peer.id === task.id);
		const after = index >= 0 ? peers[index + 1] : undefined;
		return {
			kind: "status",
			to: patch.status,
			undo: after
				? { status: task.status, beforeId: after.id }
				: { status: task.status, atEnd: true },
		};
	}
	if (patch.cycleId !== undefined && (patch.cycleId ?? null) !== (task.cycleId ?? null))
		return {
			kind: "cycle",
			to: patch.cycleId ?? null,
			undo: { cycleId: task.cycleId ?? null },
		};
	return undefined;
}

/** What the Tasks window's keys do, with focus outside text fields. */
export type TaskKey =
	| "new"
	| "search"
	| "up"
	| "down"
	| "left"
	| "right"
	| "close"
	| "status"
	| "priority"
	| "module"
	| "labels"
	| "cycle"
	| "check";

const KEYS: Record<string, TaskKey> = {
	c: "new",
	"/": "search",
	ArrowUp: "up",
	k: "up",
	ArrowDown: "down",
	j: "down",
	ArrowLeft: "left",
	h: "left",
	ArrowRight: "right",
	l: "right",
	x: "check",
	Escape: "close",
};
/** In the panel, the letters open its chips (`l` is Labels there, not a column). */
const PANEL_KEYS: Record<string, TaskKey> = {
	s: "status",
	p: "priority",
	m: "module",
	l: "labels",
	y: "cycle",
	Escape: "close",
};

/** The command a key press means, in the panel or among the tasks; none with a modifier. */
export function taskKey(
	event: { key: string; ctrlKey: boolean; metaKey: boolean; altKey: boolean },
	inPanel: boolean,
): TaskKey | undefined {
	if (event.ctrlKey || event.metaKey || event.altKey) return undefined;
	return (inPanel ? PANEL_KEYS : KEYS)[event.key];
}

/**
 * Where a step goes among `lanes` (board columns, or one list), from the
 * item at `lane`/`index`: up and down within a lane, left and right to the
 * nearest lane with items, at about the same height. Undefined: nowhere.
 */
export function stepTask(
	lanes: readonly number[],
	at: { lane: number; index: number } | undefined,
	key: "up" | "down" | "left" | "right",
): { lane: number; index: number } | undefined {
	const first = lanes.findIndex((count) => count > 0);
	if (first < 0) return undefined;
	if (!at) return { lane: first, index: 0 };
	const count = lanes[at.lane] ?? 0;
	if (key === "up") return at.index > 0 ? { lane: at.lane, index: at.index - 1 } : undefined;
	if (key === "down")
		return at.index < count - 1 ? { lane: at.lane, index: at.index + 1 } : undefined;
	const way = key === "left" ? -1 : 1;
	for (let lane = at.lane + way; lane >= 0 && lane < lanes.length; lane += way) {
		const size = lanes[lane] ?? 0;
		if (size > 0) return { lane, index: Math.min(at.index, size - 1) };
	}
	return undefined;
}

/** Each task's direct sub-tasks, in the one order: a status change keeps their place. */
export function childrenOf(all: readonly Task[]): Map<string, Task[]> {
	const children = new Map<string, Task[]>();
	for (const task of all) {
		if (!task.parentId) continue;
		const siblings = children.get(task.parentId);
		if (siblings) siblings.push(task);
		else children.set(task.parentId, [task]);
	}
	for (const siblings of children.values()) siblings.sort(byPlace);
	return children;
}

/** A task's sub-tasks at every depth, one line each, indented: "  [x] #31 Title". */
export function subtaskOutline(task: Task, all: readonly Task[]): string[] {
	const children = childrenOf(all);
	const seen = new Set([task.id]);
	const lines: string[] = [];
	const visit = (id: string, depth: number) => {
		for (const child of children.get(id) ?? []) {
			if (seen.has(child.id)) continue;
			seen.add(child.id);
			lines.push(
				`${"  ".repeat(depth)}[${child.status === "done" ? "x" : " "}] #${child.number} ${child.title}`,
			);
			visit(child.id, depth + 1);
		}
	};
	visit(task.id, 0);
	return lines;
}

/** A task's ancestors, the top one first; a loop (which the server refuses) stops it. */
export function ancestorsOf(task: Task, all: readonly Task[]): Task[] {
	const byId = new Map(all.map((item) => [item.id, item]));
	const path: Task[] = [];
	const seen = new Set([task.id]);
	let parent = task.parentId ? byId.get(task.parentId) : undefined;
	while (parent && !seen.has(parent.id)) {
		seen.add(parent.id);
		path.unshift(parent);
		parent = parent.parentId ? byId.get(parent.parentId) : undefined;
	}
	return path;
}

/** A task's descendants at every depth (not the task itself). */
export function descendantsOf(task: Task, all: readonly Task[]): Task[] {
	const children = childrenOf(all);
	const found: Task[] = [];
	const seen = new Set([task.id]);
	const visit = (id: string) => {
		for (const child of children.get(id) ?? []) {
			if (seen.has(child.id)) continue;
			seen.add(child.id);
			found.push(child);
			visit(child.id);
		}
	};
	visit(task.id);
	return found;
}

/** A pane of a task's panel and the tab it shows. */
export interface PaneLeaf {
	pane: string;
	view: string;
}

/** Where a new pane goes, by the one it splits: on its left or right, above or below it. */
export type PaneSide = "left" | "right" | "up" | "down";

/** The smallest share of its split a pane keeps when resized. */
export const MIN_PANE = 0.15;

/** One pane, showing `view`. */
export function onePane(view: string): TaskPanes {
	return { root: { pane: "main", view }, focused: "main" };
}

/** The panes, in order (left to right, top to bottom). */
export function paneList(panes: TaskPanes): PaneLeaf[] {
	const found: PaneLeaf[] = [];
	const visit = (tree: TaskPaneTree) => {
		if ("pane" in tree) found.push(tree);
		else for (const child of tree.children) visit(child);
	};
	visit(panes.root);
	return found;
}

/** The tab the focused pane shows. */
export function focusedView(panes: TaskPanes): string {
	const list = paneList(panes);
	return (list.find((leaf) => leaf.pane === panes.focused) ?? list[0])?.view ?? "";
}

/** The first of `candidates` no pane shows. */
export function freeView(panes: TaskPanes, candidates: readonly string[]): string | undefined {
	const shown = new Set(paneList(panes).map((leaf) => leaf.view));
	return candidates.find((view) => !shown.has(view));
}

function mapLeaves(tree: TaskPaneTree, change: (leaf: PaneLeaf) => PaneLeaf): TaskPaneTree {
	if ("pane" in tree) return change(tree);
	return { ...tree, children: tree.children.map((child) => mapLeaves(child, change)) };
}

/**
 * Shows `view` in pane `at`, which takes the focus; a tab shows in one pane
 * only, so when another pane shows it, that pane takes the focus instead.
 */
export function showView(panes: TaskPanes, at: string, view: string): TaskPanes {
	const holder = paneList(panes).find((leaf) => leaf.view === view);
	if (holder) return { ...panes, focused: holder.pane };
	return {
		root: mapLeaves(panes.root, (leaf) => (leaf.pane === at ? { ...leaf, view } : leaf)),
		focused: at,
	};
}

function insertBeside(
	tree: TaskPaneTree,
	at: string,
	added: PaneLeaf,
	direction: "row" | "column",
	before: boolean,
): TaskPaneTree {
	if ("pane" in tree)
		return tree.pane === at
			? {
					split: `${added.pane}:split`,
					direction,
					children: before ? [added, tree] : [tree, added],
					sizes: [0.5, 0.5],
				}
			: tree;
	const index = tree.children.findIndex((child) => "pane" in child && child.pane === at);
	if (index >= 0 && tree.direction === direction) {
		const half = (tree.sizes[index] ?? 0) / 2;
		return {
			...tree,
			children: tree.children.toSpliced(before ? index : index + 1, 0, added),
			sizes: tree.sizes.toSpliced(index, 1, half, half),
		};
	}
	return {
		...tree,
		children: tree.children.map((child) => insertBeside(child, at, added, direction, before)),
	};
}

function removeLeaf(tree: TaskPaneTree, at: string): TaskPaneTree | undefined {
	if ("pane" in tree) return tree.pane === at ? undefined : tree;
	const kept: { child: TaskPaneTree; size: number }[] = [];
	tree.children.forEach((child, index) => {
		const next = removeLeaf(child, at);
		if (next) kept.push({ child: next, size: tree.sizes[index] ?? 0 });
	});
	if (kept.length === 0) return undefined;
	if (kept.length === 1) return kept[0]?.child;
	const total = kept.reduce((sum, item) => sum + item.size, 0) || 1;
	return {
		...tree,
		children: kept.map((item) => item.child),
		sizes: kept.map((item) => item.size / total),
	};
}

/** Closes pane `at`; the last one stays. */
export function closePane(panes: TaskPanes, at: string): TaskPanes {
	const list = paneList(panes);
	if (list.length < 2) return panes;
	const root = removeLeaf(panes.root, at);
	if (!root) return panes;
	const left = paneList({ root, focused: panes.focused });
	return {
		root,
		focused: panes.focused === at ? (left[0]?.pane ?? "") : panes.focused,
	};
}

/**
 * Opens `view` in a new pane (`id`) on `side` of pane `at`, which takes the
 * focus. A pane that showed it shows `instead`, or closes without one; when
 * that is `at` itself, nothing changes.
 */
export function splitView(
	panes: TaskPanes,
	at: string,
	side: PaneSide,
	view: string,
	id: string,
	instead: string | undefined,
): TaskPanes {
	let next = panes;
	const holder = paneList(panes).find((leaf) => leaf.view === view);
	if (holder) {
		if (instead !== undefined)
			next = {
				...next,
				root: mapLeaves(next.root, (leaf) =>
					leaf.pane === holder.pane ? { ...leaf, view: instead } : leaf,
				),
			};
		else if (holder.pane === at) return panes;
		else next = closePane(next, holder.pane);
	}
	return {
		root: insertBeside(
			next.root,
			at,
			{ pane: id, view },
			side === "left" || side === "right" ? "row" : "column",
			side === "left" || side === "up",
		),
		focused: id,
	};
}

/**
 * Moves `view` into pane `at`, which takes the focus: a pane that showed it
 * shows `instead`, or closes without one.
 */
export function moveView(
	panes: TaskPanes,
	at: string,
	view: string,
	instead: string | undefined,
): TaskPanes {
	const holder = paneList(panes).find((leaf) => leaf.view === view);
	if (holder?.pane === at) return { ...panes, focused: at };
	let next = panes;
	if (holder)
		next =
			instead === undefined
				? closePane(next, holder.pane)
				: {
						...next,
						root: mapLeaves(next.root, (leaf) =>
							leaf.pane === holder.pane ? { ...leaf, view: instead } : leaf,
						),
					};
	return {
		root: mapLeaves(next.root, (leaf) => (leaf.pane === at ? { ...leaf, view } : leaf)),
		focused: at,
	};
}

/**
 * A tab closed: the pane showing it shows `instead`; without one it closes,
 * unless it is the last.
 */
export function dropView(panes: TaskPanes, view: string, instead: string | undefined): TaskPanes {
	const holder = paneList(panes).find((leaf) => leaf.view === view);
	if (!holder) return panes;
	if (instead === undefined && paneList(panes).length > 1) return closePane(panes, holder.pane);
	return {
		...panes,
		root: mapLeaves(panes.root, (leaf) =>
			leaf.pane === holder.pane ? { ...leaf, view: instead ?? leaf.view } : leaf,
		),
	};
}

/**
 * Moves the divider after child `index` of split `id` by `delta` (a share of
 * the split), each side keeping at least `MIN_PANE`.
 */
export function resizePanes(panes: TaskPanes, id: string, index: number, delta: number): TaskPanes {
	const visit = (tree: TaskPaneTree): TaskPaneTree => {
		if ("pane" in tree) return tree;
		if (tree.split !== id) return { ...tree, children: tree.children.map(visit) };
		const before = tree.sizes[index];
		const after = tree.sizes[index + 1];
		if (before === undefined || after === undefined) return tree;
		const moved = Math.max(MIN_PANE - before, Math.min(after - MIN_PANE, delta));
		return {
			...tree,
			sizes: tree.sizes.toSpliced(index, 2, before + moved, after - moved),
		};
	};
	return { ...panes, root: visit(panes.root) };
}
