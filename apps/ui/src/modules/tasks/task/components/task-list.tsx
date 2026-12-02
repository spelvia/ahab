import { Plus, SquareCheck } from "lucide-react";

import { StatusIcon } from "@/modules/tasks/task/components/status-icon";
import { TaskComposer } from "@/modules/tasks/task/components/task-composer";
import { STATUSES } from "@/modules/tasks/task/model";
import type { Task, TaskStatus } from "@/shared/api/generated/ahab.schemas";
import { formatDate, formatNumber, useTranslation } from "@/shared/i18n";

/** The list: the same tasks as the board, one ruled group per status. */
export function TaskList({
	projectId,
	columns,
	composing,
	onCompose,
}: {
	projectId: string;
	columns: Record<TaskStatus, Task[]>;
	composing: TaskStatus | null;
	onCompose: (status: TaskStatus | null) => void;
}) {
	const { t } = useTranslation("tasks");
	return (
		<div className="h-full overflow-y-auto pb-6">
			{STATUSES.map((status) => {
				const tasks = columns[status];
				const name = t(`status.${status}`);
				const heading = `task-group-${status}`;
				return (
					<section key={status} aria-labelledby={heading}>
						<header className="bg-background/95 sticky top-0 z-10 flex h-9 items-center gap-2 border-b px-4 backdrop-blur">
							<StatusIcon status={status} />
							<h3 id={heading} className="text-heading text-sm font-semibold">
								{name}
							</h3>
							<span
								className="text-muted-foreground text-xs tabular-nums"
								aria-label={t("column.count", { count: tasks.length, status: name })}
							>
								{formatNumber(tasks.length)}
							</span>
						</header>
						<ul>
							{tasks.map((task) => (
								<li
									key={task.id}
									className="hover:bg-accent/40 flex h-10 items-center gap-3 border-b px-4 transition-colors duration-150"
								>
									<StatusIcon status={task.status} />
									<SquareCheck
										aria-label={t("card.type")}
										className="text-muted-foreground size-3.5 shrink-0"
									/>
									<span className="text-muted-foreground w-10 shrink-0 font-mono text-xs tabular-nums">
										#{task.number}
									</span>
									<span className="text-heading min-w-0 flex-1 truncate text-sm font-medium">
										{task.title}
									</span>
									<time
										dateTime={task.createdAt}
										title={t("list.created", { date: formatDate(task.createdAt) })}
										className="text-muted-foreground hidden shrink-0 text-xs tabular-nums sm:block"
									>
										{formatDate(task.createdAt, { month: "short", day: "numeric" })}
									</time>
								</li>
							))}
						</ul>
						<div className="border-b px-2 py-1.5">
							{composing === status ? (
								<TaskComposer
									projectId={projectId}
									status={status}
									onClose={() => onCompose(null)}
									className="max-w-2xl"
								/>
							) : (
								<button
									type="button"
									onClick={() => onCompose(status)}
									aria-label={t("column.addTo", { status: name })}
									className="text-muted-foreground hover:text-foreground hover:bg-accent/50 focus-visible:ring-ring flex h-7 items-center gap-1.5 rounded-md px-2 text-sm outline-none focus-visible:ring-2"
								>
									<Plus className="size-4" />
									{t("column.add")}
								</button>
							)}
						</div>
					</section>
				);
			})}
		</div>
	);
}
