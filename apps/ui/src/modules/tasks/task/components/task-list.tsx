import { SquareKanban } from "lucide-react";

import { TaskModuleTag, TaskTypeIcon } from "@/modules/tasks/organization";
import { TaskSessionStates } from "@/modules/tasks/session";
import {
	TaskMenu,
	StatusSelect,
	useActions,
	startDrag,
	useDrop,
} from "@/modules/tasks/task/components/task-actions";
import { ChecklistProgress } from "@/modules/tasks/task/components/task-checklist";
import type { Task } from "@/shared/api/generated/ahab.schemas";
import { useTranslation } from "@/shared/i18n";

export function TaskList({ items, showBoard = false }: { items: Task[]; showBoard?: boolean }) {
	const { t } = useTranslation("tasks");
	return items.length ? (
		<ul>
			{items.map((task) => (
				<TaskRow key={task.id} task={task} peers={items} showBoard={showBoard} />
			))}
		</ul>
	) : (
		<p className="text-muted-foreground p-4 text-sm">{t("column.empty")}</p>
	);
}

function TaskRow({ task, peers, showBoard }: { task: Task; peers: Task[]; showBoard: boolean }) {
	const { t } = useTranslation("tasks");
	const { open, selected } = useActions();
	const drop = useDrop(task.status, task);
	return (
		<li
			{...drop}
			data-task-id={task.id}
			data-selected={selected === task.id || undefined}
			draggable
			onDragStart={(e) => startDrag(e, task)}
			className="data-[drop-active]:ring-primary hover:bg-accent/40 data-[selected]:bg-accent/70 flex min-h-9 items-center gap-2 border-b px-2 data-[drop-active]:ring-1 data-[drop-active]:ring-inset sm:px-4"
		>
			<TaskTypeIcon projectId={task.projectId} taskId={task.id} />
			<span className="text-muted-foreground shrink-0 font-mono text-xs">#{task.number}</span>
			<button
				type="button"
				data-task-open
				aria-current={selected === task.id || undefined}
				className="text-heading min-w-0 flex-1 truncate py-1 text-left text-sm hover:underline"
				title={task.title}
				onClick={() => open(task.id)}
			>
				{task.title}
			</button>
			<span className="hidden max-w-32 truncate sm:inline">
				<TaskModuleTag projectId={task.projectId} taskId={task.id} />
			</span>
			<span className="hidden shrink-0 sm:inline">
				<ChecklistProgress criteria={task.criteria} />
			</span>
			<TaskSessionStates taskId={task.id} />
			{showBoard && task.onBoard && (
				<SquareKanban
					aria-label={t("task.onBoard")}
					className="text-muted-foreground size-3.5 shrink-0"
				/>
			)}
			<StatusSelect task={task} />
			<TaskMenu task={task} peers={peers} />
		</li>
	);
}
