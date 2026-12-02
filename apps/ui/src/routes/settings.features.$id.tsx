import { createFileRoute } from "@tanstack/react-router";

import { FeaturePage } from "@/modules/platform";
import { TaskLabelSettings, TaskSessionSettings } from "@/modules/tasks";

export const Route = createFileRoute("/settings/features/$id")({
	component: FeatureRoute,
});

function FeatureRoute() {
	const { id } = Route.useParams();
	return (
		<FeaturePage key={id} id={id}>
			{id === "tasks" ? (
				<>
					<TaskLabelSettings />
					<TaskSessionSettings />
				</>
			) : null}
		</FeaturePage>
	);
}
