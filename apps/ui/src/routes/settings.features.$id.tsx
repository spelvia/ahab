import { createFileRoute } from "@tanstack/react-router";

import { FeaturePage } from "@/modules/platform";

export const Route = createFileRoute("/settings/features/$id")({
	component: FeatureRoute,
});

function FeatureRoute() {
	const { id } = Route.useParams();
	return <FeaturePage key={id} id={id} />;
}
