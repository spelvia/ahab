import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { describe, expect, it, vi } from "vitest";

import { ReviewContributors } from "@/modules/tasks/integration/components/review-contributors";
import type { ReviewContributors as Contributors } from "@/shared/api/generated/ahab.schemas";
import { mockServer } from "@/testing/mock-server";
import { renderWithQuery } from "@/testing/render";

vi.mock("@/modules/machines", () => ({ AgentIcon: () => null }));

const session = (id: string, title: string) => ({
	id,
	projectId: "p1",
	kind: "chat",
	title,
	chats: [{ id: `c-${id}`, agent: "claude-code" }],
	terminals: [],
	archivedAt: null,
	createdAt: "2026-12-16T10:00:00Z",
});

function serve(contributors: Contributors) {
	mockServer.use(
		http.get("*/api/v1/reviews/r1/contributors", () => HttpResponse.json(contributors)),
		http.get("*/api/v1/projects/p1/sessions", () =>
			HttpResponse.json({ items: [session("s1", "Build the cache")] }),
		),
	);
}

describe("ReviewContributors", () => {
	it("lists the sessions behind a review, with their tasks, branches and commits", async () => {
		serve({
			items: [
				{
					sessionId: "s1",
					tasks: [{ id: "t1", number: 12, title: "Cache" }],
					branches: [{ branch: "feature/cache", repository: null }],
					commits: [
						{ sha: "a".repeat(40), summary: "Add the cache", repository: null },
						{ sha: "b".repeat(40), summary: "Test it", repository: null },
					],
				},
				// A session no longer kept: not shown.
				{ sessionId: "gone", tasks: [], branches: [], commits: [] },
			],
		});
		const onOpenSession = vi.fn<(session: { id: string; title: string }) => void>();
		const onOpenTask = vi.fn<(task: { number: number }) => void>();
		renderWithQuery(
			<ReviewContributors
				projectId="p1"
				reviewId="r1"
				onOpenSession={onOpenSession}
				onOpenTask={onOpenTask}
			/>,
		);
		await userEvent.click(await screen.findByRole("button", { name: "Build the cache" }));
		expect(onOpenSession).toHaveBeenCalledWith({ id: "s1", title: "Build the cache" });
		await userEvent.click(screen.getByRole("button", { name: "#12" }));
		expect(onOpenTask).toHaveBeenCalledWith(expect.objectContaining({ number: 12 }));
		expect(screen.getByText("1 branch")).toBeInTheDocument();
		expect(screen.getByText("2 commits")).toBeInTheDocument();
		expect(screen.getAllByRole("listitem")).toHaveLength(1);
	});

	it("shows nothing while no session worked on its tasks", async () => {
		serve({ items: [] });
		const { container } = renderWithQuery(<ReviewContributors projectId="p1" reviewId="r1" />);
		await new Promise((resolve) => setTimeout(resolve, 50));
		expect(container).toBeEmptyDOMElement();
	});
});
