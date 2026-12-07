import { fireEvent, render, screen } from "@testing-library/react";
import mermaid from "mermaid";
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
		const diagram = await screen.findByRole("button", { name: "Open the diagram" });
		expect(diagram.querySelector("svg")).toHaveTextContent("A-->B");
		expect(container.querySelector("pre")).toBeNull();
		expect(screen.getByRole("button", { name: "Copy mermaid" })).toBeInTheDocument();
	});

	it("opens a diagram over the whole window, with its own IDs, and closes it with Escape", async () => {
		render(<Markdown text={"```mermaid\ngraph TD\n  A-->B\n```"} />);
		const inline = await screen.findByRole("button", { name: "Open the diagram" });
		const id = inline.querySelector("svg")?.id ?? "";
		fireEvent.click(screen.getByRole("button", { name: "Expand the diagram" }));
		const dialog = screen.getByRole("dialog");
		const full = dialog.querySelector("svg");
		expect(full).toHaveTextContent("A-->B");
		expect(full?.id).toBe(`${id}-full`);
		expect(dialog.querySelector('a[aria-label="Open the image in a new tab"]')).toBeNull();
		fireEvent.keyDown(dialog, { key: "Escape" });
		expect(screen.queryByRole("dialog")).toBeNull();
		fireEvent.keyDown(inline, { key: "Enter" });
		expect(screen.getByRole("dialog")).toBeInTheDocument();
	});

	it("draws a diagram once: mounted again, it shows at once", async () => {
		const text = "```mermaid\ngraph TD\n  Once-->Again\n```";
		const first = render(<Markdown text={text} />);
		await screen.findByRole("button", { name: "Open the diagram" });
		const draws = vi.mocked(mermaid.render).mock.calls.length;
		first.unmount();
		const { container } = render(<Markdown text={text} />);
		// No source shown first, and no second drawing.
		expect(container.querySelector("pre")).toBeNull();
		expect(screen.getByRole("button", { name: "Open the diagram" })).toHaveTextContent(
			"Once-->Again",
		);
		expect(vi.mocked(mermaid.render).mock.calls.length).toBe(draws);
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
