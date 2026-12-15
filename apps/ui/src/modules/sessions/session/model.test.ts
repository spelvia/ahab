import { describe, expect, it } from "vitest";

import {
	folderWithin,
	moveInOrder,
	partState,
	selectRange,
	sessionGroups,
	sessionTree,
} from "@/modules/sessions/session/model";
import type { Chat, Session, SessionFolder } from "@/shared/api/generated/ahab.schemas";

const folder = (
	id: string,
	name: string,
	parentId: string | null = null,
	pinnedAt: string | null = null,
): SessionFolder => ({
	id,
	projectId: "p",
	name,
	parentId,
	pinnedAt,
	createdAt: "2026-11-19T09:00:00Z",
	updatedAt: "2026-11-19T09:00:00Z",
});

const session = (id: string, change: Partial<Session> = {}): Session => ({
	id,
	kind: "chat",
	title: id,
	projectId: "p",
	state: "idle",
	waiting: 0,
	chats: [],
	terminal: null,
	terminals: [],
	folderId: null,
	pinnedAt: null,
	archivedAt: null,
	createdAt: "2026-11-19T09:00:00Z",
	updatedAt: "2026-11-19T09:00:00Z",
	...change,
});

describe("the Sessions view's tree", () => {
	it("nests folders, pinned first, then by name and by latest activity", () => {
		const tree = sessionTree(
			[
				session("old", { updatedAt: "2026-11-19T08:00:00Z" }),
				session("new", { updatedAt: "2026-11-19T10:00:00Z" }),
				session("pinned", { pinnedAt: "2026-11-19T07:00:00Z", updatedAt: "2026-11-01T00:00:00Z" }),
				session("bug", { folderId: "bugs", state: "needsYou" }),
				session("lost", { folderId: "gone" }),
			],
			[
				folder("work", "Work"),
				folder("bugs", "Bugs", "work"),
				folder("alpha", "Alpha"),
				folder("zed", "Zed", null, "2026-11-19T06:00:00Z"),
			],
		);
		expect(tree.folders.map((node) => node.folder.name)).toEqual(["Zed", "Alpha", "Work"]);
		const work = tree.folders[2]!;
		expect(work.folders.map((node) => node.folder.name)).toEqual(["Bugs"]);
		expect(work.waiting).toBe(1);
		expect(work.count).toBe(1);
		expect(tree.sessions.map((item) => item.id)).toEqual(["pinned", "new", "lost", "old"]);
	});

	it("orders by when a session was worked in, not by when its agent last stopped", () => {
		const tree = sessionTree(
			[
				// Its agent stopped at the restart, after the other was worked in.
				session("restarted", {
					updatedAt: "2026-11-19T12:00:00Z",
					activeAt: "2026-11-19T08:00:00Z",
				}),
				session("worked", { updatedAt: "2026-11-19T10:00:00Z", activeAt: "2026-11-19T10:00:00Z" }),
				// From a server before `activeAt`.
				session("older", { updatedAt: "2026-11-19T09:00:00Z" }),
			],
			[],
		);
		expect(tree.sessions.map((item) => item.id)).toEqual(["worked", "older", "restarted"]);
	});

	it("puts a folder in a loop, or under a folder that is gone, at the top", () => {
		const tree = sessionTree(
			[],
			[folder("a", "A", "b"), folder("b", "B", "a"), folder("c", "C", "gone")],
		);
		expect(tree.folders.map((node) => node.folder.name)).toEqual(["A", "B", "C"]);
	});

	it("knows a folder cannot go into itself or its own folders", () => {
		const all = [folder("work", "Work"), folder("bugs", "Bugs", "work"), folder("other", "Other")];
		expect(folderWithin(all, "bugs", "work")).toBe(true);
		expect(folderWithin(all, "work", "work")).toBe(true);
		expect(folderWithin(all, "other", "work")).toBe(false);
	});
});

const label = (_grouping: string, key: string) => key;
const ids = (groups: { key: string; sessions: Session[] }[]) =>
	groups.map((group) => [group.key, group.sessions.map((item) => item.id)]);

describe("sorting and grouping sessions", () => {
	const now = new Date("2026-11-23T12:00:00");
	const list = [
		session("b", {
			title: "beta",
			state: "ended",
			updatedAt: "2026-11-23T10:00:00",
			createdAt: "2026-11-01T00:00:00Z",
		}),
		session("a", {
			title: "Alpha",
			state: "needsYou",
			updatedAt: "2026-11-22T10:00:00",
			createdAt: "2026-11-02T00:00:00Z",
		}),
		session("c", {
			title: "gamma",
			state: "working",
			updatedAt: "2026-10-01T10:00:00",
			createdAt: "2026-11-03T00:00:00Z",
		}),
	];

	it("sorts by activity, creation or name", () => {
		expect(ids(sessionGroups(list, "none", "activity", label, now))).toEqual([
			["all", ["b", "a", "c"]],
		]);
		expect(ids(sessionGroups(list, "none", "created", label, now))).toEqual([
			["all", ["c", "a", "b"]],
		]);
		expect(ids(sessionGroups(list, "none", "name", label, now))).toEqual([
			["all", ["a", "b", "c"]],
		]);
	});

	it("groups by status (needing you first) and by day", () => {
		expect(ids(sessionGroups(list, "status", "activity", label, now))).toEqual([
			["needsYou", ["a"]],
			["working", ["c"]],
			["ended", ["b"]],
		]);
		expect(ids(sessionGroups(list, "day", "activity", label, now))).toEqual([
			["today", ["b"]],
			["yesterday", ["a"]],
			["older", ["c"]],
		]);
	});

	it("groups by task: the latest worked in first, sessions without one last", () => {
		const fix = { id: "t1", number: 1, title: "Fix login" };
		const docs = { id: "t2", number: 2, title: "Docs" };
		const tasks = new Map([
			["a", fix],
			["c", fix],
			["d", docs],
		]);
		const more = [
			...list,
			session("d", {
				title: "delta",
				updatedAt: "2026-11-23T11:00:00",
				createdAt: "2026-11-04T00:00:00Z",
			}),
			session("e", {
				title: "epsilon",
				updatedAt: "2026-11-23T11:30:00",
				createdAt: "2026-11-05T00:00:00Z",
			}),
		];
		const groups = sessionGroups(
			more,
			"task",
			"activity",
			(_grouping, key, task) => (task ? `#${task.number} ${task.title}` : key),
			now,
			(item) => tasks.get(item.id),
		);
		// Docs' session is newer than any of Fix login's; "No task" stays last
		// though its sessions are the newest.
		expect(ids(groups)).toEqual([
			["task:t2", ["d"]],
			["task:t1", ["a", "c"]],
			["none", ["e", "b"]],
		]);
		expect(groups.map((group) => group.label)).toEqual(["#2 Docs", "#1 Fix login", "none"]);
		expect(groups[1]?.task).toEqual(fix);
		expect(groups[2]?.task).toBeUndefined();
		// Without tasks, everything is under "No task".
		expect(ids(sessionGroups(list, "task", "name", label, now))).toEqual([
			["none", ["a", "b", "c"]],
		]);
	});

	it("selects a range in either direction", () => {
		const listed = ["a", "b", "c", "d"];
		expect(selectRange(listed, "b", "d")).toEqual(["b", "c", "d"]);
		expect(selectRange(listed, "d", "b")).toEqual(["b", "c", "d"]);
		expect(selectRange(listed, "gone", "c")).toEqual(["c"]);
	});
});

describe("ordering sessions by hand", () => {
	it("lists the never placed first, newest first, then the placed in their order", () => {
		const tree = sessionTree(
			[
				session("placed-2", { position: 2 }),
				session("old", { createdAt: "2026-11-19T08:00:00Z" }),
				session("placed-0", { position: 0, updatedAt: "2026-11-20T09:00:00Z" }),
				session("new", { createdAt: "2026-11-19T10:00:00Z" }),
			],
			[],
			"manual",
		);
		expect(tree.sessions.map((item) => item.id)).toEqual(["new", "old", "placed-0", "placed-2"]);
	});

	it("moves one before or after another", () => {
		const list = ["a", "b", "c", "d"];
		expect(moveInOrder(list, "a", "c", true)).toEqual(["b", "c", "a", "d"]);
		expect(moveInOrder(list, "d", "b", false)).toEqual(["a", "d", "b", "c"]);
		expect(moveInOrder(list, "b", "b", false)).toEqual(list);
		expect(moveInOrder(list, "x", "b", false)).toEqual(list);
	});
});

const chat = (change: Partial<Chat> = {}): Chat => ({
	id: "c",
	sessionId: "s",
	projectId: "p",
	machineId: "m",
	agent: "claude-code",
	title: "Fix it",
	model: null,
	effort: null,
	mode: null,
	state: "live",
	status: "idle",
	unrestricted: false,
	resumable: true,
	openRequests: [],
	closeReason: null,
	createdAt: "2026-11-19T09:00:00Z",
	updatedAt: "2026-11-19T09:00:00Z",
	...change,
});
const state = (c: Chat) =>
	partState({ key: `chat:${c.id}`, kind: "chat", chat: c, createdAt: c.createdAt }).label;

describe("a chat's state in its tab", () => {
	it("works in the background while its subagents or tasks do, its turn over", () => {
		expect(state(chat())).toBe("idle");
		expect(state(chat({ sideWork: true }))).toBe("working in the background");
		expect(state(chat({ sideWork: true, status: "working" }))).toBe("working");
	});
});
