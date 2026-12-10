import type { ComponentType } from "react";

import { AgentPage, MachineAgents } from "@/modules/machines/agents";
import { useMachine } from "@/modules/machines/machine/api";
import { MachineSection } from "@/modules/machines/machine/components/machine-section";
import { useTranslation } from "@/shared/i18n";

/** A machine's Agents tab: every agent there, each opening its own page. */
export function MachineAgentsPage({
	id,
	onSelect,
}: {
	id: string;
	/** Opens an agent's page. */
	onSelect: (agent: string) => void;
}) {
	const { t } = useTranslation("machines");
	const { data: machine } = useMachine(id);
	if (!machine) return null;
	return (
		<MachineSection
			id="agents"
			title={t("agentsPage.title")}
			description={t("agentsPage.description")}
		>
			<MachineAgents machine={machine} onSelect={onSelect} />
		</MachineSection>
	);
}

/** One agent on a machine: its own page under the machine's Agents tab. */
export function MachineAgentPage({
	id,
	agent,
	Models,
	onBack,
}: {
	id: string;
	agent: string;
	Models?: ComponentType<{ machineId: string; agent: string }>;
	onBack: () => void;
}) {
	const { data: machine } = useMachine(id);
	if (!machine) return null;
	return <AgentPage machine={machine} agent={agent} Models={Models} onBack={onBack} />;
}
