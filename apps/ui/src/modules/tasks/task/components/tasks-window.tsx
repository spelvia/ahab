import { cn } from "cn";
import { List, Plus, SquareKanban } from "lucide-react";
import { useMemo, useState } from "react";

import { useTasks, useTaskUpdates } from "@/modules/tasks/task/api";
import { TaskBoard } from "@/modules/tasks/task/components/task-board";
import { TaskList } from "@/modules/tasks/task/components/task-list";
import { columns as toColumns, STATUSES, topLevelCount } from "@/modules/tasks/task/model";
import type { TaskStatus } from "@/shared/api/generated/ahab.schemas";
import { useTranslation } from "@/shared/i18n";
import { rememberTaskView, type TaskView, taskView } from "@/shared/preferences/store";
import { Button } from "@/shared/ui/button";

/**
 * A project's Tasks window: its tasks as a board (the default) or a list,
 * as last chosen for the project, kept current as they change anywhere.
 */
export function TasksWindow({ projectId }: { projectId: string }) {
	const { t } = useTranslation("tasks");
	useTaskUpdates(projectId);
	const tasks = useTasks(projectId);
	const [view, setView] = useState<TaskView>(() => taskView(projectId));
	const [composing, setComposing] = useState<TaskStatus | null>(null);
	const items = tasks.data?.items;
	const grouped = useMemo(() => (items ? toColumns(items) : undefined), [items]);

	const choose = (next: TaskView) => {
		setView(next);
		rememberTaskView(projectId, next);
	};

	return (
		<div className="bg-background flex h-full min-h-0 flex-col">
			<div className="flex h-11 shrink-0 items-center gap-3 border-b px-4">
				<h2 className="font-heading text-heading text-base font-bold tracking-[-0.015em]">
					{t("window.title")}
				</h2>
				{items ? (
					<span className="text-muted-foreground text-sm tabular-nums">
						{t("window.count", { count: topLevelCount(items) })}
					</span>
				) : null}
				<div
					role="radiogroup"
					aria-label={t("window.views")}
					className="ml-auto flex items-center gap-0.5"
				>
					{(
						[
							["board", SquareKanban],
							["list", List],
						] as const
					).map(([id, Icon]) => (
						<button
							key={id}
							type="button"
							role="radio"
							aria-checked={view === id}
							onClick={() => choose(id)}
							className={cn(
								"focus-visible:ring-ring flex h-7 items-center gap-1.5 rounded-md px-2 text-sm font-medium outline-none focus-visible:ring-2 [&_svg]:size-4",
								view === id
									? "bg-accent text-heading"
									: "text-muted-foreground hover:text-foreground hover:bg-accent/50",
							)}
						>
							<Icon aria-hidden />
							<span className="max-sm:sr-only">{t(`window.${id}`)}</span>
						</button>
					))}
				</div>
				<Button size="sm" onClick={() => setComposing("todo")}>
					<Plus />
					<span className="max-sm:sr-only">{t("window.newTask")}</span>
				</Button>
			</div>
			<div className="min-h-0 flex-1">
				{grouped ? (
					view === "board" ? (
						<TaskBoard
							projectId={projectId}
							columns={grouped}
							composing={composing}
							onCompose={setComposing}
						/>
					) : (
						<TaskList
							projectId={projectId}
							columns={grouped}
							composing={composing}
							onCompose={setComposing}
						/>
					)
				) : tasks.isError ? (
					<div role="alert" className="space-y-3 p-6">
						<p className="text-destructive text-sm">
							{t("window.loadFailed", { message: tasks.error.message })}
						</p>
						<Button size="sm" variant="outline" onClick={() => void tasks.refetch()}>
							{t("window.retry")}
						</Button>
					</div>
				) : (
					<Loading />
				)}
			</div>
		</div>
	);
}

/** Ruled skeleton columns while the tasks load, never a spinner. */
function Loading() {
	const { t } = useTranslation("tasks");
	return (
		<div aria-busy aria-label={t("window.loading")} className="flex h-full">
			{STATUSES.map((status) => (
				<div
					key={status}
					className="min-w-44 flex-1 space-y-1.5 border-r px-2 pt-10 last:border-r-0"
				>
					{[0, 1, 2].map((row) => (
						<div key={row} className="bg-muted h-16 animate-pulse rounded-md" />
					))}
				</div>
			))}
		</div>
	);
}
