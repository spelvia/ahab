import { render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import {
	OVERVIEW,
	TaskSessionPane,
	type TaskSessionParts,
	TaskSessionProvider,
	TaskWorkTabs,
} from "@/modules/tasks/session/components/task-sessions";
import type { Session, Task } from "@/shared/api/generated/ahab.schemas";

const task = { id: "t1", projectId: "p", number: 1, title: "Task" } as unknown as Task;
const session = {
	id: "s1",
	projectId: "p",
	kind: "chat",
	title: "Agent session",
	chats: [{ id: "c1", agent: "claude" }],
	terminals: [],
	archivedAt: null,
	createdAt: "2026-12-16T10:00:00Z",
} as unknown as Session;

const parts: TaskSessionParts = {
	pane: () => null,
	tab: ({ sessionId, children }) => (
		<span data-testid={`tab-${sessionId}`}>
			{children}
			<button type="button">Parts of {sessionId}</button>
		</span>
	),
	actions: ({ sessionId }) => <button type="button">Actions of {sessionId}</button>,
};

function setup(view: string) {
	const tabs = (
		<TaskWorkTabs
			task={task}
			view={view}
			opened={[]}
			onView={() => {}}
			onClose={() => {}}
			onDiscard={() => {}}
			actions={<button type="button">Close pane</button>}
		/>
	);
	render(
		<TaskSessionProvider
			index={{
				byTask: new Map(),
				sessions: [session],
				rollups: new Map([
					["t1", { agents: [{ session, taskId: "t1", state: "finished" }], state: "finished" }],
				]),
				refining: new Map(),
				numbers: new Map(),
				error: null,
			}}
		>
			<TaskSessionPane.Provider value={parts}>{tabs}</TaskSessionPane.Provider>
		</TaskSessionProvider>,
	);
}

vi.mock("@/modules/machines", () => ({ AgentIcon: () => null }));

vi.mock("@/modules/sessions", async (actual) => ({
	...(await actual<typeof import("@/modules/sessions")>()),
	TitleField: () => null,
}));

describe("TaskWorkTabs", () => {
	it("has the session's ⌄ on its agent tab, as a session window's tab does", () => {
		setup(OVERVIEW);
		const tab = screen.getByTestId("tab-s1");
		expect(within(tab).getByRole("tab", { name: /Agent session/ })).toBeTruthy();
		expect(within(tab).getByRole("button", { name: "Parts of s1" })).toBeTruthy();
		// The Overview's tab is no session's.
		expect(screen.getAllByRole("button", { name: /Parts of/ })).toHaveLength(1);
		// Not in front: the tab bar's end is the panel's own.
		expect(screen.queryByRole("button", { name: "Actions of s1" })).toBeNull();
	});

	it("ends the tab bar with the session's tasks and ⋯ while its tab is in front", () => {
		setup("s1");
		const end = screen.getByRole("button", { name: "Close pane" }).parentElement;
		expect(end).not.toBeNull();
		expect(within(end as HTMLElement).getByRole("button", { name: "Actions of s1" })).toBeTruthy();
	});
});
