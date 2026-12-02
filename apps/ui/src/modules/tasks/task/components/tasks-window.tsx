import { cn } from "cn";
import { Archive, Columns3, List, Plus, Search, Trash2 } from "lucide-react";
import { type ReactNode, useCallback, useRef, useMemo, useState } from "react";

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
import { TaskActionsContext, useDrop } from "@/modules/tasks/task/components/task-actions";
import { TaskBoard } from "@/modules/tasks/task/components/task-board";
import { TaskComposer } from "@/modules/tasks/task/components/task-composer";
import { TaskDetails } from "@/modules/tasks/task/components/task-details";
import { TaskList } from "@/modules/tasks/task/components/task-list";
import { columns, STATUSES } from "@/modules/tasks/task/model";
import type { Task, TaskStatus } from "@/shared/api/generated/ahab.schemas";
import { useTranslation } from "@/shared/i18n";
import { rememberTaskView, type TaskView, taskView } from "@/shared/preferences/store";
import { Button } from "@/shared/ui/button";

const EMPTY_TASKS: Task[] = [];
const renderList = (list: Task[]) => <TaskList items={list} showBoard />;

export function TasksWindow({
	projectId,
	linkedNumber,
	onDismissLink,
}: {
	projectId: string;
	linkedNumber?: string;
	onDismissLink?: () => void;
}) {
	const { t } = useTranslation("tasks");
	useTaskUpdates(projectId);
	useOrganizationUpdates(projectId);
	const tasks = useTasks(projectId);
	const actions = useTaskActions(projectId);
	const org = useTaskOrganization(projectId);
	const [tab, setTab] = useState<"active" | "backlog" | "modules">("active");
	const [view, setView] = useState<TaskView>(() => taskView(projectId));
	const [selected, setSelected] = useState<string | null>(null);
	const opener = useRef<HTMLElement | null>(null);
	const open = useCallback(
		(id: string) => {
			if (linkedNumber) onDismissLink?.();
			const active = document.activeElement;
			if (active instanceof HTMLElement && !active.closest('[role="dialog"]'))
				opener.current = active;
			setSelected(id);
		},
		[linkedNumber, onDismissLink],
	);
	const close = () => {
		if (linkedNumber) {
			if (!selectedTask?.onBoard) setTab("backlog");
			onDismissLink?.();
		}
		setSelected(null);
		requestAnimationFrame(() => {
			if (opener.current?.isConnected) opener.current.focus();
		});
	};
	const [composing, setComposing] = useState<TaskStatus | null>(null);
	const [query, setQuery] = useState("");
	const [offOnly, setOffOnly] = useState(false);
	const [moduleFilter, setModuleId] = useState("");
	const [label, setLabel] = useState<string | null>(null);
	const [trash, setTrash] = useState(false);
	const deleted = useDeletedTasks(projectId, { query: { enabled: trash } });
	const items = tasks.data?.items ?? EMPTY_TASKS;
	const [dropTarget, setDropTarget] = useState<string | null>(null);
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
		() => ({ ...actions, items, childrenByParent, open, dropTarget, setDropTarget }),
		[actions, items, childrenByParent, dropTarget, open],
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
	const board = filtered.filter((item) => item.onBoard);
	const grouped = columns(board);
	const selectedTask = linkedNumber
		? items.find((item) => String(item.number) === linkedNumber)
		: items.find((item) => item.id === selected);
	function choose(next: typeof tab) {
		setTab(next);
		setComposing(null);
		setTrash(false);
	}
	const switchView = (next: TaskView) => {
		setView(next);
		rememberTaskView(projectId, next);
		setComposing(null);
	};

	const create = (moduleId?: string) => (
		<TaskComposer
			key={moduleId}
			projectId={projectId}
			status="todo"
			onBoard={tab === "active"}
			moduleId={moduleId}
			onClose={() => setComposing(null)}
		/>
	);
	return (
		<TaskOrganizationProvider projectId={projectId}>
			<TaskSessionProvider projectId={projectId}>
				<TaskActionsContext.Provider value={context}>
					<div
						data-task-window
						onDragEndCapture={() => setDropTarget(null)}
						className="bg-background flex h-full min-h-0 flex-col"
					>
						<nav
							aria-label={t("task.navigation")}
							className="flex shrink-0 items-center gap-1 overflow-x-auto border-b px-2"
						>
							{(["active", "backlog", "modules"] as const).map((id) => (
								<button
									type="button"
									key={id}
									aria-current={tab === id ? "page" : undefined}
									onClick={() => choose(id)}
									className={cn(
										"h-10 shrink-0 border-b-2 px-2.5 text-sm font-medium",
										tab === id
											? "text-heading border-primary"
											: "text-muted-foreground hover:text-heading border-transparent",
									)}
								>
									{t(`tab.${id}`)}
								</button>
							))}
						</nav>
						{tab !== "modules" && (
							<div className="flex shrink-0 flex-wrap items-center gap-2 border-b px-3 py-2">
								{tab === "active" && (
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
													"flex h-7 items-center gap-1 rounded px-2 text-xs",
													view === v ? "bg-accent text-heading" : "text-muted-foreground",
												)}
											>
												<Icon className="size-3.5" />
												{t(`window.${v}`)}
											</button>
										))}
									</div>
								)}
								<label className="text-muted-foreground flex h-8 min-w-24 flex-1 items-center gap-1.5 rounded-md border px-2">
									<Search className="size-3.5 shrink-0" />
									<input
										type="search"
										value={query}
										aria-label={t("task.search")}
										placeholder={t("task.search")}
										onChange={(e) => setQuery(e.target.value)}
										className="text-foreground min-w-0 flex-1 bg-transparent text-xs"
									/>
								</label>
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
								{tab === "active" && <TaskPlanning projectId={projectId} />}
								{tab === "backlog" && (
									<>
										<TaskIssueImport projectId={projectId} />
										<button
											type="button"
											aria-pressed={offOnly}
											title={t("task.offOnly")}
											aria-label={t("task.offOnly")}
											className={cn(
												"grid size-8 place-items-center rounded",
												offOnly && "bg-accent",
											)}
											onClick={() => setOffOnly(!offOnly)}
										>
											<Archive className="size-4" />
										</button>
										<button
											type="button"
											aria-pressed={trash}
											aria-label={t("task.deleted")}
											title={t("task.deleted")}
											className={cn("grid size-8 place-items-center rounded", trash && "bg-accent")}
											onClick={() => setTrash(!trash)}
										>
											<Trash2 className="size-4" />
										</button>
									</>
								)}
								{!trash && (
									<Button size="sm" onClick={() => setComposing("todo")}>
										<Plus />
										<span>{t("window.newTask")}</span>
									</Button>
								)}
							</div>
						)}
						<div className="min-h-0 flex-1 overflow-auto">
							{tasks.isError ? (
								<div role="alert" className="p-4">
									<p>{t("window.loadFailed", { message: tasks.error.message })}</p>
									<Button size="sm" variant="outline" onClick={() => void tasks.refetch()}>
										{t("window.retry")}
									</Button>
								</div>
							) : !tasks.data ? (
								<p role="status" className="text-muted-foreground p-4 text-sm">
									{t("window.loading")}
								</p>
							) : tab === "modules" ? (
								<ModulesView
									projectId={projectId}
									tasks={items}
									renderTasks={renderList}
									renderCreate={(moduleId) =>
										composing ? (
											<div className="p-2">{create(moduleId)}</div>
										) : (
											<Button
												size="sm"
												variant="outline"
												className="m-2 self-start"
												onClick={() => setComposing("todo")}
											>
												<Plus />
												{t("window.newTask")}
											</Button>
										)
									}
								/>
							) : trash ? (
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
							) : tab === "active" && view === "board" ? (
								<TaskBoard
									projectId={projectId}
									columns={grouped}
									composing={composing}
									onCompose={setComposing}
								/>
							) : (
								<>
									{tab === "backlog" && composing && (
										<div className="max-w-2xl p-2">{create()}</div>
									)}
									{tab === "backlog"
										? renderList(filtered.filter((item) => !offOnly || !item.onBoard))
										: STATUSES.map((status) => (
												<StatusGroup key={status} status={status} items={grouped[status]}>
													{status === "todo" &&
														(composing ? (
															<div className="max-w-2xl p-2">{create()}</div>
														) : (
															<Button
																variant="ghost"
																size="sm"
																className="my-1 ml-2"
																onClick={() => setComposing("todo")}
															>
																<Plus />
																{t("column.add")}
															</Button>
														))}
												</StatusGroup>
											))}
								</>
							)}
						</div>
						{linkedNumber && tasks.isSuccess && !selectedTask ? (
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
						{selectedTask && (
							<TaskDetails key={selectedTask.id} task={selectedTask} close={close} />
						)}
					</div>
				</TaskActionsContext.Provider>
			</TaskSessionProvider>
		</TaskOrganizationProvider>
	);
}

function StatusGroup({
	status,
	items,
	children,
}: {
	status: TaskStatus;
	items: Task[];
	children: ReactNode;
}) {
	const { t } = useTranslation("tasks");
	const drop = useDrop(status);
	return (
		<section
			{...drop}
			className="data-[drop-active]:bg-accent/50"
			aria-label={t(`status.${status}`)}
		>
			<h3 className="bg-muted/40 border-b px-4 py-1.5 text-xs font-semibold">
				{t(`status.${status}`)} <span className="text-muted-foreground">{items.length}</span>
			</h3>
			<TaskList items={items} />
			{children}
		</section>
	);
}
