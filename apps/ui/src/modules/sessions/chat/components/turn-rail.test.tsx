import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createRef } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { TurnRail } from "@/modules/sessions/chat/components/turn-rail";

const turns = [
	{ seq: 1, text: "Make it fast" },
	{ seq: 5, text: "Now add tests\nfor the pool" },
];

/** The window phone-sized, or not. */
function phone(matches: boolean) {
	vi.stubGlobal(
		"matchMedia",
		(query: string) =>
			({
				matches: matches && query.includes("max-width"),
				addEventListener: () => {},
				removeEventListener: () => {},
			}) as unknown as MediaQueryList,
	);
}

function setup(compact: boolean) {
	const scroller = createRef<HTMLDivElement>();
	render(
		<div ref={scroller}>
			<div data-seq="1" />
			<div data-seq="5" />
			<TurnRail chatId="c1" turns={turns} scroller={scroller} compact={compact} />
		</div>,
	);
	const scrolled = vi.fn<() => void>();
	const row = document.querySelector<HTMLElement>('[data-seq="5"]');
	if (row) row.scrollIntoView = scrolled;
	return scrolled;
}

afterEach(() => vi.unstubAllGlobals());

describe("TurnRail", () => {
	it.each([
		["on a phone, in a sheet", true, false],
		["in a compact chat, in a popover", false, true],
	])("lists the turns behind a button %s, and goes to one", async (_, isPhone, compact) => {
		phone(isPhone);
		const scrolled = setup(compact);
		await userEvent.click(screen.getByRole("button", { name: "Turns" }));
		const list = await screen.findByRole("dialog");
		await userEvent.click(within(list).getByRole("button", { name: /Turn 2: Now add tests/ }));
		expect(scrolled).toHaveBeenCalled();
		expect(screen.queryByRole("dialog")).toBeNull();
	});

	it("keeps the rail beside the list where there is room", () => {
		phone(false);
		setup(false);
		expect(screen.getByRole("navigation", { name: "Turns" })).toBeInTheDocument();
	});
});
