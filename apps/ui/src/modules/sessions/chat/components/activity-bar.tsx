import { cn } from "cn";
import { Bot, ChevronRight, ListTodo, SquareTerminal } from "lucide-react";
import { type ReactNode, useId, useState } from "react";

import { shellSummary, unwrapShell } from "@/modules/sessions/chat/components/command-text";
import { PlanSteps, type Step } from "@/modules/sessions/chat/components/plan-progress";
import {
	active,
	agentName,
	type ObservedAgent,
	type ObservedTask,
	type StopState,
} from "@/modules/sessions/chat/model";
import { formatNumber, useTranslation } from "@/shared/i18n";
import { PopoverSheet } from "@/shared/ui/popover-sheet";

/**
 * Above the composer, one line for the side work of the agent shown
 * (Stubb's observation) and its plan: a chip each for the plan, the
 * subagents and the background tasks, saying how far along or how many are
 * at work. A chip opens its list; nothing opens by itself, so the
 * conversation keeps its room.
 */
export function ActivityBar({
	plan,
	agents,
	tasks,
	activity,
	stops,
	onOpenAgent,
	onOpenTask,
	onStopAgent,
	onStopTask,
	chatId,
}: {
	/** The chat whose side work it is: its lists' Completed stays as left. */
	chatId?: string;
	/** The plan the agent works through, while it works. */
	plan?: Step[];
	agents: readonly ObservedAgent[];
	tasks: readonly ObservedTask[];
	/** What a subagent does now (its latest tool's target). */
	activity?: (id: string) => string | undefined;
	/** Where stopping each stands, by ID. */
	stops?: Readonly<Record<string, StopState>>;
	onOpenAgent: (agent: ObservedAgent) => void;
	onOpenTask: (task: ObservedTask) => void;
	/** Stops one; `name` says which, for what it reports. */
	onStopAgent?: (id: string, name: string) => void;
	onStopTask?: (id: string, name: string) => void;
}) {
	const { t } = useTranslation("sessions");
	if (!plan?.length && !agents.length && !tasks.length) return null;
	return (
		<div
			role="group"
			aria-label={t("activity.bar")}
			className="mb-2.5 flex h-8 min-w-0 items-center gap-1.5 overflow-x-auto sm:mb-2"
		>
			{plan?.length ? <PlanChip steps={plan} /> : null}
			{agents.length ? (
				<AgentsChip
					chatId={chatId}
					agents={agents}
					activity={activity}
					stops={stops}
					onOpen={onOpenAgent}
					onStop={onStopAgent}
				/>
			) : null}
			{tasks.length ? (
				<TasksChip
					chatId={chatId}
					tasks={tasks}
					stops={stops}
					onOpen={onOpenTask}
					onStop={onStopTask}
				/>
			) : null}
		</div>
	);
}

/** A chip of the bar: what it sums up, and its list a tap away. */
function Chip({
	icon,
	summary,
	label,
	title,
	busy,
	warning = false,
	open,
	onOpenChange,
	children,
}: {
	icon: ReactNode;
	/** What the chip shows. */
	summary: ReactNode;
	/** Its accessible name: what it sums up and that it opens. */
	label: string;
	/** Its list's heading. */
	title: string;
	busy: boolean;
	/** A stop in its list failed, timed out or is unconfirmed. */
	warning?: boolean;
	open: boolean;
	onOpenChange: (open: boolean) => void;
	children: ReactNode;
}) {
	const { t } = useTranslation("sessions");
	return (
		<PopoverSheet
			title={title}
			label={warning ? t("activity.stopProblem", { label }) : label}
			open={open}
			onOpenChange={onOpenChange}
			align="start"
			side="top"
			triggerClassName={cn(
				"border-border bg-card/60 text-muted-foreground hover:text-foreground hover:bg-accent focus-visible:ring-ring data-[state=open]:bg-accent data-[state=open]:text-foreground flex h-7 max-w-full min-w-0 shrink-0 items-center gap-1.5 rounded-full border px-2.5 text-xs whitespace-nowrap outline-none focus-visible:ring-2",
				busy && "border-success/40",
				warning && "border-warning/60",
			)}
			contentClassName="w-80 max-w-[calc(100vw-1rem)] p-0"
			trigger={
				<>
					{icon}
					<span className="min-w-0 truncate">{summary}</span>
					{warning ? (
						<span className="bg-warning size-1.5 shrink-0 rounded-full" aria-hidden />
					) : busy ? (
						<span
							className="bg-success size-1.5 shrink-0 rounded-full motion-safe:animate-pulse"
							aria-hidden
						/>
					) : null}
				</>
			}
		>
			<p className="text-muted-foreground border-border hidden border-b px-3 py-2 text-xs font-medium sm:block">
				{title}
			</p>
			<div className="max-h-[min(24rem,60vh)] overflow-auto text-xs">{children}</div>
		</PopoverSheet>
	);
}

/** A stop that did not go through: failed, timed out, or not confirmed. */
function troubled(state: StopState | undefined): boolean {
	return (
		state?.phase === "failed" ||
		state?.phase === "timedOut" ||
		(state?.phase === "stopping" && Boolean(state.unconfirmed))
	);
}

/** The plan: how many steps are done, and the one under way. */
function PlanChip({ steps }: { steps: Step[] }) {
	const { t } = useTranslation("sessions");
	const [open, setOpen] = useState(false);
	const done = steps.filter((step) => step.state === "complete").length;
	const now = steps.find((step) => step.state === "active")?.text;
	const counts = { done: formatNumber(done), total: formatNumber(steps.length) };
	return (
		<Chip
			icon={<ListTodo className="size-3.5 shrink-0" aria-hidden />}
			summary={
				<>
					{t("activity.plan", counts)}
					{now ? (
						<span className="text-foreground ml-1.5 hidden max-w-64 truncate sm:inline">{now}</span>
					) : null}
				</>
			}
			// On phones the step is not shown: it is said.
			label={
				now
					? t("activity.planNowLabel", { ...counts, count: steps.length, step: now })
					: t("activity.planLabel", { ...counts, count: steps.length })
			}
			title={t("conversation.plan")}
			busy={false}
			open={open}
			onOpenChange={setOpen}
		>
			<PlanSteps steps={steps} className="text-muted-foreground px-3 py-2" />
		</Chip>
	);
}

/** The subagents of the agent shown; choosing one shows its conversation. */
function AgentsChip({
	chatId,
	agents,
	activity,
	stops,
	onOpen,
	onStop,
}: {
	chatId?: string;
	agents: readonly ObservedAgent[];
	activity?: (id: string) => string | undefined;
	stops?: Readonly<Record<string, StopState>>;
	onOpen: (agent: ObservedAgent) => void;
	onStop?: (id: string, name: string) => void;
}) {
	const { t } = useTranslation("sessions");
	const [open, setOpen] = useState(false);
	const busy = agents.filter((agent) => active(agent.status)).length;
	const summary = busy
		? t("activity.agentsRunning", { count: agents.length, running: formatNumber(busy) })
		: t("activity.agentsDone", { count: agents.length });
	return (
		<Chip
			icon={<Bot className="size-3.5 shrink-0" aria-hidden />}
			summary={summary}
			label={t("activity.showList", { summary })}
			title={t("activity.agentsTitle")}
			busy={busy > 0}
			warning={agents.some((agent) => troubled(stops?.[agent.id]))}
			open={open}
			onOpenChange={setOpen}
		>
			<SubagentList
				chatId={chatId}
				agents={agents}
				activity={activity}
				stops={stops}
				onStop={onStop}
				onOpen={(agent) => {
					setOpen(false);
					onOpen(agent);
				}}
			/>
		</Chip>
	);
}

/** The background tasks; choosing one shows its output. */
function TasksChip({
	chatId,
	tasks,
	stops,
	onOpen,
	onStop,
}: {
	chatId?: string;
	tasks: readonly ObservedTask[];
	stops?: Readonly<Record<string, StopState>>;
	onOpen: (task: ObservedTask) => void;
	onStop?: (id: string, name: string) => void;
}) {
	const { t } = useTranslation("sessions");
	const [open, setOpen] = useState(false);
	const busy = tasks.filter((task) => active(task.status)).length;
	const summary = busy
		? t("activity.tasksRunning", { count: busy })
		: t("activity.tasksDone", { count: tasks.length });
	return (
		<Chip
			icon={<SquareTerminal className="size-3.5 shrink-0" aria-hidden />}
			summary={summary}
			label={t("activity.showList", { summary })}
			title={t("activity.tasksTitle")}
			busy={busy > 0}
			warning={tasks.some((task) => troubled(stops?.[task.id]))}
			open={open}
			onOpenChange={setOpen}
		>
			<TaskList
				chatId={chatId}
				tasks={tasks}
				stops={stops}
				onStop={onStop}
				onOpen={(task) => {
					setOpen(false);
					onOpen(task);
				}}
			/>
		</Chip>
	);
}

/**
 * Subagents at work on top; the finished ones (failed and stopped too) under
 * Completed, folded while some still work.
 */
export function SubagentList({
	agents,
	onOpen,
	onStop,
	activity,
	stops,
	chatId,
}: {
	activity?: (id: string) => string | undefined;
	/** Stops one; `name` says which, for what it reports. */
	onStop?: (id: string, name: string) => void;
	/** Where stopping each stands, by ID. */
	stops?: Readonly<Record<string, StopState>>;
	agents: readonly ObservedAgent[];
	onOpen: (agent: ObservedAgent) => void;
	/** The chat they belong to: Completed stays open or folded for it. */
	chatId?: string;
}) {
	const { t } = useTranslation("sessions");
	const row = (agent: ObservedAgent) => (
		<li key={agent.id} className="flex flex-wrap items-center">
			<button
				type="button"
				onClick={() => onOpen(agent)}
				title={t("activity.openAgent", { name: agentName(agent) })}
				className={cn(
					"hover:bg-accent focus-visible:bg-accent flex min-w-0 flex-1 items-start gap-2 px-3 py-2 text-left outline-none",
					!active(agent.status) && "opacity-60",
				)}
			>
				<Bot className="text-muted-foreground mt-0.5 size-3.5 shrink-0" aria-hidden />
				<span className="min-w-0 flex-1">
					<span className="text-heading">{agentName(agent)}</span>
					{agent.model ? <span className="text-muted-foreground"> · {agent.model}</span> : null}
					{activity?.(agent.id) || agent.description ? (
						<span className="text-muted-foreground block truncate">
							{activity?.(agent.id) || agent.description}
						</span>
					) : null}
				</span>
				<Status status={agent.status} />
				<ChevronRight className="text-muted-foreground mt-0.5 size-3.5 shrink-0" aria-hidden />
			</button>
			{onStop && active(agent.status) && (
				<StopButton
					label={t("activity.stop.agent", { name: agentName(agent) })}
					state={stops?.[agent.id]}
					stopping={agent.status === "stopping"}
					onStop={() => onStop(agent.id, agentName(agent))}
				/>
			)}
			<StopNotice state={stops?.[agent.id]} name={agentName(agent)} />
		</li>
	);
	return <Split items={agents} row={row} remember={chatId && `${chatId}:agents`} />;
}

/** Tasks, such as background commands, at work on top, then Completed; choosing one shows its output. */
export function TaskList({
	tasks,
	onOpen,
	onStop,
	stops,
	chatId,
}: {
	/** Stops one; `name` says which, for what it reports. */
	onStop?: (id: string, name: string) => void;
	/** Where stopping each stands, by ID. */
	stops?: Readonly<Record<string, StopState>>;
	tasks: readonly ObservedTask[];
	onOpen: (task: ObservedTask) => void;
	/** The chat they belong to: Completed stays open or folded for it. */
	chatId?: string;
}) {
	const { t } = useTranslation("sessions");
	const row = (task: ObservedTask) => (
		<li key={task.id} className="flex flex-wrap items-center">
			<button
				type="button"
				onClick={() => onOpen(task)}
				title={
					task.kind.type === "command"
						? unwrapShell(task.kind.command).script
						: t("activity.openTask")
				}
				className={cn(
					"hover:bg-accent focus-visible:bg-accent flex min-w-0 flex-1 items-start gap-2 px-3 py-2 text-left outline-none",
					!active(task.status) && "opacity-60",
				)}
			>
				<SquareTerminal className="text-muted-foreground mt-0.5 size-3.5 shrink-0" aria-hidden />
				<span className="min-w-0 flex-1">
					<span className={cn("block truncate", task.kind.type === "command" && "font-mono")}>
						{task.kind.type === "command" ? shellSummary(task.kind.command) : taskWhat(task)}
					</span>
					{task.description && task.kind.type === "command" ? (
						<span className="text-muted-foreground block truncate">{task.description}</span>
					) : null}
				</span>
				{task.background ? (
					<span className="text-muted-foreground border-border shrink-0 rounded border px-1">
						{t("activity.background")}
					</span>
				) : null}
				<Status status={task.status} />
			</button>
			{onStop && active(task.status) && (
				<StopButton
					label={t("activity.stop.task", { name: shortName(taskWhat(task)) })}
					state={stops?.[task.id]}
					stopping={task.status === "stopping"}
					onStop={() => onStop(task.id, shortName(taskWhat(task)))}
				/>
			)}
			<StopNotice state={stops?.[task.id]} name={shortName(taskWhat(task))} />
		</li>
	);
	return <Split items={tasks} row={row} remember={chatId && `${chatId}:tasks`} />;
}

/** Whether a chat's Completed is open, by chat and list, while the app runs. */
const completedOpen = new Map<string, boolean>();

/**
 * Items at work, then a Completed disclosure with the rest: folded while
 * any works, open when none does, until the reader says otherwise.
 */
function Split<Item extends { id: string; status: string }>({
	items,
	row,
	remember,
}: {
	items: readonly Item[];
	row: (item: Item) => ReactNode;
	/** Where its open state is kept; not kept without one. */
	remember?: string | false;
}) {
	const { t } = useTranslation("sessions");
	const id = useId();
	const working = items.filter((item) => active(item.status));
	const done = items.filter((item) => !active(item.status));
	const [chosen, setChosen] = useState(() => (remember ? completedOpen.get(remember) : undefined));
	const open = chosen ?? working.length === 0;
	const toggle = () => {
		setChosen(!open);
		if (remember) completedOpen.set(remember, !open);
	};
	return (
		<>
			{working.length ? <ul className="divide-border divide-y">{working.map(row)}</ul> : null}
			{done.length ? (
				<div className={cn(working.length > 0 && "border-border border-t")}>
					<button
						type="button"
						aria-expanded={open}
						aria-controls={id}
						onClick={toggle}
						className="text-muted-foreground hover:text-foreground hover:bg-accent focus-visible:bg-accent flex w-full items-center gap-1.5 px-3 py-2 text-left font-medium outline-none"
					>
						<ChevronRight
							className={cn("size-3.5 shrink-0 transition-transform", open && "rotate-90")}
							aria-hidden
						/>
						{t("activity.completed", { count: done.length })}
					</button>
					{open ? (
						<ul id={id} className="divide-border border-border divide-y border-t">
							{done.map(row)}
						</ul>
					) : null}
				</div>
			) : null}
		</>
	);
}

/** A name short enough to say: a long command is cut. */
function shortName(name: string): string {
	const flat = name.replace(/\s+/g, " ").trim();
	return flat.length > 60 ? `${flat.slice(0, 59)}…` : flat;
}

/** A row's Stop: named for what it stops; "Stopping…" while it stops. */
function StopButton({
	label,
	state,
	stopping,
	onStop,
}: {
	label: string;
	state: StopState | undefined;
	/** The agent reports it stopping. */
	stopping: boolean;
	onStop: () => void;
}) {
	const { t } = useTranslation("sessions");
	const busy = stopping || state?.phase === "stopping";
	return (
		<button
			type="button"
			aria-label={busy ? t("activity.stop.busy", { name: label }) : label}
			title={label}
			className="text-muted-foreground hover:text-destructive focus-visible:ring-ring min-h-11 shrink-0 rounded-md px-3 outline-none focus-visible:ring-2 disabled:opacity-60 sm:min-h-8"
			disabled={busy}
			onClick={onStop}
		>
			{t(busy ? "tools.stopping" : "composer.stop")}
		</button>
	);
}

/** Under a row: why it did not stop, or that the agent could not confirm it. */
function StopNotice({ state, name }: { state: StopState | undefined; name: string }) {
	const { t } = useTranslation("sessions");
	if (!state || (state.phase === "stopping" && !state.unconfirmed)) return null;
	if (state.phase === "failed")
		return (
			<p role="alert" className="text-destructive w-full px-3 pb-1.5">
				{state.message
					? t("activity.stop.rejectedBecause", { name, message: state.message })
					: t("activity.stop.rejected", { name })}
			</p>
		);
	return (
		<p role="status" className="text-muted-foreground w-full px-3 pb-1.5">
			{t(state.phase === "timedOut" ? "activity.stop.timedOut" : "activity.stop.unconfirmed", {
				name,
			})}
		</p>
	);
}

/** What a task runs: its command, its name, else what the agent said of it. */
export function taskWhat(task: ObservedTask): string {
	return task.kind.type === "command"
		? task.kind.command
		: task.kind.type === "other"
			? task.kind.name
			: (task.description ?? "");
}

const KNOWN = new Set([
	"pending",
	"running",
	"waiting",
	"paused",
	"stopping",
	"completed",
	"failed",
	"interrupted",
	"stopped",
	"closed",
]);

export function Status({ status }: { status: string }) {
	const { t } = useTranslation("sessions");
	return (
		<span
			className={cn(
				"shrink-0",
				status === "failed"
					? "text-destructive"
					: active(status)
						? "text-success"
						: "text-muted-foreground",
			)}
		>
			{KNOWN.has(status) ? t(`activity.status.${status as "running"}`) : status}
		</span>
	);
}
