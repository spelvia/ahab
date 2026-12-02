import { cn } from "cn";
import {
	ChevronDown,
	Columns3,
	List,
	Plus,
	Search,
	SquareDashedKanban,
	SquareKanban,
	Trash2,
} from "lucide-react";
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
	TaskLabelFilter,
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
import { TaskGroups } from "@/modules/tasks/task/components/task-groups";
import { columns, DEFAULT_PROPERTIES, neighbour, panelLayout } from "@/modules/tasks/task/model";
import type { Task, TaskStatus } from "@/shared/api/generated/ahab.schemas";
import { useTranslation } from "@/shared/i18n";
import { usePhone } from "@/shared/media";
import { rememberTaskView, type TaskView, taskView } from "@/shared/preferences/store";
import { Button } from "@/shared/ui/button";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuRadioGroup,
	DropdownMenuRadioItem,
	DropdownMenuTrigger,
} from "@/shared/ui/dropdown-menu";

const EMPTY_TASKS: Task[] = [];

type Tab = "tasks" | "modules";
/** Until the Filter menu comes: which tasks the List shows by board membership. */
type BoardFilter = "all" | "on" | "off";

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
	const [selected, setSelected] = useState<string | null>(null);
	const [composing, setComposing] = useState<TaskStatus | null>(null);
	const [query, setQuery] = useState("");
	const [boardFilter, setBoardFilter] = useState<BoardFilter>("all");
	const [moduleFilter, setModuleId] = useState("");
	const [label, setLabel] = useState<string | null>(null);
	const [trash, setTrash] = useState(false);
	const deleted = useDeletedTasks(projectId, { query: { enabled: trash } });
	const [dropTarget, setDropTarget] = useState<string | null>(null);
	const [drafts] = useState<TaskDrafts>(() => new Map());
	const frame = useRef<HTMLDivElement>(null);
	const main = useRef<HTMLDivElement>(null);
	const opener = useRef<HTMLElement | null>(null);
	const width = useWidth(frame);
	const phone = usePhone();
	const order = useShownOrder(main);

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

	const selectedTask = selected ? items.find((item) => item.id === selected) : undefined;
	const layout = panelLayout(width, tab === "tasks" && !trash && view === "board");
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
		const was = selected;
		setSelected(null);
		requestAnimationFrame(() => {
			// Back to the task's row or card when it shows, else to what opened it.
			const row = was
				? main.current?.querySelector<HTMLElement>(
						`[data-task-id="${CSS.escape(was)}"] [data-task-open]`,
					)
				: null;
			if (row) row.focus();
			else if (opener.current?.isConnected) opener.current.focus();
		});
	}, [linkedNumber, onDismissLink, selected]);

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
	const filtered = items.filter(
		(item) =>
			(!query ||
				`#${item.number} ${item.title} ${item.description}`
					.toLowerCase()
					.includes(query.trim().toLowerCase())) &&
			(!moduleFilter || assignments.get(item.id)?.moduleId === moduleFilter) &&
			(!label || assignments.get(item.id)?.labelIds.includes(label)),
	);
	const boardColumns = columns(filtered.filter((item) => item.onBoard));
	const listed = filtered.filter(
		(item) => boardFilter === "all" || item.onBoard === (boardFilter === "on"),
	);
	const display = useMemo<TaskDisplay>(
		() => ({
			properties: DEFAULT_PROPERTIES,
			showEmpty: false,
			hideModule: false,
			digits: String(items.reduce((most, item) => Math.max(most, item.number), 0)).length,
			size: width < 360 ? "tiny" : width < 560 ? "narrow" : "regular",
		}),
		[items, width],
	);
	const moduleDisplay = useMemo(() => ({ ...display, hideModule: true }), [display]);

	function choose(next: Tab) {
		setTab(next);
		setComposing(null);
		setTrash(false);
	}
	const switchView = (next: TaskView) => {
		setView(next);
		rememberTaskView(projectId, next);
		setComposing(null);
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
	else if (tab === "modules")
		content = (
			<ModulesView
				projectId={projectId}
				tasks={items}
				renderModule={(module) => (
					<TaskDisplayContext.Provider value={moduleDisplay}>
						<TaskGroups
							key={module.id}
							projectId={projectId}
							tasks={items.filter((item) => assignments.get(item.id)?.moduleId === module.id)}
							// From a Module: in it, off the board.
							onBoard={false}
							moduleId={module.id}
							composing={composing !== null}
							onCompose={(shown) => setComposing(shown ? "todo" : null)}
						/>
					</TaskDisplayContext.Provider>
				)}
			/>
		);
	else if (trash)
		content = (
			<section className="p-3">
				<h3 className="mb-2 text-sm font-semibold">{t("task.deleted")}</h3>
				{deleted.error && <p role="alert">{deleted.error.message}</p>}
				{deleted.data?.items.length === 0 && (
					<p className="text-muted-foreground text-sm">{t("column.empty")}</p>
				)}
				{deleted.data?.items.map((task) => (
					<div key={task.id} className="flex items-center gap-2 border-b py-1 text-sm">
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
			</section>
		);
	else if (view === "board")
		content = (
			<TaskBoard
				projectId={projectId}
				columns={boardColumns}
				covered={selectedTask ? overlay : 0}
				composing={composing}
				onCompose={setComposing}
			/>
		);
	else
		content = (
			<TaskGroups
				projectId={projectId}
				tasks={listed}
				// From the List: on the board only while it shows the board's tasks.
				onBoard={boardFilter === "on"}
				composing={composing !== null}
				onCompose={(shown) => setComposing(shown ? "todo" : null)}
			/>
		);

	const panelOpen = Boolean(selectedTask);
	const covered = panelOpen && layout.mode === "full";
	return (
		<TaskOrganizationProvider projectId={projectId}>
			<TaskSessionProvider projectId={projectId}>
				<TaskActionsContext.Provider value={context}>
					<TaskDisplayContext.Provider value={display}>
						<div
							ref={frame}
							data-task-window
							onDragEndCapture={() => setDropTarget(null)}
							onKeyDown={(event) => {
								// Esc from the tasks (not from a field) closes the panel too.
								if (
									event.key === "Escape" &&
									panelOpen &&
									!event.defaultPrevented &&
									!isTextField(event.target) &&
									main.current?.contains(event.target as Node)
								)
									close();
							}}
							className="bg-background relative flex h-full min-h-0 flex-col"
						>
							<div
								inert={covered}
								className="flex min-h-11 shrink-0 flex-wrap items-center gap-x-2 gap-y-1.5 border-b px-2 py-1.5"
							>
								<nav aria-label={t("task.navigation")} className="flex shrink-0 items-center gap-1">
									{(["tasks", "modules"] as const).map((id) => (
										<button
											type="button"
											key={id}
											aria-current={tab === id ? "page" : undefined}
											onClick={() => choose(id)}
											className={cn(
												"focus-visible:ring-ring h-8 shrink-0 rounded-md px-2.5 text-sm font-medium outline-none focus-visible:ring-2",
												tab === id
													? "text-heading bg-accent"
													: "text-muted-foreground hover:text-heading",
											)}
										>
											{t(`tab.${id}`)}
										</button>
									))}
								</nav>
								{tab === "tasks" && (
									<>
										<div
											role="radiogroup"
											aria-label={t("window.views")}
											className="flex shrink-0 rounded-md border p-0.5"
										>
											{(
												[
													["board", Columns3],
													["list", List],
												] as const
											).map(([v, Icon]) => (
												<button
													type="button"
													key={v}
													role="radio"
													aria-checked={view === v}
													onClick={() => switchView(v)}
													className={cn(
														"focus-visible:ring-ring flex h-7 items-center gap-1 rounded px-2 text-xs outline-none focus-visible:ring-2",
														view === v ? "bg-accent text-heading" : "text-muted-foreground",
													)}
												>
													<Icon className="size-3.5" />
													{t(`window.${v}`)}
												</button>
											))}
										</div>
										<label className="text-muted-foreground flex h-8 min-w-24 flex-1 items-center gap-1.5 rounded-md border px-2">
											<Search className="size-3.5 shrink-0" />
											<input
												type="search"
												value={query}
												aria-label={t("task.search")}
												placeholder={t("task.search")}
												onChange={(e) => setQuery(e.target.value)}
												className="text-foreground placeholder:text-muted-foreground min-w-0 flex-1 bg-transparent text-xs outline-none"
											/>
										</label>
										{view === "list" && (
											<BoardFilterMenu value={boardFilter} onChange={setBoardFilter} />
										)}
										{(org.data?.modules.length ?? 0) > 0 && (
											<select
												aria-label={t("task.moduleFilter")}
												className="bg-background h-8 max-w-36 rounded border px-1 text-xs"
												value={moduleFilter}
												onChange={(e) => setModuleId(e.target.value)}
											>
												<option value="">{t("task.allModules")}</option>
												{org.data?.modules.map((module) => (
													<option key={module.id} value={module.id}>
														{module.name}
													</option>
												))}
											</select>
										)}
										<TaskLabelFilter projectId={projectId} value={label} onChange={setLabel} />
										<TaskPlanning projectId={projectId} />
										<TaskIssueImport projectId={projectId} />
										<button
											type="button"
											aria-pressed={trash}
											aria-label={t("task.deleted")}
											title={t("task.deleted")}
											className={cn(
												"text-muted-foreground hover:text-foreground focus-visible:ring-ring grid size-8 place-items-center rounded-md outline-none focus-visible:ring-2",
												trash && "bg-accent text-foreground",
											)}
											onClick={() => setTrash(!trash)}
										>
											<Trash2 className="size-4" />
										</button>
										{!trash && (
											<Button size="sm" onClick={() => setComposing("todo")}>
												<Plus />
												<span>{t("window.newTask")}</span>
											</Button>
										)}
									</>
								)}
							</div>
							{/* Over the tasks, the panel starts under the toolbar; covering them, at the top. */}
							<div className={cn("flex min-h-0 flex-1", layout.mode === "over" && "relative")}>
								<div ref={main} inert={covered} className="min-h-0 min-w-0 flex-1 overflow-auto">
									{content}
								</div>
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
						</div>
					</TaskDisplayContext.Provider>
				</TaskActionsContext.Provider>
			</TaskSessionProvider>
		</TaskOrganizationProvider>
	);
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

function BoardFilterMenu({
	value,
	onChange,
}: {
	value: BoardFilter;
	onChange: (value: BoardFilter) => void;
}) {
	const { t } = useTranslation("tasks");
	const choices = [
		["all", SquareKanban],
		["on", SquareKanban],
		["off", SquareDashedKanban],
	] as const;
	return (
		<DropdownMenu>
			<DropdownMenuTrigger
				aria-label={t("chip.label", { property: t("board.filter"), value: t(`board.${value}`) })}
				className="text-muted-foreground hover:text-foreground hover:bg-accent data-[state=open]:bg-accent focus-visible:ring-ring flex h-7 items-center gap-1.5 rounded-md px-2 text-xs outline-none focus-visible:ring-2 [&_svg]:size-3.5"
			>
				{value === "off" ? <SquareDashedKanban /> : <SquareKanban />}
				{t(`board.${value}`)}
				<ChevronDown className="opacity-60" />
			</DropdownMenuTrigger>
			<DropdownMenuContent align="start">
				<DropdownMenuRadioGroup
					value={value}
					onValueChange={(next) => onChange(next as BoardFilter)}
				>
					{choices.map(([choice, Icon]) => (
						<DropdownMenuRadioItem key={choice} value={choice}>
							<Icon />
							{t(`board.${choice}`)}
						</DropdownMenuRadioItem>
					))}
				</DropdownMenuRadioGroup>
			</DropdownMenuContent>
		</DropdownMenu>
	);
}
