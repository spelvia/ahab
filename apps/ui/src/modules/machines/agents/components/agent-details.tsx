import type { ComponentType, ReactNode } from "react";

import { RemoveAgentButton } from "@/modules/machines/agents/components/agent-catalog";
import { AgentPrompt } from "@/modules/machines/agents/components/agent-prompt";
import { AgentSkills, SKILLED_AGENTS } from "@/modules/machines/agents/components/agent-skills";
import { AgentUpdateLine } from "@/modules/machines/agents/components/agent-update";
import { type AgentView, installed, signInCommand, stateOf } from "@/modules/machines/agents/model";
import { UsageWindows } from "@/modules/machines/usage";
import type { Machine } from "@/shared/api/generated/ahab.schemas";
import { agoInWords } from "@/shared/format";
import { Trans, useTranslation } from "@/shared/i18n";
import { CopyButton } from "@/shared/ui/copy-button";

type ModelsList = ComponentType<{ machineId: string; agent: string }>;

/**
 * Everything about one agent on a machine, on its own page: what needs
 * doing first, then what it is and what it may use (version, program,
 * account, plan limits, models) beside how it is set up (skills, system
 * prompt).
 */
export function AgentDetails({
	view,
	machine,
	Models,
	onRemoved,
}: {
	view: AgentView;
	machine: Machine;
	Models?: ModelsList;
	onRemoved: () => void;
}) {
	const { t } = useTranslation("machines");
	const { status, update, usage } = view;
	const added = status.agent.startsWith("acp:") || status.agent.startsWith("custom:");
	const command = status.state === "notSignedIn" ? signInCommand(status.agent) : undefined;
	return (
		<div className="space-y-8 text-sm">
			{status.state !== "ready" && status.state !== "notInstalled" && (
				<p className="border-warning/45 bg-warning/10 rounded-md border px-3 py-2">
					{command ? (
						<Trans
							t={t}
							i18nKey="agentDetails.signIn"
							values={{ command, machine: machine.name }}
							components={{ code: <code className="font-mono text-xs" /> }}
						/>
					) : (
						(status.detail ?? stateOf(status.state).word)
					)}
				</p>
			)}
			{status.state === "notInstalled" && (
				<p className="text-muted-foreground">
					{status.detail
						? t("agentDetails.notInstalledBecause", {
								agent: status.label,
								machine: machine.name,
								detail: status.detail,
							})
						: t("agentDetails.notInstalled", { agent: status.label, machine: machine.name })}
				</p>
			)}
			{status.state === "ready" && status.detail && (
				<p className="border-border bg-muted/40 rounded-md border px-3 py-2">{status.detail}</p>
			)}
			{added && (
				<p className="flex flex-wrap items-center gap-2">
					<span className="text-muted-foreground text-xs">
						{status.agent.startsWith("custom:")
							? t("agentDetails.custom")
							: t("agentDetails.registry")}
					</span>
					<RemoveAgentButton
						machine={machine}
						agent={status.agent}
						name={status.label}
						onRemoved={onRemoved}
					/>
				</p>
			)}

			<div className="grid gap-x-10 gap-y-8 lg:grid-cols-2">
				<div className="min-w-0 space-y-8">
					{installed(view) && (
						<DetailSection title={t("agentDetails.about")}>
							<dl className="divide-border divide-y">
								<Item label={t("agentDetails.version")}>
									{update ? (
										<AgentUpdateLine machine={machine} update={update} />
									) : (
										<span className="font-mono text-xs">
											{status.version ?? t("agentDetails.unknownVersion")}
										</span>
									)}
								</Item>
								{status.path && (
									<Item label={t("agentDetails.program")}>
										<span className="flex min-w-0 items-center gap-1">
											<span className="truncate font-mono text-xs" title={status.path}>
												{status.path}
											</span>
											<CopyButton text={status.path} label={t("agentDetails.pathCopy")} />
										</span>
									</Item>
								)}
								{(status.account || usage?.plan) && (
									<Item label={t("agentDetails.account")}>
										{[status.account, usage?.plan].filter(Boolean).join(" · ")}
									</Item>
								)}
								<Item label={t("agentDetails.checked")}>{agoInWords(status.checkedAt)}</Item>
							</dl>
						</DetailSection>
					)}

					{usage && (
						<DetailSection title={t("agentDetails.planLimits")}>
							<UsageWindows usage={usage} />
						</DetailSection>
					)}

					{status.state === "ready" && Models && (
						<DetailSection title={t("agentDetails.models")}>
							<Models machineId={machine.id} agent={status.agent} />
						</DetailSection>
					)}
				</div>

				<div className="min-w-0 space-y-8">
					{installed(view) && SKILLED_AGENTS.includes(status.agent) && (
						<DetailSection title={t("agentDetails.skills")}>
							<AgentSkills machine={machine} agent={status.agent} />
						</DetailSection>
					)}

					{installed(view) && SKILLED_AGENTS.includes(status.agent) && (
						<DetailSection title={t("agentDetails.systemPrompt")}>
							<AgentPrompt agent={status.agent} />
						</DetailSection>
					)}
				</div>
			</div>
		</div>
	);
}

function DetailSection({ title, children }: { title: string; children: ReactNode }) {
	return (
		<section className="space-y-2">
			<h3 className="text-muted-foreground text-xs font-medium tracking-wide uppercase">{title}</h3>
			{children}
		</section>
	);
}

function Item({ label, children }: { label: string; children: ReactNode }) {
	return (
		<div className="grid gap-1 py-2 sm:grid-cols-[6rem_minmax(0,1fr)] sm:gap-3">
			<dt className="text-muted-foreground">{label}</dt>
			<dd className="min-w-0">{children}</dd>
		</div>
	);
}
