import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { TaskPropertyChip } from "@/modules/tasks/task/components/task-property-chip";

const statuses = [
	{ value: "todo", label: "To Do" },
	{ value: "inProgress", label: "In Progress" },
	{ value: "inReview", label: "In Review" },
	{ value: "done", label: "Done" },
];

describe("TaskPropertyChip", () => {
	it("opens on the chosen option, moves with the arrows, and picks with Enter", async () => {
		const user = userEvent.setup();
		const onSelect = vi.fn<(value: string) => void>();
		render(
			<TaskPropertyChip
				property="Status"
				valueLabel="In Progress"
				options={statuses}
				selected={["inProgress"]}
				onSelect={onSelect}
			>
				In Progress
			</TaskPropertyChip>,
		);
		const chip = screen.getByRole("button", { name: "Status: In Progress" });
		chip.focus();
		await user.keyboard("{Enter}");
		const list = await screen.findByRole("listbox", { name: "Status" });
		expect(list).toHaveFocus();
		expect(screen.getByRole("option", { name: "In Progress" })).toHaveAttribute(
			"aria-selected",
			"true",
		);
		await user.keyboard("{ArrowDown}{Enter}");
		expect(onSelect).toHaveBeenCalledWith("inReview");
		expect(screen.queryByRole("listbox")).toBeNull();
		// The chip, as drawn once opened (a plain button before), has the focus back.
		expect(screen.getByRole("button", { name: "Status: In Progress" })).toHaveFocus();
	});

	it("jumps to the option typed in a short list", async () => {
		const user = userEvent.setup();
		const onSelect = vi.fn<(value: string) => void>();
		render(
			<TaskPropertyChip
				property="Status"
				valueLabel="To Do"
				options={statuses}
				selected={["todo"]}
				onSelect={onSelect}
			>
				To Do
			</TaskPropertyChip>,
		);
		await user.click(screen.getByRole("button", { name: "Status: To Do" }));
		await user.keyboard("d{Enter}");
		expect(onSelect).toHaveBeenCalledWith("done");
		// A space while typing ahead is part of the text.
		await user.click(screen.getByRole("button", { name: "Status: To Do" }));
		await user.keyboard("in r{Enter}");
		expect(onSelect).toHaveBeenLastCalledWith("inReview");
	});

	it("filters a long list as you type and stays open for several picks", async () => {
		const user = userEvent.setup();
		const onSelect = vi.fn<(value: string) => void>();
		const labels = ["Bug", "Docs", "Billing", "Refunds", "Search", "Sync", "Login", "Export"].map(
			(label) => ({ value: label.toLowerCase(), label, group: "Area" }),
		);
		render(
			<TaskPropertyChip
				property="Labels"
				valueLabel="none"
				options={labels}
				selected={[]}
				multiple
				onSelect={onSelect}
			>
				Labels
			</TaskPropertyChip>,
		);
		await user.click(screen.getByRole("button", { name: "Labels: none" }));
		const search = await screen.findByRole("combobox", { name: "Search Labels" });
		expect(search).toHaveFocus();
		await user.keyboard("s");
		expect(screen.getAllByRole("option").map((option) => option.textContent)).toEqual([
			"Search",
			"Sync",
			"Docs",
			"Refunds",
		]);
		await user.keyboard("y{Enter}");
		expect(onSelect).toHaveBeenCalledWith("sync");
		expect(screen.getByRole("listbox", { name: "Labels" })).toHaveAttribute(
			"aria-multiselectable",
			"true",
		);
		expect(screen.getByRole("group", { name: "Area" })).toBeInTheDocument();
	});
});
