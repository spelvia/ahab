import { Link } from "@tanstack/react-router";
import { cn } from "cn";
import { CircleCheck, LoaderCircle, RefreshCw } from "lucide-react";
import { useState } from "react";

import { useAgents, useAgentUpdates, useCheckAgentUpdates } from "@/modules/machines/agents/api";
import { AgentIcon } from "@/modules/machines/agents/components/agent-icon";
import { UpdateButton } from "@/modules/machines/agents/components/agent-update";
import { useMachine } from "@/modules/machines/machine";
import type { AgentStatus, AgentUpdate, Machine } from "@/shared/api/generated/ahab.schemas";
import { formatList, useTranslation } from "@/shared/i18n";
import { IconButton } from "@/shared/ui/icon-button";

/** Rows shown before the rest are folded away. */
const SHOWN = 4;

/** An agent, and what it needs from you, if anything. */
interface Row {
	agent: AgentStatus;
	update?: AgentUpdate;
	needs: boolean;
}

/**
 * A machine's coding agents at a glance, for a project's home: one line
 * each, the ones that need you first (a newer version, an update running or
 * failed, not signed in), at most a few, the rest folded into a count; when
 * all are fine, one line says so.
 */
export function AgentsHome({ machineId }: { machineId: string }) {
	const { t } = useTranslation("machines");
	const machine = useMachine(machineId).data;
	const agents = useAgents(machineId);
	const installed = (agents.data?.items ?? []).filter((agent) => agent.state !== "notInstalled");
	const updates = useAgentUpdates(machineId, installed.length > 0);
	const { check } = useCheckAgentUpdates(machineId);
	const [checking, setChecking] = useState(false);
	const [all, setAll] = useState(false);

	const rows: Row[] = installed.map((agent) => {
		const update = updates.data?.items.find((item) => item.agent === agent.agent);
		const needs =
			agent.state !== "ready" ||
			Boolean(update?.available) ||
			update?.run?.state === "running" ||
			update?.run?.state === "failed";
		return { agent, update, needs };
	});
	const needing = rows.filter((row) => row.needs);
	const fine = rows.filter((row) => !row.needs);
	const shown = all ? [...needing, ...fine] : needing.slice(0, SHOWN);
	const folded = rows.length - shown.length;

	return (
		<section aria-labelledby="agents-home" className="space-y-2">
			<div className="flex items-center gap-2">
				<h2 id="agents-home" className="text-heading flex-1 text-sm font-semibold">
					{t("agentsHome.title", { machine: machine?.name ?? "" })}
				</h2>
				<IconButton
					label={t("agentsHome.check")}
					disabled={checking || installed.length === 0}
					onClick={() => {
						setChecking(true);
						void check().finally(() => setChecking(false));
					}}
				>
					<RefreshCw className={cn("size-3.5", checking && "animate-spin")} />
				</IconButton>
				<Link
					to="/settings/machines/$id/agents"
					params={{ id: machineId }}
					search={{ agent: undefined }}
					className="text-muted-foreground hover:text-foreground text-xs underline-offset-4 hover:underline"
				>
					{t("agentsHome.settings")}
				</Link>
			</div>
			{agents.isPending ? (
				<p className="text-muted-foreground text-sm">{t("agentsHome.loading")}</p>
			) : installed.length === 0 ? (
				<p className="text-muted-foreground text-sm">{t("agentsHome.none")}</p>
			) : (
				<div className="border-border divide-border divide-y rounded-lg border text-sm">
					{shown.map((row) => (
						<AgentRow key={row.agent.agent} row={row} machine={machine} />
					))}
					{needing.length === 0 && !all ? (
						<p className="text-muted-foreground flex items-center gap-2 px-3 py-2">
							<CircleCheck className="text-success size-4 shrink-0" aria-hidden />
							<span className="min-w-0 flex-1 truncate">
								{updates.isPending
									? t("agentsHome.checking")
									: t("agentsHome.allFine", {
											count: rows.length,
											list: formatList(
												rows.map((row) =>
													[row.agent.label ?? row.agent.agent, row.agent.version]
														.filter(Boolean)
														.join(" "),
												),
												"unit",
											),
										})}
							</span>
							<FoldButton all={all} onToggle={() => setAll(!all)} />
						</p>
					) : folded > 0 || all ? (
						<p className="text-muted-foreground flex items-center gap-2 px-3 py-1.5 text-xs">
							<span className="flex-1">
								{all
									? null
									: needing.length > SHOWN
										? t("agentsHome.moreNeed", { count: needing.length - SHOWN })
										: t("agentsHome.moreFine", { count: fine.length })}
							</span>
							<FoldButton all={all} onToggle={() => setAll(!all)} />
						</p>
					) : null}
				</div>
			)}
		</section>
	);
}

function FoldButton({ all, onToggle }: { all: boolean; onToggle: () => void }) {
	const { t } = useTranslation("machines");
	return (
		<button
			type="button"
			onClick={onToggle}
			className="hover:text-foreground shrink-0 text-xs underline-offset-4 hover:underline"
		>
			{all ? t("agentsHome.showLess") : t("agentsHome.showAll")}
		</button>
	);
}

/** One agent on one line: its version, and what it needs, if anything. */
function AgentRow({ row, machine }: { row: Row; machine?: Machine }) {
	const { t } = useTranslation("machines");
	const { agent, update } = row;
	const run = update?.run;
	return (
		<div className="flex min-h-10 items-center gap-2 px-3 py-1.5">
			<AgentIcon agent={agent.agent} />
			<span className="truncate font-medium">{agent.label ?? agent.agent}</span>
			{agent.version ? (
				<span className="text-muted-foreground shrink-0 font-mono text-xs">{agent.version}</span>
			) : null}
			<span className="flex-1" />
			{run?.state === "running" ? (
				<span className="text-muted-foreground flex shrink-0 items-center gap-1 text-xs">
					<LoaderCircle className="size-3.5 animate-spin" aria-hidden />
					{t("agentsHome.updating", { version: update?.latest ?? "" })}
				</span>
			) : agent.state !== "ready" ? (
				<span className="text-warning shrink-0 text-xs">
					{t(`agentsHome.state.${agent.state}`)}
				</span>
			) : update?.available ? (
				<>
					{run?.state === "failed" ? (
						<span
							className="text-destructive shrink-0 text-xs"
							title={run.error ?? run.result?.output ?? undefined}
						>
							{t("agentsHome.failed")}
						</span>
					) : null}
					<span className="text-primary shrink-0 font-mono text-xs">→ {update.latest}</span>
					{update.canUpdate && machine ? (
						<UpdateButton machine={machine} update={update} />
					) : (
						<span className="text-muted-foreground shrink-0 text-xs" title={update.command}>
							{t("agentsHome.updateElsewhere")}
						</span>
					)}
				</>
			) : run?.state === "succeeded" ? (
				<span className="text-success shrink-0 text-xs">
					{t("agentsHome.updated", { version: run.result?.after ?? agent.version ?? "" })}
				</span>
			) : update?.latest ? (
				<span className="text-muted-foreground shrink-0 text-xs">{t("agentsHome.upToDate")}</span>
			) : null}
		</div>
	);
}
