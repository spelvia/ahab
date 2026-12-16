import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createRef } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { sentAt, TurnRail } from "@/modules/sessions/chat/components/turn-rail";
import { formatDate } from "@/shared/i18n";

const sent = new Date(2026, 11, 16, 14, 32).getTime();
const longAgo = new Date(2025, 2, 3, 9, 0).getTime();
const turns = [
	{ seq: 1, text: "Make it fast", at: longAgo },
	{ seq: 5, text: "Now add tests\nfor the pool", at: sent },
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

function setup(compact: boolean, shown = turns) {
	const scroller = createRef<HTMLDivElement>();
	render(
		<div ref={scroller}>
			<div data-seq="1" />
			<div data-seq="5" />
			<TurnRail chatId="c1" turns={shown} scroller={scroller} compact={compact} />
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

	it("cuts a long prompt short in the phone's list, its time kept at the right", async () => {
		phone(true);
		const long = { seq: 5, text: "x".repeat(400), at: sent };
		setup(false, [long]);
		await userEvent.click(screen.getByRole("button", { name: "Turns" }));
		const list = await screen.findByRole("dialog");
		const row = within(list).getByRole("button", { name: /Turn 1:/ });
		// The list is one column no wider than itself: no sideways scroll.
		const ol = row.closest("ol");
		expect(ol).toHaveClass("grid-cols-[minmax(0,1fr)]", "min-w-0", "overflow-x-hidden");
		expect(row.closest("li")).toHaveClass("min-w-0");
		expect(row).toHaveClass("min-w-0", "w-full");
		const prompt = within(row).getByText(long.text);
		expect(prompt).toHaveClass("min-w-0", "flex-1", "truncate");
		const time = within(row).getByText(sentAt(sent));
		expect(time).toHaveClass("shrink-0");
		// The time comes last, at the right.
		expect(row.lastElementChild).toBe(time);
	});

	it("keeps the rail beside the list where there is room", () => {
		phone(false);
		setup(false);
		expect(screen.getByRole("navigation", { name: "Turns" })).toBeInTheDocument();
	});

	it("opens the list at the latest turn, with when each was sent", async () => {
		phone(true);
		const scrolledTo: Element[] = [];
		Element.prototype.scrollIntoView = function (this: Element) {
			scrolledTo.push(this);
		};
		const many = Array.from({ length: 40 }, (_, index) => ({
			seq: index * 2 + 10,
			text: `Turn text ${index + 1}`,
			at: sent,
		}));
		// None of them in view yet: the list opens at the latest.
		const scroller = createRef<HTMLDivElement>();
		render(
			<div ref={scroller}>
				<TurnRail chatId="c1" turns={[...turns, ...many]} scroller={scroller} compact />
			</div>,
		);
		await userEvent.click(screen.getByRole("button", { name: "Turns" }));
		const list = await screen.findByRole("dialog");
		const last = within(list).getByRole("button", { name: /Turn 42: Turn text 40/ });
		expect(scrolledTo).toContain(last);
		expect(within(last).getByText(sentAt(sent))).toBeInTheDocument();
		const first = within(list).getByRole("button", { name: /Turn 1: Make it fast/ });
		expect(within(first).getByText(sentAt(longAgo))).toBeInTheDocument();
		Reflect.deleteProperty(Element.prototype, "scrollIntoView");
	});

	it("marks every turn on the rail, however many, with its time in the tooltip", () => {
		phone(false);
		const many = Array.from({ length: 300 }, (_, index) => ({
			seq: index + 10,
			text: `Prompt ${index + 1}\nmore`,
			at: sent,
		}));
		setup(false, many);
		const rail = screen.getByRole("navigation", { name: "Turns" });
		const marks = within(rail).getAllByRole("button");
		expect(marks).toHaveLength(300);
		expect(marks.at(-1)).toHaveAttribute("title", `${sentAt(sent)} · Prompt 300\nmore`);
		expect(rail.style.getPropertyValue("--rail-turns")).toBe("300");
	});
});

describe("sentAt", () => {
	const now = new Date(2026, 11, 16, 18, 0);
	it("is the time today, the day before, and the year in another year", () => {
		expect(sentAt(sent, now)).toBe(formatDate(sent, { hour: "2-digit", minute: "2-digit" }));
		const earlier = new Date(2026, 11, 3, 9, 0).getTime();
		expect(sentAt(earlier, now)).toBe(formatDate(earlier, { day: "numeric", month: "short" }));
		const older = new Date(2025, 2, 3).getTime();
		expect(sentAt(older, now)).toBe(
			formatDate(older, { day: "numeric", month: "short", year: "numeric" }),
		);
	});
});
