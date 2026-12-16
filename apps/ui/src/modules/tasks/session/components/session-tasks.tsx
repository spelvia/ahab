import { cn } from "cn";
import { Link2, SquareKanban, Unlink } from "lucide-react";
import { useId, useState } from "react";

import {
	useLinkAction,
	useSessionLinkUpdates,
	useTaskSessionLinks,
} from "@/modules/tasks/session/api";
import {
	chipTask,
	sessionTaskTree,
	type SessionTaskTree,
	type TreeTask,
} from "@/modules/tasks/session/model";
import { StatusIcon, TaskPropertyChip, useTasks, useTaskUpdates } from "@/modules/tasks/task";
import type { Task } from "@/shared/api/generated/ahab.schemas";
import { useTranslation } from "@/shared/i18n";
import { IconButton } from "@/shared/ui/icon-button";
import { PopoverSheet } from "@/shared/ui/popover-sheet";

const EMPTY_TASKS: Task[] = [];

/**
 * A session's tasks where its window's tabs are: its primary task (the one
 * it was started from) as a chip ("#28 Title", a click opens it), the
 * other linked tasks counted on the Tasks button, and Tasks: the primary
 * task with the linked tasks under it, then the others also linked, to
 * open, link or unlink.
 */
export function SessionTaskChips({
	projectId,
	sessionId,
	onOpen,
	chips = true,
	current,
	triggerClassName,
}: {
	projectId: string;
	sessionId: string;
	onOpen?: (task: Task) => void;
	/**
	 * The chip beside the button; without, the button alone, showing the
	 * primary task's number (a phone's header).
	 */
	chips?: boolean;
	/** The task it shows in (a task's agent tab): no chip, and marked in the list. */
	current?: string;
	triggerClassName?: string;
}) {
	const { t } = useTranslation("tasks");
	useTaskUpdates(projectId);
	useSessionLinkUpdates(projectId);
	const tasks = useTasks(projectId).data?.items ?? EMPTY_TASKS;
	const links = useTaskSessionLinks(projectId);
	const [open, setOpen] = useState(false);
	const tree = sessionTaskTree(sessionId, links.data ?? [], tasks);
	const chip = chipTask(tree, current);
	const shown = chips ? chip.shown : undefined;
	const more = chip.more;
	const label = tree.primary
		? t("sessionTasks.label", {
				count: tree.linked.length,
				number: tree.primary.number,
				title: tree.primary.title,
			})
		: t("sessionTasks.title");
	return (
		<div className="flex h-full min-w-0 shrink items-center gap-1">
			{shown ? (
				<button
					type="button"
					title={`#${shown.number} ${shown.title}`}
					aria-label={t("sessionTasks.open", { number: shown.number, title: shown.title })}
					disabled={!onOpen}
					onClick={() => onOpen?.(shown)}
					className="border-border text-muted-foreground hover:text-foreground hover:bg-accent focus-visible:ring-ring flex h-6 max-w-48 min-w-0 items-center gap-1 rounded-md border px-1.5 text-xs font-medium outline-none focus-visible:ring-2"
				>
					<span className="shrink-0 tabular-nums">#{shown.number}</span>
					<span className="min-w-0 truncate">{shown.title}</span>
				</button>
			) : null}
			<PopoverSheet
				title={t("sessionTasks.title")}
				label={label}
				open={open}
				onOpenChange={setOpen}
				contentClassName="w-96 max-w-[min(28rem,calc(100vw-2rem))] overflow-hidden p-2"
				triggerClassName={cn(
					"text-muted-foreground hover:text-foreground hover:bg-accent focus-visible:ring-ring flex h-7 min-w-7 shrink-0 items-center justify-center gap-0.5 rounded-md px-1 text-xs outline-none focus-visible:ring-2",
					triggerClassName,
				)}
				trigger={
					shown && more > 0 ? (
						<span className="tabular-nums">{t("sessionTasks.more", { count: more })}</span>
					) : (
						<>
							<SquareKanban aria-hidden className="size-4" />
							{!chips && tree.primary ? (
								<span className="tabular-nums">#{tree.primary.number}</span>
							) : chips && more > 0 ? (
								<span className="tabular-nums">{t("sessionTasks.more", { count: more })}</span>
							) : null}
						</>
					)
				}
			>
				<SessionTaskList
					projectId={projectId}
					sessionId={sessionId}
					tasks={tasks}
					tree={tree}
					current={current}
					error={links.error?.message}
					ready={Boolean(links.data)}
					onOpen={
						onOpen
							? (task) => {
									setOpen(false);
									onOpen(task);
								}
							: undefined
					}
				/>
			</PopoverSheet>
		</div>
	);
}

function SessionTaskList({
	projectId,
	sessionId,
	tasks,
	tree,
	current,
	error,
	ready,
	onOpen,
}: {
	projectId: string;
	sessionId: string;
	tasks: readonly Task[];
	tree: SessionTaskTree;
	current?: string;
	error?: string;
	ready: boolean;
	onOpen?: (task: Task) => void;
}) {
	const { t } = useTranslation("tasks");
	const change = useLinkAction(projectId);
	const linked = new Set(tree.linked.map((task) => task.id));
	const id = useId();
	const row = ({ task, depth }: TreeTask, primary = false) => {
		const isLinked = linked.has(task.id);
		const name = `#${task.number} ${task.title}`;
		const notes = [
			primary ? t("sessionTasks.primary") : undefined,
			task.id === current ? t("sessionTasks.current") : undefined,
		].filter(Boolean);
		return (
			<li
				key={task.id}
				className="flex min-w-0 items-center gap-1"
				// One step in per level under its parent.
				style={depth ? { paddingInlineStart: `${depth * 1.25}rem` } : undefined}
			>
				<button
					type="button"
					disabled={!onOpen}
					onClick={() => onOpen?.(task)}
					title={onOpen ? t("sessionTasks.open", { number: task.number, title: task.title }) : name}
					className={cn(
						"hover:bg-accent focus-visible:ring-ring flex min-h-8 min-w-0 flex-1 items-center gap-2 rounded-md px-2 text-left text-sm outline-none focus-visible:ring-2",
						primary && "bg-accent/60 font-medium",
					)}
				>
					<span className="flex shrink-0 items-center">
						<StatusIcon status={task.status} />
					</span>
					<span className="text-muted-foreground shrink-0 tabular-nums">#{task.number}</span>
					<span title={task.title} className="min-w-0 flex-1 truncate">
						{task.title}
					</span>
					{notes.length ? (
						<span className="text-muted-foreground shrink-0 text-xs font-normal">
							{notes.join(" · ")}
						</span>
					) : null}
				</button>
				<IconButton
					label={
						isLinked
							? t("sessions.unlink", { name: task.title })
							: t("sessionTasks.link", { name: task.title })
					}
					disabled={change.isPending}
					onClick={() => change.mutate({ task: task.id, session: sessionId, link: !isLinked })}
				>
					{isLinked ? <Unlink /> : <Link2 />}
				</IconButton>
			</li>
		);
	};
	return (
		<div className="grid max-h-[min(28rem,70vh)] min-w-0 grid-cols-1 gap-2 overflow-x-hidden overflow-y-auto">
			{error ? (
				<p role="alert" className="text-destructive px-2 text-sm">
					{error}
				</p>
			) : null}
			<section aria-labelledby={`${id}-linked`} className="grid min-w-0 grid-cols-1 gap-0.5">
				<h3
					id={`${id}-linked`}
					className="text-muted-foreground px-2 text-xs font-medium tracking-wide uppercase"
				>
					{t("sessionTasks.linked")}
				</h3>
				{tree.primary ? (
					<ul className="grid min-w-0 grid-cols-1 gap-0.5">
						{row({ task: tree.primary, depth: 0 }, true)}
						{tree.under.map((item) => row(item))}
					</ul>
				) : (
					<p className="text-muted-foreground px-2 py-1 text-sm">{t("sessionTasks.none")}</p>
				)}
			</section>
			{tree.also.length ? (
				<section aria-labelledby={`${id}-also`} className="grid min-w-0 grid-cols-1 gap-0.5">
					<h3
						id={`${id}-also`}
						className="text-muted-foreground px-2 text-xs font-medium tracking-wide uppercase"
					>
						{t("sessionTasks.also")}
					</h3>
					<ul className="grid min-w-0 grid-cols-1 gap-0.5">{tree.also.map((item) => row(item))}</ul>
				</section>
			) : null}
			<TaskPropertyChip
				property={t("sessions.linkTask")}
				valueLabel=""
				label={t("sessions.linkTask")}
				disabled={change.isPending || !ready}
				selected={[]}
				options={tasks
					.filter((task) => !linked.has(task.id) && !task.deletedAt)
					.map((task) => ({ value: task.id, label: `#${task.number} ${task.title}` }))}
				onSelect={(task) => change.mutate({ task, session: sessionId, link: true })}
				// As wide as its popover, as is its list.
				className="border-input text-muted-foreground h-8 w-full max-w-none px-2"
				contentClassName="w-(--radix-popover-trigger-width)"
			>
				<Link2 aria-hidden />
				<span>{t("sessions.linkTask")}</span>
			</TaskPropertyChip>
		</div>
	);
}
