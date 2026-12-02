import { execFile } from "node:child_process";
import { mkdtempSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import type { Page } from "@playwright/test";

import { expect, test } from "./paired";

async function openProject(page: Page) {
	const folder = mkdtempSync(join(tmpdir(), "ahab-e2e-"));
	const app = join(folder, "board");
	mkdirSync(app, { recursive: true });
	const opened = await page.request.post("/api/v1/projects/open", { data: { path: app } });
	expect(opened.ok()).toBeTruthy();
	const { project } = (await opened.json()) as { project: { id: string } };

	await page.goto(`/p/${project.id}`);
	return project.id;
}

test("the Tasks window adds tasks to the board and lists them", async ({ page }) => {
	await openProject(page);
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
	await expect(review.getByRole("button", { name: /add/i })).toHaveCount(0);
	await board.getByRole("article", { name: /^Task 2:/ }).dragTo(review);
	await expect(review.getByRole("article", { name: /^Task 2:/ })).toBeVisible();

	const title = "Check the migration on Postgres";
	await page.getByRole("button", { name: "Backlog", exact: true }).click();
	await page.getByRole("button", { name: "New task", exact: true }).click();
	await page.getByRole("textbox", { name: "New task in To Do" }).fill(title);
	await page.getByRole("textbox", { name: "New task in To Do" }).press("Shift+Enter");
	const actions = page.getByRole("button", { name: `Actions for ${title}` });
	await actions.press("Enter");
	await page.getByRole("menuitem", { name: "Add to Active Board" }).press("Enter");
	await page.getByRole("button", { name: "Active Board", exact: true }).click();
	await expect(board.getByRole("button", { name: title, exact: true })).toBeVisible();
	await page.getByRole("radio", { name: "List" }).click();
	const status = page.getByRole("combobox", { name: `Status of ${title}` });
	await status.selectOption({ label: "In Progress" });
	await expect(
		page
			.getByRole("region", { name: "In Progress" })
			.getByRole("button", { name: title, exact: true }),
	).toBeVisible();
	await page.getByRole("button", { name: title, exact: true }).click();
	const details = page.getByRole("dialog");
	await details
		.getByRole("textbox", { name: "Description", exact: true })
		.fill("Check both databases");
	await details.getByRole("button", { name: "Save changes" }).click();
	await expect(details.getByRole("button", { name: "Save changes" })).toHaveCount(0);
	await details.getByRole("button", { name: "Undo latest change" }).click();
	await expect(details.getByRole("textbox", { name: "Description", exact: true })).toHaveValue("");
	await page.keyboard.press("Escape");
	await actions.press("Enter");
	await page.getByRole("menuitem", { name: "Remove from board" }).press("Enter");
	await expect(page.getByRole("button", { name: title, exact: true })).toHaveCount(0);
	await page.getByRole("button", { name: "Backlog", exact: true }).click();
	await page.getByRole("button", { name: "Show only tasks off the board" }).click();
	await expect(status).toHaveValue("inProgress");
	await expect(
		page.getByRole("button", { name: "Fix the flaky join test", exact: true }),
	).toHaveCount(0);

	await page.reload();
	await page
		.getByRole("navigation", { name: "Left views" })
		.getByRole("button", { name: "Tasks" })
		.click();
	await expect(page.getByRole("radio", { name: "List" })).toHaveAttribute("aria-checked", "true");
	await expect(page.getByText("Fix the flaky join test")).toBeVisible();
});

test("open Tasks and create a task on a phone", async ({ page }) => {
	await page.setViewportSize({ width: 390, height: 844 });
	await openProject(page);
	await page.getByRole("button", { name: "Search projects and commands" }).click();
	const search = page.getByRole("dialog").getByRole("textbox");
	await search.fill("Tasks: open the board");
	await search.press("Enter");
	await page.getByRole("button", { name: "New task", exact: true }).click();
	const field = page.getByRole("textbox", { name: "New task in To Do" });
	await field.fill("Check the narrow layout");
	await field.press("Shift+Enter");
	await expect(page.getByText("Check the narrow layout", { exact: true })).toBeVisible();
	const viewportFits = await page.evaluate(
		() => document.documentElement.scrollWidth <= document.documentElement.clientWidth,
	);
	expect(viewportFits).toBe(true);
});

test("turning Tasks off hides the board and preserves its data", async ({ page }) => {
	const project = await openProject(page);
	const path = `/api/v1/projects/${project}/tasks`;
	const created = await page.request.post(path, { data: { title: "Keep on re-enable" } });
	expect(created.status()).toBe(201);

	await page.goto("/settings/features/tasks");
	const startSetting = page.getByRole("switch", { name: /Move started tasks to In Progress/ });
	const original = await startSetting.isChecked();
	await startSetting.click();
	await expect(startSetting).toBeChecked({ checked: !original });
	await page.reload();
	await expect(startSetting).toBeChecked({ checked: !original });
	await startSetting.click();
	await expect(page.getByRole("switch", { name: /Suggest In Review/ })).toBeVisible();
	const toggle = page.getByRole("switch", { name: /Tasks/ });
	await expect(toggle).toBeChecked();
	try {
		await toggle.click();
		await expect.poll(async () => (await page.request.get(path)).status()).toBe(403);
		await page.goto(`/p/${project}`);
		await expect(page.getByRole("navigation", { name: "Left views" })).toBeVisible();
		await expect(page.getByRole("button", { name: "Tasks", exact: true })).toHaveCount(0);
		await page.goto("/settings/features/tasks");
		await toggle.click();
		await expect.poll(async () => (await page.request.get(path)).status()).toBe(200);
		await page.goto(`/p/${project}`);
		await page.getByRole("button", { name: "Tasks", exact: true }).click();
		await expect(page.getByText("Keep on re-enable", { exact: true })).toBeVisible();
	} finally {
		// This switch is server-wide; restore it even if an assertion fails.
		await page.request.put("/api/v1/features/tasks", { data: { enabled: true } });
	}
});

test("a typed task belongs to its Module across the Backlog and Active Board", async ({ page }) => {
	const project = await openProject(page);
	const type = `Investigation ${project.slice(-6)}`;
	await page.goto("/settings/features/tasks");
	const typeGroup = page
		.locator("section")
		.filter({ has: page.getByRole("heading", { name: "Type", exact: true }) })
		.filter({ has: page.getByRole("button", { name: "Add label", exact: true }) })
		.last();
	await typeGroup.getByRole("button", { name: "Add label", exact: true }).click();
	const dialog = page.getByRole("dialog");
	await dialog.getByLabel("Name", { exact: true }).fill(type);
	await dialog.getByRole("radio", { name: "Flask" }).press("Space");
	await dialog.getByRole("button", { name: "Save", exact: true }).click();
	await expect(dialog).toHaveCount(0);
	await page.goto(`/p/${project}`);
	await page
		.getByRole("navigation", { name: "Left views" })
		.getByRole("button", { name: "Tasks" })
		.click();
	await page.getByRole("button", { name: "Modules", exact: true }).click();
	await page.getByRole("button", { name: "New Module" }).click();
	await dialog.getByLabel("Name", { exact: true }).fill("Issue import");
	await dialog.getByLabel("Description", { exact: true }).fill("Bring in chosen issues");
	await dialog.getByRole("button", { name: "Save", exact: true }).click();
	await expect(page.getByRole("heading", { name: "Issue import" })).toBeVisible();

	const title = "Identify duplicates";
	await page.getByRole("button", { name: "New task", exact: true }).click();
	await page.getByRole("combobox", { name: "Type", exact: true }).selectOption({ label: type });
	const field = page.getByRole("textbox", { name: "New task in To Do" });
	await field.fill(title);
	await field.press("Shift+Enter");
	await expect(page.getByText("0 of 1 done", { exact: true })).toBeVisible();
	await page.getByRole("combobox", { name: `Status of ${title}` }).selectOption({ label: "Done" });
	await expect(page.getByText("1 of 1 done", { exact: true })).toBeVisible();
	await page.getByRole("button", { name: "Active Board", exact: true }).click();
	await expect(page.getByRole("button", { name: title, exact: true })).toHaveCount(0);
	await page.getByRole("button", { name: "Backlog", exact: true }).click();
	await page.getByRole("combobox", { name: "Filter by label" }).selectOption({ label: type });
	const row = page
		.getByRole("listitem")
		.filter({ has: page.getByRole("button", { name: title, exact: true }) });
	await expect(row.getByTitle("Issue import")).toBeVisible();
	await expect(row.getByTitle(type)).toBeVisible();
	await row.getByRole("button", { name: title, exact: true }).click();
	await expect(dialog.getByRole("combobox", { name: "Module", exact: true })).toHaveValue(/.+/);
	await expect(
		dialog.getByRole("combobox", { name: "Type", exact: true }).locator("option:checked"),
	).toHaveText(type);
});

test("CLI changes and a linked session appear live on the task card", async ({ page, baseURL }) => {
	const project = await openProject(page);
	const root = fileURLToPath(new URL("../../", import.meta.url));
	const env = {
		...process.env,
		AHAB_SERVER: baseURL,
		AHAB_CONFIG_DIR: join(root, "target/e2e"),
		AHAB_DATA_DIR: join(root, "target/e2e"),
		AHAB_PROJECT: project,
	};
	const cli = (...args: string[]) =>
		promisify(execFile)(join(root, "target/debug/ahab"), ["--json", "tasks", ...args], { env });
	await page
		.getByRole("navigation", { name: "Left views" })
		.getByRole("button", { name: "Tasks" })
		.click();
	const title = "Follow the session";
	const { stdout } = await cli("create", title, "--on-board");
	const made = JSON.parse(stdout) as { id: string; number: number };
	const ref = String(made.number);
	const card = page.getByRole("article", { name: `Task ${ref}: ${title}` });
	await expect(card).toBeVisible();
	await cli("edit", ref, "--description", "Check the final state");
	await cli("move", ref, "inProgress");
	await expect(
		page.getByRole("region", { name: "In Progress" }).getByRole("article"),
	).toBeVisible();
	const terminalResponse = await page.request.post(`/api/v1/projects/${project}/terminals`, {
		data: { title: "Review terminal", command: "sleep 90" },
	});
	expect(terminalResponse.status(), await terminalResponse.text()).toBe(201);
	const session = (await terminalResponse.json()) as {
		id: string;
		title: string;
		terminal: { id: string };
	};
	try {
		await card.getByRole("button", { name: title, exact: true }).click();
		const details = page.getByRole("dialog").first();
		await expect(details.getByRole("textbox", { name: "Description", exact: true })).toHaveValue(
			"Check the final state",
		);
		await details.getByRole("combobox", { name: "Link a session" }).selectOption(session.id);
		await expect(details.getByRole("button", { name: session.title, exact: true })).toBeVisible();
		await page.keyboard.press("Escape");
		await expect(card.getByTitle(session.title)).toHaveText(/running/i);
		await page.request.post(`/api/v1/terminals/${session.terminal.id}/kill`);
		await expect(card.getByTitle(session.title)).toHaveText(/exit/i);
		await page.goto(`/p/${project}/s/${session.id}`);
		await page.getByRole("button", { name: "Linked tasks", exact: true }).click();
		const linked = page.getByRole("dialog");
		await linked.getByRole("button", { name: `Unlink ${title}` }).click();
		await expect(linked.getByRole("button", { name: `Unlink ${title}` })).toHaveCount(0);
		await linked.getByRole("combobox", { name: "Link a task" }).selectOption(made.id);
		await expect(linked.getByRole("button", { name: `Unlink ${title}` })).toBeVisible();
		await linked.getByRole("button", { name: "Close", exact: true }).click();
		await page
			.getByRole("navigation", { name: "Left views" })
			.getByRole("button", { name: "Tasks" })
			.click();
		await expect(card.getByTitle(session.title)).toHaveText(/exit/i);
		await cli("delete", ref);
		await expect(card).toHaveCount(0);
	} finally {
		await page.request.delete(`/api/v1/terminals/${session.terminal.id}?stop=true`);
	}
});

const issueExports = [
	{
		source: "GitHub",
		title: "Respect old labels",
		content: JSON.stringify([
			{
				title: "Respect old labels",
				url: "https://github.com/example/app/issues/9",
				body: "Keep the group",
			},
		]),
		filename: "issues.json",
	},
	{
		source: "GitLab",
		title: "Import, then deduplicate",
		content:
			'Title,URL,Description\n"Import, then deduplicate",https://gitlab.example.test/example/app/-/issues/9,Compare identifiers',
		filename: "gitlab.csv",
	},
	{
		source: "Jira",
		title: "Move backlog tasks",
		content: "Summary,Issue key,Status\nMove backlog tasks,APP-27,Done",
		filename: "jira.csv",
	},
];

for (const fixture of issueExports) {
	test(`import a ${fixture.source} export into Backlog`, async ({ page }) => {
		await openProject(page);
		await page
			.getByRole("navigation", { name: "Left views" })
			.getByRole("button", { name: "Tasks" })
			.click();
		await page.getByRole("button", { name: "Backlog", exact: true }).click();
		const dialog = page.getByRole("dialog");
		async function upload() {
			await page.getByRole("button", { name: "Import issues", exact: true }).click();
			await dialog
				.getByRole("combobox", { name: "Source", exact: true })
				.selectOption({ label: fixture.source });
			if (fixture.source === "Jira")
				await dialog
					.getByRole("textbox", { name: "Jira site address" })
					.fill("https://jira.example.test");
			await dialog.getByLabel("Issue export").setInputFiles({
				name: fixture.filename,
				mimeType: fixture.source === "GitHub" ? "application/json" : "text/csv",
				buffer: Buffer.from(fixture.content),
			});
			await dialog.getByRole("button", { name: "Import issues", exact: true }).click();
			await expect(dialog).toHaveCount(0);
			await expect(page.getByRole("button", { name: fixture.title, exact: true })).toHaveCount(1);
		}
		await upload();
		await upload();
		if (fixture.source === "GitHub") {
			const title = "Respect old labels";
			await page.getByRole("button", { name: title, exact: true }).click();
			await expect(dialog.getByRole("link", { name: /Open source issue/i })).toHaveAttribute(
				"href",
				"https://github.com/example/app/issues/9",
			);
			const add = dialog.getByRole("button", { name: "Add link", exact: true });
			await add.click();
			await dialog.getByRole("combobox", { name: "Branch name" }).fill("feature/legacy-labels");
			await add.click();
			await expect(dialog.getByText("feature/legacy-labels", { exact: true })).toBeVisible();
			await add.click();
			await dialog
				.getByRole("combobox", { name: "Link to", exact: true })
				.selectOption({ label: "Pull or merge request" });
			const pr = "https://github.com/example/app/pull/42";
			await dialog.getByRole("textbox", { name: "Review URL" }).fill(pr);
			await add.click();
			await expect(dialog.getByRole("link", { name: pr })).toHaveAttribute("href", pr);
			await dialog.getByRole("button", { name: `Remove link to ${pr}` }).click();
			await expect(dialog.getByRole("link", { name: pr })).toHaveCount(0);
			await page.keyboard.press("Escape");
			await page.getByRole("button", { name: "Active Board", exact: true }).click();
			await expect(page.getByRole("article")).toHaveCount(0);
		}
	});
}

test("live edits preserve a draft and identify conflicting changes", async ({ page }) => {
	const project = await openProject(page);
	const title = "Review task changes";
	const created = await page.request.post(`/api/v1/projects/${project}/tasks`, { data: { title } });
	const task = (await created.json()) as { id: string; revision: number };
	const path = `/api/v1/tasks/${task.id}`;
	await page
		.getByRole("navigation", { name: "Left views" })
		.getByRole("button", { name: "Tasks" })
		.click();
	await page.getByRole("button", { name: title, exact: true }).click();
	const panel = page.getByRole("dialog");
	const description = panel.getByRole("textbox", { name: "Description", exact: true });
	const save = panel.getByRole("button", { name: "Save changes", exact: true });
	await description.fill("My first draft");
	const moved = await page.request.patch(path, {
		data: { revision: task.revision, status: "inProgress" },
	});
	expect(moved.ok()).toBe(true);
	await expect(panel.getByRole("combobox", { name: `Status of ${title}` })).toHaveValue(
		"inProgress",
	);
	await save.click();
	await expect(save).toHaveCount(0);
	const snapshot = await (await page.request.get(path)).json();
	expect(snapshot.description).toBe("My first draft");
	await description.fill("Reconciled draft");
	const changed = await page.request.patch(path, {
		data: { revision: snapshot.revision, description: "Another writer's proposal" },
	});
	expect(changed.ok()).toBe(true);
	await expect(panel.getByRole("alert")).toContainText("Another writer's proposal");
	await expect(description).toHaveValue("Reconciled draft");
	await expect(save).toBeDisabled();
	await panel.getByRole("button", { name: "Keep my draft" }).click();
	await save.click();
	await expect(save).toHaveCount(0);
	expect((await (await page.request.get(path)).json()).description).toBe("Reconciled draft");
});

test("the Done when checklist can be edited, undone, and handed to a session", async ({ page }) => {
	const project = await openProject(page);
	const title = "Verify the migration";
	expect(
		(await page.request.post(`/api/v1/projects/${project}/tasks`, { data: { title } })).status(),
	).toBe(201);
	await page
		.getByRole("navigation", { name: "Left views" })
		.getByRole("button", { name: "Tasks" })
		.click();
	const card = page.getByRole("article", { name: `Task 1: ${title}` });
	await card.getByRole("button", { name: title, exact: true }).click();
	const details = page.getByRole("dialog", { name: "Task #1" });
	const input = details.getByRole("textbox", { name: "Add a completion criterion" });
	await input.fill("Confirm the backup");
	await input.press("Enter");
	const backup = details.getByRole("checkbox", { name: "Confirm the backup" });
	await backup.click();
	await expect(backup).toBeChecked();
	await input.fill("Verify restoration");
	await details.getByRole("button", { name: "Add item" }).click();
	await details.getByRole("button", { name: "Edit Verify restoration", exact: true }).click();
	await details.getByRole("textbox", { name: "Checklist item text" }).fill("Restore the database");
	await details.getByRole("button", { name: "Save changes", exact: true }).click();
	await details.getByRole("button", { name: "Remove Restore the database", exact: true }).click();
	await expect(details.getByRole("checkbox", { name: "Restore the database" })).toHaveCount(0);
	await details.getByRole("button", { name: "Undo latest change" }).click();
	await expect(details.getByRole("checkbox", { name: "Restore the database" })).not.toBeChecked();
	await expect(details.getByRole("checkbox", { name: "Confirm the backup" })).toBeChecked();
	await details.getByRole("button", { name: "Start session", exact: true }).click();
	const start = page.getByRole("dialog", { name: "Start session" });
	const message = start.getByRole("textbox", { name: "Message", exact: true });
	await expect(message).toHaveValue(/\[x\] Confirm the backup/);
	await expect(message).toHaveValue(/\[ \] Restore the database/);
	await start.getByRole("button", { name: "Close", exact: true }).click();
	await details.getByRole("button", { name: "Close", exact: true }).click();
	await expect(card.getByTitle("1 of 2 checklist items complete")).toBeVisible();
	await page.getByRole("radio", { name: "List", exact: true }).click();
	await expect(
		page
			.getByRole("listitem")
			.filter({ has: page.getByRole("button", { name: title, exact: true }) })
			.getByTitle("1 of 2 checklist items complete"),
	).toBeVisible();
});

test("a task permalink opens its off-board task in the right project", async ({
	page,
	context,
	baseURL,
}) => {
	const project = await openProject(page);
	const title = "Handle duplicate issues";
	expect(
		(
			await page.request.post(`/api/v1/projects/${project}/tasks`, {
				data: { title, onBoard: false },
			})
		).status(),
	).toBe(201);
	const other = await openProject(page);
	expect(
		(
			await page.request.post(`/api/v1/projects/${other}/tasks`, {
				data: { title: "Different task number one" },
			})
		).status(),
	).toBe(201);
	const fresh = await context.newPage();
	await fresh.setViewportSize({ width: 390, height: 844 });
	const url = `${baseURL}/p/${project}/t/1`;
	await fresh.goto(url);
	const detail = fresh.getByRole("dialog", { name: "Task #1" });
	await expect(detail.getByRole("textbox", { name: "Title", exact: true })).toHaveValue(title);
	await expect(
		detail.getByRole("button", { name: "Add to Active Board", exact: true }),
	).toBeVisible();
	await context.grantPermissions(["clipboard-read", "clipboard-write"]);
	await detail.getByRole("button", { name: "Copy task link" }).click();
	await expect.poll(() => fresh.evaluate(() => navigator.clipboard.readText())).toBe(url);
	await fresh.goto(`${baseURL}/p/${other}/t/1`);
	await expect(
		fresh
			.getByRole("dialog", { name: "Task #1" })
			.getByRole("textbox", { name: "Title", exact: true }),
	).toHaveValue("Different task number one");
	await fresh.goto(`${baseURL}/p/${project}/t/999999`);
	await expect(
		fresh.getByText("This task is unavailable in this project.", { exact: true }),
	).toBeVisible();
	try {
		await page.request.put("/api/v1/features/tasks", { data: { enabled: false } });
		await fresh.goto(url);
		await expect(
			fresh.getByText("Tasks is disabled on this server.", { exact: true }),
		).toBeVisible();
		await expect(fresh.getByRole("dialog", { name: "Task #1" })).toHaveCount(0);
	} finally {
		await page.request.put("/api/v1/features/tasks", { data: { enabled: true } });
	}
});
