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

interface Task {
	id: string;
	revision: number;
	description: string;
}

/** Closes the task panel: its × beside the tasks, its back arrow over them. */
function closePanel(page: Page) {
	return page
		.getByRole("complementary", { name: /^Task #/ })
		.getByRole("button", { name: /^(Close the task|Back to the tasks)$/ })
		.click();
}

/** Sets a row's status through its status chip. */
async function setStatus(page: Page, title: string, status: string) {
	await rowOf(page, title)
		.getByRole("button", { name: /^Status: / })
		.click();
	await page.getByRole("listbox", { name: "Status" }).getByRole("option", { name: status }).click();
}

function rowOf(page: Page, title: string) {
	return page
		.getByRole("listitem")
		.filter({ has: page.getByRole("button", { name: title, exact: true }) });
}

/** Picks (or unpicks) a value in the toolbar's Filter menu. */
async function pickFilter(page: Page, value: string) {
	await page.getByRole("button", { name: /^Filter(:|$)/ }).click();
	await page.getByRole("listbox", { name: "Filter" }).getByRole("option", { name: value }).click();
	await page.keyboard.press("Escape");
}

function openTasks(page: Page) {
	return page
		.getByRole("navigation", { name: "Left views" })
		.getByRole("button", { name: "Tasks" })
		.click();
}

test("the Tasks window adds tasks to the board and lists them", async ({ page }) => {
	await openProject(page);
	await openTasks(page);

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
	await page.getByRole("radio", { name: "List" }).click();
	// The quick add at the end of To Do: Enter adds another, Escape closes.
	const todo = page.getByRole("region", { name: "To Do" });
	await todo.getByRole("button", { name: "New task", exact: true }).click();
	const quick = todo.getByRole("textbox", { name: "New task in To Do" });
	await quick.fill(title);
	await quick.press("Enter");
	await expect(quick).toBeFocused();
	await quick.press("Escape");
	await expect(quick).toHaveCount(0);
	await expect(todo.getByRole("button", { name: "New task", exact: true })).toBeFocused();
	// The List shows every task, and created there it starts off the board.
	await expect(
		page.getByRole("button", { name: "Fix the flaky join test", exact: true }),
	).toBeVisible();
	const actions = page.getByRole("button", { name: `Actions for ${title}` });
	await actions.press("Enter");
	await page.getByRole("menuitem", { name: "Add to board" }).press("Enter");
	await page.getByRole("radio", { name: "Board" }).click();
	await expect(board.getByRole("button", { name: title, exact: true })).toBeVisible();
	await page.getByRole("radio", { name: "List" }).click();
	await setStatus(page, title, "In Progress");
	await expect(
		page
			.getByRole("region", { name: "In Progress" })
			.getByRole("button", { name: title, exact: true }),
	).toBeVisible();
	await page.getByRole("button", { name: title, exact: true }).click();
	const details = page.getByRole("complementary", { name: "Task #3" });
	// The open task is in the address.
	await expect(page).toHaveURL(/\/t\/3$/);
	// Sub-tasks are added one after another; focus stays in the field.
	await details.getByRole("button", { name: "Add a sub-task" }).click();
	const subtask = details.getByRole("textbox", { name: "New task in To Do" });
	await subtask.fill("Run it on SQLite");
	await subtask.press("Enter");
	await expect(details.getByRole("button", { name: "Task 4: Run it on SQLite" })).toBeVisible();
	await expect(subtask).toBeFocused();
	await expect(subtask).toHaveValue("");
	await subtask.press("Escape");
	await expect(details.getByRole("button", { name: "Add a sub-task" })).toBeFocused();
	await expect(page.getByRole("button", { name: title, exact: true })).toHaveAttribute(
		"aria-current",
		"true",
	);
	const description = details.getByRole("textbox", { name: "Description", exact: true });
	await description.fill("Check both databases");
	// Leaving the field saves it.
	await description.blur();
	await details.getByRole("button", { name: /^Activity/ }).click();
	await details.getByRole("button", { name: "Undo latest change" }).click();
	await expect(description).toHaveValue("");
	await details.getByRole("button", { name: "Undo latest change" }).press("Escape");
	await expect(details).toHaveCount(0);
	// Focus goes back to the task that was open.
	await expect(page.getByRole("button", { name: title, exact: true })).toBeFocused();
	await actions.press("Enter");
	await page.getByRole("menuitem", { name: "Remove from board" }).press("Enter");
	await pickFilter(page, "On board");
	const chips = page.getByRole("group", { name: "Filters" });
	await expect(chips.getByText("Board:")).toBeVisible();
	await expect(page.getByRole("button", { name: title, exact: true })).toHaveCount(0);
	// Filtered to the board's tasks, the List adds to the board.
	await todo.getByRole("button", { name: "New task", exact: true }).click();
	await quick.fill("Added while on board");
	await quick.press("Shift+Enter");
	await expect(rowOf(page, "Added while on board")).toBeVisible();
	await pickFilter(page, "On board");
	await pickFilter(page, "Off board");
	// A filter's chip opens its property's list.
	await chips.getByRole("button", { name: "Change filter Board: Off board" }).click();
	await expect(page.getByRole("listbox", { name: "Board" })).toBeVisible();
	await page.keyboard.press("Escape");
	await expect(
		rowOf(page, title).getByRole("button", { name: "Status: In Progress" }),
	).toBeVisible();
	await expect(
		page.getByRole("button", { name: "Fix the flaky join test", exact: true }),
	).toHaveCount(0);

	await page.reload();
	await openTasks(page);
	await expect(page.getByRole("radio", { name: "List" })).toHaveAttribute("aria-checked", "true");
	// Filters are kept for the project.
	await expect(chips.getByText("Board:")).toBeVisible();
	await chips.getByRole("button", { name: "Clear", exact: true }).click();
	await expect(chips).toHaveCount(0);
	await expect(page.getByText("Fix the flaky join test")).toBeVisible();

	// `/` searches, from anywhere in the window: here, its empty space.
	const tasksWindow = page.locator("[data-task-window]");
	const box = await tasksWindow.boundingBox();
	if (box) await page.mouse.click(box.x + box.width / 2, box.y + box.height - 8);
	await page.keyboard.press("/");
	await expect(page.getByRole("searchbox", { name: "Filter tasks" })).toBeFocused();
	await page.keyboard.press("Tab");

	// Grouped by priority, a task added to a group takes its priority.
	await page.getByRole("button", { name: "Display", exact: true }).click();
	await page.getByRole("menuitemradio", { name: "Priority" }).click();
	// The menu stays open for the next choice.
	await page.getByRole("menuitemcheckbox", { name: "Show empty groups" }).click();
	await page.keyboard.press("Escape");
	await page.getByRole("button", { name: "Add a task to High" }).click();
	const high = page.getByRole("textbox", { name: "New task in High" });
	await high.fill("Rotate the keys");
	await high.press("Shift+Enter");
	await expect(
		page
			.getByRole("region", { name: "High" })
			.getByRole("button", { name: "Rotate the keys", exact: true }),
	).toBeVisible();
	// Its group says its priority, so its row does not.
	await expect(
		rowOf(page, "Rotate the keys").getByRole("button", { name: /^Priority:/ }),
	).toHaveCount(0);
	await page.reload();
	await openTasks(page);
	await expect(page.getByRole("region", { name: "No priority" })).toBeVisible();

	// Recently deleted is a mode with a way back.
	await page.getByRole("button", { name: "More actions" }).click();
	await page.getByRole("menuitem", { name: "Recently deleted" }).click();
	await expect(page.getByRole("heading", { name: "Recently deleted" })).toBeFocused();
	await page.getByRole("button", { name: "Back to tasks" }).click();
	await expect(page.getByRole("button", { name: "More actions" })).toBeFocused();
	await expect(page.getByRole("region", { name: "No priority" })).toBeVisible();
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

/** Whether the page, and the Tasks window in it, fit their width. */
function fits(page: Page) {
	return page.evaluate(() => {
		const root = document.documentElement;
		// The one showing (a phone keeps its tile's, hidden, too).
		const windows = [...document.querySelectorAll<HTMLElement>("[data-task-window]")].filter(
			(node) => node.clientWidth > 0,
		);
		return {
			page: root.scrollWidth <= root.clientWidth,
			tasks: windows.length > 0 && windows.every((node) => node.scrollWidth <= node.clientWidth),
		};
	});
}

test("a phone has a Tasks tab: board, list and a full-screen task", async ({ page }) => {
	await page.setViewportSize({ width: 390, height: 844 });
	const project = await openProject(page);
	// One after another, so the numbers come in order.
	await page.request.post(`/api/v1/projects/${project}/tasks`, {
		data: { title: "Pack the release" },
	});
	await page.request.post(`/api/v1/projects/${project}/tasks`, {
		data: { title: "Tag the build" },
	});
	await page.getByRole("tab", { name: "Tasks" }).click();
	await page.getByRole("radio", { name: "Board" }).click();
	// One column at a time, and which one it is.
	const columns = page.getByRole("navigation", { name: "Board columns" });
	await expect(columns.getByRole("button", { name: "2 tasks in To Do" })).toHaveAttribute(
		"aria-current",
		"true",
	);
	await columns.getByRole("button", { name: "0 tasks in Done" }).click();
	await expect(columns.getByRole("button", { name: "0 tasks in Done" })).toHaveAttribute(
		"aria-current",
		"true",
	);
	expect(await fits(page)).toEqual({ page: true, tasks: true });
	await page.getByRole("radio", { name: "List" }).click();
	// Filters open in a sheet from the bottom.
	await page.getByRole("button", { name: "Filter", exact: true }).click();
	const sheet = page.getByRole("dialog", { name: "Filter" });
	await sheet.getByRole("option", { name: "To Do" }).click();
	await page.keyboard.press("Escape");
	await expect(sheet).toHaveCount(0);
	expect(await fits(page)).toEqual({ page: true, tasks: true });
	await page.getByRole("button", { name: "Pack the release", exact: true }).click();
	const panel = page.getByRole("complementary", { name: /^Task #/ });
	await expect(panel.getByRole("button", { name: "Back to the tasks" })).toBeVisible();
	// One way back: the panel's, not the shell's too.
	await expect(page.getByRole("button", { name: "Back to sessions" })).toHaveCount(0);
	expect(await fits(page)).toEqual({ page: true, tasks: true });
	// Back closes it, and the focus is on its row again.
	await page.goBack();
	await expect(panel).toHaveCount(0);
	await expect(page.getByRole("button", { name: "Pack the release", exact: true })).toBeFocused();
});

test("a 340px Tasks window fits its width", async ({ page }) => {
	// With both sidebars open, the Tasks window is 340px wide here.
	await page.setViewportSize({ width: 1024, height: 800 });
	const project = await openProject(page);
	await page.request.post(`/api/v1/projects/${project}/tasks`, {
		data: { title: "A title long enough to need truncating in a narrow window", priority: "high" },
	});
	await openTasks(page);
	const width = await page.locator("[data-task-window]").evaluate((node) => node.clientWidth);
	expect(width).toBeLessThan(360);
	await page.getByRole("radio", { name: "Board" }).click();
	expect(await fits(page)).toEqual({ page: true, tasks: true });
	await page.getByRole("radio", { name: "List" }).click();
	expect(await fits(page)).toEqual({ page: true, tasks: true });
	// Tasks and Modules are a title's menu, on the toolbar's row.
	const title = page.getByRole("button", { name: /^Tasks: switch/ });
	const titleBox = await title.boundingBox();
	const board = await page.getByRole("radio", { name: "Board" }).boundingBox();
	expect(titleBox && board ? Math.abs(titleBox.y - board.y) < 8 : false).toBe(true);
	// An open search takes the row, with its own Close.
	await page.getByRole("button", { name: "Filter tasks" }).click();
	await expect(page.getByRole("radio", { name: "Board" })).toHaveCount(0);
	await page.getByRole("searchbox", { name: "Filter tasks" }).fill("narrow");
	expect(await fits(page)).toEqual({ page: true, tasks: true });
	await page.getByRole("button", { name: "Close the search" }).click();
	await expect(page.getByRole("radio", { name: "Board" })).toBeVisible();
	// New task is at the foot, in reach of a thumb.
	// (The List's To Do has a New task row of its own, above.)
	const add = await page
		.getByRole("button", { name: "New task", exact: true })
		.last()
		.boundingBox();
	const frame = await page.locator("[data-task-window]").boundingBox();
	expect(add && frame ? add.y > frame.y + frame.height / 2 : false).toBe(true);
	await title.click();
	await page.getByRole("menuitemradio", { name: "Modules" }).click();
	await expect(page.getByRole("button", { name: /^Modules: switch/ })).toBeVisible();
});

test("Tasks turned off elsewhere leaves a phone's tabs as it comes back", async ({ page }) => {
	await page.setViewportSize({ width: 390, height: 844 });
	await openProject(page);
	await expect(page.getByRole("tab", { name: "Tasks" })).toBeVisible();
	try {
		// Another browser turns Tasks off.
		await page.request.put("/api/v1/features/tasks", { data: { enabled: false } });
		// Back on this page, the features are read again.
		await page.evaluate(() => window.dispatchEvent(new Event("visibilitychange")));
		await expect(page.getByRole("tab", { name: "Tasks" })).toHaveCount(0);
	} finally {
		await page.request.put("/api/v1/features/tasks", { data: { enabled: true } });
	}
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
		// Nor has a phone a Tasks tab.
		await page.setViewportSize({ width: 390, height: 844 });
		await expect(page.getByRole("tab", { name: "Sessions" })).toBeVisible();
		await expect(page.getByRole("tab", { name: "Tasks" })).toHaveCount(0);
		await page.setViewportSize({ width: 1280, height: 720 });
		await page.goto("/settings/features/tasks");
		await toggle.click();
		await expect.poll(async () => (await page.request.get(path)).status()).toBe(200);
		await page.goto(`/p/${project}`);
		await openTasks(page);
		await expect(page.getByText("Keep on re-enable", { exact: true })).toBeVisible();
	} finally {
		// This switch is server-wide; restore it even if an assertion fails.
		await page.request.put("/api/v1/features/tasks", { data: { enabled: true } });
	}
});

test("a typed task belongs to its Module, off the board", async ({ page }) => {
	// Wide enough for the panel to open beside the list.
	await page.setViewportSize({ width: 1800, height: 900 });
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
	await openTasks(page);
	const tabs = page.getByRole("navigation", { name: "Tasks views" });
	await tabs.getByRole("button", { name: "Modules", exact: true }).click();
	await page.getByRole("button", { name: "New Module" }).click();
	await dialog.getByLabel("Name", { exact: true }).fill("Issue import");
	await dialog.getByLabel("Description", { exact: true }).fill("Bring in chosen issues");
	await dialog.getByRole("button", { name: "Save", exact: true }).click();
	// Saving opens the Module's page; its breadcrumb leads back to the list.
	await expect(page.getByRole("heading", { name: "Issue import" })).toBeVisible();
	await page
		.getByRole("navigation", { name: "Breadcrumb" })
		.getByRole("button", { name: "Modules" })
		.click();
	await page.getByRole("button", { name: /^Issue import/ }).click();
	await expect(page.getByRole("heading", { name: "Issue import" })).toBeVisible();
	// The page keeps to its Module; the filter says so and cannot be removed.
	await expect(page.getByText("Module: Issue import", { exact: true })).toBeVisible();

	const title = "Identify duplicates";
	await page
		.getByRole("region", { name: "To Do" })
		.getByRole("button", { name: "New task", exact: true })
		.click();
	await page.getByRole("button", { name: "Type: No type" }).click();
	await page.getByRole("listbox", { name: "Type" }).getByRole("option", { name: type }).click();
	const field = page.getByRole("textbox", { name: "New task in To Do" });
	await field.fill(title);
	await field.press("Shift+Enter");
	await expect(page.getByRole("img", { name: "0 of 1 done" })).toBeVisible();
	// A Module's own page does not repeat the Module on its tasks.
	await expect(rowOf(page, title).getByRole("button", { name: /^Module:/ })).toHaveCount(0);
	await setStatus(page, title, "Done");
	await expect(page.getByRole("img", { name: "1 of 1 done" })).toBeVisible();
	await tabs.getByRole("button", { name: "Tasks", exact: true }).click();
	await page.getByRole("radio", { name: "Board" }).click();
	await expect(page.getByRole("button", { name: title, exact: true })).toHaveCount(0);
	await page.getByRole("radio", { name: "List" }).click();
	await pickFilter(page, type);
	const row = rowOf(page, title);
	await expect(row.getByRole("button", { name: "Module: Issue import" })).toBeVisible();
	await expect(row.getByTitle(type)).toBeVisible();
	await row.getByRole("button", { name: title, exact: true }).click();
	const panel = page.getByRole("complementary", { name: "Task #1" });
	await expect(panel.getByRole("button", { name: "Close the task" })).toBeVisible();
	await expect(row.getByRole("button", { name: title, exact: true })).toHaveAttribute(
		"aria-current",
		"true",
	);
	await expect(panel.getByRole("button", { name: "Module: Issue import" })).toBeVisible();
	await expect(panel.getByRole("button", { name: `Type: ${type}` })).toBeVisible();
	await expect(panel.getByRole("button", { name: "Board: Off board" })).toBeVisible();
	// The chips pick with the keyboard: Board, then back.
	await panel.getByRole("button", { name: "Board: Off board" }).press("Enter");
	await page.getByRole("listbox", { name: "Board" }).press("ArrowUp");
	await page.getByRole("listbox", { name: "Board" }).press("Enter");
	await expect(panel.getByRole("button", { name: "Board: On board" })).toBeFocused();
	await panel.getByRole("button", { name: "Status: Done" }).click();
	await page
		.getByRole("listbox", { name: "Status" })
		.getByRole("option", { name: "In Review" })
		.click();
	await expect(panel.getByRole("button", { name: "Status: In Review" })).toBeVisible();
	await expect(
		page
			.getByRole("region", { name: "In Review" })
			.getByRole("button", { name: title, exact: true }),
	).toBeVisible();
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
	await openTasks(page);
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
		const details = page.getByRole("complementary", { name: `Task #${ref}` });
		await expect(details.getByRole("textbox", { name: "Description", exact: true })).toHaveValue(
			"Check the final state",
		);
		await details.getByRole("button", { name: "Link a session" }).click();
		await page.getByRole("menuitem", { name: session.title }).click();
		await expect(details.getByRole("button", { name: session.title, exact: true })).toBeVisible();
		await closePanel(page);
		// A row shows its session's state whatever it is.
		await page.getByRole("radio", { name: "List" }).click();
		const row = rowOf(page, title);
		await expect(row.getByTitle(session.title)).toHaveText(/running/i);
		await page.request.post(`/api/v1/terminals/${session.terminal.id}/kill`);
		await expect(row.getByTitle(session.title)).toHaveText(/exit/i);
		await page.goto(`/p/${project}/s/${session.id}`);
		await page.getByRole("button", { name: "Linked tasks", exact: true }).click();
		const linked = page.getByRole("dialog");
		await linked.getByRole("button", { name: `Unlink ${title}` }).click();
		await expect(linked.getByRole("button", { name: `Unlink ${title}` })).toHaveCount(0);
		await linked.getByRole("button", { name: "Link a task" }).click();
		await page
			.getByRole("listbox", { name: "Link a task" })
			.getByRole("option", { name: `#${ref} ${title}` })
			.click();
		await expect(linked.getByRole("button", { name: `Unlink ${title}` })).toBeVisible();
		await linked.getByRole("button", { name: "Close", exact: true }).click();
		await openTasks(page);
		await expect(row.getByTitle(session.title)).toHaveText(/exit/i);
		await cli("delete", ref);
		await expect(row).toHaveCount(0);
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
	test(`import a ${fixture.source} export into the List`, async ({ page }) => {
		await openProject(page);
		await openTasks(page);
		await page.getByRole("radio", { name: "List" }).click();
		const dialog = page.getByRole("dialog");
		async function upload() {
			await page.getByRole("button", { name: "More actions" }).click();
			await page.getByRole("menuitem", { name: "Import issues…" }).click();
			await dialog
				.getByRole("radiogroup", { name: "Source" })
				.getByRole("radio", { name: fixture.source })
				.click();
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
			const panel = page.getByRole("complementary", { name: "Task #1" });
			await expect(panel.getByRole("link", { name: /Open source issue/i })).toHaveAttribute(
				"href",
				"https://github.com/example/app/issues/9",
			);
			const addLink = panel.getByRole("button", { name: "Add a link", exact: true });
			const add = panel.getByRole("button", { name: "Add link", exact: true });
			await addLink.click();
			await panel.getByRole("combobox", { name: "Branch name" }).fill("feature/legacy-labels");
			await add.click();
			await expect(panel.getByText("feature/legacy-labels", { exact: true })).toBeVisible();
			await addLink.click();
			await panel.getByRole("radio", { name: "Pull or merge request" }).click();
			const pr = "https://github.com/example/app/pull/42";
			await panel.getByRole("textbox", { name: "Review URL" }).fill(pr);
			await add.click();
			await expect(panel.getByRole("link", { name: pr })).toHaveAttribute("href", pr);
			await panel.getByRole("button", { name: `Remove link to ${pr}` }).click();
			await expect(panel.getByRole("link", { name: pr })).toHaveCount(0);
			await closePanel(page);
			await page.getByRole("radio", { name: "Board" }).click();
			await expect(page.getByRole("article")).toHaveCount(0);
		}
	});
}

test("live edits preserve a draft and identify conflicting changes", async ({ page }) => {
	const project = await openProject(page);
	const title = "Review task changes";
	const created = await page.request.post(`/api/v1/projects/${project}/tasks`, { data: { title } });
	const task = (await created.json()) as Task;
	const path = `/api/v1/tasks/${task.id}`;
	await openTasks(page);
	await page.getByRole("button", { name: title, exact: true }).click();
	const panel = page.getByRole("complementary", { name: "Task #1" });
	const description = panel.getByRole("textbox", { name: "Description", exact: true });
	const saved = async () => ((await (await page.request.get(path)).json()) as Task).description;
	await description.fill("My first draft");
	const moved = await page.request.patch(path, {
		data: { revision: task.revision, status: "inProgress" },
	});
	expect(moved.ok()).toBe(true);
	await expect(panel.getByRole("button", { name: "Status: In Progress" })).toBeVisible();
	await expect(description).toHaveValue("My first draft");
	// Leaving the field saves the draft on the task's new revision.
	await description.blur();
	await expect.poll(saved).toBe("My first draft");
	const snapshot = (await (await page.request.get(path)).json()) as Task;
	await description.fill("Reconciled draft");
	const changed = await page.request.patch(path, {
		data: { revision: snapshot.revision, description: "Another writer's proposal" },
	});
	expect(changed.ok()).toBe(true);
	await expect(panel.getByRole("alert")).toContainText("Another writer's proposal");
	await expect(description).toHaveValue("Reconciled draft");
	// Neither leaving the field nor the task overwrites their change, nor loses the draft.
	await description.press("Escape");
	await expect(panel).toHaveCount(0);
	expect(await saved()).toBe("Another writer's proposal");
	await page.getByRole("button", { name: title, exact: true }).click();
	await expect(description).toHaveValue("Reconciled draft");
	await panel.getByRole("button", { name: "Keep my draft" }).click();
	await expect.poll(saved).toBe("Reconciled draft");
	await expect(panel.getByRole("alert")).toHaveCount(0);
});

test("the Done when checklist can be edited, undone, and handed to a session", async ({ page }) => {
	const project = await openProject(page);
	const title = "Verify the migration";
	expect(
		(await page.request.post(`/api/v1/projects/${project}/tasks`, { data: { title } })).status(),
	).toBe(201);
	await openTasks(page);
	const card = page.getByRole("article", { name: `Task 1: ${title}` });
	await card.getByRole("button", { name: title, exact: true }).click();
	const details = page.getByRole("complementary", { name: "Task #1" });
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
	await details.getByRole("button", { name: /^Activity/ }).click();
	await details.getByRole("button", { name: "Undo latest change" }).click();
	await expect(details.getByRole("checkbox", { name: "Restore the database" })).not.toBeChecked();
	await expect(details.getByRole("checkbox", { name: "Confirm the backup" })).toBeChecked();
	await details.getByRole("button", { name: "Start session", exact: true }).click();
	const start = page.getByRole("dialog", { name: "Start session" });
	const message = start.getByRole("textbox", { name: "Message", exact: true });
	await expect(message).toHaveValue(/\[x\] Confirm the backup/);
	await expect(message).toHaveValue(/\[ \] Restore the database/);
	await start.getByRole("button", { name: "Close", exact: true }).click();
	await closePanel(page);
	await expect(card.getByTitle("Done when: 1 of 2 met")).toBeVisible();
	await page.getByRole("radio", { name: "List", exact: true }).click();
	await expect(
		page
			.getByRole("listitem")
			.filter({ has: page.getByRole("button", { name: title, exact: true }) })
			.getByTitle("Done when: 1 of 2 met"),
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
	const detail = fresh.getByRole("complementary", { name: "Task #1" });
	await expect(detail.getByRole("textbox", { name: "Title", exact: true })).toHaveValue(title);
	await expect(detail.getByRole("button", { name: "Board: Off board" })).toBeVisible();
	// A narrow window: the panel covers the tasks, with a way back to them.
	await expect(detail.getByRole("button", { name: "Back to the tasks" })).toBeVisible();
	await context.grantPermissions(["clipboard-read", "clipboard-write"]);
	await detail.getByRole("button", { name: "Copy task link" }).click();
	await expect.poll(() => fresh.evaluate(() => navigator.clipboard.readText())).toBe(url);
	await fresh.goto(`${baseURL}/p/${other}/t/1`);
	await expect(
		fresh
			.getByRole("complementary", { name: "Task #1" })
			.getByRole("textbox", { name: "Title", exact: true }),
	).toHaveValue("Different task number one");
	await fresh.goto(`${baseURL}/p/${project}/t/999999`);
	await expect(
		fresh.getByText("This task is unavailable in this project.", { exact: true }),
	).toBeVisible();
	try {
		await page.request.put("/api/v1/features/tasks", { data: { enabled: false } });
		const features = fresh.waitForResponse(
			(response) => new URL(response.url()).pathname === "/api/v1/features",
		);
		await fresh.goto(url);
		await features;
		await expect(
			fresh.getByText("Tasks is disabled on this server.", { exact: true }),
		).toBeVisible();
		await expect(fresh.getByRole("complementary", { name: "Task #1" })).toHaveCount(0);
	} finally {
		await page.request.put("/api/v1/features/tasks", { data: { enabled: true } });
	}
});
