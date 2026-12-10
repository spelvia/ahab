import { cn } from "cn";
import { CalendarRange, ChevronDown, Inbox, Trash2, X } from "lucide-react";
import { type MouseEvent, useRef, useState } from "react";

import { PriorityIcon } from "@/modules/tasks/task/components/priority-icon";
import { StatusIcon } from "@/modules/tasks/task/components/status-icon";
import {
	useActions,
	useChecking,
	useIsChecked,
} from "@/modules/tasks/task/components/task-actions";
import { PRIORITIES, STATUSES } from "@/modules/tasks/task/model";
import type { Task, TaskPriority, TaskStatus } from "@/shared/api/generated/ahab.schemas";
import { formatNumber, useTranslation } from "@/shared/i18n";
import { Checkbox } from "@/shared/ui/checkbox";
import { ConfirmDialog } from "@/shared/ui/confirm-dialog";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuSeparator,
	DropdownMenuTrigger,
} from "@/shared/ui/dropdown-menu";

/** What a change to the selected tasks does. */
export type SelectionChange =
	| { kind: "status"; status: TaskStatus }
	| { kind: "priority"; priority: TaskPriority }
	| { kind: "cycle"; cycleId: string | null }
	| { kind: "delete" };

/**
 * How a click on a task's title acts: with Ctrl or ⌘ it adds the task to the
 * selection (or takes it out), with Shift it selects the tasks from the last
 * one picked to it; otherwise it opens the task. Answers whether it selected.
 */
export function useSelectClick() {
	const { check } = useActions();
	return (event: MouseEvent, task: Task) => {
		if (event.shiftKey) check(task.id, "range");
		else if (event.metaKey || event.ctrlKey) check(task.id, "toggle");
		else return false;
		event.preventDefault();
		return true;
	};
}

/**
 * A task's checkbox: in a row, on hover (with a finger, only while choosing);
 * Shift-click selects the tasks between the last one picked and this one.
 */
export function TaskCheck({ task, className }: { task: Task; className?: string }) {
	const { t } = useTranslation("tasks");
	const { check } = useActions();
	const shift = useRef(false);
	const on = useIsChecked(task.id);
	const checking = useChecking();
	return (
		<span
			className={cn("flex shrink-0 items-center", className)}
			data-checking={checking || undefined}
			onClickCapture={(event) => {
				shift.current = event.shiftKey;
			}}
		>
			<Checkbox
				checked={on}
				label={t("selection.check", { number: task.number })}
				onCheckedChange={() => check(task.id, shift.current ? "range" : "toggle")}
				className="pointer-coarse:size-5"
			/>
		</span>
	);
}

/**
 * The bar over the foot of the tasks while some are selected: how many, and
 * what to do to all of them at once (one Undo takes it back).
 */
export function SelectionBar({
	tasks,
	onChange,
	onClear,
}: {
	tasks: Task[];
	onChange: (change: SelectionChange) => void;
	onClear: () => void;
}) {
	const { t } = useTranslation("tasks");
	const { cycles, childrenByParent } = useActions();
	const [confirming, setConfirming] = useState(false);
	const open = cycles.filter((cycle) => cycle.state !== "completed");
	const count = tasks.length;
	const tops = tasks.filter((task) => !task.parentId);
	const chosen = new Set(tasks.map((task) => task.id));
	// Deleted with them, though not selected: their sub-tasks.
	const below = (task: Task): number =>
		(childrenByParent.get(task.id) ?? []).reduce(
			(sum, child) => sum + (chosen.has(child.id) ? 0 : 1) + below(child),
			0,
		);
	const extra = tasks.reduce((sum, task) => sum + below(task), 0);
	const trigger =
		"hover:bg-accent focus-visible:ring-ring data-[state=open]:bg-accent flex h-8 items-center gap-1.5 rounded-md px-2 text-sm outline-none focus-visible:ring-2 disabled:pointer-events-none disabled:opacity-50 pointer-coarse:h-10";
	return (
		<div
			role="toolbar"
			aria-label={t("selection.label")}
			data-selection-bar
			className="bg-popover text-popover-foreground pointer-events-auto flex max-w-full items-center gap-0.5 overflow-x-auto rounded-lg border p-1 shadow-lg"
		>
			<span className="px-2 text-sm whitespace-nowrap tabular-nums" aria-live="polite">
				{t("selection.count", { count, formatted: formatNumber(count) })}
			</span>
			<span aria-hidden className="bg-border mx-0.5 h-5 w-px shrink-0" />
			<DropdownMenu>
				<DropdownMenuTrigger className={trigger}>
					<StatusIcon status="inProgress" />
					<span className="@max-[520px]:sr-only">{t("selection.status")}</span>
					<ChevronDown aria-hidden className="text-muted-foreground size-3.5" />
				</DropdownMenuTrigger>
				<DropdownMenuContent side="top">
					{STATUSES.map((status) => (
						<DropdownMenuItem key={status} onSelect={() => onChange({ kind: "status", status })}>
							<StatusIcon status={status} />
							{t(`status.${status}`)}
						</DropdownMenuItem>
					))}
				</DropdownMenuContent>
			</DropdownMenu>
			<DropdownMenu>
				<DropdownMenuTrigger className={trigger}>
					<PriorityIcon priority="high" />
					<span className="@max-[520px]:sr-only">{t("selection.priority")}</span>
					<ChevronDown aria-hidden className="text-muted-foreground size-3.5" />
				</DropdownMenuTrigger>
				<DropdownMenuContent side="top">
					{PRIORITIES.toReversed().map((priority) => (
						<DropdownMenuItem
							key={priority}
							onSelect={() => onChange({ kind: "priority", priority })}
						>
							<PriorityIcon priority={priority} />
							{t(`priority.${priority}`)}
						</DropdownMenuItem>
					))}
				</DropdownMenuContent>
			</DropdownMenu>
			<DropdownMenu>
				<DropdownMenuTrigger className={trigger} disabled={!tops.length}>
					<CalendarRange aria-hidden className="size-4" />
					<span className="@max-[520px]:sr-only">{t("selection.cycle")}</span>
					<ChevronDown aria-hidden className="text-muted-foreground size-3.5" />
				</DropdownMenuTrigger>
				<DropdownMenuContent side="top">
					{open.map((cycle) => (
						<DropdownMenuItem
							key={cycle.id}
							onSelect={() => onChange({ kind: "cycle", cycleId: cycle.id })}
						>
							<span className="truncate">{cycle.name}</span>
						</DropdownMenuItem>
					))}
					{open.length ? <DropdownMenuSeparator /> : null}
					<DropdownMenuItem onSelect={() => onChange({ kind: "cycle", cycleId: null })}>
						<Inbox />
						{t("cycle.backlog")}
					</DropdownMenuItem>
					{tops.length < count ? (
						<DropdownMenuItem disabled className="max-w-64 text-xs whitespace-normal">
							{t("selection.followParent", { count: count - tops.length })}
						</DropdownMenuItem>
					) : null}
				</DropdownMenuContent>
			</DropdownMenu>
			<button
				type="button"
				className={cn(trigger, "text-destructive")}
				onClick={() => setConfirming(true)}
			>
				<Trash2 aria-hidden className="size-4" />
				<span className="@max-[520px]:sr-only">{t("selection.delete")}</span>
			</button>
			<span aria-hidden className="bg-border mx-0.5 h-5 w-px shrink-0" />
			<button
				type="button"
				aria-label={t("selection.clear")}
				title={t("selection.clear")}
				className={cn(trigger, "text-muted-foreground px-1.5")}
				onClick={onClear}
			>
				<X aria-hidden className="size-4" />
			</button>
			<ConfirmDialog
				open={confirming}
				onOpenChange={setConfirming}
				title={t("selection.deleteTitle", { count })}
				description={
					extra
						? t("selection.deleteWithSubtasks", { count: extra })
						: t("selection.deleteBody", { count })
				}
				action={t("selection.delete")}
				destructive
				onConfirm={() => {
					setConfirming(false);
					onChange({ kind: "delete" });
				}}
			/>
		</div>
	);
}
