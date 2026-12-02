import { TaskModuleTag, TaskTypeIcon } from "@/modules/tasks/organization";
import { TaskSessionStates } from "@/modules/tasks/session";
import {
	TaskMenu,
	useActions,
	startDrag,
	useDrop,
} from "@/modules/tasks/task/components/task-actions";
import { ChecklistProgress } from "@/modules/tasks/task/components/task-checklist";
import type { Task } from "@/shared/api/generated/ahab.schemas";
import { useTranslation } from "@/shared/i18n";
export function TaskCard({ task, peers }: { task: Task; peers: Task[] }) {
	const { t } = useTranslation("tasks");
	const { open, childrenByParent } = useActions();
	const drop = useDrop(task.status, task);
	const children = childrenByParent.get(task.id) ?? [];
	return (
		<article
			{...drop}
			draggable
			onDragStart={(e) => startDrag(e, task)}
			aria-label={t("card.label", { number: task.number, title: task.title })}
			className="data-[drop-active]:ring-primary bg-background hover:border-input rounded-md border p-2.5 data-[drop-active]:ring-1 data-[drop-active]:ring-inset"
		>
			<button
				type="button"
				onClick={() => open(task.id)}
				className="text-heading block w-full text-left text-sm font-medium break-words hover:underline"
			>
				{task.title}
			</button>
			<div className="text-muted-foreground mt-1 flex flex-wrap items-center gap-1.5 text-xs">
				<TaskTypeIcon projectId={task.projectId} taskId={task.id} />
				<span className="font-mono">#{task.number}</span>
				<TaskModuleTag projectId={task.projectId} taskId={task.id} />
				{children.length > 0 && (
					<span>
						{t("task.progress", {
							done: children.filter((item) => item.status === "done").length,
							total: children.length,
						})}
					</span>
				)}
				<ChecklistProgress criteria={task.criteria} />
				<TaskSessionStates taskId={task.id} />
				<span className="ml-auto">
					<TaskMenu task={task} peers={peers} />
				</span>
			</div>
		</article>
	);
}
