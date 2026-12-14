import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it, vi } from "vitest";

import { SubagentHeader } from "@/modules/sessions/chat/components/subagent-header";
import type { ObservedAgent } from "@/modules/sessions/chat/model";

const agent = (id: string, name: string, status = "running"): ObservedAgent => ({
	id,
	parent: { type: "unknown" },
	name,
	status,
});

function header(shown: ObservedAgent | undefined, change: { nested?: boolean } = {}) {
	const handlers = {
		onBack: vi.fn<() => void>(),
		onMain: vi.fn<() => void>(),
		onSibling: vi.fn<(agent: ObservedAgent) => void>(),
	};
	const siblings = [agent("a", "Explorer"), agent("b", "Reviewer", "failed"), agent("c", "Tester")];
	render(
		<SubagentHeader
			agent={shown}
			parent={agent("p", "Planner")}
			nested={change.nested ?? false}
			siblings={siblings}
			{...handlers}
		/>,
	);
	return { ...handlers, siblings };
}

it("says which subagent shows, how it stands, and leads back to the chat", async () => {
	const { onMain } = header({ ...agent("b", "Reviewer", "failed"), description: "Review the fix" });
	const shown = screen.getByRole("region", { name: "Subagent Reviewer" });
	expect(screen.getByRole("heading", { name: "Reviewer" })).toBeInTheDocument();
	expect(shown).toHaveTextContent("failed");
	expect(shown).toHaveTextContent("Review the fix");
	// Not nested: one way back, the chat.
	expect(screen.queryByRole("button", { name: "Back to Planner" })).not.toBeInTheDocument();
	await userEvent.click(screen.getByRole("button", { name: "Back to main chat" }));
	expect(onMain).toHaveBeenCalled();
});

it("goes to the subagents either side, and one level back when nested", async () => {
	const { onSibling, onBack, siblings } = header(agent("b", "Reviewer"), { nested: true });
	expect(screen.getByText("2 of 3")).toBeInTheDocument();
	await userEvent.click(screen.getByRole("button", { name: "Previous subagent: Explorer" }));
	expect(onSibling).toHaveBeenCalledWith(siblings[0]);
	await userEvent.click(screen.getByRole("button", { name: "Next subagent: Tester" }));
	expect(onSibling).toHaveBeenCalledWith(siblings[2]);
	await userEvent.click(screen.getByRole("button", { name: "Back to Planner" }));
	expect(onBack).toHaveBeenCalled();
});

it("has no previous at the first, and no siblings to step through when alone", () => {
	header(agent("a", "Explorer"));
	expect(screen.getByRole("button", { name: "No previous subagent" })).toBeDisabled();
	expect(screen.getByRole("button", { name: "Next subagent: Reviewer" })).toBeEnabled();
});
