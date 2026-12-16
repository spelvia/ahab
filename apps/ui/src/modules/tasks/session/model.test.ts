import { describe, expect, it } from "vitest";

import {
	agentState,
	agentsTogether,
	chipTask,
	primaryTasks,
	rollUpAgents,
	sessionTaskTree,
	sessionTasks,
	treeAgents,
	worstOf,
	type AgentState,
} from "@/modules/tasks/session/model";
import type { Session, Task } from "@/shared/api/generated/ahab.schemas";

function task(number: number, parent?: number): Task {
	return {
		id: `t${number}`,
		projectId: "p",
		number,
		parentId: parent ? `t${parent}` : null,
		title: `Task ${number}`,
		description: "",
		criteria: [],
		status: "todo",
		typeId: "task",
		priority: "none",
		sortKey: "a",
		revision: 1,
		createdBy: { kind: "person", id: null },
		createdAt: "2026-12-02T10:00:00Z",
		updatedAt: "2026-12-02T10:00:00Z",
		deletedAt: null,
	};
}

function session(id: string, extra: Partial<Session> = {}): Session {
	return {
		id,
		projectId: "p",
		kind: "chat",
		title: id,
		state: "idle",
		chats: [{ agent: "claude-code" } as Session["chats"][number]],
		terminals: [],
		waiting: 0,
		createdAt: "2026-12-02T10:00:00Z",
		updatedAt: "2026-12-02T10:00:00Z",
		...extra,
	};
}

describe("agentState", () => {
	it("puts waiting first, then working, then finished-unseen, then idle", () => {
		const seen = { waiting: false, seen: true };
		expect(agentState(session("a", { state: "working" }), { ...seen, waiting: true })).toBe(
			"needsYou",
		);
		expect(agentState(session("a", { state: "working" }), seen)).toBe("working");
		expect(agentState(session("a"), { waiting: false, seen: false })).toBe("finished");
		expect(agentState(session("a"), seen)).toBe("idle");
		expect(agentState(session("a", { state: "ended" }), seen)).toBe("idle");
	});

	it("never calls a terminal or an archived session finished", () => {
		const unseen = { waiting: false, seen: false };
		expect(agentState(session("a", { kind: "terminal", chats: [] }), unseen)).toBe("idle");
		expect(agentState(session("a", { archivedAt: "2026-12-02T11:00:00Z" }), unseen)).toBe("idle");
	});
});

describe("worstOf", () => {
	it("orders needs you, finished, working, idle", () => {
		expect(worstOf(["idle", "working", "finished"])).toBe("finished");
		expect(worstOf(["working", "needsYou"])).toBe("needsYou");
		expect(worstOf([])).toBeUndefined();
	});
});

describe("rollUpAgents", () => {
	const tasks = [task(1), task(2, 1), task(3, 2), task(4)];
	const sessions = [
		session("own", { updatedAt: "2026-12-02T10:01:00Z" }),
		session("child", { state: "working" }),
		session("grandchild"),
		session("other"),
	];
	const states: Record<string, AgentState> = {
		own: "idle",
		child: "working",
		grandchild: "needsYou",
		other: "finished",
	};
	const purpose = "work" as const;
	const links = [
		{ taskId: "t1", sessionId: "own", purpose },
		{ taskId: "t2", sessionId: "child", purpose },
		{ taskId: "t3", sessionId: "grandchild", purpose },
		// Linked twice in one tree: counted once, for the nearer task.
		{ taskId: "t1", sessionId: "child", purpose },
		{ taskId: "t4", sessionId: "other", purpose },
		{ taskId: "t4", sessionId: "gone", purpose },
	];
	const rollups = rollUpAgents(tasks, links, sessions, (each) => states[each.id] ?? "idle");

	it("rolls a sub-task's agents up to every task above it, the worst first", () => {
		const top = rollups.get("t1");
		expect(top?.state).toBe("needsYou");
		expect(top?.agents.map((agent) => [agent.session.id, agent.taskId])).toEqual([
			["grandchild", "t3"],
			["child", "t1"],
			["own", "t1"],
		]);
		expect(rollups.get("t2")?.state).toBe("needsYou");
		expect(rollups.get("t3")?.agents).toHaveLength(1);
		expect(rollups.get("t4")?.agents.map((agent) => agent.session.id)).toEqual(["other"]);
	});

	it("sums tasks together, each session once", () => {
		expect(agentsTogether(["t1", "t2", "t4"], rollups)).toEqual({ state: "needsYou", count: 1 });
		expect(agentsTogether(["t4"], rollups)).toEqual({ state: "finished", count: 1 });
		expect(agentsTogether(["t9"], rollups)).toBeUndefined();
	});
});

describe("treeAgents", () => {
	const states: Record<string, AgentState> = { a: "idle", b: "working", c: "needsYou" };
	const stateOf = (each: Session) => states[each.id] ?? "idle";

	it("lists each session once, the worst first, with its tasks in tree order", () => {
		const linked = new Map([
			["t3", [session("c"), session("b")]],
			["t1", [session("a"), session("b")]],
			["t2", [session("b")]],
		]);
		const agents = treeAgents("t1", [task(2, 1), task(3, 2), task(5, 1)], linked, stateOf);
		expect(agents.map((agent) => [agent.session.id, agent.taskIds])).toEqual([
			["c", ["t3"]],
			["b", ["t1", "t2", "t3"]],
			["a", ["t1"]],
		]);
	});

	it("is empty with no agents", () => {
		expect(treeAgents("t1", [task(2, 1)], new Map(), stateOf)).toEqual([]);
	});
});

describe("primaryTasks", () => {
	it("picks the task the session was started from", () => {
		const tasks = [task(1), task(2, 1), task(3)];
		const found = primaryTasks(
			[
				{ taskId: "t1", sessionId: "a", purpose: "work", linkedAt: "2026-12-02T10:00:00Z" },
				{
					taskId: "t2",
					sessionId: "a",
					purpose: "work",
					origin: true,
					linkedAt: "2026-12-02T11:00:00Z",
				},
				{ taskId: "t3", sessionId: "a", purpose: "work", linkedAt: "2026-12-02T09:00:00Z" },
			],
			tasks,
		);
		expect(found.get("a")?.number).toBe(2);
	});

	it("falls back to the first linked, then the top-most, then the lowest number", () => {
		const tasks = [task(1), task(2, 1), task(3, 2), task(4), task(5), task(6)];
		const found = primaryTasks(
			[
				// Linked first: #3, though deeper.
				{ taskId: "t1", sessionId: "a", purpose: "work", linkedAt: "2026-12-02T11:00:00Z" },
				{ taskId: "t3", sessionId: "a", purpose: "work", linkedAt: "2026-12-02T10:00:00Z" },
				// No times (older links): the top parent, not the lowest number.
				{ taskId: "t3", sessionId: "b", purpose: "work" },
				{ taskId: "t2", sessionId: "b", purpose: "work" },
				{ taskId: "t4", sessionId: "b", purpose: "refine" },
				// A link without a time predates one with a time.
				{ taskId: "t5", sessionId: "c", purpose: "work", linkedAt: "2026-12-02T10:00:00Z" },
				{ taskId: "t6", sessionId: "c", purpose: "work" },
				// Deleted tasks count for nothing.
				{ taskId: "gone", sessionId: "d", purpose: "work", origin: true },
				{ taskId: "t2", sessionId: "d", purpose: "work" },
			],
			tasks,
		);
		expect(Object.fromEntries([...found].map(([id, item]) => [id, item.number]))).toEqual({
			a: 3,
			b: 4,
			c: 6,
			d: 2,
		});
	});

	it("takes the top parent among linked sub-tasks", () => {
		const tasks = [task(5), task(2, 5), task(1, 2)];
		const links = ["t1", "t2", "t5"].map((taskId) => ({
			taskId,
			sessionId: "a",
			purpose: "work" as const,
		}));
		expect(primaryTasks(links, tasks).get("a")?.number).toBe(5);
	});
});

describe("sessionTasks", () => {
	it("lists a session under its primary task", () => {
		const tasks = [task(1), task(2), task(3, 2)];
		const found = sessionTasks(
			[
				{ taskId: "t1", sessionId: "a", purpose: "work" },
				{ taskId: "t2", sessionId: "a", purpose: "work", origin: true },
				{ taskId: "t3", sessionId: "b", purpose: "work" },
				{ taskId: "gone", sessionId: "e", purpose: "work" },
			],
			tasks,
		);
		expect(Object.fromEntries([...found].map(([id, item]) => [id, item.number]))).toEqual({
			a: 2,
			b: 3,
		});
		expect(found.get("a")).toEqual({ id: "t2", number: 2, title: "Task 2" });
	});
});

function link(taskId: string, sessionId = "s1", origin?: boolean) {
	return { taskId, sessionId, purpose: "work" as const, origin };
}

describe("sessionTaskTree", () => {
	it("puts the primary task first, its linked sub-tasks under it, then the others", () => {
		// #1 > #2 > #3, #1 > #4 (not linked) > #5; #6 > #7.
		const tasks = [task(1), task(2, 1), task(3, 2), task(4, 1), task(5, 4), task(6), task(7, 6)];
		const gone = { ...task(8, 1), deletedAt: "2026-12-03T10:00:00Z" };
		const tree = sessionTaskTree(
			"s1",
			[
				link("t7"),
				link("t5"),
				link("t3"),
				link("t1", "s1", true),
				link("t6"),
				link("t8"),
				link("t2", "s2"),
			],
			[...tasks, gone],
		);
		expect(tree.primary?.number).toBe(1);
		const rows = (items: typeof tree.under) =>
			items.map(({ task: item, depth }) => [item.number, depth]);
		// #2 is not linked here: #3 sits right under #1, as does #5.
		expect(rows(tree.under)).toEqual([
			[3, 1],
			[5, 1],
		]);
		expect(rows(tree.also)).toEqual([
			[6, 0],
			[7, 1],
		]);
		expect(tree.linked.map((item) => item.number)).toEqual([1, 3, 5, 6, 7]);
	});

	it("nests deeper linked sub-tasks and is empty without links", () => {
		const tasks = [task(1), task(2, 1), task(3, 2)];
		const tree = sessionTaskTree("s1", [link("t3"), link("t2"), link("t1")], tasks);
		expect(tree.primary?.number).toBe(1);
		expect(tree.under.map(({ task: item, depth }) => [item.number, depth])).toEqual([
			[2, 1],
			[3, 2],
		]);
		expect(tree.also).toEqual([]);
		expect(sessionTaskTree("s9", [link("t1")], tasks)).toEqual({
			linked: [],
			primary: undefined,
			under: [],
			also: [],
		});
	});
});

describe("chipTask", () => {
	it("shows the primary task and counts the others", () => {
		const tasks = [task(1), task(2, 1), task(3)];
		const tree = sessionTaskTree("s1", [link("t2"), link("t1"), link("t3")], tasks);
		expect(chipTask(tree, undefined)).toEqual({ shown: tasks[0], more: 2 });
	});

	it("leaves out the current task", () => {
		const tasks = [task(1), task(2, 1)];
		const tree = sessionTaskTree("s1", [link("t2"), link("t1")], tasks);
		expect(chipTask(tree, "t1")).toEqual({ shown: undefined, more: 1 });
		expect(chipTask(tree, "t2")).toEqual({ shown: undefined, more: 1 });
	});

	it("shows no chip inside a task, only the count of the others", () => {
		const tasks = [task(1), task(9, 1), task(16, 1), task(20)];
		const tree = sessionTaskTree(
			"s1",
			[link("t20"), link("t9"), link("t1", "s1", true), link("t16")],
			tasks,
		);
		expect(tree.primary).toBe(tasks[0]);
		expect(chipTask(tree, "t1")).toEqual({ shown: undefined, more: 3 });
		expect(chipTask(tree, undefined)).toEqual({ shown: tasks[0], more: 3 });
	});
});
