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
	mockServer.use(
		http.get("*/api/v1/projects/p1/reviews", () => HttpResponse.json({ items })),
		http.delete("*/api/v1/reviews/:id", ({ params }) => {
			removed.push(String(params.id));
			return new HttpResponse(null, { status: 204 });
		}),
	);
	return removed;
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
		const removed = serve([review({ id: "r1", comments: 2 })]);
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
});
