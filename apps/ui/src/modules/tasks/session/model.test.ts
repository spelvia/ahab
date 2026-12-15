import { describe, expect, it } from "vitest";

import {
	agentState,
	agentsTogether,
	chipTasks,
	treeAgents,
	relatedTasks,
	rollUpAgents,
	sessionTasks,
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

describe("sessionTasks", () => {
	it("lists a session under the task it works on, then the oldest", () => {
		const tasks = [task(1), task(2), task(3, 2)];
		const found = sessionTasks(
			[
				// Refining #1, working on #2: under #2.
				{ taskId: "t1", sessionId: "a", purpose: "refine" },
				{ taskId: "t2", sessionId: "a", purpose: "work" },
				// Working on both: the oldest, #1.
				{ taskId: "t2", sessionId: "b", purpose: "work" },
				{ taskId: "t1", sessionId: "b", purpose: "work" },
				// Only refining: still under it.
				{ taskId: "t2", sessionId: "c", purpose: "refine" },
				// A sub-task's session: under the sub-task.
				{ taskId: "t3", sessionId: "d", purpose: "work" },
				// A deleted task's: under none.
				{ taskId: "gone", sessionId: "e", purpose: "work" },
			],
			tasks,
		);
		expect(Object.fromEntries([...found].map(([id, item]) => [id, item.number]))).toEqual({
			a: 2,
			b: 1,
			c: 2,
			d: 3,
		});
		expect(found.get("a")).toEqual({ id: "t2", number: 2, title: "Task 2" });
	});
});

function link(taskId: string, sessionId = "s1") {
	return { taskId, sessionId, purpose: "work" as const };
}

describe("relatedTasks", () => {
	it("lists the linked tasks, then their parent and its other sub-tasks", () => {
		const tasks = [task(1), task(2, 1), task(3, 1), task(4, 1), task(5), task(6, 5)];
		const gone = { ...task(7, 1), deletedAt: "2026-12-03T10:00:00Z" };
		const related = relatedTasks(
			"s1",
			[link("t2"), link("t4"), link("t5", "s2")],
			[...tasks, gone],
		);
		expect(related.linked.map((item) => item.number)).toEqual([2, 4]);
		expect(related.sameParent.map(({ task: item, parent }) => [item.number, parent])).toEqual([
			[1, true],
			[3, false],
		]);
	});

	it("has no neighbours for top-level tasks, and nothing unlinked", () => {
		const tasks = [task(1), task(2, 1)];
		expect(relatedTasks("s1", [link("t1")], tasks)).toEqual({
			linked: [tasks[0]],
			sameParent: [],
		});
		expect(relatedTasks("s9", [link("t1")], tasks)).toEqual({ linked: [], sameParent: [] });
	});
});

describe("chipTasks", () => {
	it("leaves out the current task and counts what does not fit", () => {
		const linked = [task(1), task(2), task(3), task(4)];
		const chips = chipTasks(linked, "t2", 2);
		expect(chips.shown.map((item) => item.number)).toEqual([1, 3]);
		expect(chips.more).toBe(1);
	});

	it("shows them all without a current task, up to the limit", () => {
		const linked = [task(1), task(2)];
		expect(chipTasks(linked, undefined, 2)).toEqual({ shown: linked, more: 0 });
		expect(chipTasks(linked, "t1", 0)).toEqual({ shown: [], more: 1 });
	});
});
