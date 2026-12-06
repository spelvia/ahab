import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { Markdown } from "@/shared/ui/markdown";

// Drawing needs a browser's layout; jsdom has none.
vi.mock("mermaid", () => ({
	default: {
		initialize: vi.fn<() => void>(),
		render: vi.fn<(id: string, source: string) => Promise<{ svg: string }>>(async (id, source) => {
			if (source.includes("oops")) throw new Error("Parse error on line 2");
			return { svg: `<svg id="${id}"><text>${source.split("\n")[1]?.trim()}</text></svg>` };
		}),
	},
}));

describe("Mermaid in Markdown", () => {
	it("draws a mermaid block as its diagram and keeps its source to copy", async () => {
		const { container } = render(<Markdown text={"```mermaid\ngraph TD\n  A-->B\n```"} />);
		const diagram = await screen.findByRole("img", { name: "Mermaid diagram" });
		expect(diagram.querySelector("svg")).toHaveTextContent("A-->B");
		expect(container.querySelector("pre")).toBeNull();
		expect(screen.getByRole("button", { name: "Copy mermaid" })).toBeInTheDocument();
	});

	it("shows the source and the mistake when a diagram cannot be drawn", async () => {
		const { container } = render(<Markdown text={"```mermaid\ngraph TD\n  oops\n```"} />);
		expect(await screen.findByRole("alert")).toHaveTextContent("Parse error on line 2");
		expect(container.querySelector("pre")).toHaveTextContent("oops");
	});

	it("leaves a block the agent is still writing as code", () => {
		const { container } = render(
			<Markdown streaming text={"```mermaid\ngraph TD\n  A-->B\n```"} />,
		);
		expect(container.querySelector("pre")).toHaveTextContent("A-->B");
		expect(screen.queryByRole("img")).toBeNull();
	});
});
