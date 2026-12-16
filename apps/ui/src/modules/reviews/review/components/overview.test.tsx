import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { describe, expect, it, vi } from "vitest";

import type { Comparison } from "@/modules/projects";
import {
	type OverviewAgent,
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

function setup({ summary, chat = true }: { summary?: string; chat?: boolean } = {}) {
	const notes = {
		items: comments,
		reply: vi.fn<OverviewNotes["reply"]>(async () => true),
		remove: vi.fn<OverviewNotes["remove"]>(),
		removeReply: vi.fn<OverviewNotes["removeReply"]>(),
	};
	const agent = {
		chat: chat ? { sessionId: "s1", chatId: "h1" } : undefined,
		ask: vi.fn<OverviewAgent["ask"]>(async () => true),
	};
	const onJump = vi.fn<(id: string) => void>();
	const onShowAgent = vi.fn<() => void>();
	renderWithQuery(
		<ReviewOverview
			review={review(summary)}
			comparison={comparison}
			data={undefined}
			notes={notes}
			agent={agent}
			onJump={onJump}
			onShowAgent={onShowAgent}
		/>,
	);
	return { notes, agent, onJump, onShowAgent };
}

describe("ReviewOverview", () => {
	it("shows the summary and every comment with its kind and replies", async () => {
		const { onJump } = setup({ summary: "## What\n\nAdds a cache." });
		expect(await screen.findByRole("heading", { name: "What" })).toBeInTheDocument();
		expect(screen.getByText("Rename this")).toBeInTheDocument();
		expect(screen.getByText("It is cleared on every write.")).toBeInTheDocument();
		expect(screen.getByText("Answered")).toBeInTheDocument();
		expect(screen.getByText("On the whole review")).toBeInTheDocument();
		// A comment on lines leads to them.
		await userEvent.click(screen.getByRole("button", { name: "src/cache.rs:3-4" }));
		expect(onJump).toHaveBeenCalledWith("c1");
		// Only the questions.
		await userEvent.click(screen.getByRole("tab", { name: /Questions/ }));
		expect(screen.queryByText("Rename this")).not.toBeInTheDocument();
		expect(screen.getByText("How does the cache stay fresh?")).toBeInTheDocument();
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

	it("asks the agent to write the summary from the notes typed, bringing its chat up", async () => {
		const { agent, onShowAgent } = setup({ chat: false });
		await userEvent.click(screen.getByText(/No summary yet/));
		await userEvent.type(screen.getByRole("textbox", { name: "Summary" }), "Focus on the cache");
		await userEvent.click(screen.getByRole("button", { name: /Write with AI/ }));
		expect(agent.ask).toHaveBeenCalledWith(
			expect.stringContaining("ahab reviews summary r1 --file -"),
		);
		expect(agent.ask).toHaveBeenCalledWith(expect.stringContaining("> Focus on the cache"));
		expect(agent.ask).toHaveBeenCalledWith(expect.stringContaining("git diff main...feature/x"));
		expect(onShowAgent).toHaveBeenCalled();
		// Back to the summary, waiting for the agent's.
		expect(screen.queryByRole("textbox", { name: "Summary" })).not.toBeInTheDocument();
		expect(await screen.findByText(/Asked the agent/)).toBeInTheDocument();
	});

	it("replies to a comment", async () => {
		const { notes } = setup();
		const card = screen.getByText("Rename this").closest("article") as HTMLElement;
		await userEvent.click(within(card).getByRole("button", { name: "Reply" }));
		await userEvent.type(within(card).getByRole("textbox", { name: "Reply" }), "Done");
		await userEvent.click(within(card).getByRole("button", { name: "Reply" }));
		await vi.waitFor(() => expect(notes.reply).toHaveBeenCalledWith("c1", "Done"));
	});

	it("marks the agent's comments, and asks about a file as a whole", async () => {
		const { agent, onJump } = setup();
		const card = screen.getByText("Is this file still needed?").closest("article") as HTMLElement;
		expect(within(card).getByText("Agent")).toBeInTheDocument();
		await userEvent.click(within(card).getByRole("button", { name: "src/cache.rs" }));
		expect(onJump).toHaveBeenCalledWith("c3");
		await userEvent.click(within(card).getByRole("button", { name: /Ask agent/ }));
		expect(agent.ask).toHaveBeenCalledWith(
			expect.stringContaining("on the file src/cache.rs as a whole"),
		);
		expect(agent.ask).toHaveBeenCalledWith(expect.stringContaining("`ahab-answer` skill"));
	});

	it("asks the agent to review the changes, with its comments to come", async () => {
		const { agent } = setup();
		await userEvent.click(screen.getByRole("button", { name: /Review with agent/ }));
		expect(agent.ask).toHaveBeenCalledWith(expect.stringContaining("`ahab-review` skill"));
		expect(agent.ask).toHaveBeenCalledWith(
			expect.stringContaining("ahab reviews comment r1 --path <file>"),
		);
		expect(await screen.findByText(/Asked the agent to review/)).toBeInTheDocument();
	});
});
