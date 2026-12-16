import { render, screen, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";

import { SessionPane, taskSessionParts } from "@/app/shell/session-pane";
import type { Session } from "@/shared/api/generated/ahab.schemas";

const session = {
	id: "s1",
	projectId: "p",
	title: "Session",
	chats: [],
	terminals: [],
	archivedAt: null,
} as unknown as Session;

vi.mock("@/modules/sessions", () => ({
	SessionView: () => <div data-testid="view" />,
	SessionMenu: ({ trigger }: { trigger: ReactNode }) => trigger,
	SessionPartPicker: ({ children }: { children?: ReactNode }) => (
		<div data-testid="picker">
			{children}
			<button type="button">Tabs</button>
		</div>
	),
	touchChatTarget: () => {},
	useDraft: () => [],
	useSession: () => ({ data: session }),
}));

vi.mock("@/modules/platform", () => ({ useFeatureFlags: () => () => true }));

vi.mock("@/modules/tasks", () => ({
	SessionTaskChips: ({ current }: { current?: string }) => (
		<button type="button">Tasks in {current ?? "window"}</button>
	),
}));

describe("SessionPane", () => {
	it("is the session's view alone: its controls are on its tab and tab bar", () => {
		const { container } = render(<SessionPane sessionId="s1" />);
		expect(container.firstElementChild).toBe(screen.getByTestId("view"));
		expect(screen.queryByRole("button")).toBeNull();
	});

	it("inside a task, too: no controls float over its chat", () => {
		render(<>{taskSessionParts.pane({ sessionId: "s1", taskId: "t1", compact: true })}</>);
		expect(screen.queryByRole("button")).toBeNull();
		expect(screen.queryByRole("toolbar")).toBeNull();
	});
});

describe("taskSessionParts", () => {
	it("puts the window tab's ⌄ on a task's agent tab, around the tab", () => {
		render(
			<>
				{taskSessionParts.tab({
					sessionId: "s1",
					children: (
						<button type="button" role="tab">
							Agent
						</button>
					),
				})}
			</>,
		);
		const picker = screen.getByTestId("picker");
		expect(within(picker).getByRole("tab", { name: "Agent" })).toBeTruthy();
		expect(within(picker).getByRole("button", { name: "Tabs" })).toBeTruthy();
	});

	it("ends the tab bar with the session's tasks (but the task it is in) and ⋯", () => {
		render(<>{taskSessionParts.actions({ sessionId: "s1", taskId: "t1", onRename: () => {} })}</>);
		expect(screen.getByRole("button", { name: "Tasks in t1" })).toBeTruthy();
		expect(screen.getByRole("button", { name: "Session actions" })).toBeTruthy();
		expect(screen.queryByRole("button", { name: "Tabs" })).toBeNull();
	});
});
