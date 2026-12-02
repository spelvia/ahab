import { cn } from "cn";
import {
	ArrowLeft,
	ChevronDown,
	ChevronRight,
	ChevronUp,
	CornerLeftUp,
	Ellipsis,
	ListMinus,
	ListPlus,
	Plus,
	Trash2,
	X,
} from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";

import { TaskExternalLinks } from "@/modules/tasks/integration";
import { TaskSessionActions, TaskSessions } from "@/modules/tasks/session";
import { useTaskHistory } from "@/modules/tasks/task/api";
import { useActions } from "@/modules/tasks/task/components/task-actions";
import { TaskChecklist } from "@/modules/tasks/task/components/task-checklist";
import { TaskComposer } from "@/modules/tasks/task/components/task-composer";
import { TaskList } from "@/modules/tasks/task/components/task-list";
import {
	BoardChip,
	OrganizationChips,
	PriorityChip,
	StatusChip,
} from "@/modules/tasks/task/components/task-properties";
import {
	type DraftField,
	type TaskDraft,
	draftConflicts,
	editDraft,
	pruneDraft,
} from "@/modules/tasks/task/model";
import type { Task } from "@/shared/api/generated/ahab.schemas";
import { formatDate, formatNumber, useTranslation } from "@/shared/i18n";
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
	overlay,
	previous,
	next,
	close,
}: {
	task: Task;
	drafts: TaskDrafts;
	/** It covers the window rather than sitting beside the tasks. */
	overlay: boolean;
	/** The tasks before and after it, in the order they are shown. */
	previous?: string;
	next?: string;
	close: () => void;
}) {
	const { t } = useTranslation("tasks");
	const { open } = useActions();
	const root = useRef<HTMLElement>(null);
	useEffect(() => {
		// Focus comes in when the panel opens, not each time it changes task.
		if (!root.current?.contains(document.activeElement))
			root.current?.focus({ preventScroll: true });
	}, []);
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
					!event.currentTarget.contains(event.target as Node)
				)
					return;
				event.preventDefault();
				close();
			}}
			className={cn(
				"bg-background flex min-h-0 flex-col outline-none",
				overlay ? "absolute inset-0 z-20" : "w-1/2 max-w-[720px] min-w-[380px] shrink-0 border-l",
			)}
		>
			<header className="flex h-10 shrink-0 items-center gap-1 border-b px-2">
				{overlay ? (
					<IconButton label={t("panel.back")} onClick={close}>
						<ArrowLeft />
					</IconButton>
				) : null}
				<h2 className="text-muted-foreground px-1 font-mono text-xs font-normal tracking-normal">
					#{task.number}
				</h2>
				<CopyButton
					text={new URL(`/p/${task.projectId}/t/${task.number}`, window.location.origin).href}
					label={t("task.linkLabel")}
				/>
				<div className="ml-auto flex items-center gap-0.5">
					<IconButton
						label={t("panel.previous")}
						disabled={!previous}
						onClick={() => previous && open(previous)}
					>
						<ChevronUp />
					</IconButton>
					<IconButton label={t("panel.next")} disabled={!next} onClick={() => next && open(next)}>
						<ChevronDown />
					</IconButton>
					<PanelMenu task={task} close={close} />
					{overlay ? null : (
						<IconButton label={t("panel.close")} onClick={close}>
							<X />
						</IconButton>
					)}
				</div>
			</header>
			<div className="min-h-0 flex-1 overflow-y-auto">
				<TaskBody key={task.id} task={task} drafts={drafts} />
			</div>
		</aside>
	);
}

function PanelMenu({ task, close }: { task: Task; close: () => void }) {
	const { t } = useTranslation("tasks");
	const { update, pending } = useActions();
	return (
		<DropdownMenu>
			<DropdownMenuTrigger asChild>
				<button
					type="button"
					disabled={pending}
					aria-label={t("task.actions", { title: task.title })}
					title={t("panel.more")}
					className="text-muted-foreground hover:text-foreground hover:bg-accent focus-visible:ring-ring data-[state=open]:bg-accent grid size-6 shrink-0 place-items-center rounded outline-none focus-visible:ring-2 disabled:opacity-40 [&_svg]:size-3.5"
				>
					<Ellipsis />
				</button>
			</DropdownMenuTrigger>
			<DropdownMenuContent>
				<DropdownMenuItem onSelect={() => update(task, { onBoard: !task.onBoard })}>
					{task.onBoard ? <ListMinus /> : <ListPlus />}
					{t(task.onBoard ? "task.off" : "task.on")}
				</DropdownMenuItem>
				<DropdownMenuSeparator />
				<DropdownMenuItem
					variant="destructive"
					onSelect={() => update(task, { deleted: true }, close)}
				>
					<Trash2 />
					{t("task.delete")}
				</DropdownMenuItem>
			</DropdownMenuContent>
		</DropdownMenu>
	);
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
	const { items, open, update } = useActions();
	const [stored, setDraft] = useState<TaskDraft>(() => drafts.get(task.id) ?? {});
	// A field that now reads as its draft was saved: the draft is done.
	const draft = pruneDraft(stored, task);
	if (draft !== stored) setDraft(draft);
	const conflicts = draftConflicts(draft, task);
	const [subtask, setSubtask] = useState(false);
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
	const parent = task.parentId ? items.find((item) => item.id === task.parentId) : undefined;
	const children = items.filter((item) => item.parentId === task.id);

	return (
		<div className="grid gap-6 p-6">
			<div className="grid gap-3">
				{parent ? (
					<button
						type="button"
						onClick={() => open(parent.id)}
						className="text-muted-foreground hover:text-foreground focus-visible:ring-ring flex max-w-full min-w-0 items-center gap-1.5 justify-self-start rounded text-xs outline-none focus-visible:ring-2"
						aria-label={t("panel.parent", { number: parent.number, title: parent.title })}
					>
						<CornerLeftUp aria-hidden className="size-3.5 shrink-0" />
						<span className="font-mono">#{parent.number}</span>
						<span className="truncate">{parent.title}</span>
					</button>
				) : null}
				{conflicts.includes("title") ? (
					<Conflict field="title" saved={task.title} resolve={resolve} />
				) : null}
				<textarea
					ref={titleField}
					rows={1}
					aria-label={t("task.title")}
					maxLength={200}
					required
					value={title}
					aria-invalid={!title.trim() || undefined}
					onChange={(event) => edit("title", event.target.value.replace(/\n/g, " "))}
					onKeyDown={(event) => {
						if (event.key === "Enter" && !event.nativeEvent.isComposing) {
							event.preventDefault();
							event.currentTarget.blur();
						}
					}}
					onBlur={() => {
						// An empty title is never saved: it goes back to the saved one.
						if (!title.trim()) edit("title", task.title);
						else save("title");
					}}
					className="font-heading text-heading placeholder:text-muted-foreground focus-visible:ring-ring/40 -mx-1 block w-[calc(100%+0.5rem)] resize-none overflow-hidden rounded-md bg-transparent px-1 text-xl leading-7 font-bold tracking-[-0.011em] outline-none focus-visible:ring-2"
				/>
				<div className="-mx-1.5 flex flex-wrap items-center gap-1">
					<StatusChip task={task} />
					<PriorityChip task={task} />
					<OrganizationChips task={task} />
					<BoardChip task={task} />
				</div>
			</div>
			<div className="grid gap-2">
				{conflicts.includes("description") ? (
					<Conflict field="description" saved={task.description} resolve={resolve} />
				) : null}
				<textarea
					ref={descriptionField}
					rows={3}
					aria-label={t("task.description")}
					placeholder={t("panel.describe")}
					maxLength={100000}
					value={description}
					onChange={(event) => edit("description", event.target.value)}
					onBlur={() => save("description")}
					className="placeholder:text-muted-foreground focus-visible:ring-ring/40 -mx-1 block min-h-18 w-[calc(100%+0.5rem)] resize-none overflow-hidden rounded-md bg-transparent px-1 text-sm leading-6 outline-none focus-visible:ring-2"
				/>
			</div>
			<TaskChecklist task={task} />
			{children.length > 0 || subtask ? (
				<section className="grid gap-2">
					<h3 className="text-heading text-sm font-semibold">{t("task.subtasks")}</h3>
					{children.length > 0 && (
						<div className="-mx-2 border-t sm:-mx-4">
							<TaskList items={children} />
						</div>
					)}
					{subtask ? (
						<TaskComposer
							projectId={task.projectId}
							parentId={task.id}
							onBoard={task.onBoard}
							status="todo"
							onClose={() => setSubtask(false)}
						/>
					) : null}
				</section>
			) : null}
			<TaskExternalLinks
				projectId={task.projectId}
				taskId={task.id}
				adding={addingLink}
				onAddingChange={setAddingLink}
			/>
			<TaskSessions projectId={task.projectId} task={task} />
			<div className="-mx-2 flex flex-wrap items-center gap-1">
				{subtask ? null : (
					<Button size="sm" variant="ghost" onClick={() => setSubtask(true)}>
						<Plus aria-hidden />
						<span aria-hidden>{t("panel.subtask")}</span>
						<span className="sr-only">{t("panel.addSubtask")}</span>
					</Button>
				)}
				{addingLink ? null : (
					<Button size="sm" variant="ghost" onClick={() => setAddingLink(true)}>
						<Plus aria-hidden />
						<span aria-hidden>{t("panel.link")}</span>
						<span className="sr-only">{t("panel.addLink")}</span>
					</Button>
				)}
				<TaskSessionActions projectId={task.projectId} task={task} />
			</div>
			<Activity task={task} />
		</div>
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
	return (
		<section className="grid gap-2 border-t pt-4">
			<button
				type="button"
				aria-expanded={expanded}
				aria-controls={`task-activity-${task.id}`}
				onClick={() => setExpanded(!expanded)}
				className="text-heading hover:text-foreground focus-visible:ring-ring flex items-center gap-1.5 justify-self-start rounded text-sm font-semibold outline-none focus-visible:ring-2"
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
				<div id={`task-activity-${task.id}`} className="grid gap-2">
					{history.error && (
						<p role="alert" className="text-destructive text-xs">
							{history.error.message}
						</p>
					)}
					{undoable ? (
						<Button
							size="sm"
							variant="outline"
							className="justify-self-start"
							disabled={pending || latest.revision !== task.revision}
							onClick={() => undo(task)}
						>
							{t("task.undo")}
						</Button>
					) : null}
					<ol className="text-muted-foreground grid gap-1 text-xs">
						{events.map((event) => (
							<li key={event.revision} className="flex flex-wrap items-baseline gap-x-2">
								<span className="text-foreground">{t(eventKey(event.kind))}</span>
								{event.fields.length > 0 && (
									<span>{event.fields.map((field) => t(fieldKey(field))).join(", ")}</span>
								)}
								<span title={event.actor.id ?? undefined}>
									{event.actor.kind === "session" ? t("task.agent") : t("task.person")}
								</span>
								<time dateTime={event.at} className="ml-auto tabular-nums">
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

const eventKeys = {
	linked: "event.linked",
	unlinked: "event.unlinked",
	created: "event.created",
	edited: "event.edited",
	deleted: "event.deleted",
	restored: "event.restored",
	undone: "event.undone",
} as const;
const fieldKeys = {
	criteria: "field.criteria",
	links: "field.links",
	sessions: "field.sessions",
	module: "field.module",
	labels: "field.labels",
	title: "field.title",
	description: "field.description",
	onBoard: "field.onBoard",
	deleted: "field.deleted",
	sortKey: "field.sortKey",
	status: "field.status",
	priority: "field.priority",
} as const;
function eventKey(value: string) {
	return Object.hasOwn(eventKeys, value)
		? eventKeys[value as keyof typeof eventKeys]
		: "event.edited";
}
function fieldKey(value: string) {
	return Object.hasOwn(fieldKeys, value)
		? fieldKeys[value as keyof typeof fieldKeys]
		: "event.edited";
}
