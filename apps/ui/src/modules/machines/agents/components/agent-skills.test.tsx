import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";

import { AgentSkills } from "@/modules/machines/agents/components/agent-skills";
import type { AgentSkills as Skills, Machine } from "@/shared/api/generated/ahab.schemas";
import {
	getAgentSkillsMockHandler,
	getInstallAhabSkillMockHandler,
} from "@/shared/api/generated/machines-agents/machines-agents.msw";
import { mockServer } from "@/testing/mock-server";
import { renderWithQuery } from "@/testing/render";

const machine: Machine = {
	id: "m1",
	name: "atlas",
	state: "active",
	isLocal: true,
	online: true,
	checkCode: "K7",
	fingerprint: "SHA256:x",
	createdAt: "2026-11-16T10:00:00Z",
};

const claude = (ahab: Skills["ahab"]): Skills => ({
	agent: "claude-code",
	label: "Claude Code",
	folder: "/home/me/.claude/skills",
	ahab,
	skills: [
		{ name: "pdf", description: "Reads PDFs.", path: "/home/me/.claude/skills/pdf" },
		...(ahab === "missing"
			? []
			: [{ name: "ahab", description: null, path: "/home/me/.claude/skills/ahab" }]),
	],
});

describe("AgentSkills", () => {
	it("lists an agent's skills and installs Ahab's", async () => {
		const user = userEvent.setup();
		let installed = false;
		mockServer.use(
			getAgentSkillsMockHandler(() => ({ items: [claude(installed ? "installed" : "missing")] })),
			getInstallAhabSkillMockHandler(() => {
				installed = true;
				return claude("installed");
			}),
		);
		renderWithQuery(<AgentSkills machine={machine} agent="claude-code" />);

		expect(await screen.findByText("Not installed")).toBeInTheDocument();
		expect(screen.getByText("pdf")).toBeInTheDocument();
		expect(screen.getByText("Reads PDFs.")).toBeInTheDocument();
		await user.click(screen.getByRole("button", { name: "Install" }));

		expect(await screen.findByText("Installed")).toBeInTheDocument();
		expect(installed).toBe(true);
		expect(screen.queryByRole("button", { name: "Install" })).not.toBeInTheDocument();
		expect(screen.getByRole("button", { name: "Remove" })).toBeInTheDocument();
	});

	it("offers to update an outdated Ahab skill", async () => {
		mockServer.use(getAgentSkillsMockHandler({ items: [claude("outdated")] }));
		renderWithQuery(<AgentSkills machine={machine} agent="claude-code" />);

		expect(await screen.findByText("Outdated")).toBeInTheDocument();
		expect(screen.getByRole("button", { name: "Update" })).toBeInTheDocument();
	});
});
