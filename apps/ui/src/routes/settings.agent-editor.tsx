import { createFileRoute, redirect } from "@tanstack/react-router";

// The agent editor's settings moved to the Sessions feature's page.
export const Route = createFileRoute("/settings/agent-editor")({
	beforeLoad: () => {
		throw redirect({ to: "/settings/features/$id", params: { id: "sessions" }, replace: true });
	},
});
