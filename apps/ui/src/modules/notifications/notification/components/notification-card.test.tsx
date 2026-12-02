import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import {
	NotificationCard,
	NotificationStrip,
} from "@/modules/notifications/notification/components/notification-card";
import type { Notification as AhabNotification } from "@/shared/api/generated/ahab.schemas";
import { renderWithRouter } from "@/testing/render";

const finished: AhabNotification = {
	id: "n1",
	kind: "sessions.finished",
	source: "ahab",
	level: "success",
	title: "Fix the flaky test",
	body: "All 23 tests pass now.",
	headline: "Codex finished",
	target: {
		type: "session",
		agent: "codex",
		agentName: "Codex",
		model: "gpt-5.2",
		projectName: "ahab",
		machineName: "rhea",
	},
	createdAt: new Date().toISOString(),
};

describe("NotificationCard", () => {
	it("puts the session on top, the agent as its icon, and a preview", async () => {
		renderWithRouter(<NotificationCard notification={finished} />);
		expect(await screen.findByText("Fix the flaky test")).toBeInTheDocument();
		expect(screen.getByText("Finished")).toBeInTheDocument();
		expect(screen.getByText("gpt-5.2")).toBeInTheDocument();
		expect(screen.getByText("All 23 tests pass now.")).toBeInTheDocument();
		expect(screen.getByText("ahab")).toBeInTheDocument();
		expect(screen.getByText("rhea")).toBeInTheDocument();
		// The agent's name is for screen readers and on hover, not in the title.
		expect(screen.getByText("Codex")).toHaveClass("sr-only");
		expect(screen.getByLabelText("Unread")).toBeInTheDocument();
	});

	it("shows an older notification as it was sent", async () => {
		renderWithRouter(
			<NotificationCard
				notification={{
					...finished,
					title: "Codex finished",
					body: "Fix the flaky test",
					headline: null,
					target: { type: "session" },
					readAt: new Date().toISOString(),
				}}
			/>,
		);
		expect(await screen.findByText("Codex finished")).toBeInTheDocument();
		expect(screen.getByText("Fix the flaky test")).toBeInTheDocument();
		expect(screen.queryByLabelText("Unread")).not.toBeInTheDocument();
	});
});

describe("NotificationStrip", () => {
	it("is the title and what happened, and opens on a tap", async () => {
		const { default: userEvent } = await import("@testing-library/user-event");
		let opened = false;
		renderWithRouter(
			<NotificationStrip
				notification={{ ...finished, target: { ...finished.target, modelName: "GPT-5.2" } }}
				onOpen={() => {
					opened = true;
				}}
			/>,
		);
		expect(await screen.findByText("Fix the flaky test")).toBeInTheDocument();
		expect(screen.getByText("Finished")).toBeInTheDocument();
		expect(screen.getByText("· GPT-5.2")).toBeInTheDocument();
		expect(screen.queryByText("All 23 tests pass now.")).not.toBeInTheDocument();
		await userEvent.click(screen.getByRole("button"));
		expect(opened).toBe(true);
	});
});
