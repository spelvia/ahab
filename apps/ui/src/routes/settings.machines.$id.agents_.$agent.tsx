import { createFileRoute } from "@tanstack/react-router";

import { MachineAgentPage } from "@/modules/machines";
import { AgentModels } from "@/modules/sessions";

/** One agent on a machine: what it is, its plan, models, skills and system prompt. */
export const Route = createFileRoute("/settings/machines/$id/agents_/$agent")({
	component: AgentRoute,
});

function AgentRoute() {
	const { id, agent } = Route.useParams();
	const navigate = Route.useNavigate();
	return (
		<MachineAgentPage
			id={id}
			agent={agent}
			Models={AgentModels}
			onBack={() => void navigate({ to: "/settings/machines/$id/agents", params: { id } })}
		/>
	);
}
