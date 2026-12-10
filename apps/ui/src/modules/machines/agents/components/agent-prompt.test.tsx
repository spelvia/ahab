import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";

import { AgentPrompt } from "@/modules/machines/agents/components/agent-prompt";
import type { ChangeSettingsBody, Settings } from "@/shared/api/generated/ahab.schemas";
import { getAgentInstructionsMockHandler } from "@/shared/api/generated/machines-agents/machines-agents.msw";
import {
	getChangeSettingsMockHandler,
	getGetSettingsMockHandler,
} from "@/shared/api/generated/platform-setting/platform-setting.msw";
import { mockServer } from "@/testing/mock-server";
import { renderWithQuery } from "@/testing/render";

const settings = (codexPrompt: string): Settings => ({
	section: "agents",
	fields: [],
	server: { codexPrompt },
	values: { claudeCodePrompt: "", codexPrompt, piPrompt: "" },
});

describe("AgentPrompt", () => {
	it("shows Ahab's instructions and saves the agent's own text", async () => {
		const user = userEvent.setup();
		let sent: ChangeSettingsBody | undefined;
		mockServer.use(
			getAgentInstructionsMockHandler({ ahab: "You are running inside Ahab." }),
			getGetSettingsMockHandler(() => settings(sent ? String(sent.codexPrompt) : "Use pnpm.")),
			getChangeSettingsMockHandler(async ({ request }) => {
				sent = (await request.json()) as ChangeSettingsBody;
				return settings(String(sent.codexPrompt));
			}),
		);
		renderWithQuery(<AgentPrompt agent="codex" />);

		expect(await screen.findByText("You are running inside Ahab.")).toBeInTheDocument();
		const text = await screen.findByDisplayValue("Use pnpm.");
		expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
		await user.clear(text);
		await user.type(text, "Use pnpm, never npm.");
		await user.click(screen.getByRole("button", { name: "Save" }));

		await waitFor(() => expect(sent).toEqual({ codexPrompt: "Use pnpm, never npm." }));
		await waitFor(() => expect(screen.getByRole("button", { name: "Save" })).toBeDisabled());
	});

	it("is not offered for an agent that cannot take one", () => {
		const { container } = renderWithQuery(<AgentPrompt agent="acp:gemini" />);
		expect(container).toBeEmptyDOMElement();
	});
});
