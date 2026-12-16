import { cn } from "cn";
import type { TFunction } from "i18next";
import { ArrowLeft } from "lucide-react";
import {
	type ReactNode,
	type RefObject,
	useCallback,
	useEffect,
	useEffectEvent,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
} from "react";

import { useCycles, useCycleUpdates } from "@/modules/tasks/cycle";
import { TaskIssueImport } from "@/modules/tasks/integration";
import {
	TaskOrganizationProvider,
	useOrganizationUpdates,
	useTaskOrganization,
	TaskTypeIcon,
} from "@/modules/tasks/organization";
import {
	TaskPlanning,
	TaskSessionProvider,
	agentsNeedingYou,
	useTaskAgents,
} from "@/modules/tasks/session";
import {
	useDeletedTasks,
	useTaskActions,
	useTasks,
	useTaskUpdates,
} from "@/modules/tasks/task/api";
import {
	createTaskMarks,
	leaveRow,
	TaskActionsContext,
	TaskMarksContext,
} from "@/modules/tasks/task/components/task-actions";
import { TaskBoard } from "@/modules/tasks/task/components/task-board";
import { TaskDetails, type TaskDrafts } from "@/modules/tasks/task/components/task-details";
import { type TaskDisplay, TaskDisplayContext } from "@/modules/tasks/task/components/task-display";
import { EmptyTasks, NoMatches } from "@/modules/tasks/task/components/task-empty";
import { FilterChips, FilterMenu, QuickFilter } from "@/modules/tasks/task/components/task-filters";
import {
	FoldAllButton,
	FoldAllItem,
	TaskFoldProvider,
} from "@/modules/tasks/task/components/task-fold";
import { TaskSections } from "@/modules/tasks/task/components/task-sections";
import { SelectionBar, type SelectionChange } from "@/modules/tasks/task/components/task-selection";
import {
	CyclePicker,
	DisplayMenu,
	MoreMenu,
	NeedsYouChip,
	NewTaskButton,
	ShortcutsDialog,
	TaskSearch,
	useDroppedLabels,
	ViewSwitch,
} from "@/modules/tasks/task/components/task-toolbar";
import {
	DeleteTreeDialog,
	MoveUnderDialog,
} from "@/modules/tasks/task/components/task-tree-dialogs";
import { useKeptPlace, useRovingTasks } from "@/modules/tasks/task/hooks";
import {
	BACKLOG,
	boardCycle,
	columns,
	inOrder,
	type DisplayChoices,
	showsUnder,
	panelLayout,
	readDisplay,
	readFilters,
	sectionKey,
	stepTask,
	storedDisplay,
	type TaskKey,
	taskKey,
	type TaskMove,
	taskMove,
	childrenOf,
	descendantsOf,
	type TaskFilters,
	taskSections,
	withFilter,
	type PanelLayout,
} from "@/modules/tasks/task/model";
import type { Task, TaskCycle, TaskPatch, TaskStatus } from "@/shared/api/generated/ahab.schemas";
import { agoInWords } from "@/shared/format";
import { useTranslation } from "@/shared/i18n";
import { usePhone } from "@/shared/media";
import {
	collapsedTaskSections,
	rememberCollapsedTaskSections,
	rememberTaskBoardCycle,
	rememberTaskDisplay,
	rememberTaskFilters,
	openTask,
	rememberOpenTask,
	rememberTaskView,
	taskBoardCycle,
	taskDisplay,
	rememberTaskPanelWidth,
	taskFilters,
	taskPanelWidth,
	rememberTaskWide,
	taskWide,
	tasksWidth,
	rememberTasksWidth,
	type TaskView,
	taskView,
} from "@/shared/preferences/store";
import { Button } from "@/shared/ui/button";
import { toast } from "@/shared/ui/toast";

const EMPTY_TASKS: Task[] = [];
const EMPTY_CYCLES: TaskCycle[] = [];

/**
 * Under this window width Tasks lays out for a phone: search is an icon,
 * Module, Type and Label fold into Filter, rows are two lines.
 */
const SEARCH_FROM = 560;
/** Below this width the cycle picker is its icon alone: ⋯ must stay in reach. */
const ICON_PICKER_BELOW = 340;
/**
 * Labels the toolbar drops, in order, as room runs out: List/Board,
 * Display, Label, Type, Module, Filter, New task.
 */
// The toolbar's labels, dropped one by one as room runs out: the cycle
// picker narrows first, then the view switch, Display, Label, Type, Module,
// Filter and New task lose their words, the search field folds, and last
// the picker's name narrows further; then Collapse all goes into ⋯.
const LABELS = 11;

export function TasksWindow({
	projectId,
	linkedNumber,
	onDismissLink,
	onShowTask,
	onOpenBranch,
	only,
	onClose,
	onTitle,
	onOpenWindow,
}: {
	projectId: string;
	/**
	 * A window of the task alone, in the workbench: its details without the
	 * list, opened on task `only` (it moves to another one opened from it).
	 */
	only?: string;
	/** Closes that window. */
	onClose?: () => void;
	/** The task it shows, as that changes: its window's title. */
	onTitle?: (task: Task) => void;
	/** Opens a task's details in a window of its own, beside the others. */
	onOpenWindow?: (task: Task) => void;
	/** The task number in the address, if any. */
	linkedNumber?: string;
	onDismissLink?: () => void;
	/** Puts the open task in the address; only for the address's project. */
	onShowTask?: (number: number, push: boolean) => void;
	/** Opens a review's comparison in its window (where the workbench can). */
	/** Opens a branch's page in the Git panel. */
	onOpenBranch?: (repository: string, branch: string) => void;
}) {
	const { t } = useTranslation("tasks");
	useTaskUpdates(projectId);
	useOrganizationUpdates(projectId);
	useCycleUpdates(projectId);
	const tasks = useTasks(projectId);
	const actions = useTaskActions(projectId);
	const org = useTaskOrganization(projectId);
	const cyclesQuery = useCycles(projectId);
	const items = tasks.data?.items ?? EMPTY_TASKS;
	// The agents on each task and under it: rows and sections show them, "Needs you" filters by them.
	const agents = useTaskAgents(projectId, items);
	const needingYou = agentsNeedingYou(agents);
	const cycles = cyclesQuery.data?.items ?? EMPTY_CYCLES;
	const [view, setView] = useState<TaskView>(() => taskView(projectId));
	// The Board's cycle as chosen (an ID or `backlog`); it falls back while that one is gone.
	const [boardChoice, setBoardChoice] = useState(() => taskBoardCycle(projectId));
	const shownCycle = boardCycle(boardChoice, cycles);
	// The sections folded, once chosen; until then a phone folds all but the first.
	const [folded, setFolded] = useState<ReadonlySet<string> | undefined>(() => {
		const stored = collapsedTaskSections(projectId);
		return stored && new Set(stored);
	});
	const [showCompleted, setShowCompleted] = useState(false);
	// Coming back to the project, its open task (and its tabs) come back too.
	const [selected, setSelected] = useState<string | null>(
		() => only ?? (linkedNumber ? null : (openTask(projectId) ?? null)),
	);
	useEffect(() => {
		// A task's own window is not the Tasks window's open task.
		if (!only) rememberOpenTask(projectId, selected);
	}, [projectId, selected, only]);
	// The List's section or the board's column whose quick add is open.
	const [composing, setComposing] = useState<string | null>(null);
	const [boardComposing, setBoardComposing] = useState<TaskStatus | null>(null);
	const [query, setQuery] = useState("");
	const [searchOpen, setSearchOpen] = useState(false);
	const [display, setDisplay] = useState<DisplayChoices>(() => readDisplay(taskDisplay(projectId)));
	const [filters, setFilterState] = useState<TaskFilters>(() =>
		readFilters(taskFilters(projectId)),
	);
	const [trash, setTrash] = useState(false);
	const [importing, setImporting] = useState(false);
	const [planning, setPlanning] = useState(false);
	const [shortcuts, setShortcuts] = useState(false);
	// Sub-tasks whose parent was deleted alone name it ("↳ #50"): the deleted
	// tasks load for that too.
	const orphaned = useMemo(() => {
		const ids = new Set(items.map((item) => item.id));
		return items.some((item) => item.parentId && !ids.has(item.parentId));
	}, [items]);
	const deleted = useDeletedTasks(projectId, { query: { enabled: trash || orphaned } });
	const deletedTasks = deleted.data?.items ?? EMPTY_TASKS;
	const [dropTarget, setDropTarget] = useState<string | null>(null);
	// The tasks picked to change together (not the one open in the panel), and
	// the last one picked: Shift selects from it.
	const [checked, setChecked] = useState<ReadonlySet<string>>(new Set());
	const anchor = useRef<string | null>(null);
	// The marks rows show (open, selected, a drop's place), told to just the rows they change.
	const [marks] = useState(createTaskMarks);
	const [drafts] = useState<TaskDrafts>(() => new Map());
	const frame = useRef<HTMLDivElement>(null);
	const main = useRef<HTMLDivElement>(null);
	const search = useRef<HTMLInputElement>(null);
	const toolbar = useRef<HTMLDivElement>(null);
	const controls = useRef<HTMLDivElement>(null);
	const more = useRef<HTMLButtonElement>(null);
	const opener = useRef<HTMLElement | null>(null);
	const width = useWidth(frame);
	const phone = usePhone();
	useRovingTasks(main);
	const stacked = width < SEARCH_FROM;
	// Narrow, an open search takes the toolbar's row.
	const searching = stacked && (searchOpen || query !== "");
	const dropped = useDroppedLabels(toolbar, controls, LABELS);
	const onBoard = view === "board";

	const collapsed = useMemo<ReadonlySet<string>>(() => {
		if (folded) return folded;
		if (!phone) return new Set();
		const keys = taskSections([], cycles, false).map((section) => section.key);
		return new Set(keys.slice(1));
	}, [folded, phone, cycles]);
	const setCollapsedKeys = (next: ReadonlySet<string>) => {
		setFolded(next);
		rememberCollapsedTaskSections(projectId, [...next]);
	};
	const toggleSection = (key: string) => {
		const next = new Set(collapsed);
		if (!next.delete(key)) next.add(key);
		setCollapsedKeys(next);
	};

	// A task's link opens it in the panel, its section expanded (or, on the
	// Board, its cycle shown) so that it scrolls into view.
	const linked = linkedNumber
		? items.find((item) => String(item.number) === linkedNumber)
		: undefined;
	const linkedId = linked?.id;
	const [followed, setFollowed] = useState<string>();
	if (linkedId !== followed && (linked?.cycleId ? cyclesQuery.data : true)) {
		setFollowed(linkedId);
		// A task opened here is in the address already; one from outside comes forward.
		if (linked && linkedId !== selected) {
			setTrash(false);
			setSelected(linked.id);
			const cycle = cycles.find((item) => item.id === linked.cycleId);
			const key = sectionKey(cycle?.id);
			if (collapsed.has(key)) {
				const next = new Set(collapsed);
				next.delete(key);
				setCollapsedKeys(next);
			}
			if (cycle?.state === "completed") {
				setShowCompleted(true);
				if (view === "board") setView("list");
			} else if (view === "board" && (cycle?.id ?? null) !== shownCycle)
				setBoardChoice(cycle?.id ?? BACKLOG);
		}
	}
	// Back on a phone takes the task out of the address: the panel closes.
	const [addressed, setAddressed] = useState(Boolean(linkedNumber));
	if (addressed !== Boolean(linkedNumber)) {
		setAddressed(Boolean(linkedNumber));
		if (!linkedNumber && onShowTask && phone) setSelected(null);
	}

	const showsTasks = !trash;
	const selectedTask = selected ? items.find((item) => item.id === selected) : undefined;
	// A task's own window is titled after the task it shows.
	const titled = selectedTask && `${selectedTask.number}\n${selectedTask.title}`;
	// Told as its number or title changes.
	const tellTitle = useEffectEvent(() => {
		if (selectedTask) onTitle?.(selectedTask);
	});
	useEffect(() => {
		if (titled && only) tellTitle();
	}, [titled, only]);
	// ⤢ widens the panel over the whole window (the chat dock then sits beside the details);
	// kept per project, so coming back to it finds it still widened.
	const [widened, setWidened] = useState(() => ({
		project: projectId,
		wide: taskWide(projectId),
	}));
	const wide = widened.project === projectId ? widened.wide : taskWide(projectId);
	const setWide = (value: boolean) => {
		setWidened({ project: projectId, wide: value });
		rememberTaskWide(projectId, value);
	};
	// Dragged by its edge, the panel keeps its width (on this device).
	const [preferredWidth, setPreferredWidth] = useState(taskPanelWidth);
	const fitted = panelLayout(width, showsTasks && onBoard, preferredWidth);
	const layout: PanelLayout = only
		? { mode: "window", width }
		: wide && fitted.mode !== "full"
			? { mode: "over", width }
			: fitted;
	const opening = (id: string) => {
		const task = items.find((item) => item.id === id);
		if (onShowTask && task) onShowTask(task.number, phone && !selected);
		else if (linkedNumber) onDismissLink?.();
		const active = document.activeElement;
		if (active instanceof HTMLElement && !active.closest("[data-task-panel]"))
			opener.current = active;
		setSelected(id);
	};
	const openLatest = useRef(opening);
	useLayoutEffect(() => {
		openLatest.current = opening;
	});
	// One function throughout, acting on what is current: opening a task
	// changes nothing the rows were given, so they need not redraw.
	const open = useCallback((id: string) => openLatest.current(id), []);
	// The workbench's, made anew as it redraws: one function here, calling the latest.
	const branchLatest = useRef(onOpenBranch);
	useLayoutEffect(() => {
		branchLatest.current = onOpenBranch;
	});
	const openBranchHere = useCallback(
		(repository: string, branch: string) => branchLatest.current?.(repository, branch),
		[],
	);
	const openBranch = onOpenBranch ? openBranchHere : undefined;
	const close = useCallback(() => {
		if (only) return onClose?.();
		if (linkedNumber) onDismissLink?.();
		setSelected(null);
	}, [linkedNumber, onDismissLink, only, onClose]);
	// The workbench's, made anew as it redraws: one function here, calling the latest.
	const windowLatest = useRef(onOpenWindow);
	useLayoutEffect(() => {
		windowLatest.current = onOpenWindow;
	});
	const itemsLatest = useRef(items);
	useLayoutEffect(() => {
		itemsLatest.current = items;
	});
	const openWindowHere = useCallback((id: string) => {
		const task = itemsLatest.current.find((item) => item.id === id);
		if (task) windowLatest.current?.(task);
	}, []);
	const openWindow = onOpenWindow ? openWindowHere : undefined;
	// As the panel closes (here, or by Back on a phone), the focus goes back
	// to the task's row or card when it shows, else to what opened it.
	const shut = useRef<string | null>(null);
	useEffect(() => {
		const was = shut.current;
		shut.current = selected;
		if (selected || !was) return;
		const id = requestAnimationFrame(() => {
			const active = document.activeElement;
			// Not when the focus has gone on elsewhere.
			if (active && active !== document.body && !frame.current?.contains(active)) return;
			const row = main.current?.querySelector<HTMLElement>(
				`[data-task-id="${CSS.escape(was)}"] [data-task-open]`,
			);
			if (row) row.focus();
			else if (opener.current?.isConnected) opener.current.focus();
		});
		return () => cancelAnimationFrame(id);
	}, [selected]);

	// The open task's row or card stays in view, beside the panel; over the
	// board, its column scrolls into the strip the panel leaves.
	const overlay = layout.mode === "over" ? layout.width : 0;
	useEffect(() => {
		if (!selected) return;
		const id = requestAnimationFrame(() => {
			const item = main.current?.querySelector(`[data-task-id="${CSS.escape(selected)}"]`);
			item?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
			const column = item?.closest<HTMLElement>("[data-board-column]");
			const board = column?.closest<HTMLElement>("[data-board]");
			if (!column || !board || !overlay) return;
			const bounds = board.getBoundingClientRect();
			const strip = { left: bounds.left, right: bounds.right - overlay };
			const rect = column.getBoundingClientRect();
			if (rect.right > strip.right || rect.left < strip.left)
				board.scrollTo({ left: board.scrollLeft + rect.left - strip.left });
		});
		return () => cancelAnimationFrame(id);
	}, [selected, overlay]);

	const childrenByParent = useMemo(() => childrenOf(items), [items]);
	const assignments = useMemo(
		() => new Map(org.data?.assignments.map((entry) => [entry.taskId, entry])),
		[org.data],
	);
	// The Board shows one cycle: the Cycle filter means nothing there.
	const omit = onBoard ? ["cycle"] : [];
	const applied = useMemo<TaskFilters>(
		() =>
			Object.fromEntries(
				Object.entries(filters).filter(([property]) => !(onBoard && property === "cycle")),
			),
		[filters, onBoard],
	);
	const setFilters = (next: TaskFilters) => {
		setFilterState(next);
		rememberTaskFilters(projectId, next);
	};
	const clearFilters = useCallback(() => {
		setFilterState({});
		rememberTaskFilters(projectId, {});
		setQuery("");
	}, [projectId]);
	// Changing a task keeps the view where it is, marks where the task went,
	// says so, and (for its status, its cycle or its deletion) offers to undo it.
	const live = useRef<HTMLDivElement>(null);
	const latest = useRef(items);
	useLayoutEffect(() => {
		latest.current = items;
	});
	const cycleName = useCallback(
		(id: string | null | undefined) =>
			cycles.find((cycle) => cycle.id === id)?.name ?? t("cycle.backlog"),
		[cycles, t],
	);
	const numberOf = useCallback(
		(id: string) => latest.current.find((task) => task.id === id)?.number,
		[],
	);
	const expect = useKeptPlace({
		main,
		say: (text) => {
			if (live.current) live.current.textContent = text;
		},
		items,
		placeOf: (task) =>
			[
				task.status,
				task.priority,
				assignments.get(task.id)?.moduleId ?? "",
				task.cycleId ?? "",
				task.parentId ?? "",
				Boolean(task.deletedAt),
			].join("|"),
	});
	const { update: save } = actions;
	const update = useCallback(
		(task: Task, patch: Omit<TaskPatch, "revision">, after?: (saved: Task) => void) => {
			const move = taskMove(task, patch, inOrder(latest.current));
			// Deleted with it, or moved to its cycle with it, and back with Undo.
			const subtasks =
				(move?.kind === "delete" && move.subtasks) || move?.kind === "cycle"
					? descendantsOf(task, latest.current).length
					: 0;
			// The undo toast says where it went; the live region stays quiet.
			if (move || (patch.priority && patch.priority !== task.priority)) expect(task);
			const result = save(task, patch, after);
			if (move)
				void result.then((saved) => {
					if (!saved) return;
					// Undo leaves the focus where it was as the change was made.
					const back = document.activeElement;
					toast(moveMessage(t, saved, move, cycleName, numberOf, subtasks), {
						duration: UNDO_FOR,
						native: false,
						action: {
							label: t("undo.action"),
							run: () => {
								// Back as it was, on its latest revision.
								const current = latest.current.find((item) => item.id === saved.id) ?? saved;
								// No toast follows an undo: the live region says where it went back to.
								const reverse = taskMove(current, move.undo, inOrder(latest.current));
								expect(current, (moved) => {
									if (!moved) return undefined;
									if (reverse) return moveMessage(t, moved, reverse, cycleName, numberOf);
									if (move.kind !== "delete") return undefined;
									return move.subtasks
										? t("undo.restoredTree", { number: moved.number })
										: t("undo.restored", { number: moved.number });
								});
								void save(current, move.undo);
								// A deletion undone: on to the task as it comes back.
								if (move.kind === "delete")
									focusWhenShown(
										main.current,
										`[data-task-id="${CSS.escape(current.id)}"] [data-task-open]`,
										5000,
									);
								else
									requestAnimationFrame(() => {
										if (back instanceof HTMLElement && back.isConnected && back !== document.body)
											back.focus({ preventScroll: true });
									});
							},
						},
					});
				});
			return result;
		},
		[expect, save, t, cycleName, numberOf],
	);
	const expectMove = useCallback((task: Task) => expect(task), [expect]);
	const check = useCallback((id: string, how: "toggle" | "range") => {
		const from = anchor.current;
		setChecked((current) => {
			const next = new Set(current);
			const shown = [...(main.current?.querySelectorAll<HTMLElement>("[data-task-id]") ?? [])]
				.map((node) => node.dataset.taskId ?? "")
				.filter(Boolean);
			const [a, b] = [shown.indexOf(from ?? ""), shown.indexOf(id)];
			if (how === "range" && a >= 0 && b >= 0)
				for (const between of shown.slice(Math.min(a, b), Math.max(a, b) + 1)) next.add(between);
			else if (!next.delete(id)) next.add(id);
			return next;
		});
		anchor.current = id;
	}, []);
	const clearChecked = useCallback(() => {
		setChecked(new Set());
		anchor.current = null;
	}, []);
	// Esc with nothing focused (after Undo in a toast, say) lets go too.
	const selectingAny = checked.size > 0;
	useEffect(() => {
		if (!selectingAny) return;
		const onKey = (event: KeyboardEvent) => {
			if (event.key !== "Escape" || event.defaultPrevented) return;
			const active = document.activeElement;
			if (active && active !== document.body) return;
			event.preventDefault();
			clearChecked();
		};
		document.addEventListener("keydown", onKey);
		return () => document.removeEventListener("keydown", onKey);
	}, [selectingAny, clearChecked]);
	// Selected tasks that are still there and can change: deleted ones, and a
	// completed cycle's (read-only), drop out.
	const checkedTasks = useMemo(() => {
		const done = new Set(
			cycles.filter((cycle) => cycle.state === "completed").map((cycle) => cycle.id),
		);
		return inOrder(items).filter(
			(task) => checked.has(task.id) && !(task.cycleId && done.has(task.cycleId)),
		);
	}, [items, checked, cycles]);
	// One change to every selected task it changes, one after another, and one
	// Undo for them all (the latest first).
	const changeChecked = useCallback(
		async (change: SelectionChange) => {
			const chosen = new Set(checkedTasks.map((task) => task.id));
			const targets = checkedTasks.filter((task) => {
				switch (change.kind) {
					case "status":
						return task.status !== change.status;
					case "priority":
						return task.priority !== change.priority;
					// A sub-task goes where its parent goes.
					case "cycle":
						return !task.parentId && (task.cycleId ?? null) !== change.cycleId;
					// Under a selected task, it goes with it.
					case "delete":
						return !task.parentId || !chosen.has(task.parentId);
				}
			});
			const patch: Omit<TaskPatch, "revision"> =
				change.kind === "status"
					? { status: change.status }
					: change.kind === "priority"
						? { priority: change.priority }
						: change.kind === "cycle"
							? { cycleId: change.cycleId }
							: { deleted: true, withSubtasks: true };
			// One at a time: a tree's change waits for the one before it.
			const done: Task[] = [];
			await targets.reduce<Promise<unknown>>(
				(previous, task) =>
					previous.then(async () => {
						const current = latest.current.find((item) => item.id === task.id) ?? task;
						expect(current);
						const saved = await save(current, patch);
						if (saved) done.push(saved);
					}),
				Promise.resolve(),
			);
			if (change.kind === "delete") clearChecked();
			if (!done.length) return;
			const count = done.length;
			const message =
				change.kind === "status"
					? t("selection.statusChanged", { count, status: t(`status.${change.status}`) })
					: change.kind === "priority"
						? t("selection.priorityChanged", {
								count,
								priority: t(`priority.${change.priority}`),
							})
						: change.kind === "cycle"
							? t("selection.moved", { count, place: cycleName(change.cycleId) })
							: t("selection.deleted", { count });
			toast(message, {
				duration: UNDO_FOR,
				native: false,
				action: {
					label: t("undo.action"),
					run: () => {
						for (const saved of done.toReversed())
							actions.undo(latest.current.find((item) => item.id === saved.id) ?? saved);
					},
				},
			});
		},
		[checkedTasks, expect, save, clearChecked, t, cycleName, actions],
	);
	// Deleting asks first when sub-tasks would go too; Move under… picks a parent.
	const [removing, setRemoving] = useState<{
		task: Task;
		from: HTMLElement | null;
		after?: () => void;
	} | null>(null);
	const [moving, setMoving] = useState<{ task: Task; from: HTMLElement | null } | null>(null);
	// What the dialog's closing does with the focus: back to what asked, or on.
	const answered = useRef<"back" | "on">("back");
	const deleteNow = useCallback(
		(task: Task, from: HTMLElement | null, withSubtasks: boolean, after?: () => void) => {
			// The focus goes on to the row (or card) next to the task's, once it
			// has gone, whether asked from the row or from the panel; with no
			// row of its own in view, to its parent's.
			const row = from?.closest("[data-task-window] li[data-task-id], article[data-task-id]")
				? from
				: main.current?.querySelector<HTMLElement>(`[data-task-id="${CSS.escape(task.id)}"]`);
			const subtasks = withSubtasks
				? descendantsOf(task, latest.current).map((item) => item.id)
				: [];
			if (row) leaveRow(row, task.id, subtasks);
			else if (task.parentId)
				focusWhenShown(
					main.current,
					`[data-task-id="${CSS.escape(task.parentId)}"] [data-task-open]`,
				);
			void update(task, withSubtasks ? { deleted: true, withSubtasks } : { deleted: true }, after);
		},
		[update],
	);
	const remove = useCallback(
		(task: Task, from: HTMLElement | null, after?: () => void) => {
			if (descendantsOf(task, latest.current).length) setRemoving({ task, from, after });
			else deleteNow(task, from, false, after);
		},
		[deleteNow, setRemoving],
	);
	const moveUnder = useCallback(
		(task: Task, from: HTMLElement | null) => setMoving({ task, from }),
		[setMoving],
	);
	const context = useMemo(
		() => ({
			...actions,
			update,
			expectMove,
			items,
			cycles,
			childrenByParent,
			open,
			setDropTarget,
			filters: applied,
			query,
			clearFilters,
			remove,
			moveUnder,
			deletedTasks,
			check,
			openBranch,
			openWindow,
		}),
		[
			openWindow,
			openBranch,
			check,
			remove,
			moveUnder,
			deletedTasks,
			actions,
			update,
			expectMove,
			items,
			cycles,
			childrenByParent,
			open,
			applied,
			query,
			clearFilters,
		],
	);

	useLayoutEffect(() => {
		marks.set({ selected, checked, dropTarget });
	}, [marks, selected, checked, dropTarget]);

	const changeDisplay = (next: DisplayChoices) => {
		setDisplay(next);
		rememberTaskDisplay(projectId, storedDisplay(next));
	};
	const words = query.trim().toLowerCase();
	const filterCount = Object.keys(applied).length;
	const filtering = Boolean(words) || filterCount > 0;
	// Kept while what they come from stays: the rows given them need not redraw.
	const filtered = useMemo(
		() =>
			items.filter((item) =>
				showsUnder(
					item,
					words,
					applied,
					assignments.get(item.id),
					agents.rollups.get(item.id)?.state,
				),
			),
		[items, words, applied, assignments, agents.rollups],
	);
	// Sub-tasks on the board unless Display says otherwise (their parents' rings still count them).
	const boardColumns = useMemo(
		() =>
			columns(
				filtered.filter(
					(item) =>
						(item.cycleId ?? null) === shownCycle && (display.boardSubtasks || !item.parentId),
				),
			),
		[filtered, shownCycle, display.boardSubtasks],
	);
	// Open cycles stay while unfiltered, as places to plan into; filtered,
	// sections with nothing to show go unless Display asks for them.
	const sections = useMemo(
		() =>
			taskSections(filtered, cycles, showCompleted).filter(
				(section) =>
					!section.cycle ||
					section.tasks.length > 0 ||
					!filtering ||
					display.showEmpty ||
					section.key === composing,
			),
		[filtered, cycles, showCompleted, filtering, display.showEmpty, composing],
	);

	const digits = String(items.reduce((most, item) => Math.max(most, item.number), 0)).length;
	const size = width < 360 ? "tiny" : width < SEARCH_FROM ? "narrow" : "regular";
	const shown = useMemo<TaskDisplay>(
		() => ({
			properties: display.properties,
			showEmpty: display.showEmpty,
			digits,
			size,
		}),
		[display, digits, size],
	);

	const switchView = (next: TaskView) => {
		setView(next);
		rememberTaskView(projectId, next);
		setComposing(null);
		setBoardComposing(null);
	};
	const pickCycle = (cycle: string | null) => {
		setBoardChoice(cycle ?? BACKLOG);
		rememberTaskBoardCycle(projectId, cycle ?? BACKLOG);
		setBoardComposing(null);
	};
	// New task: on the Board, into the cycle shown; in the List, into the
	// one section expanded, else the Backlog (opened if it was folded).
	const newTask = () => {
		if (onBoard) {
			setBoardComposing("todo");
			return;
		}
		// Only sections unfolded by hand count: a phone's default (the first
		// unfolded) is not a choice of where to add.
		const expanded = sections.filter(
			(section) =>
				section.cycle?.state !== "completed" &&
				!collapsed.has(section.key) &&
				(folded !== undefined || !phone),
		);
		const key = expanded.length === 1 && expanded[0] ? expanded[0].key : BACKLOG;
		if (collapsed.has(key)) {
			const next = new Set(collapsed);
			next.delete(key);
			setCollapsedKeys(next);
		}
		setComposing(key);
	};
	const showDeleted = () => setTrash(true);
	// A cycle made from the empty state: shown, with the focus on it, once it comes.
	const awaitedCycle = useRef<string | null>(null);
	const setAwaitedCycle = (name: string) => (awaitedCycle.current = name);
	// After every render: the cycles it waits for may have come.
	useEffect(() => {
		const arrived = awaitedCycle.current
			? cycles.find((cycle) => cycle.name === awaitedCycle.current && cycle.state !== "completed")
			: undefined;
		if (!arrived) return;
		awaitedCycle.current = null;
		if (onBoard) pickCycle(arrived.id);
		else
			focusWhenShown(
				main.current,
				`[data-section="${CSS.escape(sectionKey(arrived.id))}"] [data-section-name]`,
			);
	});

	// A search or filters that hide every task say so, above what is left to
	// add into (a filtered Module's new tasks go in under it).
	const noMatches =
		filtering &&
		!(onBoard ? Object.values(boardColumns).some((column) => column.length) : filtered.length) &&
		composing === null &&
		!boardComposing ? (
			<NoMatches
				query={query}
				filters={filterCount > 0}
				onClearSearch={() => {
					setQuery("");
					setSearchOpen(false);
				}}
				onClearFilters={() => setFilters({})}
			/>
		) : null;
	let content: ReactNode;
	if (tasks.isError)
		content = (
			<div role="alert" className="p-4">
				<p>{t("window.loadFailed", { message: tasks.error.message })}</p>
				<Button size="sm" variant="outline" onClick={() => void tasks.refetch()}>
					{t("window.retry")}
				</Button>
			</div>
		);
	else if (!tasks.data || !cyclesQuery.data)
		content = (
			<p role="status" className="text-muted-foreground p-4 text-sm">
				{t("window.loading")}
			</p>
		);
	else if (trash)
		content = (
			<section aria-labelledby="tasks-deleted">
				{deleted.error && (
					<p role="alert" className="p-3">
						{deleted.error.message}
					</p>
				)}
				{deleted.data?.items.length === 0 && (
					<p className="text-muted-foreground py-3 pl-9 text-sm">{t("toolbar.noDeleted")}</p>
				)}
				<ul>
					{deleted.data?.items.map((task) => (
						// Lined up with the list's rows: the toggle's slot, the type, the number, the title.
						<li
							key={task.id}
							className="flex h-10 min-w-0 items-center gap-2 border-b pr-2 pl-3 text-sm"
						>
							<span aria-hidden className="size-4 shrink-0" />
							<TaskTypeIcon taskId={task.id} />
							<span
								className="text-muted-foreground shrink-0 font-mono text-xs tabular-nums"
								style={{ width: `${Math.max(digits, String(task.number).length) + 1}ch` }}
							>
								#{task.number}
							</span>
							<span className="text-heading min-w-0 flex-1 truncate">{task.title}</span>
							{task.deletedAt ? (
								<span className="text-muted-foreground shrink-0 text-xs max-[420px]:hidden">
									{t("toolbar.deletedAgo", { when: agoInWords(task.deletedAt) })}
								</span>
							) : null}
							<Button
								variant="ghost"
								size="sm"
								disabled={actions.pending}
								onClick={() => actions.update(task, { deleted: false })}
							>
								{t("task.restore")}
							</Button>
						</li>
					))}
				</ul>
			</section>
		);
	else if (!items.length && !cycles.length && composing === null && !boardComposing)
		content = (
			<EmptyTasks projectId={projectId} onCreateTask={newTask} onCreatingCycle={setAwaitedCycle} />
		);
	else if (onBoard)
		content = (
			<>
				{noMatches}
				<TaskBoard
					projectId={projectId}
					cycleId={shownCycle}
					columns={boardColumns}
					covered={selectedTask ? overlay : 0}
					composing={boardComposing}
					onCompose={setBoardComposing}
				/>
			</>
		);
	else
		content = (
			<>
				{noMatches}
				<TaskSections
					projectId={projectId}
					sections={sections}
					collapsed={collapsed}
					onToggle={toggleSection}
					composing={composing}
					onCompose={setComposing}
					narrow={stacked}
					// Asked for by the Status filter, done tasks show in their place.
					doneInline={filters.status?.includes("done") ?? false}
				/>
			</>
		);

	const panelOpen = Boolean(selectedTask);
	/** Does what a key means (see `taskKey`); false when it means nothing here. */
	const keyed = (key: TaskKey, target: HTMLElement, inPanel: boolean) => {
		const box = main.current;
		const amongTasks = target === frame.current || Boolean(box?.contains(target));
		switch (key) {
			case "search":
				if (!showsTasks) return false;
				setSearchOpen(true);
				requestAnimationFrame(() => search.current?.focus());
				return true;
			case "new": {
				if (!showsTasks) return false;
				// In the List, into the section with the focus, if it takes tasks.
				const section = target.closest<HTMLElement>("[data-section]")?.dataset.section;
				const here = sections.find((item) => item.key === section);
				if (!onBoard && here && here.cycle?.state !== "completed") {
					if (collapsed.has(here.key)) toggleSection(here.key);
					setComposing(here.key);
				} else newTask();
				return true;
			}
			case "check": {
				const id = target.closest<HTMLElement>("[data-task-id]")?.dataset.taskId;
				if (!id || !amongTasks || inPanel) return false;
				check(id, "toggle");
				return true;
			}
			case "close":
				// Esc lets go of the selection first, then closes the panel.
				if (checked.size && (amongTasks || target.closest("[data-selection-bar]")) && !inPanel) {
					clearChecked();
					return true;
				}
				if (!panelOpen || !(inPanel || amongTasks)) return false;
				close();
				return true;
			case "status":
			case "priority":
			case "module":
			case "labels":
			case "cycle": {
				const chip = target
					.closest("[data-task-panel]")
					?.querySelector<HTMLElement>(`[data-property-chip="${key}"]`);
				chip?.click();
				return Boolean(chip);
			}
			default:
				return showsTasks && amongTasks && box ? stepFocus(box, key, onBoard) : false;
		}
	};
	const covered = panelOpen && layout.mode === "full";
	// Narrow, New task is a button over the window's foot, in reach of a thumb;
	// not while a task is being written (it would cover the composer).
	const footed = stacked && showsTasks;
	const selecting = checkedTasks.length > 0 && showsTasks && !covered;
	const foot = footed && !covered && !composing && !boardComposing && !selecting;
	return (
		<TaskOrganizationProvider projectId={projectId}>
			<TaskSessionProvider index={agents}>
				<TaskActionsContext.Provider value={context}>
					<TaskMarksContext.Provider value={marks}>
						<TaskDisplayContext.Provider value={shown}>
							<TaskFoldProvider>
								<div
									ref={frame}
									data-task-window
									onDragEndCapture={() => setDropTarget(null)}
									onKeyDown={(event) => {
										if (event.defaultPrevented) return;
										// A picker closing (Esc, a choice) keeps the focus through its exit:
										// a key then acts, once it has gone, from where it was opened.
										const closing = closingPicker(event.target as HTMLElement);
										if (closing) {
											// Which keys count depends on where the focus goes back to: either
											// set for now, checked again once it is there.
											if (!taskKey(event, true) && !taskKey(event, false)) return;
											event.preventDefault();
											const { key, altKey, ctrlKey, metaKey } = event;
											const until = performance.now() + 1000;
											const wait = () => {
												if (closing.isConnected && performance.now() < until)
													return void requestAnimationFrame(wait);
												const back = document.activeElement;
												const target =
													back instanceof HTMLElement && back !== document.body
														? back
														: frame.current;
												if (!target || isTextField(target) || inPicker(target)) return;
												if (target.closest("[data-chat-dock]")) return;
												const inPanel = Boolean(target.closest("[data-task-panel]"));
												const action = taskKey({ key, altKey, ctrlKey, metaKey }, inPanel);
												if (action) keyed(action, target, inPanel);
											};
											requestAnimationFrame(wait);
											return;
										}
										const target = event.target as HTMLElement;
										if (isTextField(target) || inPicker(target)) return;
										// The chat dock keeps its keys: the panel's own don't act in it.
										if (target.closest?.("[data-chat-dock]")) return;
										const inPanel = Boolean(target.closest?.("[data-task-panel]"));
										const key = taskKey(event, inPanel);
										if (!key || !keyed(key, target, inPanel)) return;
										event.preventDefault();
									}}
									// Focusable, so that a click on empty space keeps the keys (`/`) here.
									tabIndex={-1}
									// A container: what is inside sizes to the window, not the screen.
									className="bg-background @container relative flex h-full min-h-0 flex-col outline-none"
								>
									{/* The tasks' column (their toolbar, filters and the List or Board), and the
							    task's panel beside it, or over it, the window's whole height. */}
									<div className="flex min-h-0 flex-1">
										{only ? null : (
											<div className="flex min-h-0 min-w-0 flex-1 flex-col">
												{/* One row: what to look at on the left, how to look on the right. */}
												<div
													inert={covered}
													className="flex h-11 shrink-0 items-center border-b px-1.5"
												>
													<div ref={toolbar} className="flex min-w-0 flex-1 overflow-hidden">
														<div
															ref={controls}
															role="toolbar"
															aria-label={t("toolbar.label")}
															className="flex w-max min-w-full shrink-0 items-center gap-1.5 p-0.5"
														>
															{onBoard && showsTasks && !searching ? (
																<CyclePicker
																	cycles={cycles}
																	value={shownCycle}
																	onChange={pickCycle}
																	size={
																		width < ICON_PICKER_BELOW
																			? "icon"
																			: dropped >= 10
																				? "tiny"
																				: stacked || dropped >= 1
																					? "narrow"
																					: "full"
																	}
																/>
															) : null}
															{showsTasks ? (
																<TaskSearch
																	query={query}
																	onChange={setQuery}
																	collapsed={stacked || dropped >= 9}
																	open={searchOpen}
																	onOpenChange={setSearchOpen}
																	field={search}
																/>
															) : null}
															{showsTasks && !searching ? (
																<>
																	{/* Narrow, Module, Type and Label fold into Filter. */}
																	{stacked ? null : (
																		<>
																			<QuickFilter
																				projectId={projectId}
																				kind="module"
																				filters={filters}
																				onChange={setFilters}
																				compact={dropped >= 6}
																			/>
																			<QuickFilter
																				projectId={projectId}
																				kind="type"
																				filters={filters}
																				onChange={setFilters}
																				compact={dropped >= 5}
																			/>
																			<QuickFilter
																				projectId={projectId}
																				kind="label"
																				filters={filters}
																				onChange={setFilters}
																				compact={dropped >= 4}
																			/>
																		</>
																	)}
																	<FilterMenu
																		projectId={projectId}
																		filters={filters}
																		onChange={setFilters}
																		omit={omit}
																		all={stacked}
																		// While filters apply, the label (and count) stays.
																		compact={stacked || (dropped >= 7 && !filterCount)}
																	/>
																	<NeedsYouChip
																		count={needingYou}
																		active={filters.agents?.includes("needsYou") ?? false}
																		onChange={(on) =>
																			setFilters(
																				withFilter(filters, "agents", on ? ["needsYou"] : []),
																			)
																		}
																		compact={stacked || dropped >= 7}
																	/>
																	<div className="ml-auto flex shrink-0 items-center gap-1.5 pl-2">
																		{/* The last to give way: then it is in ⋯. */}
																		{dropped >= LABELS ? null : <FoldAllButton />}
																		<ViewSwitch
																			view={view}
																			onChange={switchView}
																			compact={dropped >= 2}
																		/>
																		<DisplayMenu
																			display={display}
																			onChange={changeDisplay}
																			sections={!onBoard}
																			compact={dropped >= 3}
																		/>
																		<MoreMenu
																			triggerRef={more}
																			completed={onBoard ? undefined : showCompleted}
																			onCompletedChange={setShowCompleted}
																			lead={dropped >= LABELS ? <FoldAllItem /> : undefined}
																			onPlan={() => setPlanning(true)}
																			onImport={() => setImporting(true)}
																			onDeleted={showDeleted}
																			onShortcuts={() => setShortcuts(true)}
																		/>
																	</div>
																</>
															) : null}
															{trash ? (
																<>
																	<Button
																		variant="ghost"
																		size="sm"
																		onClick={() => {
																			setTrash(false);
																			// Back where it was entered from.
																			requestAnimationFrame(() => more.current?.focus());
																		}}
																	>
																		<ArrowLeft aria-hidden />
																		{t("toolbar.backToTasks")}
																	</Button>
																	<h3
																		id="tasks-deleted"
																		tabIndex={-1}
																		ref={focusOnMount}
																		className="text-heading min-w-0 truncate text-sm font-semibold outline-none"
																	>
																		{t("toolbar.deleted")}
																	</h3>
																</>
															) : null}
															{trash ? (
																<div className="ml-auto">
																	<MoreMenu
																		triggerRef={more}
																		onCompletedChange={setShowCompleted}
																		onImport={() => setImporting(true)}
																		onDeleted={showDeleted}
																		onShortcuts={() => setShortcuts(true)}
																	/>
																</div>
															) : null}
														</div>
													</div>
												</div>
												{showsTasks ? (
													<FilterChips
														projectId={projectId}
														filters={filters}
														onChange={setFilters}
														omit={omit}
													/>
												) : null}
												<div className={cn("flex min-h-0 flex-1", foot && "relative")}>
													{/* The selection's bar stays over the tasks, clear of the task's panel. */}
													<div className="relative flex min-h-0 min-w-0 flex-1">
														<div
															ref={main}
															inert={covered}
															className={cn(
																"relative min-h-0 min-w-0 flex-1 overflow-auto",
																// Room for the New task bar: its 12px inset, its height and 16px more.
																// The board's columns keep clear of it themselves.
																footed && "[--task-foot:calc(0.75rem+var(--task-foot-bar)+1rem)]",
																"[--task-foot-bar:2rem] pointer-coarse:[--task-foot-bar:2.5rem]",
															)}
														>
															{content}
															{footed && !onBoard ? (
																<div aria-hidden className="h-(--task-foot)" />
															) : null}
														</div>
														{selecting && !covered ? (
															<div
																className="pointer-events-none absolute inset-x-0 bottom-3 z-30 flex justify-center px-3"
																style={overlay ? { right: overlay } : undefined}
															>
																<SelectionBar
																	tasks={checkedTasks}
																	onChange={(change) => void changeChecked(change)}
																	onClear={clearChecked}
																/>
															</div>
														) : null}
													</div>
													{foot ? (
														<div className="absolute right-3 bottom-3 z-20 rounded-md shadow-md">
															<NewTaskButton
																onNew={newTask}
																onPlan={() => setPlanning(true)}
																compact={false}
															/>
														</div>
													) : null}
												</div>
											</div>
										)}
										{only && !selectedTask ? (
											<p className="text-muted-foreground p-6 text-sm">
												{tasks.isSuccess
													? t("task.windowMissing")
													: t("state.loading", { ns: "common" })}
											</p>
										) : null}
										{selectedTask && (
											<TaskDetails
												task={selectedTask}
												drafts={drafts}
												layout={layout}
												close={close}
												wide={wide}
												onWiden={setWide}
												window={width}
												onResize={(next, done) => {
													setPreferredWidth(next);
													if (done) rememberTaskPanelWidth(next);
												}}
											/>
										)}
									</div>
									{linkedNumber && tasks.isSuccess && !linked ? (
										<div
											role="alert"
											className="flex shrink-0 items-center justify-between gap-2 border-t px-3 py-2 text-sm"
										>
											<span>{t("task.linkMissing")}</span>
											<Button variant="ghost" size="sm" onClick={close}>
												{t("task.linkDismiss")}
											</Button>
										</div>
									) : null}
									<TaskIssueImport
										projectId={projectId}
										open={importing}
										onOpenChange={setImporting}
									/>
									<TaskPlanning projectId={projectId} open={planning} onOpenChange={setPlanning} />
									<ShortcutsDialog
										open={shortcuts}
										onOpenChange={setShortcuts}
										returnFocus={more}
									/>
									<DeleteTreeDialog
										task={removing?.task ?? null}
										count={removing ? descendantsOf(removing.task, items).length : 0}
										onAnswer={(withSubtasks) => {
											if (!removing) return;
											answered.current = withSubtasks === null ? "back" : "on";
											setRemoving(null);
											if (withSubtasks !== null)
												deleteNow(removing.task, removing.from, withSubtasks, removing.after);
										}}
										onCloseAutoFocus={(event) => {
											event.preventDefault();
											// Kept: back to what asked. Deleted: its row's neighbour has it.
											const from = removing?.from;
											if (answered.current === "back" && from?.isConnected) from.focus();
										}}
									/>
									<MoveUnderDialog
										task={moving?.task ?? null}
										items={items}
										onPick={(parentId) => {
											if (!moving) return;
											setMoving(null);
											if (parentId === undefined) return;
											const current =
												items.find((item) => item.id === moving.task.id) ?? moving.task;
											void update(current, { parentId });
										}}
										onCloseAutoFocus={(event) => {
											event.preventDefault();
											const from = moving?.from;
											if (from?.isConnected) from.focus();
										}}
									/>
									{/* Where a task went, as it moves. */}
									<div ref={live} role="status" aria-live="polite" className="sr-only" />
								</div>
							</TaskFoldProvider>
						</TaskDisplayContext.Provider>
					</TaskMarksContext.Provider>
				</TaskActionsContext.Provider>
			</TaskSessionProvider>
		</TaskOrganizationProvider>
	);
}

/** A ref that focuses its element as it appears (a mode's heading). */
/** Focuses what `selector` finds in `root` once it shows (within a second). */
function focusWhenShown(root: HTMLElement | null, selector: string, within = 1000) {
	const until = performance.now() + within;
	const step = () => {
		const target = root?.querySelector<HTMLElement>(selector);
		if (target) {
			target.focus();
			// A closing dialog hands the focus back to its opener just after: take it again.
			setTimeout(() => {
				if (document.activeElement !== target && target.isConnected) target.focus();
			}, 80);
		} else if (performance.now() < until) requestAnimationFrame(step);
	};
	requestAnimationFrame(step);
}

function focusOnMount(node: HTMLElement | null) {
	node?.focus();
}

function isTextField(target: EventTarget) {
	return (
		target instanceof HTMLElement &&
		(target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName))
	);
}

/** An element's width, kept current as it resizes. */
/**
 * The width the Tasks window had last, in this tab: a window drawn ahead,
 * before it shows, takes it, so that it is drawn as it will show.
 */
let lastWidth = tasksWidth() ?? Number.POSITIVE_INFINITY;
let saving: number | undefined;

/** The width the Tasks window had last, if it ever showed. */
export function lastTasksWidth() {
	return Number.isFinite(lastWidth) ? lastWidth : undefined;
}

function useWidth(element: RefObject<HTMLElement | null>) {
	const [width, setWidth] = useState(lastWidth);
	useEffect(() => {
		const target = element.current;
		if (!target) return;
		// It reports the first width as it starts observing.
		const observer = new ResizeObserver(([entry]) => {
			// None while hidden, or taken out to be moved: what it shows stays.
			if (!entry || entry.contentRect.width <= 0) return;
			const next = Math.round(entry.contentRect.width);
			setWidth(next);
			// Drawn ahead, it is laid out at the width it had: that one is not news.
			if (next === Math.round(lastWidth) || target.closest("[inert]")) return;
			lastWidth = next;
			window.clearTimeout(saving);
			saving = window.setTimeout(() => rememberTasksWidth(next), 500);
		});
		observer.observe(target);
		return () => observer.disconnect();
	}, [element]);
	return width;
}

/** How long a toast offers to undo a move. */
const UNDO_FOR = 6000;

/** What a move says: "#12 moved to In Review", "#12 moved to Release 0.2". */
function moveMessage(
	t: TFunction<"tasks">,
	task: Task,
	move: TaskMove,
	cycleName: (id: string | null) => string,
	numberOf: (id: string) => number | undefined = () => undefined,
	subtasks = 0,
) {
	switch (move.kind) {
		case "status":
			return t("undo.status", { number: task.number, status: t(`status.${move.to}`) });
		case "cycle":
			if (subtasks)
				return move.to
					? t("undo.cycleTree", {
							number: task.number,
							place: cycleName(move.to),
							count: subtasks,
						})
					: t("undo.backlogTree", { number: task.number, count: subtasks });
			return move.to
				? t("undo.cycle", { number: task.number, place: cycleName(move.to) })
				: t("undo.backlog", { number: task.number });
		case "parent": {
			const parent = move.to ? numberOf(move.to) : undefined;
			return parent === undefined
				? t("undo.topLevel", { number: task.number })
				: t("undo.parent", { number: task.number, parent });
		}
		case "delete":
			return move.subtasks
				? t("undo.deletedTree", { number: task.number, count: subtasks })
				: t("undo.deleted", { number: task.number });
	}
}

/** The picker `target` is in, if it is on its way out (Radix keeps it, and the focus, while it fades). */
function closingPicker(target: HTMLElement) {
	return target.closest?.<HTMLElement>(
		'[data-radix-popper-content-wrapper] > [data-state="closed"]',
	);
}

/** Inside a picker, a menu or a dialog: its keys are its own. */
function inPicker(target: HTMLElement) {
	return Boolean(
		target.closest?.(
			'[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"], [data-radix-popper-content-wrapper]',
		),
	);
}

/**
 * Moves the focus to the next task up or down (or, on the board, the next
 * column's), from the one with the focus: the screen reader follows it.
 */
function stepFocus(box: HTMLElement, key: "up" | "down" | "left" | "right", board: boolean) {
	const lanes = (board ? [...box.querySelectorAll<HTMLElement>("[data-board-column]")] : [box]).map(
		(lane) => Array.from(lane.querySelectorAll<HTMLElement>("[data-task-id] [data-task-open]")),
	);
	const active = document.activeElement
		?.closest("[data-task-id]")
		?.querySelector<HTMLElement>("[data-task-open]");
	let at: { lane: number; index: number } | undefined;
	for (const [lane, items] of lanes.entries()) {
		const index = active ? items.indexOf(active) : -1;
		if (index >= 0) at = { lane, index };
	}
	const next = stepTask(
		lanes.map((items) => items.length),
		at,
		key,
	);
	const node = next ? lanes[next.lane]?.[next.index] : undefined;
	if (!node) return false;
	node.focus({ preventScroll: true });
	node.scrollIntoView?.({ block: "nearest", inline: "nearest" });
	return true;
}
