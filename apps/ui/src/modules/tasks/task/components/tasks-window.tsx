import { cn } from "cn";
import { ArrowLeft } from "lucide-react";
import {
	type ReactNode,
	type RefObject,
	useCallback,
	useEffect,
	useMemo,
	useRef,
	useState,
} from "react";

import { TaskIssueImport } from "@/modules/tasks/integration";
import {
	ModulesView,
	TaskOrganizationProvider,
	useOrganizationUpdates,
	useTaskOrganization,
} from "@/modules/tasks/organization";
import { TaskPlanning, TaskSessionProvider } from "@/modules/tasks/session";
import {
	useDeletedTasks,
	useTaskActions,
	useTasks,
	useTaskUpdates,
} from "@/modules/tasks/task/api";
import { TaskActionsContext } from "@/modules/tasks/task/components/task-actions";
import { TaskBoard } from "@/modules/tasks/task/components/task-board";
import { TaskDetails, type TaskDrafts } from "@/modules/tasks/task/components/task-details";
import { type TaskDisplay, TaskDisplayContext } from "@/modules/tasks/task/components/task-display";
import { FilterChips, FilterMenu } from "@/modules/tasks/task/components/task-filters";
import { TaskGroups } from "@/modules/tasks/task/components/task-groups";
import {
	DisplayMenu,
	MoreMenu,
	NewTaskButton,
	TabMenu,
	TaskSearch,
	useDroppedLabels,
	ViewSwitch,
} from "@/modules/tasks/task/components/task-toolbar";
import {
	addsToBoard,
	columns,
	type DisplayChoices,
	groupTasks,
	matchesFilters,
	neighbour,
	panelLayout,
	readDisplay,
	readFilters,
	storedDisplay,
	type TaskFilters,
	type TaskGroup,
} from "@/modules/tasks/task/model";
import type { Task, TaskStatus } from "@/shared/api/generated/ahab.schemas";
import { useTranslation } from "@/shared/i18n";
import { usePhone } from "@/shared/media";
import {
	rememberTaskDisplay,
	rememberTaskFilters,
	rememberTaskView,
	taskDisplay,
	taskFilters,
	type TaskView,
	taskView,
} from "@/shared/preferences/store";
import { Button } from "@/shared/ui/button";

const EMPTY_TASKS: Task[] = [];

const TABS = ["tasks", "modules"] as const;
type Tab = (typeof TABS)[number];
/** Filters are kept apart for the Tasks tab and for Module pages. */
type FilterScope = "tasks" | "module";

/** Under this window width Tasks lays out for a phone: search is an icon, rows are two lines. */
const SEARCH_FROM = 560;
/** Labels the toolbar drops, in order, as room runs out: Board/List, Display, Filter, New task. */
const LABELS = 4;

export function TasksWindow({
	projectId,
	linkedNumber,
	onDismissLink,
	onShowTask,
}: {
	projectId: string;
	/** The task number in the address, if any. */
	linkedNumber?: string;
	onDismissLink?: () => void;
	/** Puts the open task in the address; only for the address's project. */
	onShowTask?: (number: number, push: boolean) => void;
}) {
	const { t } = useTranslation("tasks");
	useTaskUpdates(projectId);
	useOrganizationUpdates(projectId);
	const tasks = useTasks(projectId);
	const actions = useTaskActions(projectId);
	const org = useTaskOrganization(projectId);
	const items = tasks.data?.items ?? EMPTY_TASKS;
	const [tab, setTab] = useState<Tab>("tasks");
	const [view, setView] = useState<TaskView>(() => taskView(projectId));
	const [moduleId, setModuleId] = useState<string>();
	const [selected, setSelected] = useState<string | null>(null);
	// The List's group (by key) or the board's column whose quick add is open.
	const [composing, setComposing] = useState<string | null>(null);
	const [boardComposing, setBoardComposing] = useState<TaskStatus | null>(null);
	const [query, setQuery] = useState("");
	const [searchOpen, setSearchOpen] = useState(false);
	const [display, setDisplay] = useState<DisplayChoices>(() => readDisplay(taskDisplay(projectId)));
	const [filterSets, setFilterSets] = useState<Record<FilterScope, TaskFilters>>(() => ({
		tasks: readFilters(taskFilters(projectId)),
		module: readFilters(taskFilters(`${projectId}/module`)),
	}));
	const [trash, setTrash] = useState(false);
	const [importing, setImporting] = useState(false);
	const [planning, setPlanning] = useState(false);
	const deleted = useDeletedTasks(projectId, { query: { enabled: trash } });
	const [dropTarget, setDropTarget] = useState<string | null>(null);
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
	const order = useShownOrder(main);
	const stacked = width < SEARCH_FROM;
	// Narrow, an open search takes the toolbar's row.
	const searching = stacked && (searchOpen || query !== "");
	const dropped = useDroppedLabels(toolbar, controls, LABELS);

	// A task's link opens it in the panel, in the List when it is off the board.
	const linked = linkedNumber
		? items.find((item) => String(item.number) === linkedNumber)
		: undefined;
	const linkedId = linked?.id;
	const linkedOff = linked ? !linked.onBoard : false;
	const [followed, setFollowed] = useState<string>();
	if (linkedId !== followed) {
		setFollowed(linkedId);
		// A task opened here is in the address already; one from outside comes forward.
		if (linkedId && linkedId !== selected) {
			setTab("tasks");
			setTrash(false);
			setSelected(linkedId);
			if (linkedOff && view === "board") setView("list");
		}
	}
	// Back on a phone takes the task out of the address: the panel closes.
	const [addressed, setAddressed] = useState(Boolean(linkedNumber));
	if (addressed !== Boolean(linkedNumber)) {
		setAddressed(Boolean(linkedNumber));
		if (!linkedNumber && onShowTask && phone) setSelected(null);
	}

	const modulePage =
		tab === "modules" ? org.data?.modules.find((module) => module.id === moduleId) : undefined;
	const showsTasks = (tab === "tasks" || Boolean(modulePage)) && !trash;
	const onBoardView = tab === "tasks" && view === "board";
	const selectedTask = selected ? items.find((item) => item.id === selected) : undefined;
	const layout = panelLayout(width, showsTasks && onBoardView);
	const open = useCallback(
		(id: string) => {
			const task = items.find((item) => item.id === id);
			if (onShowTask && task) onShowTask(task.number, phone && !selected);
			else if (linkedNumber) onDismissLink?.();
			const active = document.activeElement;
			if (active instanceof HTMLElement && !active.closest("[data-task-panel]"))
				opener.current = active;
			setSelected(id);
		},
		[items, linkedNumber, onDismissLink, onShowTask, phone, selected],
	);
	const close = useCallback(() => {
		if (linkedNumber) onDismissLink?.();
		setSelected(null);
	}, [linkedNumber, onDismissLink]);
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

	const childrenByParent = useMemo(() => {
		const children = new Map<string, Task[]>();
		for (const task of items) {
			if (!task.parentId) continue;
			const siblings = children.get(task.parentId);
			if (siblings) siblings.push(task);
			else children.set(task.parentId, [task]);
		}
		return children;
	}, [items]);
	const assignments = useMemo(
		() => new Map(org.data?.assignments.map((entry) => [entry.taskId, entry])),
		[org.data],
	);
	const context = useMemo(
		() => ({ ...actions, items, childrenByParent, open, selected, dropTarget, setDropTarget }),
		[actions, items, childrenByParent, dropTarget, open, selected],
	);

	// Filters: those of the Tasks tab or of Module pages; the board leaves out
	// the On board filter, a Module's page its Module (fixed).
	const scope: FilterScope = modulePage ? "module" : "tasks";
	const omit = modulePage ? ["module"] : onBoardView ? ["board"] : [];
	const filters = filterSets[scope];
	const applied = Object.fromEntries(
		Object.entries(filters).filter(([property]) => !omit.includes(property)),
	);
	const setFilters = (next: TaskFilters) => {
		setFilterSets((current) => ({ ...current, [scope]: next }));
		rememberTaskFilters(scope === "module" ? `${projectId}/module` : projectId, next);
	};
	const changeDisplay = (next: DisplayChoices) => {
		setDisplay(next);
		rememberTaskDisplay(projectId, storedDisplay(next));
	};
	const words = query.trim().toLowerCase();
	const moduleOf = (task: Task) => assignments.get(task.id)?.moduleId;
	const filtered = items.filter(
		(item) =>
			(!words ||
				`#${item.number} ${item.title} ${item.description}`.toLowerCase().includes(words)) &&
			(!modulePage || moduleOf(item) === modulePage.id) &&
			matchesFilters(item, applied, assignments.get(item.id)),
	);
	const boardColumns = columns(filtered.filter((item) => item.onBoard));
	// A Module's page is one Module: grouped by Module, it groups by status.
	const groupBy = modulePage && display.groupBy === "module" ? "status" : display.groupBy;
	let groups: TaskGroup[] = groupTasks(
		filtered,
		groupBy,
		modulePage ? [modulePage] : (org.data?.modules ?? []),
		moduleOf,
	);
	// A Module's page has no tasks outside it.
	if (modulePage) groups = groups.filter((group) => group.grouping !== "module" || group.value);
	const firstGroup =
		groupBy === "status"
			? "status:todo"
			: groupBy === "priority"
				? "priority:none"
				: groupBy === "module"
					? `module:${modulePage?.id ?? "none"}`
					: "none";

	const digits = String(items.reduce((most, item) => Math.max(most, item.number), 0)).length;
	const size = width < 360 ? "tiny" : width < SEARCH_FROM ? "narrow" : "regular";
	const shown = useMemo<TaskDisplay>(
		() => ({
			properties: display.properties,
			showEmpty: display.showEmpty,
			grouping: onBoardView ? null : groupBy,
			hideModule: Boolean(modulePage),
			digits,
			size,
		}),
		[display, modulePage, digits, size, onBoardView, groupBy],
	);

	function choose(next: Tab) {
		setTab(next);
		setComposing(null);
		setBoardComposing(null);
		setTrash(false);
	}
	const switchView = (next: TaskView) => {
		setView(next);
		rememberTaskView(projectId, next);
		setComposing(null);
		setBoardComposing(null);
	};
	const newTask = () => {
		if (onBoardView) setBoardComposing("todo");
		else setComposing(firstGroup);
	};
	const showDeleted = () => {
		setTab("tasks");
		setTrash(true);
	};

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
	else if (!tasks.data)
		content = (
			<p role="status" className="text-muted-foreground p-4 text-sm">
				{t("window.loading")}
			</p>
		);
	else if (trash)
		content = (
			<section aria-labelledby="tasks-deleted">
				<header className="bg-background sticky top-0 z-10 flex h-10 items-center gap-2 border-b px-2">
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
						className="text-heading text-sm font-semibold outline-none"
					>
						{t("toolbar.deleted")}
					</h3>
				</header>
				<div className="p-3">
					{deleted.error && <p role="alert">{deleted.error.message}</p>}
					{deleted.data?.items.length === 0 && (
						<p className="text-muted-foreground text-sm">{t("toolbar.noDeleted")}</p>
					)}
					{deleted.data?.items.map((task) => (
						<div key={task.id} className="flex items-center gap-2 border-b py-1 text-sm">
							<span className="text-muted-foreground font-mono text-xs">#{task.number}</span>
							<span className="min-w-0 flex-1 truncate">{task.title}</span>
							<Button
								variant="outline"
								size="sm"
								disabled={actions.pending}
								onClick={() => actions.update(task, { deleted: false })}
							>
								{t("task.restore")}
							</Button>
						</div>
					))}
				</div>
			</section>
		);
	else if (tab === "modules")
		content = (
			<ModulesView
				projectId={projectId}
				tasks={items}
				selected={moduleId}
				select={(id) => {
					setModuleId(id);
					setComposing(null);
				}}
				renderModule={(module) => (
					<>
						<FilterChips
							projectId={projectId}
							filters={filters}
							onChange={setFilters}
							omit={omit}
							fixed={{
								name: t("organization.moduleFilter", { name: module.name }),
								title: t("organization.fixedFilter"),
							}}
						/>
						<TaskGroups
							key={module.id}
							projectId={projectId}
							groups={groups}
							onBoard={addsToBoard(applied)}
							moduleId={module.id}
							composing={composing}
							onCompose={setComposing}
						/>
					</>
				)}
			/>
		);
	else if (view === "board")
		content = (
			<TaskBoard
				projectId={projectId}
				columns={boardColumns}
				covered={selectedTask ? overlay : 0}
				composing={boardComposing}
				onCompose={setBoardComposing}
			/>
		);
	else
		content = (
			<TaskGroups
				projectId={projectId}
				groups={groups}
				// From the List: on the board only while it shows exactly the board's tasks.
				onBoard={addsToBoard(applied)}
				composing={composing}
				onCompose={setComposing}
			/>
		);

	const panelOpen = Boolean(selectedTask);
	const covered = panelOpen && layout.mode === "full";
	// Narrow, New task is a button over the window's foot, in reach of a thumb;
	// not while a task is being written (it would cover the composer).
	const footed = stacked && showsTasks;
	const foot = footed && !covered && !composing && !boardComposing;
	const filtering = Object.keys(applied).length > 0;
	return (
		<TaskOrganizationProvider projectId={projectId}>
			<TaskSessionProvider projectId={projectId}>
				<TaskActionsContext.Provider value={context}>
					<TaskDisplayContext.Provider value={shown}>
						<div
							ref={frame}
							data-task-window
							onDragEndCapture={() => setDropTarget(null)}
							onKeyDown={(event) => {
								if (event.defaultPrevented || isTextField(event.target)) return;
								// `/` searches the tasks.
								if (
									event.key === "/" &&
									showsTasks &&
									!event.ctrlKey &&
									!event.metaKey &&
									!event.altKey
								) {
									event.preventDefault();
									setSearchOpen(true);
									requestAnimationFrame(() => search.current?.focus());
								}
								// Esc from the tasks (not from a field) closes the panel too.
								else if (
									event.key === "Escape" &&
									panelOpen &&
									main.current?.contains(event.target as Node)
								)
									close();
							}}
							// Focusable, so that a click on empty space keeps the keys (`/`) here.
							tabIndex={-1}
							// A container: what is inside sizes to the window, not the screen.
							className="bg-background @container relative flex h-full min-h-0 flex-col outline-none"
						>
							{/* Tabs and toolbar share one row; narrow, the tabs are a title's menu. */}
							<div
								inert={covered}
								className="flex h-11 shrink-0 items-center gap-1.5 border-b px-2"
							>
								{stacked ? (
									searching ? null : (
										<TabMenu
											tabs={TABS}
											tab={trash ? null : tab}
											onChange={choose}
											name={(id) => t(`tab.${id}`)}
										/>
									)
								) : (
									<nav
										aria-label={t("task.navigation")}
										className="flex shrink-0 items-center gap-1"
									>
										{TABS.map((id) => (
											<button
												type="button"
												key={id}
												aria-current={tab === id && !trash ? "page" : undefined}
												onClick={() => choose(id)}
												className={cn(
													"focus-visible:ring-ring h-8 shrink-0 rounded-md px-2.5 text-sm font-medium outline-none focus-visible:ring-2",
													tab === id && !trash
														? "text-heading bg-accent"
														: "text-muted-foreground hover:text-heading",
												)}
											>
												{t(`tab.${id}`)}
											</button>
										))}
									</nav>
								)}
								{showsTasks ? (
									<div ref={toolbar} className="flex min-w-0 flex-1 justify-end overflow-hidden">
										<div
											ref={controls}
											className={cn(
												"flex items-center gap-1.5 p-0.5",
												searching ? "min-w-0 flex-1" : "shrink-0",
											)}
										>
											{tab === "tasks" && !searching ? (
												<ViewSwitch view={view} onChange={switchView} compact={dropped >= 1} />
											) : null}
											<TaskSearch
												query={query}
												onChange={setQuery}
												collapsed={stacked}
												open={searchOpen}
												onOpenChange={setSearchOpen}
												field={search}
											/>
											{searching ? null : (
												<>
													<FilterMenu
														projectId={projectId}
														filters={filters}
														onChange={setFilters}
														omit={omit}
														// While filters apply, the label (and count) stays.
														compact={dropped >= 3 && !filtering}
													/>
													<DisplayMenu
														display={display}
														onChange={changeDisplay}
														grouping={!onBoardView}
														hidden={modulePage ? ["module"] : undefined}
														compact={dropped >= 2}
													/>
													<MoreMenu
														triggerRef={more}
														onImport={() => setImporting(true)}
														onDeleted={showDeleted}
													/>
													{/* Narrow, New task is at the foot, in reach of a thumb. */}
													{stacked ? null : (
														<NewTaskButton
															onNew={newTask}
															onPlan={() => setPlanning(true)}
															compact={dropped >= 4}
														/>
													)}
												</>
											)}
										</div>
									</div>
								) : null}
							</div>
							{showsTasks && tab === "tasks" ? (
								<FilterChips
									projectId={projectId}
									filters={filters}
									onChange={setFilters}
									omit={omit}
								/>
							) : null}
							{/* Over the tasks, the panel starts under the toolbar; covering them, at the top. */}
							<div
								className={cn(
									"flex min-h-0 flex-1",
									(layout.mode === "over" || foot) && "relative",
								)}
							>
								<div
									ref={main}
									inert={covered}
									className={cn(
										"relative min-h-0 min-w-0 flex-1 overflow-auto",
										// The board's columns keep clear of the New task button themselves.
										footed && "[--task-foot:3.5rem]",
										footed && !onBoardView && "pb-(--task-foot)",
									)}
								>
									{content}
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
								{selectedTask && (
									<TaskDetails
										task={selectedTask}
										drafts={drafts}
										layout={layout}
										previous={neighbour(order, selectedTask.id, -1)}
										next={neighbour(order, selectedTask.id, 1)}
										close={close}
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
							<TaskIssueImport projectId={projectId} open={importing} onOpenChange={setImporting} />
							<TaskPlanning projectId={projectId} open={planning} onOpenChange={setPlanning} />
						</div>
					</TaskDisplayContext.Provider>
				</TaskActionsContext.Provider>
			</TaskSessionProvider>
		</TaskOrganizationProvider>
	);
}

/** A ref that focuses its element as it appears (a mode's heading). */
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
function useWidth(element: RefObject<HTMLElement | null>) {
	const [width, setWidth] = useState(Number.POSITIVE_INFINITY);
	useEffect(() => {
		const target = element.current;
		if (!target) return;
		// It reports the first width as it starts observing.
		const observer = new ResizeObserver(([entry]) => {
			if (entry) setWidth(entry.contentRect.width);
		});
		observer.observe(target);
		return () => observer.disconnect();
	}, [element]);
	return width;
}

/**
 * The tasks in the order they show (board columns left to right, list
 * groups top to bottom, a Module's list), read from what is on screen so
 * that previous and next follow whatever the window shows.
 */
function useShownOrder(element: RefObject<HTMLElement | null>) {
	const [order, setOrder] = useState<string[]>([]);
	useEffect(() => {
		const target = element.current;
		if (!target) return;
		let frame = 0;
		const read = () => {
			frame = 0;
			const ids = [
				...new Set(
					[...target.querySelectorAll<HTMLElement>("[data-task-id]")].map(
						(node) => node.dataset.taskId ?? "",
					),
				),
			];
			setOrder((previous) => (previous.join() === ids.join() ? previous : ids));
		};
		frame = requestAnimationFrame(read);
		const observer = new MutationObserver(() => {
			frame ||= requestAnimationFrame(read);
		});
		observer.observe(target, { childList: true, subtree: true });
		return () => {
			observer.disconnect();
			cancelAnimationFrame(frame);
		};
	}, [element]);
	return order;
}
