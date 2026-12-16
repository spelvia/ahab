import { cn } from "cn";
import {
	ArrowDownWideNarrow,
	ArrowLeft,
	ArrowUpNarrowWide,
	ChevronLeft,
	ChevronRight,
	Import,
	RefreshCw,
} from "lucide-react";
import { useEffect, useEffectEvent, useId, useState } from "react";

import { AgentIcon, agentLabel } from "@/modules/machines";
import {
	useImportable,
	useImportJob,
	useImportSessions,
	useInvalidateImportable,
	useRefreshImportable,
} from "@/modules/sessions/import/api";
import type { PreviewedSession } from "@/modules/sessions/import/components/import-preview";
import {
	agentMark,
	type AgentPick,
	everythingMark,
	flipAgent,
	flipEverything,
	flipSession,
	isPicked,
	pickOf,
	type Picks,
	toSelections,
	totalPicked,
} from "@/modules/sessions/import/model";
import type {
	ImportableAgent,
	ImportableSession,
	ImportJob,
	ListImportableSessionsOrder as ImportOrder,
	ListImportableSessionsSort as ImportSort,
	Project,
} from "@/shared/api/generated/ahab.schemas";
import { ago } from "@/shared/format";
import { formatDate, formatNumber, useTranslation } from "@/shared/i18n";
import { Button } from "@/shared/ui/button";
import { Checkbox } from "@/shared/ui/checkbox";
import { IconButton } from "@/shared/ui/icon-button";
import { Switch } from "@/shared/ui/switch";

/** Sessions shown per page, per agent. */
const PAGE = 25;

/** A checkbox for all of something, some of it (a dash), or none. */
function Check({
	mark,
	label,
	disabled,
	onChange,
}: {
	mark: "all" | "some" | "none";
	label: string;
	disabled?: boolean;
	onChange: () => void;
}) {
	return (
		<Checkbox
			checked={mark === "all" ? true : mark === "some" ? "some" : false}
			onCheckedChange={onChange}
			disabled={disabled}
			label={label}
			className="size-3.5"
		/>
	);
}

/**
 * The Sessions panel while importing: each ready agent's sessions in the
 * project's folder, grouped by agent and a page at a time, to choose from
 * (all of them, an agent's, or some) and bring into Ahab. `onClose` goes
 * back to the project's sessions.
 */
export function ImportSessions({
	project,
	onClose,
	onPreview,
	previewing,
}: {
	project: Project;
	onClose: () => void;
	/** Shows a session's conversation in the main area. */
	onPreview?: (session: PreviewedSession) => void;
	/** The session shown there now (`<agent>:<id>`). */
	previewing?: string;
}) {
	const { t } = useTranslation("sessions");
	const [sort, setSort] = useState<ImportSort>("updated");
	const [order, setOrder] = useState<ImportOrder>("desc");
	// Each change of order or filter counts, so groups go back to their first page.
	const [view, setView] = useState(0);
	const [hideInAhab, setHideInAhab] = useState(true);
	const [picks, setPicks] = useState<Picks>({});
	const [job, setJob] = useState<ImportJob>();
	const [refreshing, setRefreshing] = useState(false);
	const overview = useImportable(project.id, { limit: 0 });
	const refresh = useRefreshImportable(project.id);
	const invalidate = useInvalidateImportable(project.id);
	const start = useImportSessions();
	const progress = useImportJob(project.id, job);
	const running = Boolean(progress.data && !progress.data.finished);
	const finished = progress.data?.finished;

	// Once it finishes, the imported sessions are no longer chosen (set while
	// rendering, so no render shows them chosen) and the lists show what is in
	// Ahab now.
	const [seenFinished, setSeenFinished] = useState(finished);
	if (finished !== seenFinished) {
		setSeenFinished(finished);
		if (finished) setPicks({});
	}
	const showImported = useEffectEvent(invalidate);
	useEffect(() => {
		if (finished) showImported();
	}, [finished]);

	const agents = overview.data?.agents ?? [];
	const importable = agents
		.filter((agent) => agent.state === "available")
		.map((agent) => ({ agent: agent.agent, importable: agent.importable }));
	const chosen = totalPicked(picks, importable);
	const nothingLeft = importable.every((agent) => agent.importable === 0);

	const reorder = (nextSort: ImportSort, nextOrder: ImportOrder) => {
		setSort(nextSort);
		setOrder(nextOrder);
		setView(view + 1);
	};

	return (
		<div className="flex min-h-full flex-col" data-import-list>
			<div className="flex items-center gap-1 px-2 pt-2 pb-1">
				<IconButton label={t("import.back")} onClick={onClose} className="size-7">
					<ArrowLeft className="size-4" />
				</IconButton>
				<h2 className="text-heading flex-1 truncate text-[0.8125rem] font-semibold">
					{t("import.title")}
				</h2>
				<IconButton
					label={t("import.refresh")}
					disabled={refreshing || running}
					onClick={() => {
						setRefreshing(true);
						void refresh().finally(() => setRefreshing(false));
					}}
					className="size-7"
				>
					<RefreshCw className={cn("size-3.5", refreshing && "animate-spin")} />
				</IconButton>
			</div>
			<p className="text-muted-foreground px-3 pb-2 text-xs">{t("import.description")}</p>

			<div className="border-border flex items-center gap-2 border-y px-3 py-1.5">
				<label className="flex min-w-0 flex-1 items-center gap-2 text-xs">
					<Check
						mark={everythingMark(picks, importable)}
						label={t("import.selectAll")}
						disabled={running || nothingLeft}
						onChange={() => setPicks(flipEverything(picks, importable))}
					/>
					<span className="truncate">{t("import.selectAll")}</span>
				</label>
				<select
					aria-label={t("import.sort.label")}
					className="bg-background focus-visible:ring-ring/50 h-6 rounded border-0 text-xs outline-none focus-visible:ring-2"
					value={sort}
					onChange={(event) => {
						const next = event.target.value as ImportSort;
						// Dates read newest first, names from A.
						reorder(next, next === "title" ? "asc" : "desc");
					}}
				>
					<option value="updated">{t("import.sort.updated")}</option>
					<option value="created">{t("import.sort.created")}</option>
					<option value="title">{t("import.sort.title")}</option>
				</select>
				<IconButton
					label={order === "desc" ? t("import.order.desc") : t("import.order.asc")}
					onClick={() => reorder(sort, order === "desc" ? "asc" : "desc")}
					className="size-6"
				>
					{order === "desc" ? (
						<ArrowDownWideNarrow className="size-3.5" />
					) : (
						<ArrowUpNarrowWide className="size-3.5" />
					)}
				</IconButton>
			</div>
			<label className="text-muted-foreground flex items-center justify-between gap-2 px-3 py-1.5 text-xs">
				{t("import.hideInAhab")}
				<Switch
					checked={hideInAhab}
					onCheckedChange={(next) => {
						setHideInAhab(next);
						setView(view + 1);
					}}
					label={t("import.hideInAhab")}
				/>
			</label>

			<div className="flex-1">
				{overview.isPending ? (
					<p className="text-muted-foreground px-3 py-2 text-xs">{t("import.loading")}</p>
				) : overview.isError ? (
					<p className="text-destructive px-3 py-2 text-xs">
						{t("import.failed", { message: overview.error.message })}
					</p>
				) : agents.length === 0 ? (
					<p className="text-muted-foreground px-3 py-2 text-xs">{t("import.noAgents")}</p>
				) : (
					agents.map((agent, index) => (
						<AgentGroup
							key={agent.agent}
							project={project.id}
							summary={agent}
							sort={sort}
							order={order}
							view={view}
							pending={hideInAhab}
							defaultOpen={index === 0}
							pick={pickOf(picks, agent.agent)}
							disabled={running}
							onPick={(pick) => setPicks({ ...picks, [agent.agent]: pick })}
							onPreview={onPreview}
							previewing={previewing}
						/>
					))
				)}
			</div>

			<div className="border-border bg-background sticky -bottom-4 space-y-1.5 border-t p-2 pb-6">
				{progress.data ? <Progress job={progress.data} /> : null}
				{start.error ? <p className="text-destructive text-xs">{start.error.message}</p> : null}
				{!running ? (
					<Button
						size="sm"
						className="w-full"
						disabled={chosen === 0 || start.isPending}
						onClick={() =>
							start.mutate(
								{ project: project.id, data: { agents: toSelections(picks, importable) } },
								{ onSuccess: setJob },
							)
						}
					>
						<Import />
						{chosen === 0
							? t("import.chooseSome")
							: t("import.start", { count: chosen, formatted: formatNumber(chosen) })}
					</Button>
				) : null}
			</div>
		</div>
	);
}

/** How far an import got, and what failed. */
function Progress({ job }: { job: ImportJob }) {
	const { t } = useTranslation("sessions");
	const done = job.imported + job.failed.length;
	return (
		<div className="space-y-1" role="status">
			<p className="text-xs">
				{job.finished
					? t("import.progress.done", {
							count: job.imported,
							formatted: formatNumber(job.imported),
						})
					: t("import.progress.running", {
							done: formatNumber(done),
							total: formatNumber(job.total),
						})}
			</p>
			{!job.finished ? (
				<div className="bg-muted h-1 overflow-hidden rounded-full">
					<div
						className="bg-primary h-full transition-[width] duration-300"
						style={{ width: `${job.total ? (done / job.total) * 100 : 100}%` }}
					/>
				</div>
			) : null}
			{job.failed.length > 0 ? (
				<details className="text-xs">
					<summary className="text-destructive cursor-pointer">
						{t("import.progress.failed", {
							count: job.failed.length,
							formatted: formatNumber(job.failed.length),
						})}
					</summary>
					<ul className="text-muted-foreground mt-1 max-h-32 space-y-0.5 overflow-auto">
						{job.failed.map((failure) => (
							<li key={`${failure.agent}:${failure.id}`} className="break-words">
								{failure.message}
							</li>
						))}
					</ul>
				</details>
			) : null}
		</div>
	);
}

/** One agent's sessions: its checkbox, a page of them, and its pager. */
function AgentGroup({
	project,
	summary,
	sort,
	order,
	view,
	pending,
	defaultOpen,
	pick,
	disabled,
	onPick,
	onPreview,
	previewing,
}: {
	project: string;
	summary: ImportableAgent;
	sort: ImportSort;
	order: ImportOrder;
	/** How many times the order or filter changed. */
	view: number;
	/** Only sessions not in Ahab yet. */
	pending: boolean;
	defaultOpen: boolean;
	pick: AgentPick;
	disabled: boolean;
	onPick: (pick: AgentPick) => void;
	onPreview?: (session: PreviewedSession) => void;
	previewing?: string;
}) {
	const { t } = useTranslation("sessions");
	const [paging, setPaging] = useState({ view, offset: 0 });
	const offset = paging.view === view ? paging.offset : 0;
	const setOffset = (next: number) => setPaging({ view, offset: next });
	const [open, setOpen] = useState(defaultOpen);
	const listId = useId();
	const available = summary.state === "available";
	const page = useImportable(project, {
		agent: summary.agent,
		sort,
		order,
		offset,
		limit: PAGE,
		pending,
	});
	const agent = page.data?.agents[0];
	const name = summary.label ?? agentLabel(summary.agent);
	const total = agent?.total ?? (pending ? summary.importable : summary.total);
	const pages = Math.max(1, Math.ceil(total / PAGE));
	const current = Math.floor(offset / PAGE) + 1;
	const chosen = agentMark(pick, summary.importable);

	return (
		<section className="border-border border-b">
			<div className="flex items-center gap-2 py-1.5 pr-2 pl-3">
				<Check
					mark={chosen}
					label={t("import.agent.selectAll", { agent: name })}
					disabled={!available || disabled || summary.importable === 0}
					onChange={() => onPick(flipAgent(pick, summary.importable))}
				/>
				<button
					type="button"
					className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
					aria-expanded={open}
					aria-controls={listId}
					onClick={() => setOpen(!open)}
				>
					<AgentIcon agent={summary.agent} className="size-3.5" />
					<span className="truncate text-[0.8125rem] font-medium">{name}</span>
					<span className="flex-1" />
					<span className="text-muted-foreground shrink-0 text-[0.6875rem] tabular-nums">
						{available
							? formatNumber(summary.importable)
							: summary.state === "unsupported"
								? t("import.agent.unsupportedShort")
								: t("import.agent.failedShort")}
					</span>
					<ChevronRight
						className={cn(
							"text-muted-foreground size-3.5 shrink-0 transition-transform",
							open && "rotate-90",
						)}
					/>
				</button>
			</div>
			{open ? (
				<div id={listId} className="pb-1">
					{summary.error ? (
						<p className="text-destructive px-3 py-1 text-xs break-words">{summary.error}</p>
					) : null}
					{summary.state === "unsupported" ? (
						<p className="text-muted-foreground px-3 py-1 text-xs">
							{t("import.agent.unsupported")}
						</p>
					) : null}
					{available && !summary.history ? (
						<p className="text-muted-foreground px-3 py-1 text-xs">{t("import.agent.noHistory")}</p>
					) : null}
					{available && summary.truncated ? (
						<p className="text-muted-foreground px-3 py-1 text-xs">{t("import.agent.truncated")}</p>
					) : null}
					{available && total === 0 ? (
						<p className="text-muted-foreground px-3 py-1 text-xs">
							{pending && summary.total > 0 ? t("import.agent.allInAhab") : t("import.agent.empty")}
						</p>
					) : null}
					{available && total > 0 ? (
						<>
							<ul className={cn(page.isPlaceholderData && "opacity-60")}>
								{(agent?.sessions ?? []).map((session) => (
									<SessionRow
										key={session.id}
										session={session}
										picked={isPicked(pick, session.id)}
										disabled={disabled}
										onFlip={() => onPick(flipSession(pick, session.id))}
										shown={previewing === `${summary.agent}:${session.id}`}
										onPreview={
											onPreview ? () => onPreview({ agent: summary.agent, ...session }) : undefined
										}
									/>
								))}
							</ul>
							{pages > 1 ? (
								<nav
									aria-label={t("import.pager.label", { agent: name })}
									className="text-muted-foreground flex items-center justify-between gap-1 px-3 pt-1 text-[0.6875rem] tabular-nums"
								>
									<IconButton
										label={t("import.pager.previous")}
										disabled={offset === 0}
										onClick={() => setOffset(Math.max(0, offset - PAGE))}
									>
										<ChevronLeft className="size-3.5" />
									</IconButton>
									<span>
										{t("import.pager.range", {
											from: formatNumber(offset + 1),
											to: formatNumber(Math.min(offset + PAGE, total)),
											total: formatNumber(total),
										})}
									</span>
									<IconButton
										label={t("import.pager.next")}
										disabled={current >= pages}
										onClick={() => setOffset(offset + PAGE)}
									>
										<ChevronRight className="size-3.5" />
									</IconButton>
								</nav>
							) : null}
						</>
					) : null}
				</div>
			) : null}
		</section>
	);
}

/** One stored session: its checkbox, name, and when it last changed. */
/** The next or previous row's preview button in the import list. */
function neighbour(from: HTMLElement, step: 1 | -1): HTMLButtonElement | undefined {
	const list = from.closest("[data-import-list]");
	if (!list) return undefined;
	const rows = [...list.querySelectorAll<HTMLButtonElement>("[data-import-row]")];
	return rows[rows.indexOf(from as HTMLButtonElement) + step];
}

/**
 * One stored session: its checkbox, then its name and when it last changed,
 * which show its conversation. ↑ and ↓ move to the next one and show it;
 * Space ticks it.
 */
function SessionRow({
	session,
	picked,
	disabled,
	onFlip,
	shown,
	onPreview,
}: {
	session: ImportableSession;
	picked: boolean;
	disabled: boolean;
	onFlip: () => void;
	/** Its conversation is the one shown. */
	shown: boolean;
	onPreview?: () => void;
}) {
	const { t } = useTranslation("sessions");
	const inAhab = Boolean(session.sessionId);
	const long = { dateStyle: "medium", timeStyle: "short" } as const;
	return (
		<li
			className={cn(
				"flex min-h-11 items-center gap-2 pr-3 pl-6 md:min-h-9",
				shown
					? "bg-accent text-heading"
					: picked && !inAhab
						? "bg-primary/10"
						: "hover:bg-accent/60",
				inAhab && !shown && "text-muted-foreground",
			)}
		>
			<Check
				mark={inAhab || picked ? "all" : "none"}
				label={session.name}
				disabled={inAhab || disabled}
				onChange={onFlip}
			/>
			<button
				type="button"
				data-import-row
				aria-current={shown || undefined}
				title={t("import.session.dates", {
					created: formatDate(session.createdAt, long),
					updated: formatDate(session.updatedAt, long),
				})}
				className="focus-visible:ring-ring flex min-w-0 flex-1 items-center gap-2 self-stretch rounded-sm py-1 text-left outline-none focus-visible:ring-1"
				onClick={() => (onPreview ? onPreview() : !inAhab && !disabled && onFlip())}
				onKeyDown={(event) => {
					if (event.key === "ArrowDown" || event.key === "ArrowUp") {
						event.preventDefault();
						const next = neighbour(event.currentTarget, event.key === "ArrowDown" ? 1 : -1);
						next?.focus();
						next?.click();
					} else if (event.key === " ") {
						event.preventDefault();
						if (!inAhab && !disabled) onFlip();
					}
				}}
			>
				<span className="min-w-0 flex-1">
					<span className="block truncate text-[0.8125rem]">{session.name}</span>
					<span className="text-muted-foreground flex items-center gap-1 text-[0.6875rem]">
						{inAhab ? (
							<span>{t("import.session.inAhab")}</span>
						) : session.active ? (
							<span className="text-warning">{t("import.session.active")}</span>
						) : session.model ? (
							<span className="truncate">{session.model}</span>
						) : null}
					</span>
				</span>
				<span className="text-muted-foreground shrink-0 text-[0.6875rem]">
					{ago(session.updatedAt)}
				</span>
			</button>
		</li>
	);
}
