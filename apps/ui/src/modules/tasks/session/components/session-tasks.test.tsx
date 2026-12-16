import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { SessionTaskChips } from "@/modules/tasks/session/components/session-tasks";
import type { Task, TaskSessionLink } from "@/shared/api/generated/ahab.schemas";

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

const tasks = [task(1), task(9, 1), task(16, 1), task(20)];
const links: TaskSessionLink[] = [
	{ taskId: "t9", sessionId: "s1", purpose: "work" },
	{ taskId: "t1", sessionId: "s1", purpose: "work", origin: true },
	{ taskId: "t16", sessionId: "s1", purpose: "work" },
	{ taskId: "t20", sessionId: "s1", purpose: "work" },
];

vi.mock("@/modules/tasks/session/api", () => ({
	useLinkAction: () => ({ isPending: false, mutate: () => {} }),
	useSessionLinkUpdates: () => {},
	useTaskSessionLinks: () => ({ data: links, error: null }),
}));

vi.mock("@/modules/tasks/task", () => ({
	useTasks: () => ({ data: { items: tasks } }),
	useTaskUpdates: () => {},
	StatusIcon: () => null,
	TaskPropertyChip: () => null,
}));

describe("SessionTaskChips", () => {
	it("shows the primary task's chip in the session's window", () => {
		render(<SessionTaskChips projectId="p" sessionId="s1" onOpen={() => {}} />);
		expect(screen.getByRole("button", { name: "Open #1 Task 1" })).toBeTruthy();
		expect(screen.getByRole("button", { name: /^Tasks:/ }).textContent).toBe("+3");
	});

	it("shows no chips inside its primary task, only the Tasks button counting the others", () => {
		render(<SessionTaskChips projectId="p" sessionId="s1" current="t1" onOpen={() => {}} />);
		expect(screen.queryByRole("button", { name: /^Open #/ })).toBeNull();
		expect(screen.getAllByRole("button")).toHaveLength(1);
		expect(screen.getByRole("button", { name: /^Tasks:/ }).textContent).toBe("+3");
	});

	it("shows no chips inside another linked task either", () => {
		render(<SessionTaskChips projectId="p" sessionId="s1" current="t9" onOpen={() => {}} />);
		expect(screen.queryByRole("button", { name: /^Open #/ })).toBeNull();
		expect(screen.getByRole("button", { name: /^Tasks:/ }).textContent).toBe("+3");
	});
});
