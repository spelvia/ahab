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

/** A review of `feature/cache` with a summary, a comment on lines and an answered question. */
async function startReview(page: Page, project: string) {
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
}

test("a review opens on its Overview: summary, activity, comments and submitting them", async ({
	page,
}) => {
	const project = await openRepository(page);
	await startReview(page, project);

	await page.setViewportSize({ width: 1700, height: 1000 });
	await page.goto(`/p/${project}`);
	// The Reviews view lists it: its summary's title, its comments, its pending one.
	await page.getByRole("button", { name: "Reviews", exact: true }).click();
	const listed = page.getByRole("list", { name: "Reviews" }).getByRole("listitem");
	await expect(listed).toHaveCount(1);
	await expect(listed).toContainText("What changes");
	await expect(listed).toContainText("2 comments");
	await expect(listed).toContainText("1 pending");
	await page.screenshot({ path: "test-results/reviews-view.png" });
	await listed.getByRole("button", { name: /^What changes/ }).click();

	const overview = page.getByRole("heading", { name: "What changes" });
	await expect(overview).toBeVisible();
	await expect(page.getByRole("tab", { name: /Overview/ })).toHaveAttribute(
		"aria-selected",
		"true",
	);
	// One set of counts, and the Git section with each repository's branches.
	await expect(page.getByText("0 of 1 viewed")).toBeVisible();
	const git = page.getByRole("region", { name: "Git" });
	await git.getByRole("button", { name: /^Change what .* compares$/ }).click();
	await expect(git.getByRole("button", { name: "Swap the sides" })).toBeVisible();
	// Its activity: the commit, the summary written, the comments with their replies.
	await expect(page.getByRole("heading", { name: "Activity" })).toBeVisible();
	await expect(page.getByText("Clear the cache on write")).toBeVisible();
	await expect(page.getByText(/wrote the summary/)).toBeVisible();
	await expect(page.getByText("Who calls clear?")).toBeVisible();
	await expect(page.getByText("Nothing yet: the next change wires it in.")).toBeVisible();
	await expect(page.getByText("On the whole review")).toBeVisible();
	// No agent tab, and no filter by kind: one kind of comment.
	await expect(page.getByRole("region", { name: "Agent" })).toHaveCount(0);
	await expect(page.getByRole("tab", { name: /^Questions/ })).toHaveCount(0);
	await page.screenshot({ path: "test-results/review-overview.png", fullPage: true });

	// Clicking the summary edits it in place, with the AI beside Save.
	await page.getByText("which empties the cache on write").click();
	await expect(page.getByRole("textbox", { name: "Summary" })).toBeVisible();
	await expect(page.getByRole("button", { name: "Update with AI" })).toBeVisible();
	await page.screenshot({ path: "test-results/review-summary-editing.png" });
	await page.getByRole("button", { name: "Cancel" }).click();
	await expect(overview).toBeVisible();
	// The summary folds away, and back.
	await page.getByRole("button", { name: "Summary", expanded: true }).click();
	await expect(overview).toBeHidden();
	await page.getByRole("button", { name: "Summary", expanded: false }).click();
	await expect(overview).toBeVisible();

	// A comment on the review as a whole, from the bottom of its activity.
	await page.getByRole("textbox", { name: "Comment on the review" }).fill("Add a test for it");
	await page.getByRole("button", { name: "Add to review" }).click();
	await expect(page.locator("article", { hasText: "Add a test for it" })).toBeVisible();

	// A comment on lines leads to them, in Files changed.
	await page.getByRole("button", { name: "cache.ts:2-3" }).click();
	await expect(page.getByRole("tab", { name: /Files changed/ })).toHaveAttribute(
		"aria-selected",
		"true",
	);
	await expect(page.getByRole("region", { name: "cache.ts" })).toBeVisible();
	await page.screenshot({ path: "test-results/review-files.png" });

	// The changed files' list is as wide as it is dragged.
	const files = page.getByRole("navigation", { name: "Changed files" });
	const before = (await files.boundingBox())?.width ?? 0;
	const edge = page.getByRole("separator", { name: "Resize the changed files" });
	const handle = await edge.boundingBox();
	if (!handle) throw new Error("no resize handle");
	await page.mouse.move(handle.x + handle.width / 2, handle.y + 40);
	await page.mouse.down();
	await page.mouse.move(handle.x + 120, handle.y + 40, { steps: 5 });
	await page.mouse.up();
	await expect
		.poll(async () => (await files.boundingBox())?.width ?? 0)
		.toBeGreaterThan(before + 100);

	// A commit, from Commits, shows in Files changed on its own, until back to all changes.
	await page.getByRole("tab", { name: /Commits/ }).click();
	await page.getByRole("button", { name: /Clear the cache on write/ }).click();
	const commit = page.getByRole("toolbar", { name: "Commit" });
	await expect(commit).toContainText("Clear the cache on write");
	await expect(commit).toContainText("1 of 1");
	await expect(page.getByRole("region", { name: "cache.ts" })).toBeVisible();
	await page.screenshot({ path: "test-results/review-commit.png" });
	await commit.getByRole("button", { name: "All changes" }).click();
	await expect(commit).toBeHidden();

	// Chosen lines take a comment, pending until submitted.
	await page.getByRole("button", { name: "Choose line 4" }).click();
	await page.getByRole("textbox", { name: "Comment" }).fill("Why return the length?");
	await page.screenshot({ path: "test-results/review-comment-on-lines.png" });
	await page.getByRole("button", { name: "Add to review" }).click();
	await expect(page.locator("p", { hasText: "Why return the length?" })).toBeVisible();

	// The bar at the bottom says where the pending ones go: with no session yet, a new one,
	// whose start form holds them.
	await expect(page.getByRole("button", { name: /^To\s*A new session$/ })).toBeVisible();
	await page.getByRole("button", { name: "Submit 3 comments" }).click();
	const starting = page.getByRole("dialog", { name: "Start the review's session" });
	await expect(starting).toBeVisible();
	const message = starting.getByRole("textbox", { name: "Message" });
	await expect(message).toHaveValue(/ahab reviews reply/);
	await expect(message).toHaveValue(/Why return the length\?/);
	await page.screenshot({ path: "test-results/review-submit.png" });
});

test("reviews archive by hand or after days alone, as Settings say", async ({ page }) => {
	const project = await openRepository(page);
	await startReview(page, project);
	await page.goto(`/p/${project}`);
	await page.getByRole("button", { name: "Reviews", exact: true }).click();
	const list = page.getByRole("list", { name: "Reviews" });
	await expect(list.getByRole("listitem")).toContainText("What changes");
	await list.getByRole("button", { name: "Archive What changes" }).click();
	await expect(list).toHaveCount(0);
	await page.getByRole("button", { name: "Archived (1)" }).click();
	const archived = page.getByRole("list", { name: "Archived reviews" });
	await expect(archived).toContainText("Archived");
	await archived.getByRole("button", { name: "Bring back What changes" }).click();
	await expect(list.getByRole("listitem")).toContainText("What changes");

	// Reviews have their own settings: how long one is left alone before it is archived.
	await page.goto("/settings/features/reviews");
	await expect(page.getByRole("heading", { name: "Reviews", level: 1 })).toBeVisible();
	await expect(page.getByText("Archive reviews after days without activity")).toBeVisible();
	await expect(page.getByText("Fold diffs changing more lines than")).toBeVisible();
	await page.goto("/settings/features/git");
	await expect(page.getByText("Archive reviews after days without activity")).toHaveCount(0);
});

test("reviews switch off: a comparison is its files and commits alone", async ({ page }) => {
	const project = await openRepository(page);
	await startReview(page, project);
	await page.goto("/settings/features/reviews");
	const toggle = page.getByRole("switch", { name: /Reviews/ });
	await expect(toggle).toBeChecked();
	try {
		await toggle.click();
		await expect
			.poll(async () => (await page.request.get(`/api/v1/projects/${project}/reviews`)).status())
			.toBe(403);
		await page.goto(`/p/${project}`);
		await expect(page.getByRole("navigation", { name: "Left views" })).toBeVisible();
		await expect(page.getByRole("button", { name: "Reviews", exact: true })).toHaveCount(0);
		// Compared from the Git view: its files and commits, no Overview, nothing to comment.
		await page.getByRole("button", { name: "Git", exact: true }).click();
		await page.getByRole("button", { name: "Compare feature/cache" }).first().click();
		await expect(page.getByRole("tab", { name: /Files changed/ })).toHaveAttribute(
			"aria-selected",
			"true",
		);
		await expect(page.getByRole("tab", { name: /Overview/ })).toHaveCount(0);
		await expect(page.getByRole("region", { name: "cache.ts" })).toBeVisible();
		await expect(page.getByRole("button", { name: "Comment on this file" })).toHaveCount(0);
		await page.screenshot({ path: "test-results/review-off.png" });
	} finally {
		await page.request.put("/api/v1/features/reviews", { data: { enabled: true } });
	}
});

test("a review takes in another repository of the project", async ({ page }) => {
	const project = await openRepository(page);
	// A repository nested in the project's folder, with the same branch.
	const folder = (
		(await (await page.request.get(`/api/v1/projects/${project}`)).json()) as { path: string }
	).path;
	const api = join(folder, "api");
	execFileSync("mkdir", ["-p", api]);
	const git = (...args: string[]) =>
		execFileSync("git", ["-c", "user.name=Test", "-c", "user.email=test@example.com", ...args], {
			cwd: api,
		});
	git("init", "-q", "-b", "main");
	writeFileSync(join(api, "server.ts"), "export const port = 80;\n");
	git("add", ".");
	git("commit", "-q", "-m", "Start");
	git("checkout", "-q", "-b", "feature/cache");
	writeFileSync(join(api, "server.ts"), "export const port = 80;\nexport const cache = true;\n");
	git("commit", "-q", "-am", "Cache the answers");
	git("checkout", "-q", "main");
	await startReview(page, project);
	const listed = (await (await page.request.get(`/api/v1/projects/${project}/reviews`)).json()) as {
		items: { id: string }[];
	};
	const review = listed.items[0]?.id ?? "";
	const joined = await page.request.post(`/api/v1/reviews/${review}/parts`, {
		data: {
			repository: "api",
			name: "feature/cache",
			base: "main",
			head: "feature/cache",
			mode: "pullRequest",
		},
	});
	expect(joined.ok()).toBeTruthy();
	const part = ((await joined.json()) as { parts: string[] }).parts[0];
	await page.request.post(`/api/v1/reviews/${part}/comments`, {
		data: {
			path: "server.ts",
			side: "new",
			startLine: 2,
			endLine: 2,
			diff: "+export const cache = true;",
			body: "Behind a setting?",
		},
	});

	await page.setViewportSize({ width: 1700, height: 1000 });
	await page.goto(`/p/${project}`);
	await page.getByRole("button", { name: "Reviews", exact: true }).click();
	const row = page.getByRole("list", { name: "Reviews" }).getByRole("listitem");
	// Its repositories by name: the project's own folder, then the part's.
	await expect(row).toContainText(/ahab-e2e-review-\w+, api/);
	await expect(row).toContainText("3 comments");
	await row.getByRole("button", { name: /^What changes/ }).click();

	// The Overview holds every repository's comments, each where it is.
	await expect(page.getByText("Behind a setting?")).toBeVisible();
	await page.getByRole("button", { name: "api/server.ts:2" }).click();
	const section = page.getByRole("region", { name: "api", exact: true });
	await expect(section).toBeVisible();
	await expect(section.getByRole("region", { name: "server.ts" })).toBeVisible();
	// The file list names each file within the project's folder.
	const files = page.getByRole("navigation", { name: "Changed files" });
	await expect(files.getByText("server.ts")).toBeVisible();
	await expect(files.getByText("cache.ts")).toBeVisible();
	await page.screenshot({ path: "test-results/review-two-repositories.png" });

	// Filtered by repository: the list and the diffs show api's alone.
	await page.getByRole("button", { name: "Filter the files" }).click();
	await page.getByRole("menuitemcheckbox", { name: "api" }).click();
	await page.keyboard.press("Escape");
	await expect(page.getByText("1 of 2 files shown")).toBeVisible();
	await expect(files.getByText("cache.ts")).toBeHidden();
	await expect(section.getByRole("region", { name: "server.ts" })).toBeVisible();
	await page.screenshot({ path: "test-results/review-filtered.png" });
	await page.getByRole("button", { name: "Filter the files" }).click();
	await page.getByRole("menuitem", { name: "Clear the filters" }).click();
	await expect(files.getByText("cache.ts")).toBeVisible();

	// The Overview's Git section lists both; a row leads to its changes.
	await page.getByRole("tab", { name: /Overview/ }).click();
	const repositories = page.getByRole("region", { name: "Git" });
	await expect(repositories.getByRole("listitem")).toHaveCount(2);
	await page.screenshot({ path: "test-results/review-git.png" });
	await repositories.getByRole("button", { name: "Show api's changes in Files changed" }).click();
	await expect(page.getByRole("tab", { name: /Files changed/ })).toHaveAttribute(
		"aria-selected",
		"true",
	);
	await expect(section).toBeVisible();

	// Taken out again, with its comments.
	await section.getByRole("button", { name: "Take api out of the review" }).click();
	await page.getByRole("alertdialog").getByRole("button", { name: "Take out" }).click();
	await expect(section).toBeHidden();
	await expect(page.getByText("Behind a setting?")).toBeHidden();
	// Its repository can come back in from the Git section, compared as a review starts: the
	// same branch there. Files changed has no such button.
	await expect(page.getByRole("button", { name: "Add a repository" })).toHaveCount(0);
	await page.getByRole("tab", { name: /Overview/ }).click();
	await page.getByRole("button", { name: "Add a repository" }).click();
	const adding = page.getByRole("dialog");
	await expect(adding.getByText("api", { exact: true })).toBeVisible();
	await expect(adding.getByText("feature/cache")).toBeVisible();
	await page.screenshot({ path: "test-results/review-add-repository.png" });
	await adding.getByRole("button", { name: "Compare", exact: true }).click();
	await expect(repositories.getByRole("listitem")).toHaveCount(2);
	// Taken out from the Git section too.
	await repositories.getByRole("button", { name: "Take api out of the review" }).click();
	await page.getByRole("alertdialog").getByRole("button", { name: "Take out" }).click();
	await expect(repositories.getByRole("listitem")).toHaveCount(1);
	await repositories.getByRole("button", { name: "Add a repository" }).click();
	await page.getByRole("dialog").getByRole("button", { name: "Compare", exact: true }).click();
	await page.getByRole("tab", { name: /Files changed/ }).click();
	await expect(section).toBeVisible();
	await expect(section.getByRole("region", { name: "server.ts" })).toBeVisible();

	// The review's own repository can go too: api takes its place.
	await page.getByRole("tab", { name: /Overview/ }).click();
	await repositories.getByRole("button", { name: "Take This folder out of the review" }).click();
	await page.getByRole("alertdialog").getByRole("button", { name: "Take out" }).click();
	await expect(repositories.getByRole("listitem")).toHaveCount(1);
	await expect(repositories.getByRole("listitem")).toContainText("api");
	await expect(page.getByText(/took out the repository This folder/)).toBeVisible();
	await page.getByRole("tab", { name: /Files changed/ }).click();
	await expect(page.getByRole("region", { name: "server.ts" })).toBeVisible();
	await expect(files.getByText("cache.ts")).toHaveCount(0);
});

test("a Markdown file reads rendered, and its blocks take comments", async ({ page }) => {
	const folder = mkdtempSync(join(tmpdir(), "ahab-e2e-review-md-"));
	const git = (...args: string[]) =>
		execFileSync("git", ["-c", "user.name=Test", "-c", "user.email=test@example.com", ...args], {
			cwd: folder,
		});
	git("init", "-q", "-b", "main");
	writeFileSync(join(folder, "README.md"), "# Cache\n\nKeeps answers.\n");
	git("add", ".");
	git("commit", "-q", "-m", "Start");
	git("checkout", "-q", "-b", "docs");
	writeFileSync(
		join(folder, "README.md"),
		"# Cache\n\nKeeps answers for a minute.\n\n- `clear` empties it\n",
	);
	git("commit", "-q", "-am", "Explain the cache");
	git("checkout", "-q", "main");
	const opened = await page.request.post("/api/v1/projects/open", { data: { path: folder } });
	const { project } = (await opened.json()) as { project: { id: string } };
	await page.request.post(`/api/v1/projects/${project.id}/reviews`, {
		data: { name: "docs", base: "main", head: "docs", mode: "pullRequest" },
	});

	await page.setViewportSize({ width: 1500, height: 900 });
	await page.goto(`/p/${project.id}`);
	await page.getByRole("button", { name: "Reviews", exact: true }).click();
	await page
		.getByRole("list", { name: "Reviews" })
		.getByRole("listitem")
		.getByRole("button")
		.first()
		.click();
	await page.getByRole("tab", { name: /Files changed/ }).click();
	const file = page.getByRole("region", { name: "README.md" });
	// Rendered at first: the list item as a list, not its source line.
	const added = file.getByRole("group", { name: "Added" });
	await expect(added.getByRole("listitem")).toContainText("clear empties it");
	await expect(file.getByRole("button", { name: "Read it rendered" })).toHaveAttribute(
		"aria-pressed",
		"true",
	);
	// A block takes a comment on its lines.
	await added.last().hover();
	await file.getByRole("button", { name: "Comment on line 5" }).click();
	await file.getByRole("textbox", { name: "Comment" }).fill("Say what it returns");
	await file.getByRole("button", { name: "Add to review" }).click();
	await expect(file.getByText("Say what it returns")).toBeVisible();
	await page.screenshot({ path: "test-results/review-markdown.png" });
	// Its source is a click away, the comment on the same line.
	await file.getByRole("button", { name: "Read it rendered" }).click();
	await expect(file.getByText("- `clear` empties it")).toBeVisible();
	await expect(file.getByText("Say what it returns")).toBeVisible();
});

test.describe("on a phone", () => {
	test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

	test("the files are a sheet away, and scrolling past lines chooses none", async ({ page }) => {
		const project = await openRepository(page);
		await startReview(page, project);
		await page.goto(`/p/${project}`);
		await page.getByRole("tab", { name: /More/ }).click();
		await page.getByRole("menuitem", { name: "Reviews" }).click();
		await page.getByRole("button", { name: /^What changes/ }).click();
		await page.getByRole("tab", { name: /Files changed/ }).click();

		// No list beside the diffs: a Files bar opens them in a sheet.
		await expect(page.getByRole("navigation", { name: "Changed files" })).toHaveCount(0);
		await page.getByRole("button", { name: /Files.*0 of 1 viewed/ }).tap();
		const sheet = page.getByRole("dialog", { name: "Changed files" });
		await expect(sheet).toBeVisible();
		await page.screenshot({ path: "test-results/review-phone-files.png" });
		await sheet
			.getByRole("button", { name: /cache\.ts/ })
			.first()
			.tap();
		await expect(sheet).toBeHidden();
		await expect(page.getByRole("region", { name: "cache.ts" })).toBeVisible();

		// A touch that becomes a scroll chooses nothing.
		const line = page.getByRole("button", { name: "Choose line 4" });
		await line.dispatchEvent("pointerdown", { pointerType: "touch", button: 0, isPrimary: true });
		await line.dispatchEvent("pointercancel", { pointerType: "touch", isPrimary: true });
		await expect(page.getByRole("textbox", { name: "Comment" })).toHaveCount(0);
		// A tap does, and the keyboard waits for a tap on the box.
		await line.tap();
		const box = page.getByRole("textbox", { name: "Comment" });
		await expect(box).toBeVisible();
		await expect(box).not.toBeFocused();
		await page.screenshot({ path: "test-results/review-phone-chosen.png" });
	});
});
