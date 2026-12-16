import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { describe, expect, it, vi } from "vitest";

import type { Comparison } from "@/modules/projects";
import {
	type ActivityCommit,
	type OverviewNotes,
	ReviewOverview,
} from "@/modules/reviews/review/components/overview";
import type { ReviewCommentDto, ReviewDto } from "@/shared/api/generated/ahab.schemas";
import { mockServer } from "@/testing/mock-server";
import { renderWithQuery } from "@/testing/render";

const at = "2026-12-01T10:00:00Z";
const comparison: Comparison = {
	name: "feature/x",
	base: "main",
	head: "feature/x",
	mode: "pullRequest",
};

function review(summary?: string): ReviewDto {
	return {
		id: "r1",
		projectId: "p1",
		name: "feature/x",
		base: "main",
		head: "feature/x",
		mode: "pullRequest",
		comments: 2,
		unsent: 1,
		summary: summary ? { body: summary, updatedAt: at } : null,
		createdAt: at,
		updatedAt: at,
	};
}

function comment(fields: Partial<ReviewCommentDto>): ReviewCommentDto {
	return {
		id: "c1",
		reviewId: "r1",
		path: "",
		side: "new",
		startLine: 0,
		endLine: 0,
		diff: "",
		body: "",
		kind: "review",
		replies: [],
		createdAt: at,
		updatedAt: at,
		...fields,
	};
}

const comments = [
	comment({
		id: "c1",
		path: "src/cache.rs",
		startLine: 3,
		endLine: 4,
		diff: "+let fresh = true;",
		body: "Rename this",
	}),
	comment({
		id: "c2",
		kind: "question",
		body: "How does the cache stay fresh?",
		replies: [
			{
				id: "y1",
				commentId: "c2",
				author: "agent",
				sessionId: "s1",
				body: "It is cleared on every write.",
				createdAt: at,
				updatedAt: at,
			},
		],
	}),
	// The agent's own, on a file as a whole.
	comment({
		id: "c3",
		kind: "question",
		path: "src/cache.rs",
		body: "Is this file still needed?",
		author: "agent",
		sessionId: "s1",
	}),
];

function commitAt(index: number): ActivityCommit["commit"] {
	return {
		hash: String(index).padStart(40, "a"),
		short: `c${index}`,
		subject: `Change ${index}`,
		author: "Sam",
		time: Date.parse(at) / 1000 - 600 + index,
	} as ActivityCommit["commit"];
}

function setup({ summary, many }: { summary?: string; many?: boolean } = {}) {
	const notes = {
		items: comments,
		reply: vi.fn<OverviewNotes["reply"]>(async () => true),
		remove: vi.fn<OverviewNotes["remove"]>(),
		removeReply: vi.fn<OverviewNotes["removeReply"]>(),
	};
	const onAsk = vi.fn<(text: string) => void>();
	const onComment = vi.fn<(body: string, now: boolean) => Promise<boolean>>(async () => true);
	const onJump = vi.fn<(id: string) => void>();
	renderWithQuery(
		<ReviewOverview
			review={review(summary)}
			comparison={comparison}
			totals={{ commits: 26, repositories: 2, files: 3, added: 10, removed: 1, viewed: 0 }}
			notes={notes}
			events={[
				{
					id: "e1",
					reviewId: "r1",
					kind: "base",
					actor: "agent",
					sessionId: "s1",
					data: { from: "master", to: "main" },
					createdAt: "2026-12-01T10:01:00Z",
				},
				{
					id: "e2",
					reviewId: "r1",
					kind: "sent",
					actor: "person",
					data: { comment: "c1", to: "Fix" },
					createdAt: "2026-12-01T10:02:00Z",
				},
				{
					id: "e3",
					reviewId: "r1",
					kind: "sent",
					actor: "person",
					data: { comment: "c2", to: "Fix" },
					createdAt: "2026-12-01T10:02:01Z",
				},
			]}
			commits={
				many
					? Array.from({ length: 8 }, (_, index) => ({ commit: commitAt(index) }))
					: [
							{
								commit: {
									hash: "a".repeat(40),
									short: "aaaaaaa",
									subject: "Add the cache",
									author: "Sam",
									time: Date.parse(at) / 1000 - 60,
								} as ActivityCommit["commit"],
							},
						]
			}
			outdated={new Set(["c1"])}
			onAsk={onAsk}
			onComment={onComment}
			onJump={onJump}
		/>,
	);
	return { notes, onAsk, onComment, onJump };
}

describe("ReviewOverview", () => {
	it("shows the summary and its activity: commits, comments with replies, events", async () => {
		const { onJump } = setup({ summary: "## What\n\nAdds a cache." });
		expect(await screen.findByRole("heading", { name: "What" })).toBeInTheDocument();
		expect(screen.getByRole("heading", { name: "Activity" })).toBeInTheDocument();
		expect(screen.getByText("Add the cache")).toBeInTheDocument();
		expect(screen.getByText("Rename this")).toBeInTheDocument();
		expect(screen.getByText("It is cleared on every write.")).toBeInTheDocument();
		expect(screen.getByText("Replied")).toBeInTheDocument();
		expect(screen.getByText("Changed since")).toBeInTheDocument();
		expect(screen.getByText("On the whole review")).toBeInTheDocument();
		expect(screen.getByText(/changed the base from master to main/)).toBeInTheDocument();
		// Sent together: one entry.
		expect(screen.getByText(/sent 2 comments to Fix/)).toBeInTheDocument();
		// One kind of comment: no filter by kind.
		expect(screen.queryByRole("tab", { name: /Questions/ })).not.toBeInTheDocument();
		// A comment on lines leads to them.
		await userEvent.click(screen.getByRole("button", { name: "src/cache.rs:3-4" }));
		expect(onJump).toHaveBeenCalledWith("c1");
	});

	it("counts across every repository, once", () => {
		setup();
		expect(screen.getByText("26 commits")).toBeInTheDocument();
		expect(screen.getByText("2 repositories")).toBeInTheDocument();
		expect(screen.getByText("0 of 3 viewed")).toBeInTheDocument();
	});

	it("folds a long run of commits, the rest a click away", async () => {
		setup({ many: true });
		expect(screen.getByText("8 commits")).toBeInTheDocument();
		expect(screen.getByText("Change 4")).toBeInTheDocument();
		expect(screen.queryByText("Change 5")).not.toBeInTheDocument();
		await userEvent.click(screen.getByRole("button", { name: "Show 3 more commits" }));
		expect(screen.getByText("Change 7")).toBeInTheDocument();
		await userEvent.click(screen.getByRole("button", { name: "Show fewer" }));
		expect(screen.queryByText("Change 7")).not.toBeInTheDocument();
	});

	it("opens the summary for editing when clicked, and saves it", async () => {
		const saved: unknown[] = [];
		mockServer.use(
			http.patch("*/api/v1/reviews/r1", async ({ request }) => {
				saved.push(await request.json());
				return HttpResponse.json(review("## Then"));
			}),
		);
		setup({ summary: "## What\n\nAdds a cache." });
		await userEvent.click(await screen.findByText("Adds a cache."));
		const editor = screen.getByRole("textbox", { name: "Summary" });
		expect(editor).toHaveValue("## What\n\nAdds a cache.");
		await userEvent.clear(editor);
		await userEvent.type(editor, "## Then");
		await userEvent.click(screen.getByRole("button", { name: "Save" }));
		await vi.waitFor(() => expect(saved).toEqual([{ summary: "## Then" }]));
	});

	it("asks the review's session to write the summary from the notes typed", async () => {
		const { onAsk } = setup();
		await userEvent.click(screen.getByText(/No summary yet/));
		await userEvent.type(screen.getByRole("textbox", { name: "Summary" }), "Focus on the cache");
		await userEvent.click(screen.getByRole("button", { name: /Write with AI/ }));
		expect(onAsk).toHaveBeenCalledWith(expect.stringContaining("ahab reviews summary r1 --file -"));
		expect(onAsk).toHaveBeenCalledWith(expect.stringContaining("> Focus on the cache"));
		expect(onAsk).toHaveBeenCalledWith(expect.stringContaining("git diff main...feature/x"));
		// Back to the summary, waiting for the agent's.
		expect(screen.queryByRole("textbox", { name: "Summary" })).not.toBeInTheDocument();
		expect(await screen.findByText(/Sent to the review's session/)).toBeInTheDocument();
	});

	it("replies to a comment", async () => {
		const { notes } = setup();
		const card = screen.getByText("Rename this").closest("article") as HTMLElement;
		await userEvent.click(within(card).getByRole("button", { name: "Reply" }));
		await userEvent.type(within(card).getByRole("textbox", { name: "Reply" }), "Done");
		await userEvent.click(within(card).getByRole("button", { name: "Reply" }));
		await vi.waitFor(() => expect(notes.reply).toHaveBeenCalledWith("c1", "Done"));
	});

	it("marks the agent's comments", async () => {
		const { onJump } = setup();
		const card = screen.getByText("Is this file still needed?").closest("article") as HTMLElement;
		expect(within(card).getByText("Agent")).toBeInTheDocument();
		await userEvent.click(within(card).getByRole("button", { name: "src/cache.rs" }));
		expect(onJump).toHaveBeenCalledWith("c3");
		expect(within(card).queryByRole("button", { name: /Ask agent/ })).not.toBeInTheDocument();
	});

	it("comments on the review as a whole from the bottom: pending, or now", async () => {
		const { onComment } = setup();
		const box = screen.getByRole("textbox", { name: "Comment on the review" });
		await userEvent.type(box, "Looks good");
		await userEvent.click(screen.getByRole("button", { name: "Add to review" }));
		await vi.waitFor(() => expect(onComment).toHaveBeenCalledWith("Looks good", false));
		await vi.waitFor(() => expect(box).toHaveValue(""));
		await userEvent.type(box, "Ship it");
		await userEvent.click(screen.getByRole("button", { name: /Comment now/ }));
		await vi.waitFor(() => expect(onComment).toHaveBeenCalledWith("Ship it", true));
	});

	it("asks the agent to review the changes, with its comments to come", async () => {
		const { onAsk } = setup();
		await userEvent.click(screen.getByRole("button", { name: /Review with agent/ }));
		expect(onAsk).toHaveBeenCalledWith(expect.stringContaining("`ahab-review` skill"));
		expect(onAsk).toHaveBeenCalledWith(
			expect.stringContaining("ahab reviews comment r1 --path <file>"),
		);
		expect(await screen.findByText(/Asked the agent to review/)).toBeInTheDocument();
	});
});
