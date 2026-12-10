import { describe, expect, it } from "vitest";

import {
	agentState,
	agentsTogether,
	groupAgents,
	rollUpAgents,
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

describe("groupAgents", () => {
	const states: Record<string, AgentState> = { a: "idle", b: "working", c: "needsYou" };
	const stateOf = (each: Session) => states[each.id] ?? "idle";

	it("puts the task's own first, then each sub-task in tree order, the worst first", () => {
		const linked = new Map([
			["t3", [session("c")]],
			["t1", [session("a"), session("b")]],
			// A session on the parent and a sub-task shows under both.
			["t2", [session("b")]],
		]);
		const groups = groupAgents("t1", [task(2, 1), task(3, 2), task(5, 1)], linked, stateOf);
		expect(
			groups.map((group) => [group.taskId, group.agents.map((agent) => agent.session.id)]),
		).toEqual([
			["t1", ["b", "a"]],
			["t2", ["b"]],
			["t3", ["c"]],
		]);
	});

	it("is empty with no agents", () => {
		expect(groupAgents("t1", [task(2, 1)], new Map(), stateOf)).toEqual([]);
	});
});
