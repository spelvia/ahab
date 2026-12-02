import { cn } from "cn";
import { ChevronsLeftRight, ChevronsRightLeft, Plus } from "lucide-react";
import { useState } from "react";

import { StatusIcon } from "@/modules/tasks/task/components/status-icon";
import { useDrop } from "@/modules/tasks/task/components/task-actions";
import { TaskCard } from "@/modules/tasks/task/components/task-card";
import { TaskComposer } from "@/modules/tasks/task/components/task-composer";
import { useTaskDisplay } from "@/modules/tasks/task/components/task-display";
import { STATUSES } from "@/modules/tasks/task/model";
import type { Task, TaskStatus } from "@/shared/api/generated/ahab.schemas";
import { formatNumber, useTranslation } from "@/shared/i18n";

/**
 * The board: one column per status, ruled apart rather than boxed. Narrow
 * tiles and phones scroll sideways, a column at a time.
 */
export function TaskBoard({
	projectId,
	columns,
	composing,
	onCompose,
	covered = 0,
}: {
	projectId: string;
	columns: Record<TaskStatus, Task[]>;
	/** How much of the board's right a panel covers: room to scroll any column clear of it. */
	covered?: number;
	/** The column whose composer is open, if any. */
	composing: TaskStatus | null;
	onCompose: (status: TaskStatus | null) => void;
}) {
	const [folded, setFolded] = useState<ReadonlySet<TaskStatus>>(new Set());
	const fold = (status: TaskStatus, closed: boolean) =>
		setFolded((current) => {
			const next = new Set(current);
			if (closed) next.add(status);
			else next.delete(status);
			return next;
		});
	return (
		<div
			data-board
			className="flex h-full min-h-0 snap-x snap-mandatory overflow-x-auto overscroll-x-contain"
		>
			{STATUSES.map((status) =>
				folded.has(status) ? (
					<FoldedColumn
						key={status}
						status={status}
						count={columns[status].length}
						onExpand={() => fold(status, false)}
					/>
				) : (
					<Column
						key={status}
						projectId={projectId}
						status={status}
						tasks={columns[status]}
						composing={composing === status}
						onCompose={(open) => onCompose(open ? status : null)}
						onCollapse={() => fold(status, true)}
					/>
				),
			)}
			{covered > 0 ? <div aria-hidden className="shrink-0" style={{ width: covered }} /> : null}
		</div>
	);
}

function Column({
	projectId,
	status,
	tasks,
	composing,
	onCompose,
	onCollapse,
}: {
	projectId: string;
	status: TaskStatus;
	tasks: Task[];
	composing: boolean;
	onCompose: (open: boolean) => void;
	onCollapse: () => void;
}) {
	const { t } = useTranslation("tasks");
	const drop = useDrop(status);
	const { size } = useTaskDisplay();
	const name = t(`status.${status}`);
	const heading = `task-column-${status}`;
	return (
		<section
			{...drop}
			data-board-column
			aria-labelledby={heading}
			className={cn(
				"data-[drop-active]:ring-primary flex min-w-42 flex-1 basis-0 snap-start flex-col border-r last:border-r-0 data-[drop-active]:ring-1 data-[drop-active]:ring-inset",
				size === "regular" ? null : "min-w-[85%]",
			)}
		>
			<header className="group/column flex h-10 shrink-0 items-center gap-2 px-3">
				<button
					type="button"
					onClick={onCollapse}
					aria-label={t("column.collapse", { status: name })}
					title={t("column.collapse", { status: name })}
					className="text-muted-foreground hover:text-foreground hover:bg-accent focus-visible:ring-ring -ml-1 grid size-6 shrink-0 place-items-center rounded-md outline-none focus-visible:ring-2 pointer-coarse:size-8"
				>
					<StatusIcon
						status={status}
						className="group-focus-within/column:hidden group-hover/column:hidden"
					/>
					<ChevronsRightLeft
						aria-hidden
						className="hidden size-4 group-focus-within/column:block group-hover/column:block"
					/>
				</button>
				<h3 id={heading} className="text-heading text-sm font-semibold">
					{name}
				</h3>
				<span
					className="text-muted-foreground text-xs tabular-nums"
					aria-label={t("column.count", { count: tasks.length, status: name })}
				>
					{formatNumber(tasks.length)}
				</span>
				{composing || status !== "todo" ? null : (
					<button
						type="button"
						onClick={() => onCompose(true)}
						aria-label={t("column.addTo", { status: name })}
						title={t("column.addTo", { status: name })}
						className="text-muted-foreground hover:text-foreground hover:bg-accent focus-visible:ring-ring ml-auto grid size-7 place-items-center rounded-md outline-none focus-visible:ring-2"
					>
						<Plus className="size-4" />
					</button>
				)}
			</header>
			<div className="min-h-0 flex-1 overflow-y-auto px-2 pb-3">
				{tasks.length ? (
					<ol className="space-y-1.5">
						{tasks.map((task) => (
							<li key={task.id}>
								<TaskCard task={task} peers={tasks} />
							</li>
						))}
					</ol>
				) : composing ? null : (
					<p className="text-muted-foreground px-1 py-1.5 text-xs">{t("column.empty")}</p>
				)}
				{composing ? (
					<TaskComposer
						projectId={projectId}
						status={status}
						onClose={() => onCompose(false)}
						className={tasks.length ? "mt-1.5" : undefined}
					/>
				) : status !== "todo" ? null : (
					<button
						type="button"
						onClick={() => onCompose(true)}
						className="text-muted-foreground hover:text-foreground hover:bg-accent/50 focus-visible:ring-ring mt-1 flex h-8 w-full items-center gap-1.5 rounded-md px-1.5 text-sm outline-none focus-visible:ring-2"
					>
						<Plus className="size-4" />
						{t("column.add")}
					</button>
				)}
			</div>
		</section>
	);
}

/** A collapsed column: a 40px strip with its name upright and its count; still a drop target. */
function FoldedColumn({
	status,
	count,
	onExpand,
}: {
	status: TaskStatus;
	count: number;
	onExpand: () => void;
}) {
	const { t } = useTranslation("tasks");
	const drop = useDrop(status);
	const name = t(`status.${status}`);
	return (
		<section
			{...drop}
			aria-label={name}
			className="data-[drop-active]:ring-primary flex w-10 shrink-0 snap-start flex-col items-center gap-2 border-r py-2 last:border-r-0 data-[drop-active]:ring-1 data-[drop-active]:ring-inset"
		>
			<button
				type="button"
				onClick={onExpand}
				aria-expanded={false}
				aria-label={t("column.expand", { status: name })}
				title={t("column.expand", { status: name })}
				className="text-muted-foreground hover:text-foreground hover:bg-accent focus-visible:ring-ring grid size-6 place-items-center rounded-md outline-none focus-visible:ring-2 pointer-coarse:size-8"
			>
				<ChevronsLeftRight aria-hidden className="size-4" />
			</button>
			<StatusIcon status={status} />
			<h3 className="text-heading text-sm font-semibold [writing-mode:vertical-rl]">{name}</h3>
			<span
				className="text-muted-foreground text-xs tabular-nums"
				aria-label={t("column.count", { count, status: name })}
			>
				{formatNumber(count)}
			</span>
		</section>
	);
}
