import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { TooltipLayer, tooltipParts } from "@/shared/ui/tooltip-layer";

describe("tooltipParts", () => {
	it("shows a shortcut at the end as keys", () => {
		expect(tooltipParts("Toggle the left sidebar (⌘B)")).toEqual({
			label: "Toggle the left sidebar",
			keys: ["⌘B"],
		});
		expect(tooltipParts("Add to chat (Ctrl+Shift+L)")).toEqual({
			label: "Add to chat",
			keys: ["Ctrl", "Shift", "L"],
		});
	});

	it("leaves other brackets in the text", () => {
		expect(tooltipParts("Changes (3 files)")).toEqual({ label: "Changes (3 files)", keys: [] });
	});
});

describe("TooltipLayer", () => {
	beforeEach(() => vi.useFakeTimers());
	afterEach(() => vi.useRealTimers());

	it("shows a title after a rest and gives it back after", () => {
		render(
			<>
				<button type="button" title="Refresh (⌘R)">
					R
				</button>
				<p>elsewhere</p>
				<TooltipLayer />
			</>,
		);
		const button = screen.getByRole("button");
		fireEvent.pointerOver(button, { pointerType: "mouse" });
		// Borrowed at once, so the browser's own box never shows.
		expect(button).not.toHaveAttribute("title");
		expect(screen.queryByRole("tooltip")).toBeNull();
		act(() => vi.advanceTimersByTime(500));
		const tip = screen.getByRole("tooltip");
		expect(tip).toHaveTextContent("Refresh");
		expect(tip.querySelector("kbd")).toHaveTextContent("⌘R");

		fireEvent.pointerOver(screen.getByText("elsewhere"), { pointerType: "mouse" });
		expect(screen.queryByRole("tooltip")).toBeNull();
		expect(button).toHaveAttribute("title", "Refresh (⌘R)");
	});

	it("is not shown for touch", () => {
		render(
			<>
				<button type="button" title="Refresh">
					R
				</button>
				<TooltipLayer />
			</>,
		);
		fireEvent.pointerOver(screen.getByRole("button"), { pointerType: "touch" });
		act(() => vi.advanceTimersByTime(500));
		expect(screen.queryByRole("tooltip")).toBeNull();
		expect(screen.getByRole("button")).toHaveAttribute("title", "Refresh");
	});
});
