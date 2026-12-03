import { cn } from "cn";
import {
	ArrowLeft,
	ChevronDown,
	ChevronRight,
	ChevronUp,
	CircleCheck,
	CornerDownRight,
	CornerLeftUp,
	Ellipsis,
	Maximize2,
	Minimize2,
	Plus,
	Trash2,
	X,
} from "lucide-react";
import { type RefObject, useEffect, useId, useLayoutEffect, useRef, useState } from "react";

import { useEditCycles } from "@/modules/tasks/cycle";
import { TaskExternalLinks } from "@/modules/tasks/integration";
import { TaskAgents, TaskDock, TaskSessionActions } from "@/modules/tasks/session";
import { useRefreshTasks, useTaskHistory } from "@/modules/tasks/task/api";
import { CycleMoves, useActions } from "@/modules/tasks/task/components/task-actions";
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
	draftConflicts,
	editDraft,
	pruneDraft,
} from "@/modules/tasks/task/model";
import type { Task, TaskActivity, TaskCycle } from "@/shared/api/generated/ahab.schemas";
import { formatDate, formatList, formatNumber, useTranslation } from "@/shared/i18n";
import { Button } from "@/shared/ui/button";
import { CopyButton } from "@/shared/ui/copy-button";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuSeparator,
	DropdownMenuTrigger,
} from "@/shared/ui/dropdown-menu";
import { IconButton } from "@/shared/ui/icon-button";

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
	previous,
	next,
	close,
	wide = false,
	onWiden,
}: {
	task: Task;
	drafts: TaskDrafts;
	/** Beside the tasks, over them, or covering the window, and how wide. */
	layout: PanelLayout;
	/** The tasks before and after it, in the order they are shown. */
	previous?: string;
	next?: string;
	close: () => void;
	/** Widened (⤢) over the tasks; `onWiden` turns it on or off. */
	wide?: boolean;
	onWiden?: (wide: boolean) => void;
}) {
	const { t } = useTranslation("tasks");
	const { open, cycles } = useActions();
	const root = useRef<HTMLElement>(null);
	const full = layout.mode === "full";
	useEffect(() => {
		// Focus comes in when the panel opens, not each time it changes task.
		if (!root.current?.contains(document.activeElement))
			root.current?.focus({ preventScroll: true });
	}, []);
	useFocusRescue(root);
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
			style={full ? undefined : { width: layout.width }}
			className={cn(
				"bg-background @container flex min-h-0 min-w-0 flex-col outline-none",
				layout.mode === "full" && "absolute inset-0 z-20",
				layout.mode === "over" &&
					"absolute inset-y-0 right-0 z-20 max-w-full border-l shadow-[-8px_0_24px_-8px_rgb(0_0_0/0.35)]",
				layout.mode === "beside" && "shrink-0 border-l",
			)}
		>
			<header className="flex h-10 shrink-0 items-center gap-1 border-b px-2 pointer-coarse:h-12">
				{full ? (
					<IconButton label={t("panel.back")} onClick={close} className={COARSE}>
						<ArrowLeft />
					</IconButton>
				) : null}
				<h2 className="text-muted-foreground px-1 font-mono text-xs font-normal tracking-normal">
					#{task.number}
				</h2>
				<CopyButton
					text={new URL(`/p/${task.projectId}/t/${task.number}`, window.location.origin).href}
					label={t("task.linkLabel")}
					className={COARSE}
				/>
				<div className="ml-auto flex items-center gap-0.5">
					<IconButton
						label={t("panel.previous")}
						className={COARSE}
						disabled={!previous}
						onClick={() => previous && open(previous)}
					>
						<ChevronUp />
					</IconButton>
					<IconButton
						label={t("panel.next")}
						className={COARSE}
						disabled={!next}
						onClick={() => next && open(next)}
					>
						<ChevronDown />
					</IconButton>
					{full || !onWiden ? null : (
						<IconButton
							label={wide ? t("dock.narrow") : t("dock.widen")}
							aria-pressed={wide}
							className={COARSE}
							onClick={() => onWiden(!wide)}
						>
							{wide ? <Minimize2 /> : <Maximize2 />}
						</IconButton>
					)}
					<PanelMenu task={task} close={close} />
					{full ? null : (
						<IconButton label={t("panel.close")} onClick={close} className={COARSE}>
							<X />
						</IconButton>
					)}
				</div>
			</header>
			<TaskDock task={task} sheet={full} readOnly={completedCycle(cycles, task) !== undefined}>
				<TaskBody key={task.id} task={task} drafts={drafts} />
			</TaskDock>
		</aside>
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
			agentEdit && fields.some((field) => agentEdit.fields.includes(field)) && "bg-warning/15",
		);
	const [stored, setDraft] = useState<TaskDraft>(() => drafts.get(task.id) ?? {});
	// A field that now reads as its draft was saved: the draft is done.
	const draft = pruneDraft(stored, task);
	if (draft !== stored) setDraft(draft);
	const conflicts = draftConflicts(draft, task);
	const [addingLink, setAddingLink] = useState(false);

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
	const description = draft.description?.value ?? task.description;
	const titleField = useAutoGrow();
	const descriptionField = useAutoGrow();
	const id = useId();
	const ids = {
		title: `${id}-title`,
		subtaskEntry: `${id}-subtask-entry`,
		link: `${id}-link`,
		sessions: `${id}-sessions`,
	};

	return (
		<div className="grid grid-cols-1 gap-6 p-6 @max-[560px]:p-4">
			<div className="grid grid-cols-1 gap-3">
				{frozen ? <FrozenLine task={task} /> : null}
				{agentEdit ? (
					<div
						role="status"
						className="bg-warning/10 flex min-h-8 items-center gap-2 rounded-md px-2 text-xs"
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
						maxLength={200}
						required
						value={title}
						aria-invalid={!title.trim() || undefined}
						onChange={(event) => edit("title", event.target.value.replace(/\n/g, " "))}
						onKeyDown={(event) => {
							// Enter saves and stays: a title has one line.
							if (event.key === "Enter" && !event.nativeEvent.isComposing) {
								event.preventDefault();
								if (title.trim()) save("title");
							}
						}}
						onBlur={() => {
							// An empty title is never saved: it goes back to the saved one.
							if (!title.trim()) edit("title", task.title);
							else save("title");
						}}
						className={cn(
							"font-heading text-heading placeholder:text-muted-foreground focus-visible:ring-ring/40 -mx-1 block w-[calc(100%+0.5rem)] resize-none overflow-hidden rounded-md bg-transparent px-1 text-xl leading-7 font-bold tracking-[-0.011em] outline-none focus-visible:ring-2",
							lit("title"),
						)}
					/>
				)}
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
				{frozen ? (
					task.description ? (
						<p className="text-sm leading-6 break-words whitespace-pre-wrap">{task.description}</p>
					) : null
				) : (
					<textarea
						ref={descriptionField}
						id={`${id}-description`}
						rows={1}
						aria-label={t("task.description")}
						placeholder={t("panel.describe")}
						maxLength={100000}
						value={description}
						onChange={(event) => edit("description", event.target.value)}
						onBlur={() => save("description")}
						className={cn(
							"placeholder:text-muted-foreground focus-visible:ring-ring/40 -mx-1 block min-h-6 w-[calc(100%+0.5rem)] resize-none overflow-hidden rounded-md bg-transparent px-1 text-sm leading-6 outline-none focus-visible:ring-2",
							lit("description"),
						)}
					/>
				)}
			</div>
			<div data-focus-fallback={ids.subtaskEntry} className="contents">
				<TaskSubtasks task={task} frozen={frozen} entryId={ids.subtaskEntry} />
			</div>
			<div data-focus-fallback={ids.link} className="contents">
				<TaskExternalLinks
					projectId={task.projectId}
					taskId={task.id}
					adding={addingLink}
					onAddingChange={setAddingLink}
					readOnly={frozen}
				/>
			</div>
			<TaskAgents
				key={task.id}
				projectId={task.projectId}
				task={task}
				readOnly={frozen}
				headingId={ids.sessions}
			/>
			{frozen ? null : (
				<div className="-mx-2.5 flex flex-wrap items-center gap-1">
					{addingLink ? null : (
						<Button id={ids.link} size="sm" variant="ghost" onClick={() => setAddingLink(true)}>
							<Plus aria-hidden />
							<span aria-hidden>{t("panel.link")}</span>
							<span className="sr-only">{t("panel.addLink")}</span>
						</Button>
					)}
					<div className="contents" data-focus-fallback={ids.sessions}>
						<TaskSessionActions projectId={task.projectId} task={task} />
					</div>
				</div>
			)}
			<Activity task={task} />
		</div>
	);
}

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

function Activity({ task }: { task: Task }) {
	const { t } = useTranslation("tasks");
	const { pending, undo } = useActions();
	const [expanded, setExpanded] = useState(false);
	const history = useTaskHistory(task.id);
	const events = history.data ?? [];
	const latest = events[0];
	const undoable = latest && (latest.fields.length > 0 || latest.kind === "created");
	const blocked = pending || latest?.revision !== task.revision;
	const toggle = `task-activity-toggle-${task.id}`;
	return (
		<section className="grid grid-cols-1 gap-2 border-t pt-4">
			<button
				id={toggle}
				type="button"
				aria-expanded={expanded}
				aria-controls={`task-activity-${task.id}`}
				onClick={() => setExpanded(!expanded)}
				className="text-heading hover:text-foreground focus-visible:ring-ring flex min-h-6 items-center gap-1.5 justify-self-start rounded pr-1 text-sm font-semibold outline-none focus-visible:ring-2 pointer-coarse:min-h-8"
			>
				<ChevronRight
					aria-hidden
					className={cn(
						"text-muted-foreground size-4 transition-transform",
						expanded && "rotate-90",
					)}
				/>
				{t("task.history")}
				{history.data ? (
					<span className="text-muted-foreground font-normal tabular-nums">
						· {formatNumber(events.length)}
					</span>
				) : null}
			</button>
			{expanded ? (
				<div
					id={`task-activity-${task.id}`}
					data-focus-fallback={toggle}
					className="grid grid-cols-1 gap-2"
				>
					{history.error && (
						<p role="alert" className="text-destructive text-xs">
							{history.error.message}
						</p>
					)}
					{undoable ? (
						// Never disabled while it works: focus stays on it.
						<Button
							size="sm"
							variant="outline"
							className="justify-self-start aria-disabled:opacity-50"
							aria-disabled={blocked || undefined}
							onClick={() => {
								if (!blocked) undo(task);
							}}
						>
							{t("task.undo")}
						</Button>
					) : null}
					<ol className="grid gap-1.5 text-xs">
						{events.map((event) => (
							<li key={event.revision} className="flex min-w-0 items-baseline gap-x-2">
								<span className="text-foreground min-w-0">{describe(event, t)}</span>
								{event.actor.kind === "session" ? (
									<span className="text-muted-foreground shrink-0">{t("history.byAgent")}</span>
								) : null}
								<time
									dateTime={event.at}
									className="text-muted-foreground ml-auto shrink-0 tabular-nums"
								>
									{formatDate(event.at, {
										month: "short",
										day: "numeric",
										hour: "numeric",
										minute: "2-digit",
									})}
								</time>
							</li>
						))}
					</ol>
				</div>
			) : null}
		</section>
	);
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
