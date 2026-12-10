import { ArrowLeft } from "lucide-react";
import type { ComponentType } from "react";

import { AgentDetails } from "@/modules/machines/agents/components/agent-details";
import { AgentIcon } from "@/modules/machines/agents/components/agent-icon";
import { useAgentViews } from "@/modules/machines/agents/components/machine-agents";
import { agentLabel, stateOf } from "@/modules/machines/agents/model";
import type { Machine } from "@/shared/api/generated/ahab.schemas";
import { useTranslation } from "@/shared/i18n";
import { Button } from "@/shared/ui/button";

/** One agent on a machine, on its own page, with the way back to the list. */
export function AgentPage({
	machine,
	agent,
	Models,
	onBack,
}: {
	machine: Machine;
	agent: string;
	Models?: ComponentType<{ machineId: string; agent: string }>;
	onBack: () => void;
}) {
	const { t } = useTranslation("machines");
	const { agents, views } = useAgentViews(machine);
	const view = views.find((item) => item.status.agent === agent);
	return (
		<div className="space-y-6">
			<Button variant="ghost" size="xs" className="-ml-2" onClick={onBack}>
				<ArrowLeft aria-hidden />
				{t("agentPage.back")}
			</Button>
			<header className="flex items-start gap-3">
				<AgentIcon agent={agent} className="mt-1 size-6" />
				<div className="min-w-0">
					<h2 className="text-heading text-lg font-bold">
						{view?.status.label ?? agentLabel(agent)}
					</h2>
					{view && (
						<p className="text-muted-foreground text-sm">{stateOf(view.status.state).word}</p>
					)}
				</div>
			</header>
			{agents.isPending && (
				<p className="text-muted-foreground text-sm" role="status">
					{t("agents.loading")}
				</p>
			)}
			{agents.isError && (
				<p role="alert" className="text-destructive text-sm">
					{t("agents.loadFailed", { message: agents.error.message })}
				</p>
			)}
			{agents.data && !view && (
				<p className="text-muted-foreground text-sm">
					{t("agentPage.notFound", { machine: machine.name })}
				</p>
			)}
			{view && <AgentDetails view={view} machine={machine} Models={Models} onRemoved={onBack} />}
		</div>
	);
}
