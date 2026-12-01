import { createFileRoute, redirect } from "@tanstack/react-router";

// The editor's settings moved to the Files feature's page.
export const Route = createFileRoute("/settings/editor")({
	beforeLoad: () => {
		throw redirect({ to: "/settings/features/$id", params: { id: "files" }, replace: true });
	},
});
