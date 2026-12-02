import { describe, expect, it } from "vitest";

import { columns, topLevelCount } from "@/modules/tasks/task/model";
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
	it("groups top-level tasks by status, each in sort-key order by code point", () => {
		// "Z" < "a" by code point, but not by locale.
		const grouped = columns([
			task(1, "todo", "a"),
			task(2, "todo", "Z"),
			task(3, "done", "V"),
			task(4, "todo", "V", { parentId: "id-1" }),
			task(5, "inReview", "V", { deletedAt: "2026-12-02T11:00:00Z" }),
		]);
		expect(grouped.todo.map((item) => item.number)).toEqual([2, 1]);
		expect(grouped.done.map((item) => item.number)).toEqual([3]);
		expect(grouped.inProgress).toEqual([]);
		expect(grouped.inReview).toEqual([]);
	});

	it("puts a status it does not know in To Do", () => {
		const grouped = columns([task(1, "archived" as Task["status"], "V")]);
		expect(grouped.todo.map((item) => item.number)).toEqual([1]);
	});

	it("counts top-level tasks only", () => {
		expect(topLevelCount([task(1, "todo", "V"), task(2, "todo", "W", { parentId: "id-1" })])).toBe(
			1,
		);
	});
});
