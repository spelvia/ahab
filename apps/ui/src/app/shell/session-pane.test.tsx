import { render, screen, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";

import { SessionPane } from "@/app/shell/session-pane";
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
	SessionView: ({ overlay }: { overlay?: ReactNode }) => (
		<div data-testid="view">
			<div data-testid="overlay">{overlay}</div>
		</div>
	),
	SessionMenu: ({ trigger }: { trigger: ReactNode }) => trigger,
	SessionPartPicker: () => <button type="button">Tabs</button>,
	TitleField: () => null,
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
	it("floats its controls over the session's view, with no row of their own", () => {
		const { container } = render(<SessionPane sessionId="s1" controls currentTask="t1" />);
		// The view is all there is: no bar above it.
		expect(container.firstElementChild).toBe(screen.getByTestId("view"));
		const controls = within(screen.getByTestId("overlay")).getByRole("toolbar", {
			name: "Session controls",
		});
		expect(within(controls).getByRole("button", { name: "Tabs" })).toBeTruthy();
		expect(within(controls).getByRole("button", { name: "Tasks in t1" })).toBeTruthy();
		expect(within(controls).getByRole("button", { name: "Session actions" })).toBeTruthy();
	});

	it("has no controls in its own window, whose tab and tab bar hold them", () => {
		const { container } = render(<SessionPane sessionId="s1" />);
		expect(container.firstElementChild).toBe(screen.getByTestId("view"));
		expect(screen.queryByRole("toolbar")).toBeNull();
	});
});
