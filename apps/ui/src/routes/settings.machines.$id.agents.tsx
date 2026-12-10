import { createFileRoute, redirect } from "@tanstack/react-router";

import { MachineAgentsPage } from "@/modules/machines";

interface Search {
	/** An agent to open: older links named it here; it has its own page now. */
	agent?: string;
}

/** A machine's agents; each opens its own page. */
export const Route = createFileRoute("/settings/machines/$id/agents")({
	validateSearch: (search: Record<string, unknown>): Search => ({
		agent: typeof search.agent === "string" ? search.agent : undefined,
	}),
	beforeLoad: ({ params, search }) => {
		if (search.agent)
			throw redirect({
				to: "/settings/machines/$id/agents/$agent",
				params: { id: params.id, agent: search.agent },
				replace: true,
			});
	},
	component: AgentsRoute,
});

function AgentsRoute() {
	const { id } = Route.useParams();
	const navigate = Route.useNavigate();
	return (
		<MachineAgentsPage
			id={id}
			onSelect={(agent) =>
				void navigate({ to: "/settings/machines/$id/agents/$agent", params: { id, agent } })
			}
		/>
	);
}
