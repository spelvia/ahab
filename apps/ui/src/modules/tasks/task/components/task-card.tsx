import { ListTree } from "lucide-react";

import { TaskTypeIcon } from "@/modules/tasks/organization";
import { TaskSessionNeedsYou, TaskSessionStates } from "@/modules/tasks/session";
import {
	TaskMenu,
	useActions,
	startDrag,
	useDrop,
} from "@/modules/tasks/task/components/task-actions";
import { ChecklistProgress } from "@/modules/tasks/task/components/task-checklist";
import { useTaskDisplay } from "@/modules/tasks/task/components/task-display";
import {
	LabelsChip,
	ModuleChip,
	PriorityChip,
} from "@/modules/tasks/task/components/task-properties";
import type { Task } from "@/shared/api/generated/ahab.schemas";
import { useTranslation } from "@/shared/i18n";

/**
 * A task on the board: its type and number (and "Needs you" while a linked
 * session waits), the title in up to three lines, then its chips.
 */
export function TaskCard({ task, peers }: { task: Task; peers: Task[] }) {
	const { t } = useTranslation("tasks");
	const { open, childrenByParent, selected } = useActions();
	const { properties, hideModule } = useTaskDisplay();
	const drop = useDrop(task.status, task);
	const children = childrenByParent.get(task.id) ?? [];
	const done = children.filter((item) => item.status === "done").length;
	return (
		<article
			{...drop}
			data-task-id={task.id}
			data-selected={selected === task.id || undefined}
			draggable
			onDragStart={(e) => startDrag(e, task)}
			aria-label={t("card.label", { number: task.number, title: task.title })}
			className="group/card data-[drop-active]:ring-primary bg-background hover:border-input data-[selected]:border-heading relative rounded-md border p-2.5 transition-colors duration-150 data-[drop-active]:ring-1 data-[drop-active]:ring-inset"
		>
			<div className="text-muted-foreground flex h-5 min-w-0 items-center gap-1.5 pr-7 text-xs">
				{properties.type ? <TaskTypeIcon taskId={task.id} /> : null}
				<span className="shrink-0 font-mono tabular-nums">#{task.number}</span>
				{properties.sessions ? <TaskSessionNeedsYou taskId={task.id} /> : null}
			</div>
			<TaskMenu
				task={task}
				peers={peers}
				className="absolute top-2 right-2 opacity-0 group-focus-within/card:opacity-100 group-hover/card:opacity-100 data-[state=open]:opacity-100 pointer-coarse:opacity-100"
			/>
			<button
				type="button"
				data-task-open
				aria-current={selected === task.id || undefined}
				onClick={() => open(task.id)}
				className="text-heading focus-visible:ring-ring mt-1 line-clamp-3 w-full rounded text-left text-sm font-medium break-words outline-none hover:underline focus-visible:ring-2"
			>
				{task.title}
			</button>
			<div className="-mx-1.5 mt-1.5 flex flex-wrap items-center gap-x-1 gap-y-0.5 empty:hidden">
				{properties.priority ? <PriorityChip task={task} compact quiet /> : null}
				{properties.labels ? <LabelsChip task={task} quiet /> : null}
				{properties.module && !hideModule ? <ModuleChip task={task} quiet /> : null}
				{properties.subtasks && children.length > 0 ? (
					<span
						className="text-muted-foreground inline-flex h-6 items-center gap-1 px-1.5 text-xs tabular-nums"
						title={t("task.progress", { done, total: children.length })}
						aria-label={t("task.progress", { done, total: children.length })}
					>
						<ListTree aria-hidden className="size-3.5" />
						{done}/{children.length}
					</span>
				) : null}
				{properties.criteria && task.criteria.length > 0 ? (
					<span className="inline-flex h-6 items-center px-1.5">
						<ChecklistProgress criteria={task.criteria} />
					</span>
				) : null}
				{properties.sessions ? <TaskSessionStates taskId={task.id} only="working" /> : null}
			</div>
		</article>
	);
}
