import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { expect, it } from "vitest";

import { AgentEditorSettings } from "@/modules/platform/setting/components/agent-editor-settings";
import { EditorSettings } from "@/modules/platform/setting/components/editor-settings";
import { changeAppearance } from "@/shared/appearance";
import { mockServer } from "@/testing/mock-server";
import { renderWithQuery } from "@/testing/render";

const kept = () => JSON.parse(localStorage.getItem("ahab.preferences.v1") ?? "{}").appearance;

const field = (name: string, kind: "boolean" | "choice") => ({
	name,
	description: `${name} described`,
	perProject: false,
	...(kind === "boolean"
		? { kind, default: false }
		: { kind, default: "queue", options: ["queue", "interrupt"] }),
});

function serve() {
	mockServer.use(
		http.get("*/api/v1/settings/editor", () =>
			HttpResponse.json({
				section: "editor",
				fields: [
					field("vim", "boolean"),
					field("chatWhileWorking", "choice"),
					field("chatVim", "boolean"),
				],
				values: { vim: false, chatWhileWorking: "queue", chatVim: false },
				server: {},
			}),
		),
	);
}

it("keeps what opens in the transcript and the session usage choices on this device", async () => {
	changeAppearance({
		expandThinking: false,
		expandCommands: false,
		expandCommandOutput: true,
		expandFileChanges: false,
		showCost: true,
		showTokens: true,
	});
	serve();
	renderWithQuery(<AgentEditorSettings />);
	await userEvent.click(screen.getByRole("switch", { name: "Thinking" }));
	await userEvent.click(screen.getByRole("switch", { name: "Commands" }));
	await userEvent.click(screen.getByRole("switch", { name: "Its output" }));
	await userEvent.click(screen.getByRole("switch", { name: "File changes" }));
	await userEvent.click(screen.getByRole("switch", { name: "Show session cost" }));
	await userEvent.click(screen.getByRole("switch", { name: "Show token usage" }));
	expect(kept()).toMatchObject({
		expandThinking: true,
		expandCommands: true,
		expandCommandOutput: false,
		expandFileChanges: true,
		showCost: false,
		showTokens: false,
	});
});

it("shows the composer's fields here, and only here", async () => {
	serve();
	const page = renderWithQuery(<AgentEditorSettings />);
	expect(await screen.findByText("Vim key bindings in the chat composer")).toBeInTheDocument();
	expect(screen.getByText("Messages sent while the agent works")).toBeInTheDocument();
	expect(screen.queryByText("Vim key bindings")).not.toBeInTheDocument();
	page.unmount();
	renderWithQuery(<EditorSettings />);
	expect(await screen.findByText("Vim key bindings")).toBeInTheDocument();
	expect(screen.queryByText("Vim key bindings in the chat composer")).not.toBeInTheDocument();
});
