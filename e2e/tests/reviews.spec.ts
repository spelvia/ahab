import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { Page } from "@playwright/test";

import { expect, test } from "./paired";

/** A project that is a Git repository: `main`, and `feature/cache` with a change on it. */
async function openRepository(page: Page) {
	const folder = mkdtempSync(join(tmpdir(), "ahab-e2e-review-"));
	const git = (...args: string[]) =>
		execFileSync("git", ["-c", "user.name=Test", "-c", "user.email=test@example.com", ...args], {
			cwd: folder,
		});
	git("init", "-q", "-b", "main");
	writeFileSync(join(folder, "cache.ts"), "export const ttl = 60;\n");
	git("add", ".");
	git("commit", "-q", "-m", "Start");
	git("checkout", "-q", "-b", "feature/cache");
	writeFileSync(
		join(folder, "cache.ts"),
		"export const ttl = 60;\nexport function clear(keys: string[]) {\n\treturn keys.length;\n}\n",
	);
	git("commit", "-q", "-am", "Clear the cache on write");
	git("checkout", "-q", "main");
	const opened = await page.request.post("/api/v1/projects/open", { data: { path: folder } });
	expect(opened.ok()).toBeTruthy();
	const { project } = (await opened.json()) as { project: { id: string } };
	return project.id;
}

test("a review opens on its Overview: summary, comments by kind, replies", async ({ page }) => {
	const project = await openRepository(page);
	const started = await page.request.post(`/api/v1/projects/${project}/reviews`, {
		data: { name: "feature/cache", base: "main", head: "feature/cache", mode: "pullRequest" },
	});
	expect(started.ok()).toBeTruthy();
	const review = (await started.json()) as { id: string };
	await page.request.patch(`/api/v1/reviews/${review.id}`, {
		data: { summary: "## What changes\n\nAdds `clear`, which empties the cache on write." },
	});
	await page.request.post(`/api/v1/reviews/${review.id}/comments`, {
		data: {
			path: "cache.ts",
			side: "new",
			startLine: 2,
			endLine: 3,
			diff: "+export function clear(keys: string[]) {\n+\treturn keys.length;",
			body: "Name it `clearKeys`?",
		},
	});
	const asked = await page.request.post(`/api/v1/reviews/${review.id}/comments`, {
		data: {
			path: "",
			side: "new",
			startLine: 0,
			endLine: 0,
			diff: "",
			body: "Who calls `clear`?",
			kind: "question",
		},
	});
	const question = (await asked.json()) as { id: string };
	await page.request.post(`/api/v1/review-comments/${question.id}/replies`, {
		data: { body: "Nothing yet: the next change wires it in." },
	});

	// Wide enough for the agent's chat beside the Overview.
	await page.setViewportSize({ width: 1700, height: 1000 });
	await page.goto(`/p/${project}`);
	await page.getByRole("button", { name: /^Git/ }).first().click();
	await page.getByRole("button", { name: /main ← feature\/cache/ }).click();

	const overview = page.getByRole("heading", { name: "What changes" });
	await expect(overview).toBeVisible();
	await expect(page.getByRole("tab", { name: /Overview/ })).toHaveAttribute(
		"aria-selected",
		"true",
	);
	await expect(page.getByText("Who calls clear?")).toBeVisible();
	await expect(page.getByText("Nothing yet: the next change wires it in.")).toBeVisible();
	await expect(page.getByText("On the whole review")).toBeVisible();
	// The agent's chat sits beside it, ready to start.
	await expect(page.getByRole("region", { name: "Agent" })).toBeVisible();
	await page.screenshot({ path: "test-results/review-overview.png", fullPage: true });

	// Clicking the summary edits it in place, with the AI beside Save.
	await page.getByText("which empties the cache on write").click();
	await expect(page.getByRole("textbox", { name: "Summary" })).toBeVisible();
	await expect(page.getByRole("button", { name: "Update with AI" })).toBeVisible();
	await page.screenshot({ path: "test-results/review-summary-editing.png" });
	await page.getByRole("button", { name: "Cancel" }).click();
	await expect(overview).toBeVisible();

	// Only questions.
	await page.getByRole("tab", { name: /^Questions/ }).click();
	await expect(page.getByText("Name it clearKeys?")).toBeHidden();

	// A comment on lines leads to them, in Files changed.
	await page.getByRole("tab", { name: /^All/ }).click();
	await page.getByRole("button", { name: "cache.ts:2-3" }).click();
	await expect(page.getByRole("tab", { name: /Files changed/ })).toHaveAttribute(
		"aria-selected",
		"true",
	);
	await expect(page.getByRole("region", { name: "cache.ts" })).toBeVisible();
	await page.screenshot({ path: "test-results/review-files.png" });

	// Questions are asked on chosen lines: with no chat yet, the agent's start form holds it.
	await page.getByRole("button", { name: "Choose line 4" }).click();
	await page.getByRole("textbox", { name: "Comment" }).fill("Why return the length?");
	await page.screenshot({ path: "test-results/review-ask-on-lines.png" });
	await page.getByRole("button", { name: "Ask agent" }).click();
	await expect(page.getByRole("region", { name: "Agent" })).toBeVisible();
	await expect(page.getByRole("region", { name: "Agent" })).toContainText("ahab reviews reply");
	await expect(page.locator("p", { hasText: "Why return the length?" })).toBeVisible();
	// The Overview has no box of its own for comments.
	await expect(page.getByRole("radio", { name: "Ask a question" })).toHaveCount(0);

	// Narrower: the agent takes the Overview's place on demand, and gives it back.
	await page.getByRole("tab", { name: /Overview/ }).click();
	await page.setViewportSize({ width: 1100, height: 900 });
	await expect(page.getByRole("region", { name: "Agent" })).toBeHidden();
	await page.screenshot({ path: "test-results/review-overview-narrow.png" });
	await page.getByRole("button", { name: "Agent", exact: true }).click();
	await expect(page.getByRole("region", { name: "Agent" })).toBeVisible();
	await expect(overview).toBeHidden();
	await page.screenshot({ path: "test-results/review-agent-narrow.png" });
	await page.getByRole("button", { name: "Back to the overview" }).click();
	await expect(overview).toBeVisible();
});
