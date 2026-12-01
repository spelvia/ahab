import { render, screen } from "@testing-library/react";
import { expect, it } from "vitest";

import { WorkingLine } from "@/modules/sessions/chat/components/working-line";

it("shows only a spinner and the time, naming the agent for screen readers only", () => {
	render(<WorkingLine agent="Codex" />);
	expect(screen.getByText("Codex is working…")).toHaveClass("sr-only");
	expect(screen.queryByRole("status")).toBeNull();
	expect(document.querySelector("[aria-live]")).toBeNull();
});

it("keeps the time on one line", () => {
	render(<WorkingLine agent="Claude Code" since={Date.now() - 217_000} />);
	const row = document.querySelector("[data-working-line]");
	const [spinner, time] = [...(row?.children ?? [])].filter(
		(child) => !child.classList.contains("sr-only"),
	);
	expect(spinner?.getAttribute("class")).toContain("shrink-0");
	// "3m 37s", never "3m" over "37s".
	expect(time?.className).toContain("whitespace-nowrap");
	expect(time?.textContent).toBe("3m 37s");
});
