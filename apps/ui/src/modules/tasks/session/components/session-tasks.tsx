import { cn } from "cn";
import { Link2, SquareKanban, Unlink } from "lucide-react";
import { useId, useState } from "react";

import {
	useLinkAction,
	useSessionLinkUpdates,
	useTaskSessionLinks,
} from "@/modules/tasks/session/api";
import { chipTasks, relatedTasks } from "@/modules/tasks/session/model";
import { StatusIcon, TaskPropertyChip, useTasks, useTaskUpdates } from "@/modules/tasks/task";
import type { Task } from "@/shared/api/generated/ahab.schemas";
import { useTranslation } from "@/shared/i18n";
import { IconButton } from "@/shared/ui/icon-button";
import { PopoverSheet } from "@/shared/ui/popover-sheet";

const EMPTY_TASKS: Task[] = [];
/** How many linked tasks show as chips before the rest are counted. */
const SHOWN = 2;

/**
 * A session's tasks where its window's tabs are: the first linked tasks
 * as chips ("#28", the title on hover, a click opens it), the rest
 * counted, and Tasks: every task linked to it and those beside them (a
 * sub-task's parent and its other sub-tasks), to open, link or unlink.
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
	/** The chips beside the button; without, the button alone (a phone's header). */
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
	const related = relatedTasks(sessionId, links.data ?? [], tasks);
	const { shown, more } = chipTasks(related.linked, current, chips ? SHOWN : 0);
	const label = related.linked.length
		? t("sessionTasks.label", { count: related.linked.length })
		: t("sessionTasks.title");
	return (
		<div className="flex h-full min-w-0 shrink-0 items-center gap-1">
			{shown.map((task) => (
				<button
					key={task.id}
					type="button"
					title={task.title}
					aria-label={t("sessionTasks.open", { number: task.number, title: task.title })}
					disabled={!onOpen}
					onClick={() => onOpen?.(task)}
					className="border-border text-muted-foreground hover:text-foreground hover:bg-accent focus-visible:ring-ring h-6 shrink-0 rounded-md border px-1.5 text-xs font-medium tabular-nums outline-none focus-visible:ring-2"
				>
					#{task.number}
				</button>
			))}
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
					<>
						<SquareKanban aria-hidden className="size-4" />
						{more > 0 ? (
							<span className="tabular-nums">{t("sessionTasks.more", { count: more })}</span>
						) : null}
					</>
				}
			>
				<SessionTaskList
					projectId={projectId}
					sessionId={sessionId}
					tasks={tasks}
					related={related}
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
	related,
	current,
	error,
	ready,
	onOpen,
}: {
	projectId: string;
	sessionId: string;
	tasks: readonly Task[];
	related: ReturnType<typeof relatedTasks>;
	current?: string;
	error?: string;
	ready: boolean;
	onOpen?: (task: Task) => void;
}) {
	const { t } = useTranslation("tasks");
	const change = useLinkAction(projectId);
	const linked = new Set(related.linked.map((task) => task.id));
	const id = useId();
	const row = (task: Task, note?: string) => {
		const isLinked = linked.has(task.id);
		const name = `#${task.number} ${task.title}`;
		return (
			<li key={task.id} className="flex min-w-0 items-center gap-1">
				<button
					type="button"
					disabled={!onOpen}
					onClick={() => onOpen?.(task)}
					title={onOpen ? t("sessionTasks.open", { number: task.number, title: task.title }) : name}
					className="hover:bg-accent focus-visible:ring-ring flex min-h-8 min-w-0 flex-1 items-center gap-2 rounded-md px-2 text-left text-sm outline-none focus-visible:ring-2"
				>
					<span className="flex shrink-0 items-center">
						<StatusIcon status={task.status} />
					</span>
					<span className="text-muted-foreground shrink-0 tabular-nums">#{task.number}</span>
					<span title={task.title} className="min-w-0 flex-1 truncate">
						{task.title}
					</span>
					{note ? <span className="text-muted-foreground shrink-0 text-xs">{note}</span> : null}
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
				{related.linked.length ? (
					<ul className="grid min-w-0 grid-cols-1 gap-0.5">
						{related.linked.map((task) =>
							row(task, task.id === current ? t("sessionTasks.current") : undefined),
						)}
					</ul>
				) : (
					<p className="text-muted-foreground px-2 py-1 text-sm">{t("sessionTasks.none")}</p>
				)}
			</section>
			{related.sameParent.length ? (
				<section aria-labelledby={`${id}-near`} className="grid min-w-0 grid-cols-1 gap-0.5">
					<h3
						id={`${id}-near`}
						className="text-muted-foreground px-2 text-xs font-medium tracking-wide uppercase"
					>
						{t("sessionTasks.sameParent")}
					</h3>
					<ul className="grid min-w-0 grid-cols-1 gap-0.5">
						{related.sameParent.map(({ task, parent }) =>
							row(task, parent ? t("sessionTasks.parent") : undefined),
						)}
					</ul>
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
