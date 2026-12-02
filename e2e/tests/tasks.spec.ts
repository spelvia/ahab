import { mkdtempSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { expect, test } from "./paired";

test("the Tasks window adds tasks to the board and lists them", async ({ page }) => {
	const folder = mkdtempSync(join(tmpdir(), "ahab-e2e-"));
	const app = join(folder, "board");
	mkdirSync(app, { recursive: true });
	const opened = await page.request.post("/api/v1/projects/open", { data: { path: app } });
	expect(opened.ok()).toBeTruthy();
	const { project } = (await opened.json()) as { project: { id: string } };

	await page.goto(`/p/${project.id}`);
	await page
		.getByRole("navigation", { name: "Left views" })
		.getByRole("button", { name: "Tasks" })
		.click();

	const board = page.getByRole("region", { name: "To Do" });
	await Promise.all(
		["To Do", "In Progress", "In Review", "Done"].map((name) =>
			expect(page.getByRole("heading", { name, exact: true })).toBeVisible(),
		),
	);

	// Enter adds and keeps the composer open for the next one.
	await board.getByRole("button", { name: "Add task", exact: true }).click();
	const field = board.getByRole("textbox", { name: "New task in To Do" });
	await field.fill("Fix the flaky join test");
	await field.press("Enter");
	await expect(
		board.getByRole("article", { name: "Task 1: Fix the flaky join test" }),
	).toBeVisible();
	await field.fill("Write the release notes");
	await field.press("Shift+Enter");
	await expect(board.getByRole("article", { name: /^Task 2:/ })).toBeVisible();
	await expect(field).toBeHidden();

	const review = page.getByRole("region", { name: "In Review" });
	await review.getByRole("button", { name: "Add a task to In Review" }).click();
	await review.getByRole("textbox").fill("Check the migration on Postgres");
	await review.getByRole("textbox").press("Shift+Enter");
	await expect(review.getByRole("article", { name: /^Task 3:/ })).toBeVisible();
	await expect(page.getByText("3 tasks")).toBeVisible();

	// The list shows the same tasks, and is remembered for the project.
	await page.getByRole("radio", { name: "List" }).click();
	await expect(page.getByText("Check the migration on Postgres")).toBeVisible();
	await page.reload();
	await page
		.getByRole("navigation", { name: "Left views" })
		.getByRole("button", { name: "Tasks" })
		.click();
	await expect(page.getByRole("radio", { name: "List" })).toHaveAttribute("aria-checked", "true");
	await expect(page.getByText("Fix the flaky join test")).toBeVisible();
});
