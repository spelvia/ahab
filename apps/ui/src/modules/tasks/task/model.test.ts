import { describe, expect, it } from "vitest";

import {
	rowTree,
	type TaskFold,
	toggleFold,
	isFolded,
	UNFOLDED,
	closePane,
	dropView,
	focusedView,
	moveView,
	freeView,
	onePane,
	paneList,
	resizePanes,
	showView,
	splitView,
	boardCycle,
	columns,
	childrenOf,
	inOrder,
	placeAfter,
	splitDone,
	topsOf,
	unfinishedTrees,
	filterDefaults,
	showsUnder,
	sectionKey,
	statusCounts,
	taskSections,
	matchesFilters,
	readDisplay,
	readFilters,
	storedDisplay,
	toggleFilter,
	draftConflicts,
	editDraft,
	matchOptions,
	moveActive,
	fittingChips,
	nestTasks,
	panelLayout,
	pruneDraft,
	stepTask,
	taskKey,
	taskMove,
	subtaskOutline,
	ancestorsOf,
	descendantsOf,
} from "@/modules/tasks/task/model";
import type { Task, TaskCycle } from "@/shared/api/generated/ahab.schemas";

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

describe("one order", () => {
	const todo = task(1, "todo", "b");
	const done = task(2, "done", "a");
	const review = task(3, "inReview", "c");
	const gone = task(4, "todo", "0", { deletedAt: "2026-12-03T10:00:00Z" });
	const all = [todo, done, review, gone];

	it("orders tasks by key whatever their status, leaving out deleted ones", () => {
		expect(inOrder(all).map((item) => item.number)).toEqual([2, 1, 3]);
	});

	it("lands a task after another: before the next one, or at the end", () => {
		expect(placeAfter(done, review, all)).toEqual({ beforeId: todo.id });
		expect(placeAfter(todo, review, all)).toEqual({ atEnd: true });
		// Never before the moved task itself.
		expect(placeAfter(done, todo, all)).toEqual({ beforeId: review.id });
	});

	it("orders sub-tasks by hand, not by number", () => {
		const parent = task(5, "todo", "d");
		const first = task(7, "done", "e", { parentId: parent.id });
		const second = task(6, "todo", "f", { parentId: parent.id });
		expect(
			childrenOf([parent, second, first])
				.get(parent.id)
				?.map((item) => item.number),
		).toEqual([7, 6]);
	});
});

function numbers(tasks: readonly Task[]) {
	return tasks.map((item) => item.number);
}

describe("splitDone", () => {
	it("sets apart a done task once every sub-task under it is done", () => {
		const shipped = task(1, "done", "a");
		const shippedChild = task(2, "done", "b", { parentId: shipped.id });
		const open = task(3, "todo", "c");
		const all = [shipped, shippedChild, open];
		const { open: opened, done } = splitDone(all, all);
		expect(numbers(opened)).toEqual([3]);
		expect(numbers(done)).toEqual([1, 2]);
	});

	it("keeps a done task with an open sub-task, and a done sub-task of an open task", () => {
		const parent = task(1, "done", "a");
		const pending = task(2, "inProgress", "b", { parentId: parent.id });
		const other = task(3, "todo", "c");
		const finishedChild = task(4, "done", "d", { parentId: other.id });
		const all = [parent, pending, other, finishedChild];
		const { open, done } = splitDone(all, all);
		expect(numbers(open)).toEqual([1, 2, 3, 4]);
		expect(done).toEqual([]);
	});

	it("counts sub-tasks outside the section, and deeper ones", () => {
		const top = task(1, "done", "a");
		const middle = task(2, "done", "b", { parentId: top.id });
		const elsewhere = task(3, "todo", "c", { parentId: middle.id, cycleId: "other" });
		const gone = task(4, "todo", "d", { parentId: top.id, deletedAt: "2026-12-03T10:00:00Z" });
		const { open, done } = splitDone([top, middle], [top, middle, elsewhere, gone]);
		// #3 is open, so the tree is unfinished; the deleted #4 does not count.
		expect(numbers(open)).toEqual([1, 2]);
		expect(done).toEqual([]);
		expect(numbers(splitDone([top, middle], [top, middle, gone]).done)).toEqual([1, 2]);
	});

	it("puts a sub-task whose parent is elsewhere on its own", () => {
		const child = task(5, "done", "a", { parentId: "id-9" });
		const parent = task(9, "todo", "b", { cycleId: "other" });
		expect(numbers(splitDone([child], [child, parent]).done)).toEqual([5]);
	});
});

describe("unfinishedTrees", () => {
	it("moves a tree with anything unfinished whole, and leaves a tree all done", () => {
		const open = task(1, "todo", "a");
		const doneChild = task(2, "done", "b", { parentId: open.id });
		const doneParent = task(3, "done", "c");
		const pending = task(4, "inReview", "d", { parentId: doneParent.id });
		const shipped = task(5, "done", "e");
		const shippedChild = task(6, "done", "f", { parentId: shipped.id });
		const moved = unfinishedTrees([open, doneChild, doneParent, pending, shipped, shippedChild]);
		expect(numbers(moved)).toEqual([1, 2, 3, 4]);
		// Undo moves the tops; their sub-tasks follow.
		expect(numbers(topsOf(moved))).toEqual([1, 3]);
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

/** A row of task `id`, `depth` levels down. */
function rowAt(id: string, depth: number) {
	return { task: { id } as Task, depth, children: 0 };
}

describe("rowTree", () => {
	it("hangs each row under the one above it a level up", () => {
		const tree = rowTree([
			rowAt("a", 0),
			rowAt("b", 1),
			rowAt("c", 2),
			rowAt("d", 1),
			rowAt("e", 0),
		]);
		const shape = (nodes: ReturnType<typeof rowTree>): unknown =>
			nodes.map((node) => [node.row.task.id, shape(node.below)]);
		expect(shape(tree)).toEqual([
			[
				"a",
				[
					["b", [["c", []]]],
					["d", []],
				],
			],
			["e", []],
		]);
	});
});

describe("task folds", () => {
	it("folds one, all, and all but one", () => {
		const one = toggleFold(UNFOLDED, "a");
		expect(isFolded(one, "a")).toBe(true);
		expect(isFolded(one, "b")).toBe(false);
		expect(toggleFold(one, "a", true)).toBe(one);
		const all: TaskFold = { all: true, except: new Set() };
		expect(isFolded(all, "new")).toBe(true);
		const open = toggleFold(all, "b");
		expect(isFolded(open, "b")).toBe(false);
		expect(isFolded(toggleFold(open, "b"), "b")).toBe(true);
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

describe("matchesFilters", () => {
	const urgent = task(1, "todo", "a", { priority: "urgent", cycleId: "c1" });
	const placed = { moduleId: "m1", labelIds: ["bug", "api"] };

	it("needs every property (AND) and any of its values (OR)", () => {
		expect(matchesFilters(urgent, { status: ["todo", "done"] }, placed)).toBe(true);
		expect(matchesFilters(urgent, { status: ["todo"], priority: ["low"] }, placed)).toBe(false);
		expect(matchesFilters(urgent, { "labels:kind": ["bug", "docs"] }, placed)).toBe(true);
		expect(matchesFilters(urgent, { "labels:kind": ["docs"] }, placed)).toBe(false);
	});

	it("filters by the most urgent state of a task's agents and its sub-tasks'", () => {
		expect(matchesFilters(urgent, { agents: ["needsYou"] }, placed, "needsYou")).toBe(true);
		expect(matchesFilters(urgent, { agents: ["needsYou"] }, placed, "working")).toBe(false);
		expect(matchesFilters(urgent, { agents: ["needsYou"] }, placed)).toBe(false);
	});

	it("knows cycles and the Backlog, a missing Module and empty properties", () => {
		expect(matchesFilters(urgent, { cycle: ["c1"] }, placed)).toBe(true);
		expect(matchesFilters(urgent, { cycle: ["backlog"] }, placed)).toBe(false);
		expect(matchesFilters({ ...urgent, cycleId: null }, { cycle: ["backlog"] }, placed)).toBe(true);
		expect(matchesFilters(urgent, { module: ["none"] }, undefined)).toBe(true);
		expect(matchesFilters(urgent, { module: ["m1"] }, placed)).toBe(true);
		expect(matchesFilters(urgent, { status: [] }, placed)).toBe(true);
	});
});

describe("toggleFilter", () => {
	it("picks and drops values, and drops a property left empty", () => {
		const one = toggleFilter({}, "cycle", "c1");
		expect(one).toEqual({ cycle: ["c1"] });
		expect(toggleFilter(one, "cycle", "c2")).toEqual({ cycle: ["c1", "c2"] });
		expect(toggleFilter(one, "cycle", "c1")).toEqual({});
	});
});

describe("stored choices", () => {
	it("reads Display choices back, defaulting what is unknown", () => {
		const display = readDisplay({ showEmpty: true, hidden: ["labels"] });
		expect(display.showEmpty).toBe(true);
		expect(display.properties.labels).toBe(false);
		expect(display.properties.module).toBe(true);
		expect(readDisplay(storedDisplay(display))).toEqual(display);
		expect(readDisplay().showEmpty).toBe(false);
		// Sub-tasks show on the board unless turned off, which is kept.
		expect(readDisplay().boardSubtasks).toBe(true);
		const off = readDisplay({ boardSubtasks: false });
		expect(readDisplay(storedDisplay(off)).boardSubtasks).toBe(false);
	});

	it("reads filters back, keeping only lists of strings", () => {
		expect(readFilters({ status: ["todo", 3], module: "m1", board: ["on"] })).toEqual({
			status: ["todo"],
		});
		expect(readFilters(null)).toEqual({});
	});
});

function cycle(id: string, state: TaskCycle["state"] = "open"): TaskCycle {
	return {
		id,
		projectId: "p",
		name: id,
		description: "",
		state,
		taskCount: 0,
		doneCount: 0,
		createdAt: "2026-12-01T10:00:00Z",
		updatedAt: "2026-12-01T10:00:00Z",
		completedAt: null,
		sortKey: id,
	};
}

describe("taskSections", () => {
	const planned = [
		task(1, "todo", "a", { cycleId: "c2" }),
		task(2, "done", "a", { cycleId: "old" }),
		task(3, "todo", "b", { cycleId: null }),
		task(4, "todo", "c", { cycleId: "gone" }),
		task(5, "inProgress", "a", { cycleId: "c2" }),
	];
	const cycles = [cycle("c1"), cycle("c2"), cycle("old", "completed")];

	it("shows open cycles in order, then the Backlog with tasks of unknown cycles", () => {
		const sections = taskSections(planned, cycles, false);
		expect(
			sections.map((section) => [section.key, section.tasks.map((item) => item.number)]),
		).toEqual([
			["cycle:c1", []],
			["cycle:c2", [1, 5]],
			["backlog", [3, 4]],
		]);
	});

	it("lists a section in the one order, whatever the status", () => {
		const mixed = [task(1, "done", "a"), task(2, "todo", "c"), task(3, "inProgress", "b")];
		expect(taskSections(mixed, [], false)[0]?.tasks.map((item) => item.number)).toEqual([1, 3, 2]);
	});

	it("adds the completed cycles after the Backlog when asked", () => {
		const sections = taskSections(planned, cycles, true);
		expect(sections.at(-1)?.key).toBe("cycle:old");
		expect(sections.at(-1)?.tasks.map((item) => item.number)).toEqual([2]);
	});

	it("counts to do, under way and done", () => {
		expect(statusCounts(planned)).toEqual({ todo: 3, active: 1, done: 1 });
	});

	it("keys sections by cycle, the Backlog by name", () => {
		expect(sectionKey("c1")).toBe("cycle:c1");
		expect(sectionKey(null)).toBe("backlog");
	});
});

describe("boardCycle", () => {
	const cycles = [cycle("old", "completed"), cycle("c1"), cycle("c2")];

	it("keeps the remembered open cycle, or the Backlog", () => {
		expect(boardCycle("c2", cycles)).toBe("c2");
		expect(boardCycle("backlog", cycles)).toBeNull();
	});

	it("falls back to the first open cycle, else the Backlog", () => {
		expect(boardCycle(undefined, cycles)).toBe("c1");
		expect(boardCycle("old", cycles)).toBe("c1");
		expect(boardCycle("gone", [cycle("old", "completed")])).toBeNull();
	});
});

describe("filterDefaults", () => {
	it("gives a new task the one Module, type and label picked", () => {
		expect(
			filterDefaults({ module: ["m1"], "labels:types": ["bug"], "labels:": ["l1"] }, "types"),
		).toEqual({ moduleId: "m1", typeLabelId: "bug", labelId: "l1" });
	});

	it("gives nothing where several, or No Module, are picked", () => {
		expect(
			filterDefaults(
				{ module: ["none"], "labels:types": ["a", "b"], "labels:g1": ["x"], "labels:g2": ["y"] },
				"types",
			),
		).toEqual({ moduleId: undefined, typeLabelId: undefined, labelId: undefined });
	});
});

describe("showsUnder", () => {
	const item = task(4, "todo", "a", { title: "Rotate keys" });

	it("matches the search words and the filters", () => {
		expect(showsUnder(item, "rotate", {}, undefined)).toBe(true);
		expect(showsUnder(item, "#4", {}, undefined)).toBe(true);
		expect(showsUnder(item, "billing", {}, undefined)).toBe(false);
		expect(showsUnder(item, "", { status: ["done"] }, undefined)).toBe(false);
		expect(showsUnder(item, "", { module: ["m1"] }, { moduleId: "m1", labelIds: [] })).toBe(true);
	});
});

describe("taskMove", () => {
	const a = task(1, "todo", "a");
	const b = task(2, "todo", "b");
	it("undoes a status change back before the task it was before", () => {
		expect(taskMove(a, { status: "inReview" }, [a, b])).toEqual({
			kind: "status",
			to: "inReview",
			undo: { status: "todo", beforeId: b.id },
		});
		expect(taskMove(b, { status: "done" }, [a, b])?.undo).toEqual({ status: "todo", atEnd: true });
	});
	it("undoes a cycle move and deletion", () => {
		expect(taskMove({ ...a, cycleId: "c1" }, { cycleId: null })).toEqual({
			kind: "cycle",
			to: null,
			undo: { cycleId: "c1" },
		});
		expect(taskMove(a, { cycleId: "c2" })?.undo).toEqual({ cycleId: null });
		expect(taskMove(a, { deleted: true })).toEqual({
			kind: "delete",
			subtasks: false,
			undo: { deleted: false },
		});
		// With its sub-tasks, Undo brings them back too.
		expect(taskMove(a, { deleted: true, withSubtasks: true })).toEqual({
			kind: "delete",
			subtasks: true,
			undo: { deleted: false, withSubtasks: true },
		});
		// A new parent, or the top level, and back.
		expect(taskMove({ ...a, parentId: "p" }, { parentId: null })).toEqual({
			kind: "parent",
			to: null,
			undo: { parentId: "p" },
		});
		expect(taskMove(a, { parentId: a.parentId ?? null })).toBeUndefined();
	});
	it("moves nothing when nothing changes", () => {
		expect(taskMove(a, { status: "todo" })).toBeUndefined();
		expect(taskMove({ ...a, cycleId: "c1" }, { cycleId: "c1" })).toBeUndefined();
		expect(taskMove(a, { title: "x" } as never)).toBeUndefined();
	});
});

function press(key: string, more: Partial<{ ctrlKey: boolean }> = {}) {
	return { key, ctrlKey: false, metaKey: false, altKey: false, ...more };
}

describe("taskKey", () => {
	it("reads the tasks' keys", () => {
		expect(taskKey(press("c"), false)).toBe("new");
		expect(taskKey(press("/"), false)).toBe("search");
		expect(taskKey(press("j"), false)).toBe("down");
		expect(taskKey(press("ArrowUp"), false)).toBe("up");
		expect(taskKey(press("h"), false)).toBe("left");
		expect(taskKey(press("l"), false)).toBe("right");
		expect(taskKey(press("Escape"), false)).toBe("close");
	});
	it("reads the panel's letters, and nothing with a modifier", () => {
		expect(taskKey(press("s"), true)).toBe("status");
		expect(taskKey(press("p"), true)).toBe("priority");
		expect(taskKey(press("m"), true)).toBe("module");
		expect(taskKey(press("l"), true)).toBe("labels");
		expect(taskKey(press("y"), true)).toBe("cycle");
		expect(taskKey(press("c"), true)).toBeUndefined();
		expect(taskKey(press("c", { ctrlKey: true }), false)).toBeUndefined();
	});
});

describe("stepTask", () => {
	it("starts at the first task", () => {
		expect(stepTask([0, 2], undefined, "down")).toEqual({ lane: 1, index: 0 });
		expect(stepTask([0, 0], undefined, "down")).toBeUndefined();
	});
	it("moves within a lane, and stops at its ends", () => {
		expect(stepTask([3], { lane: 0, index: 1 }, "down")).toEqual({ lane: 0, index: 2 });
		expect(stepTask([3], { lane: 0, index: 2 }, "down")).toBeUndefined();
		expect(stepTask([3], { lane: 0, index: 0 }, "up")).toBeUndefined();
	});
	it("moves to the nearest lane with tasks, at about the same height", () => {
		expect(stepTask([3, 0, 1], { lane: 0, index: 2 }, "right")).toEqual({ lane: 2, index: 0 });
		expect(stepTask([3, 0, 1], { lane: 2, index: 0 }, "left")).toEqual({ lane: 0, index: 0 });
		expect(stepTask([3], { lane: 0, index: 0 }, "left")).toBeUndefined();
	});
});

describe("sub-task trees", () => {
	const top = task(1, "todo", "a");
	const mid = task(2, "done", "b", { parentId: top.id, title: "Mid" });
	const leaf = task(3, "todo", "c", { parentId: mid.id, title: "Leaf" });
	const other = task(4, "inProgress", "d", { parentId: top.id, title: "Other" });
	const all = [top, mid, leaf, other];
	it("outlines every depth, indented, done ticked", () => {
		expect(subtaskOutline(top, all)).toEqual(["[x] #2 Mid", "  [ ] #3 Leaf", "[ ] #4 Other"]);
		expect(subtaskOutline(leaf, all)).toEqual([]);
	});
	it("finds the path above, the top first, and everything below", () => {
		expect(ancestorsOf(leaf, all).map((item) => item.number)).toEqual([1, 2]);
		expect(ancestorsOf(top, all)).toEqual([]);
		expect(descendantsOf(top, all).map((item) => item.number)).toEqual([2, 3, 4]);
	});
	it("stops at a loop", () => {
		const a = task(5, "todo", "e", { parentId: "id-6" });
		const b = task(6, "todo", "f", { parentId: "id-5" });
		expect(ancestorsOf(a, [a, b]).map((item) => item.number)).toEqual([6]);
		expect(descendantsOf(a, [a, b]).map((item) => item.number)).toEqual([6]);
	});
});

const views = (panes: ReturnType<typeof onePane>) => paneList(panes).map((leaf) => leaf.view);

describe("panes", () => {
	it("splits right and down, each pane showing its own tab", () => {
		let panes = onePane("chat");
		panes = splitView(panes, "main", "right", "overview", "b", undefined);
		expect(views(panes)).toEqual(["chat", "overview"]);
		expect(panes.focused).toBe("b");
		panes = splitView(panes, "b", "right", "commit", "c", undefined);
		// The same way: a third side by side, sharing the half it came from.
		expect(panes.root).toMatchObject({ direction: "row", sizes: [0.5, 0.25, 0.25] });
		panes = splitView(panes, "c", "down", "review", "d", undefined);
		expect(views(panes)).toEqual(["chat", "overview", "commit", "review"]);
		expect(focusedView(panes)).toBe("review");
	});
	it("splits on the left and above too", () => {
		let panes = splitView(onePane("chat"), "main", "left", "overview", "b", undefined);
		expect(views(panes)).toEqual(["overview", "chat"]);
		panes = splitView(panes, "main", "up", "commit", "c", undefined);
		expect(views(panes)).toEqual(["overview", "commit", "chat"]);
		expect(panes.root).toMatchObject({
			direction: "row",
			children: [
				{ pane: "b" },
				{ direction: "column", children: [{ pane: "c" }, { pane: "main" }] },
			],
		});
	});
	it("shows a tab in one pane only", () => {
		let panes = splitView(onePane("chat"), "main", "right", "overview", "b", undefined);
		// Asked for in another pane, the one that shows it takes the focus.
		panes = showView(panes, "b", "chat");
		expect(views(panes)).toEqual(["chat", "overview"]);
		expect(panes.focused).toBe("main");
		// Split out of its pane, that pane shows another; without one, nothing changes.
		expect(splitView(onePane("chat"), "main", "down", "chat", "b", undefined)).toEqual(
			onePane("chat"),
		);
		panes = splitView(onePane("chat"), "main", "down", "chat", "b", "overview");
		expect(views(panes)).toEqual(["overview", "chat"]);
		expect(panes.root).toMatchObject({ direction: "column" });
		expect(freeView(panes, ["overview", "chat", "commit"])).toBe("commit");
	});
	it("moves a tab dropped on another pane there", () => {
		const panes = splitView(onePane("chat"), "main", "right", "overview", "b", undefined);
		// Another tab there instead of it.
		expect(views(moveView(panes, "b", "chat", "commit"))).toEqual(["commit", "chat"]);
		// None: its pane closes.
		expect(moveView(panes, "b", "chat", undefined)).toEqual({
			root: { pane: "b", view: "chat" },
			focused: "b",
		});
	});
	it("closes panes, and a pane whose tab closes", () => {
		let panes = splitView(onePane("chat"), "main", "right", "overview", "b", undefined);
		panes = splitView(panes, "b", "down", "commit", "c", undefined);
		panes = dropView(panes, "commit", undefined);
		expect(views(panes)).toEqual(["chat", "overview"]);
		expect(panes.root).toMatchObject({ direction: "row", sizes: [0.5, 0.5] });
		panes = dropView(panes, "chat", "commit");
		expect(views(panes)).toEqual(["commit", "overview"]);
		panes = closePane(panes, "b");
		expect(panes).toEqual({ root: { pane: "main", view: "commit" }, focused: "main" });
		// The last pane stays.
		expect(closePane(panes, "main")).toBe(panes);
		expect(dropView(panes, "commit", "overview")).toEqual(onePane("overview"));
	});
	it("resizes within bounds", () => {
		const panes = splitView(onePane("chat"), "main", "right", "overview", "b", undefined);
		const split = (panes.root as { split: string }).split;
		const sizes = (delta: number) =>
			(resizePanes(panes, split, 0, delta).root as { sizes: number[] }).sizes.map(
				(size) => Math.round(size * 100) / 100,
			);
		expect(sizes(0.2)).toEqual([0.7, 0.3]);
		expect(sizes(-0.9)).toEqual([0.15, 0.85]);
	});
});
