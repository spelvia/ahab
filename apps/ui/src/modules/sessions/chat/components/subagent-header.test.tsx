import { render, screen } from "@testing-library/react";
import { expect, it } from "vitest";

import { SubagentHeader } from "@/modules/sessions/chat/components/subagent-header";
import type { ObservedAgent } from "@/modules/sessions/chat/model";

it("says which subagent shows and how it stands, without its own way back", () => {
	render(
		<SubagentHeader
			agent={
				{
					id: "b",
					parent: { type: "unknown" },
					name: "Reviewer",
					status: "failed",
					description: "Review the fix",
				} satisfies ObservedAgent
			}
		/>,
	);
	const shown = screen.getByRole("region", { name: "Subagent Reviewer" });
	expect(screen.getByRole("heading", { name: "Reviewer" })).toBeInTheDocument();
	expect(shown).toHaveTextContent("failed");
	expect(shown).toHaveTextContent("Review the fix");
	// The bar under the conversation leads back; the header has no buttons.
	expect(screen.queryByRole("button")).not.toBeInTheDocument();
});

it("names a subagent no longer observed generically", () => {
	render(<SubagentHeader agent={undefined} />);
	expect(screen.getByRole("heading", { name: "Subagent" })).toBeInTheDocument();
});
