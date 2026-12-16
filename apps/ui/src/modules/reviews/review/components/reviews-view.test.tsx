import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { describe, expect, it, vi } from "vitest";

import type { Comparison } from "@/modules/projects";
import { ReviewsView } from "@/modules/reviews/review/components/reviews-view";
import type { Project, ReviewDto } from "@/shared/api/generated/ahab.schemas";
import { mockServer } from "@/testing/mock-server";
import { renderWithQuery } from "@/testing/render";

const at = "2026-12-01T10:00:00Z";
const project: Project = {
	id: "p1",
	name: "demo",
	machineId: "m1",
	machineName: "atlas",
	path: "/home/me/demo",
	mode: "readWrite",
	state: "active",
	availability: "available",
	createdAt: at,
	updatedAt: at,
};

function review(fields: Partial<ReviewDto>): ReviewDto {
	return {
		id: "r1",
		projectId: "p1",
		name: "feature/x",
		base: "main",
		head: "feature/x",
		mode: "pullRequest",
		comments: 0,
		unsent: 0,
		questions: 0,
		createdAt: at,
		updatedAt: at,
		...fields,
	};
}

function serve(items: ReviewDto[]) {
	const removed: string[] = [];
	const archived: string[] = [];
	mockServer.use(
		http.post("*/api/v1/reviews/:id/archive", ({ params }) => {
			archived.push(String(params.id));
			return HttpResponse.json(items[0]);
		}),
		http.get("*/api/v1/projects/p1/reviews", () => HttpResponse.json({ items })),
		http.delete("*/api/v1/reviews/:id", ({ params }) => {
			removed.push(String(params.id));
			return new HttpResponse(null, { status: 204 });
		}),
	);
	return { removed, archived };
}

function show(onOpen = vi.fn<(comparison: Comparison) => void>()) {
	renderWithQuery(<ReviewsView project={project} repositories={[]} inside onOpen={onOpen} />);
	return onOpen;
}

describe("ReviewsView", () => {
	it("lists every review with its title, comments and open questions", async () => {
		serve([
			review({
				id: "r1",
				comments: 3,
				unsent: 2,
				questions: 1,
				summary: { body: "# Caches the index\n\nMore.", updatedAt: at },
				chat: { sessionId: "s1", chatId: "c1" },
			}),
			review({ id: "r2", name: "fix/y", head: "fix/y" }),
		]);
		const onOpen = show();
		const list = await screen.findByRole("list", { name: "Reviews" });
		const [first, second] = within(list).getAllByRole("listitem");
		expect(first).toHaveTextContent("Caches the index");
		expect(first).toHaveTextContent("main ← feature/x");
		expect(first).toHaveTextContent("3 comments");
		expect(first).toHaveTextContent("2 not sent");
		expect(first).toHaveTextContent("1 open question");
		expect(within(first as HTMLElement).getByLabelText("Has its own agent chat")).toBeVisible();
		// Without a summary, what it compares is its title; opened yet unwritten.
		expect(second).toHaveTextContent("main ← fix/y");
		expect(second).toHaveTextContent("No comments yet");

		await userEvent.click(within(second as HTMLElement).getByText("main ← fix/y"));
		expect(onOpen).toHaveBeenCalledWith(
			expect.objectContaining({ base: "main", head: "fix/y", name: "fix/y" }),
		);
	});

	it("removes a review once asked", async () => {
		const { removed } = serve([review({ id: "r1", comments: 2 })]);
		show();
		await userEvent.click(await screen.findByRole("button", { name: "Remove review" }));
		const dialog = await screen.findByRole("alertdialog");
		expect(dialog).toHaveTextContent("its 2 comments");
		await userEvent.click(within(dialog).getByRole("button", { name: "Remove" }));
		await vi.waitFor(() => expect(removed).toEqual(["r1"]));
	});

	it("offers to start one while there are none", async () => {
		serve([]);
		show();
		expect(await screen.findByText(/No reviews yet/)).toBeVisible();
		expect(screen.getAllByRole("button", { name: "Start a review" })).not.toHaveLength(0);
	});

	it("names each review's repository by its folder, the project's own by the project's name", async () => {
		serve([
			review({ id: "r1", parts: ["r2"] }),
			review({ id: "r2", repository: "services/api", partOf: "r1" }),
			review({ id: "r3", repository: "repos/web-fix", name: "fix/y", head: "fix/y" }),
		]);
		renderWithQuery(
			<ReviewsView
				project={project}
				repositories={[
					{ path: "" },
					{ path: "services/api" },
					{ path: "repos/web", repository: "repos/web" },
					// A worktree goes under the repository it checks out.
					{ path: "repos/web-fix", repository: "repos/web" },
				]}
				inside
				onOpen={vi.fn<(comparison: Comparison) => void>()}
			/>,
		);
		// Grouped by repository (the start): the project's folder first.
		const groups = await screen.findAllByRole("region");
		expect(groups.map((group) => group.getAttribute("aria-label"))).toEqual(["demo", "web"]);
		// The folder's name, and where it is beside it.
		expect(groups[1]).toHaveTextContent("webrepos");
		const [first] = within(groups[0] as HTMLElement).getAllByRole("listitem");
		expect(first).toHaveTextContent("demo, api");
		expect(first).not.toHaveTextContent("services/api");
		expect(within(groups[1] as HTMLElement).getByRole("listitem")).toHaveTextContent("web-fix");
	});

	it("sorts and groups as chosen, and remembers it", async () => {
		serve([
			review({ id: "r1", name: "b", head: "b", updatedAt: "2026-12-03T10:00:00Z" }),
			review({ id: "r2", name: "a", head: "a", repository: "api" }),
		]);
		show();
		await screen.findAllByRole("region");
		await userEvent.click(screen.getByRole("button", { name: "Sort and group reviews" }));
		await userEvent.click(await screen.findByRole("menuitemradio", { name: "Nothing" }));
		const list = await screen.findByRole("list", { name: "Reviews" });
		// Latest activity first.
		expect(within(list).getAllByRole("listitem")[0]).toHaveTextContent("main ← b");
		await userEvent.click(screen.getByRole("button", { name: "Sort and group reviews" }));
		await userEvent.click(await screen.findByRole("menuitemradio", { name: "Name" }));
		expect(within(list).getAllByRole("listitem")[0]).toHaveTextContent("main ← a");
		expect(localStorage.getItem("ahab.preferences.v1")).toContain('"reviewListView"');
	});

	it("archives a review, and folds the archived away at the end", async () => {
		const asked = serve([
			review({ id: "r1" }),
			review({
				id: "r2",
				name: "old",
				head: "old",
				archivedAt: at,
				autoArchived: true,
			}),
		]);
		show();
		const list = await screen.findByRole("list", { name: "Reviews" });
		expect(within(list).getAllByRole("listitem")).toHaveLength(1);
		await userEvent.click(screen.getByRole("button", { name: "Archived (1)" }));
		const archived = screen.getByRole("list", { name: "Archived reviews" });
		expect(archived).toHaveTextContent("Auto-archived");
		expect(within(archived).getByRole("button", { name: "Bring back main ← old" })).toBeVisible();
		await userEvent.click(within(list).getByRole("button", { name: "Archive main ← feature/x" }));
		await vi.waitFor(() => expect(asked.archived).toEqual(["r1"]));
	});
});
