import { cn } from "cn";
import {
	ArrowDown,
	ArrowUp,
	CircleCheck,
	ChevronRight,
	Ellipsis,
	Inbox,
	IterationCw,
	Pencil,
	Plus,
	RotateCcw,
	Trash2,
} from "lucide-react";
import {
	type ReactNode,
	useCallback,
	useEffect,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
} from "react";

import { CompleteCycleDialog, useEditCycles } from "@/modules/tasks/cycle";
import { AgentsTogether } from "@/modules/tasks/session";
import { useRefreshTasks, useTaskActions } from "@/modules/tasks/task/api";
import { StatusIcon } from "@/modules/tasks/task/components/status-icon";
import { useActions, useSectionDrop } from "@/modules/tasks/task/components/task-actions";
import { TaskComposer } from "@/modules/tasks/task/components/task-composer";
import { TaskList } from "@/modules/tasks/task/components/task-list";
import {
	sectionKey,
	splitDone,
	statusCounts,
	topsOf,
	unfinishedTrees,
	type TaskSection,
} from "@/modules/tasks/task/model";
import type { Task, TaskCycle } from "@/shared/api/generated/ahab.schemas";
import { formatNumber, useTranslation } from "@/shared/i18n";
import { Button } from "@/shared/ui/button";
import { ConfirmDialog } from "@/shared/ui/confirm-dialog";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuSeparator,
	DropdownMenuTrigger,
} from "@/shared/ui/dropdown-menu";
import { NameDialog } from "@/shared/ui/name-dialog";
import { toast } from "@/shared/ui/toast";

/** How long a completion's Undo stays, as a task's does. */
const UNDO_FOR = 6000;

/**
 * The List: a collapsible section per open cycle, in order, then the
 * Backlog, then (when shown) the completed cycles, read-only. Each open
 * section ends with "Create task"; tasks drag between sections.
 */
export function TaskSections({
	projectId,
	sections,
	collapsed,
	onToggle,
	composing,
	onCompose,
	narrow,
	doneInline = false,
}: {
	projectId: string;
	sections: readonly TaskSection[];
	/** Done tasks show in their place (the filters ask for them), not apart. */
	doneInline?: boolean;
	/** A phone's width: Complete cycle moves into ⋯, and the name folds the section. */
	narrow: boolean;
	/** The keys of the sections folded shut. */
	collapsed: ReadonlySet<string>;
	onToggle: (key: string) => void;
	/** The key of the section whose quick add is open, if any. */
	composing: string | null;
	onCompose: (key: string | null) => void;
}) {
	const { cycles, items } = useActions();
	const { t } = useTranslation("tasks");
	const refreshTasks = useRefreshTasks(projectId);
	const edit = useEditCycles(projectId, refreshTasks);
	const tasks = useTaskActions(projectId);
	const latest = useRef(items);
	useLayoutEffect(() => {
		latest.current = items;
	});
	// Completions asked for, until the cycle reads completed: then their toast.
	const asked = useRef(new Map<string, { destinationId: string | null; moved: Task[] }>());
	const completing = useCallback(
		(cycle: TaskCycle, destinationId: string | null, moved: Task[]) =>
			asked.current.set(cycle.id, { destinationId, moved }),
		[],
	);
	useEffect(() => {
		for (const [id, { destinationId, moved }] of asked.current) {
			const cycle = cycles.find((item) => item.id === id);
			if (cycle?.state !== "completed") continue;
			asked.current.delete(id);
			const destination =
				cycles.find((item) => item.id === destinationId)?.name ?? t("cycle.backlog");
			// One toast at a time: it replaces any before it.
			toast(t("cycle.completedToast", { name: cycle.name, count: moved.length, destination }), {
				duration: UNDO_FOR,
				native: false,
				action: {
					label: t("undo.action"),
					// Reopened, and its tasks back in it, each on its latest revision:
					// each tree's top task, its sub-tasks following it.
					run: () =>
						void edit
							.mutateAsync({ kind: "reopen", id })
							.then(() =>
								topsOf(moved).reduce<Promise<unknown>>(
									(previous, task) =>
										previous.then(() => {
											const current = latest.current.find((item) => item.id === task.id) ?? task;
											return tasks.update(current, { cycleId: id });
										}),
									Promise.resolve(),
								),
							)
							.then(() => refreshTasks())
							// Refused (said in its own toast): nothing more to do.
							.catch(() => undefined),
				},
			});
		}
	}, [cycles, edit, tasks, refreshTasks, t]);
	const [creating, setCreating] = useState(false);
	// Closing a quick add (Esc, or Shift+Enter) hands focus back to its button.
	const refocus = useRef<string | null>(null);
	const open = cycles.filter((cycle) => cycle.state !== "completed");
	const root = useRef<HTMLDivElement>(null);
	// Focus asked for after a change: it lands once the section it names shows
	// (and, when `gone` is given, once that section has gone or completed).
	const [focusing, setFocusing] = useState<{ target: string; gone?: string } | null>(null);
	useEffect(() => {
		if (!focusing) return;
		const until = performance.now() + (focusing.gone ? 10000 : 1000);
		const left = () => {
			if (!focusing.gone) return true;
			const section = root.current?.querySelector(`[data-section="${CSS.escape(focusing.gone)}"]`);
			return !section || section.hasAttribute("data-completed");
		};
		let frame = requestAnimationFrame(function step() {
			const target = left() ? root.current?.querySelector<HTMLElement>(focusing.target) : null;
			if (target) {
				target.focus();
				setFocusing(null);
				// A closing dialog hands the focus back to its opener just after: take it again.
				setTimeout(() => {
					if (document.activeElement !== target && target.isConnected) target.focus();
				}, 80);
			} else if (performance.now() < until) frame = requestAnimationFrame(step);
			else setFocusing(null);
		});
		return () => cancelAnimationFrame(frame);
	}, [focusing]);
	const focusSection = useCallback(
		(key: string, part: "name" | "toggle", gone?: string) =>
			setFocusing({ target: `[data-section="${CSS.escape(key)}"] [data-section-${part}]`, gone }),
		[],
	);
	return (
		<div ref={root} className="contents">
			{sections.map((section, index) => (
				<Section
					key={section.key}
					projectId={projectId}
					section={section}
					narrow={narrow}
					// Where the focus goes when this one is completed: the section after, or before.
					after={(sections[index + 1] ?? sections[index - 1])?.key ?? null}
					onFocusSection={focusSection}
					onCompleting={completing}
					open={open}
					folded={collapsed.has(section.key)}
					onToggle={() => onToggle(section.key)}
					onCreateCycle={() => setCreating(true)}
					doneInline={doneInline}
					composer={
						section.cycle?.state === "completed" ? null : composing === section.key ? (
							<TaskComposer
								row
								projectId={projectId}
								status="todo"
								cycleId={section.cycle?.id ?? null}
								place={section.cycle?.name ?? t("cycle.backlog")}
								onClose={() => {
									refocus.current = section.key;
									onCompose(null);
								}}
							/>
						) : (
							<button
								ref={(node) => {
									if (node && refocus.current === section.key) {
										refocus.current = null;
										node.focus();
									}
								}}
								type="button"
								onClick={() => onCompose(section.key)}
								className="text-muted-foreground hover:text-foreground hover:bg-accent/40 focus-visible:ring-ring flex h-10 w-full items-center gap-2 border-b pl-9 text-left text-sm outline-none focus-visible:ring-2 focus-visible:ring-inset"
							>
								<Plus aria-hidden className="size-4" />
								{t("cycle.createTask")}
							</button>
						)
					}
				/>
			))}
			<NameDialog
				open={creating}
				onOpenChange={setCreating}
				title={t("cycle.create")}
				label={t("cycle.name")}
				action={t("cycle.create")}
				pending={edit.isPending}
				onSubmit={(name) =>
					edit.mutate(
						{ kind: "create", name },
						{
							onSuccess: (cycle) => {
								setCreating(false);
								if (cycle) focusSection(sectionKey(cycle.id), "name");
							},
						},
					)
				}
			/>
		</div>
	);
}

/** No tasks, the same each time. */
const EMPTY: Task[] = [];

function Section({
	projectId,
	section,
	narrow,
	after,
	onFocusSection,
	onCompleting,
	open,
	folded,
	onToggle,
	onCreateCycle,
	composer,
	doneInline,
}: {
	projectId: string;
	section: TaskSection;
	doneInline: boolean;
	narrow: boolean;
	after: string | null;
	onFocusSection: (key: string, part: "name" | "toggle", gone?: string) => void;
	/** Completing `cycle` was asked: the toast that says so, with Undo, once it is done. */
	onCompleting: (cycle: TaskCycle, destinationId: string | null, moved: Task[]) => void;
	/** The open cycles, in order. */
	open: readonly TaskCycle[];
	folded: boolean;
	onToggle: () => void;
	onCreateCycle: () => void;
	composer: ReactNode;
}) {
	const { t } = useTranslation("tasks");
	const { items } = useActions();
	const { cycle, tasks } = section;
	const completed = cycle?.state === "completed";
	// Finished tasks wait at the end, folded, unless the filters ask for them;
	// a completed cycle is the record of what got done, so it shows them.
	// Kept while the tasks stay the same: the rows given them need not redraw.
	const { open: opened, done } = useMemo(
		() => (doneInline || completed ? { open: tasks, done: EMPTY } : splitDone(tasks, items)),
		[doneInline, completed, tasks, items],
	);
	const drop = useSectionDrop(cycle?.id ?? null);
	const name = cycle?.name ?? t("cycle.backlog");
	const heading = `task-section-${section.key.replace(/[^\w-]/g, "-")}`;
	return (
		<section
			{...(completed ? {} : drop)}
			data-section={section.key}
			data-completed={completed || undefined}
			aria-labelledby={heading}
			// Apart from the one above: each cycle a block of its own.
			className="data-[drop-active]:bg-accent/50 [section+&]:mt-4"
		>
			<SectionHeader
				projectId={projectId}
				section={section}
				narrow={narrow}
				after={after}
				onFocusSection={onFocusSection}
				onCompleting={onCompleting}
				open={open}
				name={name}
				heading={heading}
				folded={folded}
				onToggle={onToggle}
				onCreateCycle={onCreateCycle}
			/>
			{folded ? null : (
				<>
					<TaskList items={opened} cycleId={cycle?.id ?? null} drag={!completed} />
					{done.length ? (
						<DoneTasks tasks={done} cycleId={cycle?.id ?? null} drag={!completed} />
					) : null}
					{!tasks.length && completed ? (
						<p className="text-muted-foreground border-b py-2.5 pl-9 text-sm">{t("cycle.empty")}</p>
					) : null}
					{composer}
				</>
			)}
		</section>
	);
}

/** A section's finished tasks: one row that says how many, opening to show them. */
function DoneTasks({
	tasks,
	cycleId,
	drag,
}: {
	tasks: Task[];
	cycleId: string | null;
	drag: boolean;
}) {
	const { t } = useTranslation("tasks");
	const [shown, setShown] = useState(false);
	const label = t(shown ? "list.hideDone" : "list.showDone", { count: tasks.length });
	return (
		<>
			<button
				type="button"
				aria-expanded={shown}
				aria-label={label}
				title={label}
				onClick={() => setShown((now) => !now)}
				className="text-muted-foreground hover:bg-accent/40 hover:text-foreground focus-visible:ring-ring flex w-full items-center gap-1.5 border-b py-1.5 pr-2 pl-3 text-left text-xs outline-none focus-visible:ring-2 focus-visible:ring-inset pointer-coarse:py-2.5"
			>
				<ChevronRight
					aria-hidden
					className={cn("size-3.5 transition-transform", shown && "rotate-90")}
				/>
				<span>{t("list.done")}</span>
				<span className="tabular-nums">{formatNumber(tasks.length)}</span>
			</button>
			{shown ? <TaskList items={tasks} cycleId={cycleId} drag={drag} /> : null}
		</>
	);
}

/**
 * A section's sticky header: its name (renamed in place), the task count,
 * the tasks by state, then Complete cycle or Reopen (Create cycle on the
 * Backlog) and ⋯. On a phone the counts wrap under the name.
 */
function SectionHeader({
	projectId,
	section,
	narrow,
	after,
	onFocusSection,
	onCompleting,
	open,
	name,
	heading,
	folded,
	onToggle,
	onCreateCycle,
}: {
	projectId: string;
	section: TaskSection;
	narrow: boolean;
	after: string | null;
	onFocusSection: (key: string, part: "name" | "toggle", gone?: string) => void;
	/** Completing `cycle` was asked: the toast that says so, with Undo, once it is done. */
	onCompleting: (cycle: TaskCycle, destinationId: string | null, moved: Task[]) => void;
	open: readonly TaskCycle[];
	name: string;
	heading: string;
	folded: boolean;
	onToggle: () => void;
	onCreateCycle: () => void;
}) {
	const { t } = useTranslation("tasks");
	const { cycles, items } = useActions();
	const edit = useEditCycles(projectId, useRefreshTasks(projectId));
	const { cycle, tasks } = section;
	const completed = cycle?.state === "completed";
	const [renaming, setRenaming] = useState(false);
	const [completing, setCompleting] = useState(false);
	const [removing, setRemoving] = useState(false);
	const nameButton = useRef<HTMLButtonElement>(null);
	const nameField = useRef<HTMLInputElement>(null);
	// Rename from ⋯: the menu must not take the focus back as it closes.
	const renameAsked = useRef(false);
	// Complete was pressed: the focus goes on to the next section, not back here.
	const finishing = useRef(false);
	const counts = statusCounts(tasks);
	const taskIds = useMemo(() => tasks.map((task) => task.id), [tasks]);
	const index = cycle ? open.findIndex((other) => other.id === cycle.id) : -1;
	const rename = (value: string) => {
		setRenaming(false);
		const next = value.trim();
		if (cycle && next && next !== cycle.name)
			edit.mutate({ kind: "edit", id: cycle.id, data: { name: next } });
		requestAnimationFrame(() => nameButton.current?.focus());
	};
	// Up: before the open cycle above. Down: before the cycle after the one below, or last.
	const moveUp = () => {
		const above = open[index - 1];
		if (cycle && above) edit.mutate({ kind: "edit", id: cycle.id, data: { beforeId: above.id } });
	};
	const moveDown = () => {
		const below = open[index + 1];
		if (!cycle || !below) return;
		const beyond = cycles[cycles.findIndex((other) => other.id === below.id) + 1];
		edit.mutate({
			kind: "edit",
			id: cycle.id,
			data: beyond ? { beforeId: beyond.id } : { atEnd: true },
		});
	};
	// All its tasks, not only those the filters show.
	const all = cycle ? items.filter((task) => task.cycleId === cycle.id && !task.deletedAt) : [];
	// What completing it moves on: whole trees with anything unfinished.
	const unfinished = unfinishedTrees(all).length;
	return (
		<header className="bg-muted sticky top-0 z-10 flex min-h-10 flex-wrap items-center gap-x-3 gap-y-0.5 border-t border-b py-1 pr-1 pl-3 @[560px]:flex-nowrap">
			<div className="flex min-w-0 flex-1 items-center gap-2 @[560px]:flex-none">
				<button
					type="button"
					aria-expanded={!folded}
					aria-label={t(folded ? "cycle.expand" : "cycle.collapse", { name })}
					data-section-toggle
					onClick={onToggle}
					className="text-muted-foreground hover:text-foreground focus-visible:ring-ring -ml-1 grid size-6 shrink-0 place-items-center rounded outline-none focus-visible:ring-2 pointer-coarse:size-8"
				>
					<ChevronRight
						aria-hidden
						className={cn("size-3.5 transition-transform", !folded && "rotate-90")}
					/>
				</button>
				{/* What it is at a glance: a cycle, done, or the Backlog. */}
				{cycle ? (
					completed ? (
						<CircleCheck aria-hidden className="text-muted-foreground size-4 shrink-0" />
					) : (
						<IterationCw aria-hidden className="text-primary size-4 shrink-0" />
					)
				) : (
					<Inbox aria-hidden className="text-muted-foreground size-4 shrink-0" />
				)}
				{renaming && cycle ? (
					<input
						ref={nameField}
						autoFocus
						defaultValue={cycle.name}
						aria-label={t("cycle.name")}
						maxLength={100}
						onFocus={(event) => event.currentTarget.select()}
						onBlur={(event) => rename(event.currentTarget.value)}
						onKeyDown={(event) => {
							if (event.key === "Enter") {
								event.preventDefault();
								rename(event.currentTarget.value);
							} else if (event.key === "Escape") {
								event.preventDefault();
								event.stopPropagation();
								setRenaming(false);
								requestAnimationFrame(() => nameButton.current?.focus());
							}
						}}
						className="text-heading border-input focus-visible:ring-ring/40 h-7 min-w-0 flex-1 rounded-md border bg-transparent px-1.5 text-sm font-semibold outline-none focus-visible:ring-2 @[560px]:w-56 @[560px]:flex-none"
					/>
				) : (
					<h3 id={heading} className="min-w-0 text-sm font-semibold">
						{narrow ? (
							// On a phone the name folds and unfolds; Rename is in ⋯.
							<button
								ref={nameButton}
								type="button"
								data-section-name
								aria-expanded={!folded}
								onClick={onToggle}
								className="text-heading focus-visible:ring-ring block max-w-full truncate rounded text-left outline-none focus-visible:ring-2"
							>
								{name}
							</button>
						) : cycle && !completed ? (
							<button
								ref={nameButton}
								type="button"
								data-section-name
								title={t("cycle.renameHint", { name })}
								onClick={() => setRenaming(true)}
								className="text-heading focus-visible:ring-ring block max-w-full truncate rounded text-left outline-none focus-visible:ring-2"
							>
								{name}
							</button>
						) : (
							<span
								data-section-name
								tabIndex={-1}
								className="text-heading block truncate outline-none"
							>
								{name}
							</span>
						)}
					</h3>
				)}
				<span className="text-muted-foreground shrink-0 text-xs tabular-nums">
					{t("window.count", { count: tasks.length })}
				</span>
				{completed ? (
					<span className="text-muted-foreground shrink-0 rounded-full border px-2 text-xs">
						{t("cycle.completed")}
					</span>
				) : null}
				{/* Its agents, rolled up from every task in it: the most urgent state and how many. */}
				<AgentsTogether taskIds={taskIds} />
			</div>
			{/* Neutral counts by state; wrapped under the name on a phone; none when empty. */}
			{tasks.length ? (
				<span
					role="img"
					aria-label={t("cycle.counts", counts)}
					className="text-muted-foreground order-last flex basis-full items-center gap-2.5 pl-8 text-xs tabular-nums @[560px]:order-none @[560px]:basis-auto @[560px]:pl-0"
				>
					<span className="inline-flex items-center gap-1">
						<StatusIcon status="todo" className="size-3.5" />
						{formatNumber(counts.todo)}
					</span>
					<span className="inline-flex items-center gap-1">
						<StatusIcon status="inProgress" className="text-muted-foreground size-3.5" />
						{formatNumber(counts.active)}
					</span>
					<span className="inline-flex items-center gap-1">
						<StatusIcon status="done" className="text-muted-foreground size-3.5" />
						{formatNumber(counts.done)}
					</span>
				</span>
			) : null}
			<div className="ml-auto flex shrink-0 items-center gap-1">
				{!cycle ? (
					<Button size="sm" variant="ghost" onClick={onCreateCycle}>
						<Plus aria-hidden />
						{t("cycle.create")}
					</Button>
				) : completed ? (
					<Button
						size="sm"
						variant="ghost"
						disabled={edit.isPending}
						onClick={() => edit.mutate({ kind: "reopen", id: cycle.id })}
					>
						<RotateCcw aria-hidden />
						{t("cycle.reopen")}
					</Button>
				) : narrow ? null : (
					<Button
						size="sm"
						variant="ghost"
						// Quiet until wanted: outlined on hover or focus.
						className="hover:border-border focus-visible:border-border border border-transparent"
						onClick={() => setCompleting(true)}
					>
						{t("cycle.complete")}
					</Button>
				)}
				{cycle ? (
					<DropdownMenu>
						<DropdownMenuTrigger
							aria-label={t("cycle.actions", { name })}
							title={t("cycle.actions", { name })}
							className="text-muted-foreground hover:text-foreground hover:bg-accent focus-visible:ring-ring data-[state=open]:bg-accent grid size-7 place-items-center rounded-md outline-none focus-visible:ring-2 pointer-coarse:size-8"
						>
							<Ellipsis aria-hidden className="size-4" />
						</DropdownMenuTrigger>
						<DropdownMenuContent
							align="end"
							// Rename puts the focus in its field, not back on ⋯.
							onCloseAutoFocus={(event) => {
								if (!renameAsked.current) return;
								renameAsked.current = false;
								event.preventDefault();
								requestAnimationFrame(() => nameField.current?.focus());
							}}
						>
							{completed ? null : (
								<>
									{narrow ? (
										<DropdownMenuItem onSelect={() => setCompleting(true)}>
											<CircleCheck />
											{t("cycle.complete")}
										</DropdownMenuItem>
									) : null}
									<DropdownMenuItem
										onSelect={() => {
											renameAsked.current = true;
											setRenaming(true);
										}}
									>
										<Pencil />
										{t("cycle.rename")}
									</DropdownMenuItem>
									<DropdownMenuItem disabled={index <= 0} onSelect={moveUp}>
										<ArrowUp />
										{t("cycle.moveUp")}
									</DropdownMenuItem>
									<DropdownMenuItem
										disabled={index < 0 || index >= open.length - 1}
										onSelect={moveDown}
									>
										<ArrowDown />
										{t("cycle.moveDown")}
									</DropdownMenuItem>
									<DropdownMenuSeparator />
								</>
							)}
							<DropdownMenuItem variant="destructive" onSelect={() => setRemoving(true)}>
								<Trash2 />
								{t("cycle.delete")}
							</DropdownMenuItem>
						</DropdownMenuContent>
					</DropdownMenu>
				) : null}
			</div>
			{cycle ? (
				<>
					<CompleteCycleDialog
						cycle={cycle}
						cycles={cycles}
						unfinished={unfinished}
						open={completing}
						onOpenChange={setCompleting}
						pending={edit.isPending}
						onComplete={(destinationId) => {
							// Asked now, not on success: by then this header has gone with its section.
							finishing.current = true;
							if (after) onFocusSection(after, "toggle", section.key);
							// What moves out with it: its unfinished tasks, filtered or not.
							const moved = unfinishedTrees(items.filter((item) => item.cycleId === cycle.id));
							edit.mutate(
								{ kind: "complete", id: cycle.id, destinationId },
								{
									onSuccess: () => setCompleting(false),
									onError: () => (finishing.current = false),
								},
							);
							onCompleting(cycle, destinationId, moved);
						}}
						// The focus goes to the next section, not back to Complete cycle.
						onCloseAutoFocus={(event) => {
							if (finishing.current && after) event.preventDefault();
							finishing.current = false;
						}}
					/>
					<ConfirmDialog
						open={removing}
						onOpenChange={setRemoving}
						title={t("cycle.deleteTitle", { name: cycle.name })}
						description={t("cycle.deleteDescription", { count: all.length })}
						action={t("cycle.delete")}
						destructive
						pending={edit.isPending}
						onConfirm={() =>
							edit.mutate({ kind: "delete", id: cycle.id }, { onSuccess: () => setRemoving(false) })
						}
					/>
				</>
			) : null}
		</header>
	);
}
