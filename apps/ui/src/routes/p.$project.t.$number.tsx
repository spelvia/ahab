import { createFileRoute } from "@tanstack/react-router";

/** The project workbench focuses Tasks and resolves this project's task number. */
export const Route = createFileRoute("/p/$project/t/$number")({
	component: () => null,
});
