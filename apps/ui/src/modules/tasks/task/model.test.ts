import { describe, expect, it } from "vitest";

import {
	columns,
	draftConflicts,
	editDraft,
	matchOptions,
	moveActive,
	fittingChips,
	nestTasks,
	neighbour,
	panelLayout,
	pruneDraft,
} from "@/modules/tasks/task/model";
import type { Task } from "@/shared/api/generated/ahab.schemas";

function task(
	number: number,
	status: Task["status"],
	sortKey: string,
	extra: Partial<Task> = {},
): Task {
	return {
		id: `id-${number}`,
		projectId: "p",
		number,
		parentId: null,
		title: `Task ${number}`,
		description: "",
		criteria: [],
		status,
		typeId: "task",
		priority: "none",
		sortKey,
		revision: 1,
		createdBy: { kind: "person", id: null },
		createdAt: "2026-12-02T10:00:00Z",
		updatedAt: "2026-12-02T10:00:00Z",
		deletedAt: null,
		...extra,
	};
}

describe("columns", () => {
	it("groups tasks by status, each in sort-key order by code point", () => {
		// "Z" < "a" by code point, but not by locale.
		const grouped = columns([
			task(1, "todo", "a"),
			task(2, "todo", "Z"),
			task(3, "done", "V"),
			task(4, "todo", "V", { parentId: "id-1" }),
			task(5, "inReview", "V", { deletedAt: "2026-12-02T11:00:00Z" }),
		]);
		expect(grouped.todo.map((item) => item.number)).toEqual([4, 2, 1]);
		expect(grouped.done.map((item) => item.number)).toEqual([3]);
		expect(grouped.inProgress).toEqual([]);
		expect(grouped.inReview).toEqual([]);
	});

	it("puts a status it does not know in To Do", () => {
		const grouped = columns([task(1, "archived" as Task["status"], "V")]);
		expect(grouped.todo.map((item) => item.number)).toEqual([1]);
	});
});

describe("drafts", () => {
	const saved = { title: "Fix the join", description: "" };

	it("keeps the saved value it started from, and drops a field typed back", () => {
		let draft = editDraft({}, "title", "Fix the join test", saved.title);
		draft = editDraft(draft, "title", "Fix the join tests", "Fix the join (someone else)");
		expect(draft.title).toEqual({ base: "Fix the join", value: "Fix the join tests" });
		expect(editDraft(draft, "title", saved.title, saved.title)).toEqual({});
	});

	it("finds a conflict only when someone else saved a different value", () => {
		const draft = editDraft({}, "description", "Mine", "");
		expect(draftConflicts(draft, saved)).toEqual([]);
		expect(draftConflicts(draft, { ...saved, description: "Theirs" })).toEqual(["description"]);
		// They saved what I typed: nothing to choose.
		expect(draftConflicts(draft, { ...saved, description: "Mine" })).toEqual([]);
	});

	it("forgets fields once they are saved, and keeps the same object otherwise", () => {
		const draft = {
			...editDraft({}, "title", "New", saved.title),
			...editDraft({}, "description", "More", ""),
		};
		expect(pruneDraft(draft, saved)).toBe(draft);
		expect(pruneDraft(draft, { title: "New", description: "" })).toEqual({
			description: { base: "", value: "More" },
		});
	});
});

describe("neighbour", () => {
	it("steps through the shown order and stops at either end", () => {
		const order = ["a", "b", "c"];
		expect(neighbour(order, "b", -1)).toBe("a");
		expect(neighbour(order, "b", 1)).toBe("c");
		expect(neighbour(order, "c", 1)).toBeUndefined();
		expect(neighbour(order, "a", -1)).toBeUndefined();
		expect(neighbour(order, "z", 1)).toBeUndefined();
	});
});

describe("matchOptions", () => {
	const options = [
		{ label: "Refund flow" },
		{ label: "Billing refunds" },
		{ label: "Café menu" },
		{ label: "Search" },
	];

	it("matches every word, ignoring case and accents, prefixes first", () => {
		expect(matchOptions(options, "REF").map((option) => option.label)).toEqual([
			"Refund flow",
			"Billing refunds",
		]);
		expect(matchOptions(options, "cafe").map((option) => option.label)).toEqual(["Café menu"]);
		expect(matchOptions(options, "refund bill").map((option) => option.label)).toEqual([
			"Billing refunds",
		]);
		expect(matchOptions(options, "  ")).toHaveLength(4);
	});
});

describe("moveActive", () => {
	it("wraps with the arrows and jumps with Home and End", () => {
		expect(moveActive(2, 3, "ArrowDown")).toBe(0);
		expect(moveActive(0, 3, "ArrowUp")).toBe(2);
		expect(moveActive(-1, 3, "ArrowDown")).toBe(0);
		expect(moveActive(1, 3, "Home")).toBe(0);
		expect(moveActive(1, 3, "End")).toBe(2);
		expect(moveActive(1, 3, "a")).toBeUndefined();
		expect(moveActive(0, 0, "ArrowDown")).toBeUndefined();
	});
});

describe("panelLayout", () => {
	it("sits beside a list at half the window, between 380 and 720", () => {
		expect(panelLayout(1000, false)).toEqual({ mode: "beside", width: 500 });
		expect(panelLayout(780, false)).toEqual({ mode: "beside", width: 390 });
		expect(panelLayout(2000, false)).toEqual({ mode: "beside", width: 720 });
	});

	it("leaves the board its four columns, or goes over it", () => {
		expect(panelLayout(1400, true)).toEqual({ mode: "beside", width: 720 });
		expect(panelLayout(1100, true)).toEqual({ mode: "beside", width: 420 });
		expect(panelLayout(1000, true)).toEqual({ mode: "over", width: 760 });
	});

	it("goes over the tasks from the right below 760, and covers them below 560", () => {
		expect(panelLayout(700, false)).toEqual({ mode: "over", width: 460 });
		expect(panelLayout(600, true)).toEqual({ mode: "over", width: 380 });
		expect(panelLayout(390, false)).toEqual({ mode: "full", width: 390 });
	});
});

describe("nestTasks", () => {
	const parent = task(1, "todo", "a");
	const child = task(2, "todo", "b", { parentId: "id-1" });
	const grandchild = task(3, "todo", "c", { parentId: "id-2" });
	const elsewhere = task(4, "todo", "d", { parentId: "id-9" });
	const all = [parent, child, grandchild, elsewhere, task(9, "done", "e")];

	it("puts sub-tasks under their parent and marks those whose parent is elsewhere", () => {
		const rows = nestTasks([elsewhere, grandchild, child, parent], all);
		expect(rows.map((row) => [row.task.number, row.depth, row.children, row.parentNumber])).toEqual(
			[
				[4, 0, 0, 9],
				[1, 0, 1, undefined],
				[2, 1, 1, undefined],
				[3, 2, 0, undefined],
			],
		);
	});

	it("hides what is under a collapsed parent", () => {
		const rows = nestTasks([parent, child, grandchild], all, new Set(["id-1"]));
		expect(rows.map((row) => row.task.number)).toEqual([1]);
		expect(rows[0]?.children).toBe(1);
	});
});

describe("fittingChips", () => {
	it("shows them all when they fit, else as many as leave room for +N", () => {
		expect(fittingChips([40, 40, 40], 136, 4, 28)).toBe(3);
		expect(fittingChips([40, 40, 40], 120, 4, 28)).toBe(2);
		expect(fittingChips([40, 40, 40], 30, 4, 28)).toBe(0);
	});
});
