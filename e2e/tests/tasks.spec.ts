import { execFile } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import type { Locator, Page } from "@playwright/test";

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

/** A section of the List: a cycle's, or the Backlog. */
function section(page: Page, name: string) {
	return page.getByRole("region", { name, exact: true });
}

test("the Tasks page plans work in cycles and the Backlog", async ({ page }) => {
	await openProject(page);
	await openTasks(page);
	// The List comes first, with the Backlog; there are no tabs.
	await expect(page.getByRole("radio", { name: "List" })).toHaveAttribute("aria-checked", "true");
	await expect(page.getByRole("button", { name: /^Tasks: switch/ })).toHaveCount(0);
	const backlog = section(page, "Backlog");

	// An empty project says where to start.
	await expect(page.getByText("No tasks yet")).toBeVisible();
	await expect(page.getByRole("button", { name: "Create cycle" })).toBeVisible();
	await expect(backlog).toHaveCount(0);
	// Create task opens the Backlog's quick add: Enter adds another, Shift+Enter closes.
	await page.getByRole("button", { name: "Create task", exact: true }).click();
	const quick = backlog.getByRole("textbox", { name: "New task in Backlog" });
	await quick.fill("Fix the flaky join test");
	await quick.press("Enter");
	await expect(quick).toBeFocused();
	await quick.fill("Write the release notes");
	await quick.press("Shift+Enter");
	await expect(quick).toHaveCount(0);
	await expect(backlog.getByRole("button", { name: "Create task", exact: true })).toBeFocused();
	await expect(rowOf(page, "Write the release notes")).toBeVisible();

	// The Backlog's header makes cycles.
	await backlog.getByRole("button", { name: "Create cycle" }).click();
	const dialog = page.getByRole("dialog");
	await dialog.getByLabel("Cycle name").fill("Sprint 1");
	await dialog.getByRole("button", { name: "Create cycle" }).click();
	const sprint = section(page, "Sprint 1");
	await expect(sprint).toBeVisible();
	const title = "Check the migration on Postgres";
	await sprint.getByRole("button", { name: "Create task", exact: true }).click();
	const inSprint = sprint.getByRole("textbox", { name: "New task in Sprint 1" });
	await inSprint.fill(title);
	await inSprint.press("Shift+Enter");
	await expect(sprint.getByRole("button", { name: title, exact: true })).toBeVisible();
	// Rows leave the cycle to their section.
	await expect(rowOf(page, title).getByRole("button", { name: /^Cycle:/ })).toHaveCount(0);

	// A row's menu moves it between cycles and the Backlog.
	const flaky = "Fix the flaky join test";
	await page.getByRole("button", { name: `Actions for ${flaky}` }).click();
	await page.getByRole("menuitem", { name: "Move to cycle" }).click();
	await page.getByRole("menuitem", { name: "Sprint 1" }).click();
	await expect(sprint.getByRole("button", { name: flaky, exact: true })).toBeVisible();
	await page.getByRole("button", { name: `Actions for ${flaky}` }).click();
	await page.getByRole("menuitem", { name: "Move to Backlog" }).click();
	await expect(backlog.getByRole("button", { name: flaky, exact: true })).toBeVisible();
	// Dragged onto another section, a row joins it.
	await rowOf(page, flaky).dragTo(sprint.getByRole("button", { name: title, exact: true }));
	await expect(sprint.getByRole("button", { name: flaky, exact: true })).toBeVisible();
	await expect(sprint.getByRole("img", { name: "2 to do, 0 in progress, 0 done" })).toBeVisible();

	// The Board shows one cycle, picked at the toolbar's start.
	await page.getByRole("radio", { name: "Board" }).click();
	await expect(page.getByRole("button", { name: "Cycle: Sprint 1" })).toBeVisible();
	const todo = page.getByRole("region", { name: "To Do" });
	await expect(todo.getByRole("article", { name: `Task 3: ${title}` })).toBeVisible();
	await expect(todo.getByRole("article", { name: /Write the release notes/ })).toHaveCount(0);
	const review = page.getByRole("region", { name: "In Review" });
	await todo.getByRole("article", { name: `Task 3: ${title}` }).dragTo(review);
	await expect(review.getByRole("article", { name: `Task 3: ${title}` })).toBeVisible();
	// Made on the Board, a task joins the cycle it shows.
	await todo.getByRole("button", { name: "Add task", exact: true }).click();
	const field = todo.getByRole("textbox", { name: "New task in To Do" });
	await field.fill("Added on the board");
	await field.press("Shift+Enter");
	await expect(todo.getByRole("article", { name: /Added on the board/ })).toBeVisible();
	await page.getByRole("button", { name: "Cycle: Sprint 1" }).click();
	await page.getByRole("menuitemradio", { name: "Backlog" }).click();
	await expect(page.getByRole("article", { name: /Write the release notes/ })).toBeVisible();
	await expect(page.getByRole("article", { name: /Added on the board/ })).toHaveCount(0);
	await page.getByRole("radio", { name: "List" }).click();
	await expect(
		sprint.getByRole("button", { name: "Added on the board", exact: true }),
	).toBeVisible();

	// The panel: the address, the Cycle chip, sub-tasks and undo.
	await page.getByRole("button", { name: title, exact: true }).click();
	const details = page.getByRole("complementary", { name: "Task #3" });
	await expect(page).toHaveURL(/\/t\/3$/);
	await expect(details.getByRole("button", { name: "Cycle: Sprint 1" })).toBeVisible();
	// Sub-tasks are always there, with a row to add the first one.
	const subtask = details.getByRole("textbox", { name: "Add a sub-task" });
	await subtask.fill("Run it on SQLite");
	await subtask.press("Enter");
	await expect(details.getByRole("button", { name: "Task 5: Run it on SQLite" })).toBeVisible();
	await expect(subtask).toBeFocused();
	// Esc clears what is written, and leaves the panel open.
	await subtask.fill("A draft");
	await subtask.press("Escape");
	await expect(subtask).toHaveValue("");
	await expect(details).toBeVisible();
	// A sub-task starts in its parent's cycle.
	await expect(sprint.getByRole("button", { name: "Run it on SQLite", exact: true })).toBeVisible();
	await expect(page.getByRole("button", { name: title, exact: true })).toHaveAttribute(
		"aria-current",
		"true",
	);
	const description = details.getByRole("textbox", { name: "Description", exact: true });
	await description.fill("Check both databases");
	await description.blur();
	await details.getByRole("button", { name: "Undo latest change" }).click();
	await expect.poll(() => editorText(description)).toBe("");
	await details.getByRole("button", { name: "Undo latest change" }).press("Escape");
	await expect(details).toHaveCount(0);
	await expect(page.getByRole("button", { name: title, exact: true })).toBeFocused();

	// Renamed in place.
	await sprint.getByRole("button", { name: "Sprint 1", exact: true }).click();
	const name = page.getByRole("textbox", { name: "Cycle name" });
	await name.fill("Sprint 2");
	await name.press("Enter");
	const renamed = section(page, "Sprint 2");
	await expect(renamed).toBeVisible();

	// Completing moves what is unfinished; the cycle hides, and shows on request.
	await setStatus(page, "Added on the board", "Done");
	await expect(renamed.getByRole("img", { name: "2 to do, 1 in progress, 1 done" })).toBeVisible();
	await renamed.getByRole("button", { name: "Complete cycle" }).click();
	const complete = page.getByRole("dialog", { name: "Complete Sprint 2?" });
	await expect(complete.getByText("Move 3 unfinished tasks to")).toBeVisible();
	await complete.getByRole("button", { name: "Complete cycle" }).click();
	await expect(renamed).toHaveCount(0);
	await expect(backlog.getByRole("button", { name: title, exact: true })).toBeVisible();
	await page.getByRole("button", { name: "More actions" }).click();
	await page.getByRole("menuitemcheckbox", { name: "Show completed cycles" }).click();
	await page.keyboard.press("Escape");
	await expect(renamed.getByText("Completed", { exact: true })).toBeVisible();
	await expect(renamed.getByRole("button", { name: "Create task" })).toHaveCount(0);
	await renamed.getByRole("button", { name: "Reopen" }).click();
	await expect(renamed.getByRole("button", { name: "Complete cycle" })).toBeVisible();

	// Deleting asks first, naming what goes to the Backlog.
	await renamed.getByRole("button", { name: "Actions for Sprint 2" }).click();
	await page.getByRole("menuitem", { name: "Delete" }).click();
	const confirm = page.getByRole("alertdialog");
	await expect(confirm).toContainText("Its 1 task will move to the Backlog.");
	await confirm.getByRole("button", { name: "Delete" }).click();
	await expect(renamed).toHaveCount(0);

	// Folded sections stay folded.
	await backlog.getByRole("button", { name: "Collapse Backlog" }).click();
	await expect(rowOf(page, flaky)).toHaveCount(0);
	await page.reload();
	await openTasks(page);
	await expect(backlog.getByRole("button", { name: "Expand Backlog" })).toBeVisible();
	await backlog.getByRole("button", { name: "Expand Backlog" }).click();

	// `/` searches, from anywhere in the window: here, its empty space.
	const tasksWindow = page.locator("[data-task-window]");
	const box = await tasksWindow.boundingBox();
	if (box) await page.mouse.click(box.x + box.width / 2, box.y + box.height - 8);
	await page.keyboard.press("/");
	await expect(page.getByRole("searchbox", { name: "Filter tasks" })).toBeFocused();
	// A search that hides everything says so, with the way back.
	await page.keyboard.type("zzzz");
	await expect(page.getByText("No tasks match “zzzz”")).toBeVisible();
	await page.getByRole("button", { name: "Clear search", exact: true }).click();
	await expect(rowOf(page, "Write the release notes")).toBeVisible();

	// Filters are kept for the project.
	await pickFilter(page, "Done");
	const chips = page.getByRole("group", { name: "Filters" });
	await expect(chips.getByText("Status:")).toBeVisible();
	await page.reload();
	await openTasks(page);
	await expect(chips.getByText("Status:")).toBeVisible();
	await chips.getByRole("button", { name: "Clear", exact: true }).click();
	await expect(chips).toHaveCount(0);

	// Recently deleted is a mode with a way back.
	await page.getByRole("button", { name: "More actions" }).click();
	await page.getByRole("menuitem", { name: "Recently deleted" }).click();
	await expect(page.getByRole("heading", { name: "Recently deleted" })).toBeFocused();
	await page.getByRole("button", { name: "Back to tasks" }).click();
	await expect(page.getByRole("button", { name: "More actions" })).toBeFocused();
});

test("open Tasks and create a task on a phone", async ({ page }) => {
	await page.setViewportSize({ width: 390, height: 844 });
	await openProject(page);
	await page.getByRole("button", { name: "Search projects and commands" }).click();
	const search = page.getByRole("dialog").getByRole("textbox");
	await search.fill("Tasks: show the tasks");
	await search.press("Enter");
	// With no cycle, New task goes to the Backlog.
	await page.getByRole("button", { name: "New task", exact: true }).click();
	const field = page.getByRole("textbox", { name: "New task in Backlog" });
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

test("a phone's Enter, sent as a new line, adds a task, a sub-task, and saves a title", async ({
	page,
}) => {
	await page.setViewportSize({ width: 390, height: 844 });
	const project = await openProject(page);
	await page.request.post(`/api/v1/projects/${project}/tasks`, { data: { title: "Pack it" } });
	await page.getByRole("tab", { name: "Tasks" }).click();
	await page.getByRole("radio", { name: "Board" }).click();
	const todo = page.getByRole("region", { name: "To Do" });
	await todo.getByRole("button", { name: "Add task", exact: true }).click();
	// A phone's keyboard may put Enter in as a line rather than press it.
	await todo.getByRole("textbox", { name: "New task in To Do" }).fill("Label the boxes\n");
	await expect(todo.getByRole("article", { name: /Label the boxes$/ })).toBeVisible();

	await todo.getByRole("button", { name: "Pack it", exact: true }).click();
	const details = page.getByRole("complementary", { name: "Task #1" });
	const entry = details.getByRole("textbox", { name: "Add a sub-task" });
	await entry.fill("Tape the lids");
	// Enter submits the row: so the keyboard's own Enter (or Go) adds it.
	await entry.evaluate((node) => (node as HTMLInputElement).form?.requestSubmit());
	await expect(details.locator("[data-subtask-id]")).toContainText("Tape the lids");
	await expect(entry).toHaveValue("");

	await details.getByRole("textbox", { name: "Title", exact: true }).fill("Pack it all\n");
	await expect
		.poll(async () => {
			const task = (await (await page.request.get(`/api/v1/projects/${project}/tasks`)).json()) as {
				items: { number: number; title: string }[];
			};
			return task.items.find((item) => item.number === 1)?.title;
		})
		.toBe("Pack it all");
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
	// Filter and the view switch share the toolbar's row.
	const filter = await page.getByRole("button", { name: "Filter", exact: true }).boundingBox();
	const board = await page.getByRole("radio", { name: "Board" }).boundingBox();
	expect(filter && board ? Math.abs(filter.y - board.y) < 8 : false).toBe(true);
	// An open search takes the row, with its own Close.
	await page.getByRole("button", { name: "Filter tasks" }).click();
	await expect(page.getByRole("radio", { name: "Board" })).toHaveCount(0);
	await page.getByRole("searchbox", { name: "Filter tasks" }).fill("narrow");
	expect(await fits(page)).toEqual({ page: true, tasks: true });
	await page.getByRole("button", { name: "Close the search" }).click();
	await expect(page.getByRole("radio", { name: "Board" })).toBeVisible();
	// New task is at the foot, in reach of a thumb.
	// (Each section has a Create task row of its own, above.)
	const add = await page
		.getByRole("button", { name: "New task", exact: true })
		.last()
		.boundingBox();
	const frame = await page.locator("[data-task-window]").boundingBox();
	expect(add && frame ? add.y > frame.y + frame.height / 2 : false).toBe(true);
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

test("Modules are a toolbar filter, and a task's chips set its type, Module and cycle", async ({
	page,
}) => {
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
	const cycle = await page.request.post(`/api/v1/projects/${project}/task-cycles`, {
		data: { name: "Sprint A" },
	});
	expect(cycle.status()).toBe(201);
	await page.goto(`/p/${project}`);
	await openTasks(page);
	await expect(page.getByRole("navigation", { name: "Tasks views" })).toHaveCount(0);

	// Module ▾ makes Modules and manages them.
	const modules = page.getByRole("button", { name: /^Module/ }).first();
	await modules.click();
	await page.getByRole("button", { name: "New module" }).click();
	await dialog.getByLabel("Name", { exact: true }).fill("Issue import");
	await dialog.getByLabel("Description", { exact: true }).fill("Bring in chosen issues");
	await dialog.getByRole("button", { name: "Save", exact: true }).click();
	await expect(dialog).toHaveCount(0);
	await modules.click();
	await page.getByRole("button", { name: "Manage Modules…" }).click();
	const manage = page.getByRole("dialog", { name: "Manage Modules" });
	await expect(manage.getByText("Bring in chosen issues")).toBeVisible();
	await manage.getByRole("button", { name: "New module" }).click();
	const named = page.getByRole("dialog", { name: "New module" });
	await named.getByLabel("Name", { exact: true }).fill("Refunds");
	await named.getByRole("button", { name: "Save", exact: true }).click();
	await expect(named).toHaveCount(0);
	await manage.getByRole("button", { name: "Move Refunds up" }).click();
	await expect(manage.getByRole("listitem").first()).toContainText("Refunds");
	await manage.getByRole("button", { name: "Done" }).click();

	// Made in the Backlog with a type.
	const title = "Identify duplicates";
	const backlog = page.getByRole("region", { name: "Backlog", exact: true });
	await backlog.getByRole("button", { name: "Create task", exact: true }).click();
	await page.getByRole("button", { name: "Type: No type" }).click();
	await page.getByRole("listbox", { name: "Type" }).getByRole("option", { name: type }).click();
	const field = page.getByRole("textbox", { name: "New task in Backlog" });
	await field.fill(title);
	await field.press("Shift+Enter");
	const row = rowOf(page, title);
	await expect(row.getByTitle(type)).toBeVisible();

	// The panel's chips: Module, then the cycle, by keyboard.
	await row.getByRole("button", { name: title, exact: true }).click();
	const panel = page.getByRole("complementary", { name: "Task #1" });
	await expect(panel.getByRole("button", { name: "Close the task" })).toBeVisible();
	await expect(panel.getByRole("button", { name: `Type: ${type}` })).toBeVisible();
	await panel.getByRole("button", { name: /^Module:/ }).click();
	await page
		.getByRole("listbox", { name: "Module" })
		.getByRole("option", { name: "Issue import" })
		.click();
	await expect(panel.getByRole("button", { name: "Module: Issue import" })).toBeVisible();
	await panel.getByRole("button", { name: "Cycle: Backlog" }).press("Enter");
	await page.getByRole("listbox", { name: "Cycle" }).press("ArrowUp");
	await page.getByRole("listbox", { name: "Cycle" }).press("Enter");
	await expect(panel.getByRole("button", { name: "Cycle: Sprint A" })).toBeFocused();
	const sprint = page.getByRole("region", { name: "Sprint A", exact: true });
	await expect(sprint.getByRole("button", { name: title, exact: true })).toBeVisible();
	await closePanel(page);

	// Module ▾ shows progress, and filters.
	await modules.click();
	const list = page.getByRole("listbox", { name: "Module" });
	await expect(list.getByRole("img", { name: "0 of 1 done" })).toBeVisible();
	await list.getByRole("option", { name: /Issue import/ }).click();
	await page.keyboard.press("Escape");
	const chips = page.getByRole("group", { name: "Filters" });
	await expect(chips.getByText("Module:")).toBeVisible();
	await expect(row.getByRole("button", { name: "Module: Issue import" })).toBeVisible();
	await setStatus(page, title, "Done");
	await modules.click();
	await expect(list.getByRole("img", { name: "1 of 1 done" })).toBeVisible();
	await page.keyboard.press("Escape");
	await chips.getByRole("button", { name: "Clear", exact: true }).click();

	// Done, it waits folded at the end of its section until shown, struck through.
	await expect(row).toHaveCount(0);
	await page.getByRole("button", { name: "Show 1 done task" }).click();
	await expect(row).toBeVisible();
	await expect(row.getByRole("button", { name: title, exact: true })).toHaveCSS(
		"text-decoration-line",
		"line-through",
	);

	// Type ▾ filters too.
	await page.getByRole("button", { name: /^Type/ }).first().click();
	await page.getByRole("listbox", { name: "Type" }).getByRole("option", { name: type }).click();
	await page.keyboard.press("Escape");
	await expect(row).toBeVisible();
	await expect(chips.getByText("Type:")).toBeVisible();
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
	await page.getByRole("radio", { name: "Board" }).click();
	const title = "Follow the session";
	const cycle = await page.request.post(`/api/v1/projects/${project}/task-cycles`, {
		data: { name: "Current" },
	});
	expect(cycle.ok()).toBe(true);
	const { stdout } = await cli("create", title, "--cycle", "Current");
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
		await expect
			.poll(() => editorText(details.getByRole("textbox", { name: "Description", exact: true })))
			.toBe("Check the final state");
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
		// Its linked task shows beside its tab, as a chip; Tasks lists, links and unlinks them.
		await expect(page.getByRole("button", { name: `Open #${ref} ${title}` })).toHaveText(`#${ref}`);
		await page.getByRole("button", { name: "Tasks: 1 linked", exact: true }).click();
		const linked = page.getByRole("dialog", { name: "Tasks" });
		await linked.getByRole("button", { name: `Unlink ${title}` }).click();
		await expect(linked.getByRole("button", { name: `Unlink ${title}` })).toHaveCount(0);
		await expect(page.getByRole("button", { name: `Open #${ref} ${title}` })).toHaveCount(0);
		await linked.getByRole("button", { name: "Link a task" }).click();
		await page
			.getByRole("listbox", { name: "Link a task" })
			.getByRole("option", { name: `#${ref} ${title}` })
			.click();
		await expect(linked.getByRole("button", { name: `Unlink ${title}` })).toBeVisible();
		await expect(page.getByRole("listbox", { name: "Link a task" })).toHaveCount(0);
		await page.keyboard.press("Escape");
		await expect(linked).toHaveCount(0);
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
			// An issue imported as done waits, folded, at the end of the Backlog.
			if (fixture.content.endsWith(",Done")) {
				await expect(page.getByRole("button", { name: /^(Show|Hide) 1 done task$/ })).toBeVisible();
				const folded = page.getByRole("button", { name: "Show 1 done task" });
				if (await folded.count()) await folded.click();
			}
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
			await panel.getByRole("radio", { name: "Pull or merge request" }).click();
			const pr = "https://github.com/example/app/pull/42";
			await panel.getByRole("textbox", { name: "Review URL" }).fill(pr);
			await add.click();
			// Trackers come with plugins; until then a review is its address.
			const review = panel.getByRole("link", { name: "github.com/example/app/pull/42" });
			await expect(review).toHaveAttribute("href", pr);
			await panel.getByRole("button", { name: `Remove link to ${pr}` }).click();
			await expect(review).toHaveCount(0);
			// Any issue or page links by its address.
			await addLink.click();
			await panel
				.getByRole("textbox", { name: "Address" })
				.fill("https://tracker.example/browse/AHAB-16");
			await add.click();
			await expect(
				panel.getByRole("link", { name: "tracker.example/browse/AHAB-16" }),
			).toBeVisible();
			await closePanel(page);
			// Imported into the Backlog, which the Board shows while there is no cycle.
			await page.getByRole("radio", { name: "Board" }).click();
			await expect(page.getByRole("button", { name: "Cycle: Backlog" })).toBeVisible();
			await expect(page.getByRole("article")).toHaveCount(1);
		}
	});
}

/** A markdown editor's text, without its placeholder. */
function editorText(editor: Locator) {
	return editor.evaluate((element) =>
		[...element.querySelectorAll(".cm-line")]
			.map((line) =>
				[...line.childNodes]
					.filter((node) => !(node instanceof Element && node.classList.contains("cm-placeholder")))
					.map((node) => node.textContent)
					.join(""),
			)
			.join("\n"),
	);
}

test("the panel resizes, new tasks are Medium, and Activity shows what changed", async ({
	page,
}) => {
	const project = await openProject(page);
	const title = "Tune the panel";
	await page.request.post(`/api/v1/projects/${project}/tasks`, { data: { title } });
	await page.setViewportSize({ width: 1400, height: 900 });
	await openTasks(page);
	await page.getByRole("radio", { name: "List" }).click();
	await page.getByRole("button", { name: title, exact: true }).click();
	const panel = page.getByRole("complementary", { name: "Task #1" });
	await expect(panel.getByRole("button", { name: "Priority: Medium" })).toBeVisible();

	// Its edge resizes it from the keyboard, and the width stays.
	const edge = panel.getByRole("separator", { name: "Resize the panel" });
	const before = Number(await edge.getAttribute("aria-valuenow"));
	await edge.focus();
	await edge.press("ArrowLeft");
	await expect(edge).toHaveAttribute("aria-valuenow", String(before + 16));
	await expect.poll(async () => (await panel.boundingBox())?.width).toBeCloseTo(before + 16, 0);
	await page.reload();
	await expect(edge).toHaveAttribute("aria-valuenow", String(before + 16));
	// Double-clicked, it fits the window again.
	await edge.dblclick();
	await expect(edge).toHaveAttribute("aria-valuenow", String(before));

	// A status change reads as its values.
	await panel.getByRole("button", { name: "Status: To Do" }).click();
	await page
		.getByRole("listbox", { name: "Status" })
		.getByRole("option", { name: "In Progress" })
		.click();
	const activity = panel.getByRole("region", { name: "Activity" });
	await expect(activity.getByRole("listitem").first()).toContainText("StatusTo DoIn Progress");
	await expect(activity).toContainText("You");
});

test("the open task comes back with its project", async ({ page }) => {
	const project = await openProject(page);
	const title = "Come back to this";
	await page.request.post(`/api/v1/projects/${project}/tasks`, { data: { title } });
	await openTasks(page);
	await page.getByRole("button", { name: title, exact: true }).click();
	const panel = page.getByRole("complementary", { name: "Task #1" });
	await expect(panel).toBeVisible();
	// Away to another project and back: the Tasks window and its task are as left.
	await openProject(page);
	await expect(panel).toHaveCount(0);
	await page.goto(`/p/${project}`);
	await expect(panel).toBeVisible();
	await closePanel(page);
	await page.reload();
	await expect(page.getByRole("button", { name: title, exact: true })).toBeVisible();
	await expect(panel).toHaveCount(0);
});

test("tasks open in windows of their own, side by side", async ({ page }) => {
	const project = await openProject(page);
	// One after the other: #1, then #2.
	const create = async (title: string) => {
		const made = await page.request.post(`/api/v1/projects/${project}/tasks`, { data: { title } });
		return (await made.json()) as Task;
	};
	const gone = await create("Chat here");
	await create("Test there");
	await openTasks(page);
	// A middle click on a task opens it in a window, not in the panel.
	await page.getByRole("button", { name: "Chat here", exact: true }).click({ button: "middle" });
	await expect(page.getByRole("tab", { name: "#1 Chat here" })).toBeVisible();
	const first = page.getByRole("complementary", { name: "Task #1" });
	await expect(first).toBeVisible();
	// A window has no close of its own beside the tasks: its tab closes it.
	await expect(first.getByRole("button", { name: "Close the task" })).toHaveCount(0);
	// Beside the Tasks, still in view: from the panel's header, another.
	await page.getByRole("button", { name: "Test there", exact: true }).click();
	await page
		.getByRole("complementary", { name: "Task #2" })
		.getByRole("button", { name: "Open in a window" })
		.click();
	await expect(page.getByRole("tab", { name: "#2 Test there" })).toBeVisible();
	await expect(first).toBeVisible();
	// Kept through a reload, and told when its task is gone.
	await page.reload();
	await expect(page.getByRole("tab", { name: "#1 Chat here" })).toBeVisible();
	const deleted = await page.request.patch(`/api/v1/tasks/${gone.id}`, {
		data: { deleted: true, revision: gone.revision },
	});
	expect(deleted.ok()).toBeTruthy();
	await expect(page.getByText("This task is gone", { exact: false }).first()).toBeVisible();
});

test("the description is markdown, shown as it reads", async ({ page }) => {
	const project = await openProject(page);
	const title = "Write the plan";
	const created = await page.request.post(`/api/v1/projects/${project}/tasks`, { data: { title } });
	const task = (await created.json()) as Task;
	const path = `/api/v1/tasks/${task.id}`;
	const saved = async () => ((await (await page.request.get(path)).json()) as Task).description;
	await openTasks(page);
	await page.getByRole("button", { name: title, exact: true }).click();
	const panel = page.getByRole("complementary", { name: "Task #1" });
	const description = panel.getByRole("textbox", { name: "Description", exact: true });
	await description.click();
	// The slash menu turns the line into a heading.
	await page.keyboard.type("/h1");
	await page.getByRole("option", { name: /Heading 1/ }).click();
	await page.keyboard.type("Plan");
	await page.keyboard.press("Enter");
	await page.keyboard.type("Some **bold** words");
	await page.keyboard.press("Enter");
	await page.keyboard.type("- [ ] first");
	await page.keyboard.press("Enter");
	await page.keyboard.type("second");
	await description.blur();
	await expect.poll(saved).toBe("# Plan\nSome **bold** words\n- [ ] first\n- [ ] second");
	// Off the line being edited, the marks hide and the boxes can be ticked.
	await expect(description.locator(".cm-md-h1")).toHaveText("Plan");
	await expect(description.locator(".cm-md-strong")).toHaveText("bold");
	const boxes = description.getByRole("checkbox");
	await expect(boxes).toHaveCount(2);
	await boxes.first().click();
	await description.blur();
	await expect.poll(saved).toBe("# Plan\nSome **bold** words\n- [x] first\n- [ ] second");
});

test("a description takes images and files, kept on the server", async ({ page }) => {
	const project = await openProject(page);
	const title = "Attach the screenshot";
	const created = await page.request.post(`/api/v1/projects/${project}/tasks`, { data: { title } });
	const task = (await created.json()) as Task;
	const path = `/api/v1/tasks/${task.id}`;
	const saved = async () => ((await (await page.request.get(path)).json()) as Task).description;
	await openTasks(page);
	await page.getByRole("button", { name: title, exact: true }).click();
	const panel = page.getByRole("complementary", { name: "Task #1" });
	const description = panel.getByRole("textbox", { name: "Description", exact: true });
	await description.click();
	await page.keyboard.type("Before");
	await page.keyboard.press("Enter");
	// `/` offers a file; the image's markdown goes in where the cursor was.
	await page.keyboard.type("/image");
	const chooser = page.waitForEvent("filechooser");
	await page.getByRole("option", { name: /Image or file/ }).click();
	await (
		await chooser
	).setFiles({
		name: "shot.png",
		mimeType: "image/png",
		buffer: Buffer.from(
			"iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
			"base64",
		),
	});
	await expect
		.poll(() => editorText(description))
		.toMatch(/^Before\n!\[shot\.png\]\(\/api\/v1\/tasks\//);
	await description.blur();
	await expect.poll(saved).toMatch(/^Before\n!\[shot\.png\]\(\/api\/v1\/tasks\/.+\/shot\.png\)$/);
	// Off the line being edited it shows as the image, served by the server.
	const image = description.getByRole("img", { name: "shot.png" });
	await expect(image).toBeVisible();
	await expect.poll(() => image.evaluate((node: HTMLImageElement) => node.naturalWidth)).toBe(1);
	const listed = (await (await page.request.get(`${path}/attachments`)).json()) as {
		items: { name: string }[];
	};
	expect(listed.items.map((item) => item.name)).toEqual(["shot.png"]);
});

test("a task's review: of a linked branch, or any branches chosen", async ({ page }) => {
	const project = await openProject(page);
	// The project's folder, a Git checkout with a feature branch beside main.
	const { path } = (await (await page.request.get(`/api/v1/projects/${project}`)).json()) as {
		path: string;
	};
	const run = (...args: string[]) =>
		promisify(execFile)("git", [
			"-C",
			path,
			"-c",
			"user.name=E2E",
			"-c",
			"user.email=e2e@example.test",
			...args,
		]);
	await run("init", "-q", "-b", "main");
	await run("commit", "-q", "--allow-empty", "-m", "Start");
	await run("checkout", "-q", "-b", "feature/review");
	writeFileSync(join(path, "notes.md"), "one\ntwo\nthree\n");
	await run("add", "notes.md");
	await run("commit", "-q", "-m", "Work");
	await run("checkout", "-q", "main");
	const title = "Review the work";
	const created = await page.request.post(`/api/v1/projects/${project}/tasks`, { data: { title } });
	const task = (await created.json()) as Task;
	await openTasks(page);
	await page.getByRole("button", { name: title, exact: true }).click();
	const panel = page.getByRole("complementary", { name: "Task #1" });
	const reviews = panel.getByRole("region", { name: "Reviews" });

	// No branch linked: Review opens the choice straight away.
	await reviews.getByRole("button", { name: "Start a review" }).click();
	const choose = page.getByRole("dialog", { name: "Start a review" });
	await expect(choose).toBeVisible();
	await page.keyboard.press("Escape");
	await expect(choose).toHaveCount(0);

	// Linked by hand in Git: the repository, then one of its branches.
	const git = panel.getByRole("region", { name: "Git" });
	await git.getByRole("button", { name: "Link a branch or worktree" }).click();
	const form = git.getByRole("form", { name: "Link a branch or worktree" });
	await form.getByRole("button", { name: "Branch" }).click();
	await page.getByRole("menuitem", { name: /feature\/review/ }).click();
	await form.getByRole("button", { name: "Link", exact: true }).click();
	await expect(git.getByText("feature/review", { exact: true })).toBeVisible();

	// A linked branch is offered first; any others stay a choice away.
	await reviews.getByRole("button", { name: "Start a review" }).click();
	const menu = page.getByRole("menu");
	await expect(menu.getByRole("menuitem").first()).toContainText("main ← feature/review");
	await menu.getByRole("menuitem", { name: "Choose branches…" }).click();
	await expect(choose).toBeVisible();
	await page.keyboard.press("Escape");

	await reviews.getByRole("button", { name: "Start a review" }).click();
	await page.getByRole("menuitem").filter({ hasText: "main ← feature/review" }).click();
	// Started, it opens in a tab of the task's panel, not the workbench's.
	const views = panel.getByRole("tablist", { name: "Task views" });
	await expect(views.getByRole("tab", { name: "main ← feature/review" })).toHaveAttribute(
		"aria-selected",
		"true",
	);
	await views.getByRole("tab", { name: "Overview" }).click();
	await expect(reviews.getByRole("listitem")).toContainText("main ← feature/review");
	const listed = (await (await page.request.get(`/api/v1/tasks/${task.id}/reviews`)).json()) as {
		items: { head: string }[];
	};
	expect(listed.items.map((item) => item.head)).toEqual(["feature/review"]);
	// Anywhere on its row opens it again.
	await reviews.getByRole("listitem").getByText("Project folder").click();
	await expect(views.getByRole("tab", { name: "main ← feature/review" })).toHaveAttribute(
		"aria-selected",
		"true",
	);
	// A review opens on its Overview; its files are a tab away.
	await panel.getByRole("tab", { name: /^Files changed/ }).click();
	await expect(panel.getByRole("region", { name: "notes.md" })).toBeVisible();
	// Each side is a branch at its latest commit; its history beside it offers earlier ones.
	await panel.getByRole("button", { name: "Compare: an earlier commit of feature/review" }).click();
	const history = page.getByRole("menu");
	await expect(history.getByRole("menuitem", { name: "Latest commit (HEAD)" })).toBeVisible();
	await expect(history.getByRole("menuitem", { name: /Work/ })).toBeVisible();
	await page.keyboard.press("Escape");
	// It keeps where the branch left main: merged (fast-forward), it still shows the work.
	await expect
		.poll(async () => {
			const kept = (await (
				await page.request.get(`/api/v1/projects/${project}/reviews`)
			).json()) as {
				items: { fork?: string | null }[];
			};
			return kept.items[0]?.fork ?? null;
		})
		.not.toBeNull();
	await run("merge", "-q", "--ff-only", "feature/review");
	await page.reload();
	await expect(views.getByRole("tab", { name: "main ← feature/review" })).toHaveAttribute(
		"aria-selected",
		"true",
	);
	await panel.getByRole("tab", { name: /^Files changed/ }).click();
	await expect(panel.getByRole("region", { name: "notes.md" })).toBeVisible();
	await views.getByRole("tab", { name: "Overview" }).click();

	// The task's own commits show and open in a tab; a sub-task's stay with it.
	const sha = async (rev: string) => (await run("rev-parse", rev)).stdout.trim();
	await page.request.post(`/api/v1/tasks/${task.id}/commits`, {
		data: { commits: [{ sha: await sha("feature/review"), summary: "Work" }] },
	});
	const sub = (await (
		await page.request.post(`/api/v1/projects/${project}/tasks`, {
			data: { title: "A part", parentId: task.id },
		})
	).json()) as Task;
	await page.request.post(`/api/v1/tasks/${sub.id}/commits`, {
		data: { commits: [{ sha: await sha("main"), summary: "Start" }] },
	});
	// Listed as they are, with the files and lines each changed.
	await expect(git.getByText("1 commit", { exact: true })).toBeVisible();
	await expect(git.getByText("Start", { exact: true })).toHaveCount(0);
	const work = git.getByRole("button", { name: /Work/ });
	await expect(work).toContainText("1 file");
	await expect(work).toContainText("+3");
	await expect(work).toContainText("−0");
	// It opens to its files, as in the Git panel's graph; a file's diff opens in a tab.
	await work.click();
	await expect(work).toHaveAttribute("aria-expanded", "true");
	await git.getByRole("button", { name: /^notes\.md/ }).click();
	await expect(views.getByRole("tab", { name: /^notes\.md @ [0-9a-f]{7}$/ })).toHaveAttribute(
		"aria-selected",
		"true",
	);
	await expect(panel.getByText("three").first()).toBeVisible();

	// Split: the Overview dragged to the right edge goes beside the commit, each pane
	// with its tabs.
	const drop = panel.locator("[data-pane-drop]");
	const box = await drop.boundingBox();
	if (!box) throw new Error("no pane to drop on");
	await views
		.getByRole("tab", { name: "Overview" })
		.dragTo(drop, { targetPosition: { x: box.width - 10, y: box.height / 2 } });
	const left = panel.getByRole("group", { name: "Pane 1" });
	const right = panel.getByRole("group", { name: "Pane 2" });
	await expect(left.getByRole("tab", { name: /^notes\.md @/ })).toHaveAttribute(
		"aria-selected",
		"true",
	);
	await expect(right.getByRole("tab", { name: "Overview" })).toHaveAttribute(
		"aria-selected",
		"true",
	);
	await expect(panel.getByText("three").first()).toBeVisible();
	await expect(git).toBeVisible();
	// Its divider moves from the keyboard.
	const divider = panel.getByRole("separator", { name: "Resize the panes" });
	await expect(divider).toHaveAttribute("aria-valuenow", "50");
	await divider.focus();
	await page.keyboard.press("ArrowRight");
	await expect(divider).toHaveAttribute("aria-valuenow", "55");
	// A tab shown in the other pane: a click goes there.
	await left.getByRole("tab", { name: "Overview" }).click();
	await expect(right).toHaveAttribute("aria-current", "true");
	// Kept as it was left, then closed back to one.
	await page.reload();
	await expect(panel.getByRole("group", { name: "Pane 2" })).toBeVisible();
	await right.getByRole("button", { name: "Close this pane" }).click();
	await expect(panel.getByRole("group", { name: "Pane 2" })).toHaveCount(0);
	await expect(panel.getByRole("separator", { name: "Resize the panes" })).toHaveCount(0);
	await views.getByRole("tab", { name: "Overview" }).click();

	// A branch checked out nowhere opens its page in the Git panel.
	await git.getByRole("button", { name: /^feature\/review/ }).click();
	await expect(page.getByRole("button", { name: /^Back to / })).toBeVisible();
	await expect(page.getByRole("textbox", { name: "Commit message" })).toHaveCount(0);
	// Checked out, it opens that checkout's page, as the Git panel's list does.
	await run("checkout", "-q", "feature/review");
	await page.reload();
	await panel
		.getByRole("region", { name: "Git" })
		.getByRole("button", { name: /^feature\/review/ })
		.click();
	await expect(page.getByRole("textbox", { name: "Commit message" })).toBeVisible();

	// Checked out, the review counts its uncommitted and new files too.
	writeFileSync(join(path, "draft.md"), "not yet\n");
	await reviews.getByRole("listitem").getByText("Project folder").click();
	await panel.getByRole("tab", { name: /^Files changed/ }).click();
	await expect(panel.getByRole("region", { name: "draft.md" })).toBeVisible();
	await expect(panel.getByRole("region", { name: "notes.md" })).toBeVisible();
});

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
	await expect.poll(() => editorText(description)).toBe("My first draft");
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
	await expect.poll(() => editorText(description)).toBe("Reconciled draft");
	// Neither leaving the field nor the task overwrites their change, nor loses the draft.
	await description.press("Escape");
	await expect(panel).toHaveCount(0);
	expect(await saved()).toBe("Another writer's proposal");
	await page.getByRole("button", { name: title, exact: true }).click();
	await expect.poll(() => editorText(description)).toBe("Reconciled draft");
	await panel.getByRole("button", { name: "Keep my draft" }).click();
	await expect.poll(saved).toBe("Reconciled draft");
	await expect(panel.getByRole("alert")).toHaveCount(0);
});

test("sub-tasks: fast entry, paste, a tree at any depth, Move under, and deleting with them", async ({
	page,
}) => {
	const project = await openProject(page);
	const make = async (title: string, parentId?: string) =>
		(await (
			await page.request.post(`/api/v1/projects/${project}/tasks`, { data: { title, parentId } })
		).json()) as Task & { number: number };
	const top = await make("Verify the migration");
	await openTasks(page);
	await page.getByRole("button", { name: "Verify the migration", exact: true }).click();
	const details = page.getByRole("complementary", { name: "Task #1" });
	// No Done when: sub-tasks are the checklist.
	await expect(details.getByText("Done when")).toHaveCount(0);

	// Enter adds one and stays for the next; several lines pasted add one each.
	// No sub-tasks yet, and still the row to add one.
	const entry = details.getByRole("textbox", { name: "Add a sub-task" });
	await expect(entry).toBeVisible();
	await entry.fill("Confirm the backup");
	await entry.press("Enter");
	await expect(entry).toHaveValue("");
	await expect(entry).toBeFocused();
	await entry.evaluate((node) => {
		const data = new DataTransfer();
		data.setData("text/plain", "Restore the database\nCheck the counts\n");
		node.dispatchEvent(
			new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }),
		);
	});
	const rows = details.locator("[data-subtask-id]");
	await expect(rows).toHaveCount(3);
	await expect(rows.nth(0)).toContainText("Confirm the backup");
	await expect(rows.nth(1)).toContainText("Restore the database");
	await expect(rows.nth(2)).toContainText("Check the counts");
	// Its ring counts them, and breaks them down.
	await rows
		.nth(0)
		.getByRole("button", { name: /^Status:/ })
		.click();
	await page.getByRole("listbox", { name: "Status" }).getByRole("option", { name: "Done" }).click();
	await expect(
		details.getByRole("img", { name: "1 of 3 sub-tasks done: 2 To Do and 1 Done" }),
	).toBeVisible();

	// A tree at any depth: #2 › #5 › #6, unfolding in place.
	const two = (await rows.nth(0).getAttribute("data-subtask-id")) ?? undefined;
	const five = await make("Copy the dump", two);
	await make("Checksum it", five.id);
	await details.getByRole("button", { name: "Show the sub-tasks of #2" }).click();
	await details.getByRole("button", { name: "Show the sub-tasks of #5" }).click();
	await expect(rows).toHaveCount(5);
	await expect(details.getByRole("button", { name: /^Task 6: Checksum it/ })).toBeVisible();
	// Opened, the deepest shows its whole path.
	await details.getByRole("button", { name: /^Task 6: Checksum it/ }).click();
	const six = page.getByRole("complementary", { name: "Task #6" });
	await expect(six.getByRole("navigation", { name: "Parent tasks" })).toContainText("#1›#2›#5");
	await six.getByRole("button", { name: /^Open the parent task, #1 / }).click();

	// Move under…: #4 under #3, then Undo.
	await details.getByRole("button", { name: "Actions for Check the counts" }).click();
	await page.getByRole("menuitem", { name: "Move under…" }).click();
	const move = page.getByRole("dialog", { name: "Move #4 under…" });
	await move.getByRole("textbox", { name: "Find a task by number or title" }).fill("#3");
	await move.getByRole("textbox", { name: "Find a task by number or title" }).press("Enter");
	await expect(page.getByText("#4 moved under #3")).toBeVisible();
	await expect(details.getByRole("button", { name: "Show the sub-tasks of #3" })).toBeVisible();
	await page.getByRole("button", { name: "Undo", exact: true }).click();
	await expect(details.getByRole("button", { name: "Show the sub-tasks of #3" })).toHaveCount(0);

	// The task the session starts with lists them, at every depth.
	await details.getByRole("button", { name: "Start agent", exact: true }).click();
	// In a tab for the new agent, the task as a chip ready to send (its brief on hover).
	await expect(details.getByRole("textbox", { name: "Message", exact: true })).toHaveValue("");
	await expect(
		details.getByRole("list", { name: "Context for the agent" }).locator("li > [title]"),
	).toHaveAttribute(
		"title",
		/\[x\] #2 Confirm the backup\n {2}\[ \] #5 Copy the dump\n {4}\[ \] #6 Checksum it/,
	);
	await details.getByRole("button", { name: "Close the new agent" }).click();
	await expect(details.getByRole("tablist", { name: "Task views" })).toHaveCount(0);

	// Deleting it asks about its sub-tasks (yes by default); Undo brings all back.
	await details.getByRole("button", { name: "Actions for Verify the migration" }).click();
	await page.getByRole("menuitem", { name: "Delete task" }).click();
	const ask = page.getByRole("alertdialog", { name: "Also delete its 5 sub-tasks?" });
	await expect(ask.getByRole("button", { name: "Delete 6 tasks" })).toBeFocused();
	await page.keyboard.press("Enter");
	await expect(page.getByText("#1 and 5 sub-tasks deleted")).toBeVisible();
	await expect(page.getByRole("button", { name: "Verify the migration", exact: true })).toHaveCount(
		0,
	);
	await expect(page.getByRole("button", { name: "Checksum it", exact: true })).toHaveCount(0);
	// Deleted from the panel, the focus stays in the window (nothing else is
	// left here, so on its first action), not on the page.
	await expect(page.getByRole("button", { name: "Create task", exact: true })).toBeFocused();
	await page.getByRole("button", { name: "Undo", exact: true }).click();
	// Undone, the focus is on the task as it comes back.
	await expect(
		page.getByRole("button", { name: "Verify the migration", exact: true }),
	).toBeFocused();

	// A card says whose sub-task it is, and its ring.
	await page.getByRole("radio", { name: "Board" }).click();
	const card = page.getByRole("article", { name: "Task 2: Confirm the backup" });
	await expect(card.getByLabel("Sub-task of #1")).toBeVisible();
	await expect(card.getByRole("img", { name: /^0 of 1 sub-tasks done/ })).toBeVisible();
	// Display can leave sub-tasks off the board; the rings still count them.
	await page.getByRole("button", { name: "Display" }).click();
	await page.getByRole("menuitemcheckbox", { name: "Show sub-tasks on the board" }).click();
	await page.keyboard.press("Escape");
	await expect(card).toHaveCount(0);
	await expect(
		page
			.getByRole("article", { name: "Task 1: Verify the migration" })
			.getByRole("img", { name: /^1 of 3 sub-tasks done/ }),
	).toBeVisible();
	expect(top.number).toBe(1);
});

test("Collapse all folds every task's sub-tasks; on the Board they stack under their card", async ({
	page,
}) => {
	const project = await openProject(page);
	const make = async (title: string, parentId?: string) =>
		(await (
			await page.request.post(`/api/v1/projects/${project}/tasks`, { data: { title, parentId } })
		).json()) as Task & { number: number };
	const top = await make("Ship the release");
	const part = await make("Write the notes", top.id);
	await make("Check the links", part.id);
	const other = await make("Tidy the docs");
	await make("Fix a typo", other.id);
	await openTasks(page);
	const shown = (title: string) => page.getByRole("button", { name: title, exact: true });
	await expect(shown("Check the links")).toBeVisible();

	// One button folds them all, and unfolds them again; one still folds on its own.
	await page.getByRole("button", { name: "Collapse all sub-tasks" }).click();
	await expect(shown("Write the notes")).toHaveCount(0);
	await expect(shown("Fix a typo")).toHaveCount(0);
	await expect(shown("Ship the release")).toBeVisible();
	await page.getByRole("button", { name: "Expand all sub-tasks" }).click();
	await expect(shown("Check the links")).toBeVisible();
	await page.getByRole("button", { name: `Hide the sub-tasks of #${other.number}` }).click();
	await expect(shown("Fix a typo")).toHaveCount(0);
	await expect(shown("Check the links")).toBeVisible();

	// On the Board, the same: a sub-task in its parent's column stacks under its card.
	await page.getByRole("radio", { name: "Board" }).click();
	const card = (title: string) => page.getByRole("article", { name: new RegExp(`${title}$`) });
	await expect(card("Fix a typo")).toHaveCount(0);
	const stack = page
		.getByRole("listitem")
		.filter({ has: card("Ship the release") })
		.first();
	await expect(stack.getByRole("article")).toHaveCount(3);
	await expect(card("Write the notes")).toHaveAttribute("data-nested", "true");
	await expect(card("Ship the release")).not.toHaveAttribute("data-nested");
	await card("Ship the release")
		.getByRole("button", { name: `Hide the sub-tasks of #${top.number}` })
		.click();
	await expect(card("Write the notes")).toHaveCount(0);
	await page.getByRole("button", { name: "Collapse all sub-tasks" }).click();
	await page.getByRole("button", { name: "Expand all sub-tasks" }).click();
	await expect(card("Check the links")).toBeVisible();
	await expect(card("Fix a typo")).toBeVisible();
});

test("a task permalink opens its task, in its section, in the right project", async ({
	page,
	context,
	baseURL,
}) => {
	const project = await openProject(page);
	const title = "Handle duplicate issues";
	expect(
		(
			await page.request.post(`/api/v1/projects/${project}/tasks`, {
				data: { title },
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
	await expect(detail.getByRole("button", { name: "Cycle: Backlog" })).toBeVisible();
	// A narrow window: the panel covers the tasks, with a way back to them.
	await expect(detail.getByRole("button", { name: "Back to the tasks" })).toBeVisible();
	await fresh.goto(`${baseURL}/p/${other}/t/1`);
	await expect(
		fresh
			.getByRole("complementary", { name: "Task #1" })
			.getByRole("textbox", { name: "Title", exact: true }),
	).toHaveValue("Different task number one");
	await fresh.goto(`${baseURL}/p/${project}/t/999999`);
	await expect(
		// A phone keeps its tile's Tasks window too, hidden.
		fresh
			.getByText("This task is unavailable in this project.", { exact: true })
			.filter({ visible: true }),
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
	// On a phone, sections after the first start folded; a link unfolds its task's.
	// One after another, so that Sprint B comes second.
	await page.request.post(`/api/v1/projects/${project}/task-cycles`, {
		data: { name: "Sprint A" },
	});
	await page.request.post(`/api/v1/projects/${project}/task-cycles`, {
		data: { name: "Sprint B" },
	});
	const cycles = (await (
		await page.request.get(`/api/v1/projects/${project}/task-cycles`)
	).json()) as { items: { id: string; name: string }[] };
	const later = cycles.items.find((cycle) => cycle.name === "Sprint B");
	await page.request.post(`/api/v1/projects/${project}/tasks`, {
		data: { title: "Planned for later", cycleId: later?.id },
	});
	await fresh.goto(`${baseURL}/p/${project}/t/2`);
	await fresh.getByRole("button", { name: "Back to the tasks" }).click();
	await expect(fresh.getByRole("button", { name: "Collapse Sprint B" })).toBeVisible();
	await expect(fresh.getByRole("button", { name: "Collapse Sprint A" })).toBeVisible();
	await expect(fresh.getByRole("button", { name: "Expand Backlog" })).toBeVisible();
	await expect(fresh.getByRole("button", { name: "Planned for later", exact: true })).toBeVisible();
});

/** Narrows the Tasks window to `width`, as a split or a sidebar would. */
async function tasksWidth(page: Page, width: number) {
	await page
		.locator("[data-task-window]")
		.first()
		.evaluate((node, value) => {
			(node as HTMLElement).style.width = `${value}px`;
			(node as HTMLElement).style.flex = "none";
		}, width);
}

test("the toolbar fits narrow windows, on the Board and in the List", async ({ page }) => {
	const project = await openProject(page);
	await page.request.post(`/api/v1/projects/${project}/task-cycles`, {
		data: { name: "A cycle with a rather long name" },
	});
	await page.request.post(`/api/v1/projects/${project}/task-modules`, {
		data: { name: "Billing", description: "" },
	});
	await page.setViewportSize({ width: 1440, height: 800 });
	await openTasks(page);
	// One after another: each width settles before the next.
	const check = async (cases: [string, number][]): Promise<void> => {
		const [first, ...rest] = cases;
		if (!first) return;
		const [view, width] = first;
		await page.getByRole("radio", { name: view }).click();
		await tasksWidth(page, width);
		// The toolbar settles as its labels drop.
		await expect
			.poll(() =>
				page.evaluate(() => {
					const frame = document.querySelector("[data-task-window]");
					const bar = frame?.querySelector("[role=toolbar]");
					const last = bar?.querySelector(":scope > :last-child");
					const controls = [...(last?.querySelectorAll("button") ?? [])];
					const edge = controls.at(-1)?.getBoundingClientRect().right ?? Infinity;
					return edge <= (frame?.getBoundingClientRect().right ?? 0);
				}),
			)
			.toBe(true);
		await check(rest);
	};
	await check(
		["Board", "List"].flatMap((view) =>
			[300, 320, 340, 420, 560, 596].map((width): [string, number] => [view, width]),
		),
	);
	// Below 340px the cycle picker is its icon: the name is its tooltip and its name.
	await page.getByRole("radio", { name: "Board" }).click();
	await tasksWidth(page, 320);
	const picker = page.getByRole("button", { name: /^Cycle: / });
	await expect(picker).toHaveAttribute("title", /^Cycle: /);
	await expect(picker).toHaveText("");
});

test("focus lands where the work goes on, and completed cycles only show", async ({ page }) => {
	const project = await openProject(page);
	const make = async (title: string, cycleId?: string) =>
		(await (
			await page.request.post(`/api/v1/projects/${project}/tasks`, { data: { title, cycleId } })
		).json()) as Task & { number: number };
	await openTasks(page);
	const backlog = section(page, "Backlog");

	// Create cycle (here from the empty project's start): on to the new section's name.
	await page.getByRole("button", { name: "Create cycle" }).click();
	await page.getByRole("dialog").getByLabel("Cycle name").fill("Sprint 7");
	await page.getByRole("dialog").getByRole("button", { name: "Create cycle" }).click();
	await expect(page.getByRole("button", { name: "Sprint 7", exact: true })).toBeFocused();

	// Rename from ⋯: into the field.
	await page.getByRole("button", { name: "Actions for Sprint 7" }).click();
	await page.getByRole("menuitem", { name: "Rename" }).click();
	await expect(page.getByRole("textbox", { name: "Cycle name" })).toBeFocused();
	await page.keyboard.press("Escape");

	// Move to cycle: with the row, in its new section.
	await make("Plan the launch");
	const sprint = section(page, "Sprint 7");
	await page.getByRole("button", { name: "Actions for Plan the launch" }).click();
	await page.getByRole("menuitem", { name: "Move to cycle" }).click();
	await page.getByRole("menuitem", { name: "Sprint 7" }).click();
	await expect(sprint.getByRole("button", { name: "Plan the launch", exact: true })).toBeFocused();

	// Complete cycle: on to the next section's header.
	await setStatus(page, "Plan the launch", "Done");
	await sprint.getByRole("button", { name: "Complete cycle" }).click();
	await page.getByRole("dialog").getByRole("button", { name: "Complete cycle" }).click();
	await expect(page.getByRole("button", { name: "Collapse Backlog" })).toBeFocused();
	await expect(page.getByText("Sprint 7 completed", { exact: true })).toBeVisible();

	// A completed cycle's rows show, and open, but change nothing.
	await page.getByRole("button", { name: "More actions" }).click();
	await page.getByRole("menuitemcheckbox", { name: "Show completed cycles" }).click();
	await page.keyboard.press("Escape");
	const row = rowOf(page, "Plan the launch");
	await expect(row.getByRole("img", { name: "Status: Done" })).toBeVisible();
	await expect(row.getByRole("button", { name: /^Status:/ })).toHaveCount(0);
	await row.getByRole("button", { name: "Actions for Plan the launch" }).click();
	await expect(page.getByRole("menuitem")).toHaveText(["Open", "Open in a window"]);
	await page.getByRole("menuitem", { name: "Open", exact: true }).click();
	const panel = page.getByRole("complementary", { name: /^Task #/ });
	await expect(panel.getByRole("button", { name: /^Status:/ })).toHaveCount(0);
	await expect(panel.getByRole("button", { name: "Cycle: Sprint 7" })).toBeVisible();
	// It reads as text, with nothing to add, and says why, with the way back.
	await expect(panel.getByText("In completed cycle Sprint 7")).toBeVisible();
	await expect(panel.getByRole("textbox")).toHaveCount(0);
	await expect(panel.getByRole("button", { name: /^Add / })).toHaveCount(0);
	await panel.getByRole("button", { name: "Reopen", exact: true }).click();
	await expect(panel.getByRole("textbox", { name: "Title" })).toBeVisible();
	await closePanel(page);

	// New module: back on Module ▾; so is Done in Manage modules.
	const modules = page.getByRole("button", { name: /^Module/ }).first();
	await modules.click();
	await page.getByRole("button", { name: "New module" }).click();
	await page.getByRole("dialog").getByLabel("Name", { exact: true }).fill("Billing");
	await page.getByRole("dialog").getByRole("button", { name: "Save", exact: true }).click();
	await expect(modules).toBeFocused();
	await modules.click();
	await page.getByRole("button", { name: "Manage modules…" }).click();
	const manage = page.getByRole("dialog", { name: "Manage modules" });
	await manage.getByRole("button", { name: "Edit Billing" }).click();
	await page
		.getByRole("dialog", { name: "Edit module" })
		.getByRole("button", { name: "Save" })
		.click();
	await expect(manage.getByRole("button", { name: "Edit Billing" })).toBeFocused();
	await manage.getByRole("button", { name: "Done" }).click();
	await expect(modules).toBeFocused();

	// Made under a module filter, a task takes the module and stays in view.
	await modules.click();
	await page
		.getByRole("listbox", { name: "Module" })
		.getByRole("option", { name: /Billing/ })
		.click();
	await page.keyboard.press("Escape");
	await backlog.getByRole("button", { name: "Create task", exact: true }).click();
	const field = backlog.getByRole("textbox", { name: "New task in Backlog" });
	await field.fill("Send the invoices");
	await field.press("Shift+Enter");
	await expect(
		rowOf(page, "Send the invoices").getByRole("button", { name: "Module: Billing" }),
	).toBeVisible();
	// Hidden by another filter, it says so, with a way to see it.
	await pickFilter(page, "Done");
	await backlog.getByRole("button", { name: "Create task", exact: true }).click();
	await field.fill("Chase the late payers");
	await field.press("Shift+Enter");
	const toastMessage = page.getByText(/^Created #\d+ · hidden by filters$/);
	await expect(toastMessage).toBeVisible();
	await page.getByRole("button", { name: "Show", exact: true }).click();
	await expect(rowOf(page, "Chase the late payers")).toBeVisible();
});

test("on a phone, New task goes to the Backlog unless one section is unfolded by hand", async ({
	page,
}) => {
	await page.setViewportSize({ width: 390, height: 844 });
	const project = await openProject(page);
	await page.request.post(`/api/v1/projects/${project}/task-cycles`, { data: { name: "Now" } });
	await page.getByRole("tab", { name: "Tasks" }).click();
	// The first section shows unfolded, but nobody chose it.
	await expect(page.getByRole("button", { name: "Collapse Now" })).toBeVisible();
	await page.getByRole("button", { name: "New task", exact: true }).click();
	await expect(page.getByRole("textbox", { name: "New task in Backlog" })).toBeFocused();
	await page.keyboard.press("Escape");
	// The Backlog was unfolded for it; folded by hand, only Now stays open.
	await page.getByRole("button", { name: "Collapse Backlog" }).click();
	await page.getByRole("button", { name: "New task", exact: true }).click();
	await expect(page.getByRole("textbox", { name: "New task in Now" })).toBeFocused();
	await page.keyboard.press("Escape");
	// Complete cycle is in ⋯ on a phone, and the name folds.
	await expect(page.getByRole("button", { name: "Complete cycle" })).toHaveCount(0);
	await page.getByRole("button", { name: "Actions for Now" }).click();
	await expect(page.getByRole("menuitem", { name: "Complete cycle" })).toBeVisible();
	await page.keyboard.press("Escape");
	await page.getByRole("button", { name: "Now", exact: true }).click();
	await expect(page.getByRole("button", { name: "Expand Now" })).toBeVisible();
});

test("keys, undo, and the view keeps its place as tasks change", async ({ page }) => {
	await page.setViewportSize({ width: 1440, height: 700 });
	const project = await openProject(page);
	const path = `/api/v1/projects/${project}/tasks`;
	await page.request.post(`/api/v1/projects/${project}/task-cycles`, { data: { name: "Now" } });
	// One after another, so the numbers come in order.
	await [...Array(30).keys()].reduce(
		(previous, index) =>
			previous.then(async () => {
				await page.request.post(path, { data: { title: `Task ${index + 1}` } });
			}),
		Promise.resolve(),
	);
	await openTasks(page);
	const backlog = section(page, "Backlog");
	const title = (n: number) => backlog.getByRole("button", { name: `Task ${n}`, exact: true });

	// One tab stop for the tasks; the arrows and j/k move between them.
	await title(1).focus();
	expect(await page.locator("[data-task-window] [data-task-open][tabindex='0']").count()).toBe(1);
	await page.keyboard.press("j");
	await expect(title(2)).toBeFocused();
	await page.keyboard.press("ArrowDown");
	await expect(title(3)).toBeFocused();
	await page.keyboard.press("k");
	await expect(title(2)).toBeFocused();
	// c adds to the section with the focus.
	await page.keyboard.press("c");
	await expect(backlog.getByRole("textbox", { name: "New task in Backlog" })).toBeFocused();
	await page.keyboard.press("Escape");
	await page.keyboard.press("/");
	await expect(page.getByRole("searchbox", { name: "Filter tasks" })).toBeFocused();
	// Enter opens; in the panel, letters open its chips; Esc closes.
	await title(2).focus();
	await page.keyboard.press("Enter");
	const panel = page.getByRole("complementary", { name: "Task #2" });
	await panel.focus();
	await page.keyboard.press("s");
	await expect(page.getByRole("listbox", { name: "Status" })).toBeVisible();
	// A key straight after Esc counts, while the picker is still fading out.
	await page.keyboard.press("Escape");
	await page.keyboard.press("y");
	await expect(page.getByRole("listbox", { name: "Cycle" })).toBeVisible();
	await page.keyboard.press("Escape");
	await expect(page.getByRole("listbox", { name: "Cycle" })).toHaveCount(0);
	await page.keyboard.press("Escape");
	await expect(panel).toHaveCount(0);
	// The list of keys is in ⋯.
	await page.getByRole("button", { name: "More actions" }).click();
	await page.getByRole("menuitem", { name: "Keyboard shortcuts" }).click();
	const keys = page.getByRole("dialog", { name: "Keyboard shortcuts" });
	await expect(keys.getByText("Change cycle")).toBeVisible();
	await page.keyboard.press("Escape");
	// Closed, the focus is back on ⋯.
	await expect(page.getByRole("button", { name: "More actions" })).toBeFocused();

	// Scrolled down, a status change keeps the view where it is, and says so.
	const box = page.locator("[data-task-window] .overflow-auto").first();
	await box.evaluate((node) => (node.scrollTop = 500));
	const topRow = () =>
		box.evaluate((node) => {
			const top = node.getBoundingClientRect().top;
			const row = [...node.querySelectorAll<HTMLElement>("li[data-task-id]")].find(
				(item) => item.getBoundingClientRect().bottom > top + 1,
			);
			return {
				id: row?.dataset.taskId,
				at: Math.round((row?.getBoundingClientRect().top ?? 0) - top),
			};
		});
	const before = await topRow();
	await setStatus(page, "Task 20", "Done");
	// The toast says so, once: the live region stays quiet while a toast speaks.
	const live = page.locator("[data-task-window] [role=status][aria-live=polite]");
	await expect(page.getByText("#20 moved to Done")).toBeVisible();
	await expect(live).toHaveText("");
	expect(await topRow()).toEqual(before);
	// Its toast undoes it, and the focus stays where it was; with no toast for
	// the undo, the live region says it.
	await page.getByRole("button", { name: "Undo", exact: true }).click();
	await expect(rowOf(page, "Task 20").getByRole("button", { name: "Status: To Do" })).toBeVisible();
	await expect(live).toHaveText("#20 moved to To Do");
	await expect(page.locator("body")).not.toBeFocused();

	// A cycle move, undone.
	await page.getByRole("button", { name: "Actions for Task 25" }).click();
	await page.getByRole("menuitem", { name: "Move to cycle" }).click();
	await page.getByRole("menuitem", { name: "Now" }).click();
	await expect(page.getByText("#25 moved to Now")).toBeVisible();
	await expect(
		section(page, "Now").getByRole("button", { name: "Task 25", exact: true }),
	).toBeVisible();
	await page.getByRole("button", { name: "Undo", exact: true }).click();
	await expect(title(25)).toBeVisible();

	// A delete, undone: the task is back.
	await page.getByRole("button", { name: "Actions for Task 26" }).click();
	await page.getByRole("menuitem", { name: "Delete" }).click();
	await expect(page.getByText("#26 deleted")).toBeVisible();
	await expect(title(26)).toHaveCount(0);
	// The focus goes on to a row next to it, not the page.
	await expect(page.locator("[data-task-window] [data-task-open]:focus")).toHaveCount(1);
	await page.getByRole("button", { name: "Undo", exact: true }).click();
	await expect(title(26)).toBeVisible();
	await expect(live).toHaveText("#26 restored");
});

test("completing a cycle says where its tasks went, and Undo brings it all back", async ({
	page,
}) => {
	const project = await openProject(page);
	const now = (await (
		await page.request.post(`/api/v1/projects/${project}/task-cycles`, { data: { name: "Now" } })
	).json()) as { id: string };
	await Promise.all(
		["Write the notes", "Tag the release"].map((title) =>
			page.request.post(`/api/v1/projects/${project}/tasks`, { data: { title, cycleId: now.id } }),
		),
	);
	await openTasks(page);
	const sprint = section(page, "Now");
	await sprint.getByRole("button", { name: "Complete cycle" }).click();
	const dialog = page.getByRole("dialog");
	await dialog.getByRole("button", { name: "Complete cycle" }).click();
	await expect(page.getByText("Now completed · 2 moved to Backlog")).toBeVisible();
	await expect(sprint).toHaveCount(0);
	await page.getByRole("button", { name: "Undo", exact: true }).click();
	await expect(sprint.getByRole("button", { name: "Write the notes", exact: true })).toBeVisible();
	await expect(sprint.getByRole("button", { name: "Tag the release", exact: true })).toBeVisible();
});

test("selected tasks change together, with one Undo", async ({ page }) => {
	const project = await openProject(page);
	// One after another: new tasks go at the end, in this order.
	await page.request.post(`/api/v1/projects/${project}/tasks`, {
		data: { title: "Draft the notes" },
	});
	await page.request.post(`/api/v1/projects/${project}/tasks`, {
		data: { title: "Check the links" },
	});
	await page.request.post(`/api/v1/projects/${project}/tasks`, {
		data: { title: "Ship the docs" },
	});
	await openTasks(page);
	const bar = page.getByRole("toolbar", { name: "Selected tasks" });
	await expect(bar).toHaveCount(0);

	// A checkbox picks the first; Shift-click on another picks the range.
	await rowOf(page, "Draft the notes").hover();
	await rowOf(page, "Draft the notes").getByRole("checkbox").click();
	await expect(bar).toContainText("1 selected");
	await rowOf(page, "Check the links")
		.getByRole("checkbox")
		.click({ modifiers: ["Shift"] });
	await expect(bar).toContainText("2 selected");
	// Selecting leaves the panel closed.
	await expect(page.getByRole("complementary", { name: /^Task #/ })).toHaveCount(0);

	await bar.getByRole("button", { name: "Status" }).click();
	await page.getByRole("menuitem", { name: "In Review" }).click();
	await expect(page.getByText("2 tasks moved to In Review")).toBeVisible();
	await Promise.all(
		["Draft the notes", "Check the links"].map((title) =>
			expect(rowOf(page, title).getByRole("button", { name: /^Status: In Review/ })).toBeVisible(),
		),
	);
	await expect(
		rowOf(page, "Ship the docs").getByRole("button", { name: /^Status: To Do/ }),
	).toBeVisible();

	// One Undo puts both back.
	await page.getByRole("button", { name: "Undo", exact: true }).click();
	await Promise.all(
		["Draft the notes", "Check the links"].map((title) =>
			expect(rowOf(page, title).getByRole("button", { name: /^Status: To Do/ })).toBeVisible(),
		),
	);

	// Esc lets go; Ctrl-click on a title selects instead of opening, then Delete.
	await page.keyboard.press("Escape");
	await expect(bar).toHaveCount(0);
	await page
		.getByRole("button", { name: "Ship the docs", exact: true })
		.click({ modifiers: ["ControlOrMeta"] });
	await expect(bar).toContainText("1 selected");
	await bar.getByRole("button", { name: "Delete" }).click();
	await page.getByRole("alertdialog").getByRole("button", { name: "Delete" }).click();
	await expect(page.getByText("1 task deleted")).toBeVisible();
	await expect(page.getByRole("button", { name: "Ship the docs", exact: true })).toHaveCount(0);
	await expect(bar).toHaveCount(0);
});

/** An agent ready on the machine, as the server lists it. */
function readyAgent(id: string, label: string) {
	return { agent: id, label, state: "ready", version: "1.0.0", checkedAt: "2026-01-01T00:00:00Z" };
}

/** A chat session as the server lists it, in the state asked for. */
function fakeSession(
	project: string,
	id: string,
	title: string,
	state: "needsYou" | "working" | "idle",
	updatedAt: string,
) {
	const chat = {
		id: `${id}-chat`,
		sessionId: id,
		projectId: project,
		machineId: "machine",
		agent: "claude-code",
		title,
		state: "live",
		status: state === "working" ? "working" : "idle",
		openRequests: state === "needsYou" ? [{ id: "ask", kind: "permission" }] : [],
		resumable: true,
		unrestricted: false,
		createdAt: "2026-01-01T00:00:00Z",
		updatedAt,
	};
	return {
		id,
		projectId: project,
		kind: "chat",
		title,
		state,
		chats: [chat],
		terminals: [],
		waiting: state === "needsYou" ? 1 : 0,
		createdAt: "2026-01-01T00:00:00Z",
		updatedAt,
	};
}

test("agents: a task's and its sub-tasks' sessions, rolled up to the cycle and Needs you", async ({
	page,
}) => {
	const project = await openProject(page);
	const sprint = (await (
		await page.request.post(`/api/v1/projects/${project}/task-cycles`, {
			data: { name: "Sprint A" },
		})
	).json()) as { id: string };
	const make = async (title: string, extra: Record<string, unknown> = {}) =>
		(await (
			await page.request.post(`/api/v1/projects/${project}/tasks`, { data: { title, ...extra } })
		).json()) as { id: string; number: number };
	const top = await make("Ship the agents", { cycleId: sprint.id });
	const sub = await make("Wire the roll-up", { parentId: top.id });
	const deep = await make("Check the chip", { parentId: sub.id });
	const other = await make("Tidy the docs");
	// Sessions in each state, stubbed: an agent's state is the server's to say.
	const later = new Date(Date.now() + 60_000).toISOString();
	const sessions = [
		fakeSession(project, "s-own", "Plan the release", "idle", "2026-01-01T00:00:00Z"),
		fakeSession(project, "s-sub", "Build the roll-up", "working", "2026-01-01T00:00:00Z"),
		fakeSession(project, "s-deep", "Ask about the chip", "needsYou", "2026-01-01T00:00:00Z"),
		fakeSession(project, "s-done", "Rewrite the docs", "idle", later),
	];
	const links = [
		{ taskId: top.id, sessionId: "s-own" },
		{ taskId: sub.id, sessionId: "s-sub" },
		{ taskId: deep.id, sessionId: "s-deep" },
		{ taskId: other.id, sessionId: "s-done" },
	];
	await page.route(
		(url) => url.pathname === `/api/v1/projects/${project}/sessions`,
		(route) =>
			route.request().method() === "GET"
				? route.fulfill({ json: { items: sessions } })
				: route.fallback(),
	);
	await page.route(
		(url) => url.pathname === `/api/v1/projects/${project}/task-sessions`,
		(route) => route.fulfill({ json: links }),
	);
	// Two agents ready: Pi gets no task tools.
	await page.route("**/api/v1/machines/*/agents", (route) =>
		route.fulfill({
			json: { items: [readyAgent("pi", "Pi"), readyAgent("claude-code", "Claude Code")] },
		}),
	);
	await page.route("**/api/v1/machines/*/agents/*/models**", (route) =>
		route.fulfill({ json: { items: [] } }),
	);
	await openTasks(page);

	// The most urgent state rolls up: the sub-task's, its parent's, the cycle's.
	const header = section(page, "Sprint A");
	await expect(header.getByRole("img", { name: "1 agent needs you" })).toBeVisible();
	await expect(
		section(page, "Backlog").getByRole("img", { name: "1 agent finished, not seen" }),
	).toBeVisible();
	await expect(rowOf(page, "Ship the agents").locator('[data-agent-state="needsYou"]')).toHaveText(
		/needs you/,
	);
	await expect(
		rowOf(page, "Wire the roll-up").locator('[data-agent-state="needsYou"]'),
	).toBeVisible();

	// Needs you, in the toolbar, shows only the tasks that need you.
	const needsYou = page.getByRole("button", {
		name: "Show the tasks whose agent needs you (1 agent)",
	});
	await needsYou.click();
	await expect(needsYou).toHaveAttribute("aria-pressed", "true");
	await expect(page.getByRole("button", { name: "Tidy the docs", exact: true })).toHaveCount(0);
	for (const title of ["Ship the agents", "Wire the roll-up", "Check the chip"])
		// eslint-disable-next-line no-await-in-loop
		await expect(page.getByRole("button", { name: title, exact: true })).toBeVisible();
	await expect(page.getByRole("group", { name: "Filters", exact: true })).toContainText(
		"Needs you",
	);
	await needsYou.click();
	await expect(page.getByRole("button", { name: "Tidy the docs", exact: true })).toBeVisible();

	// The task's Agents: each once, the sub-tasks it works on under it.
	await page.getByRole("button", { name: "Ship the agents", exact: true }).click();
	const details = page.getByRole("complementary", { name: `Task #${top.number}` });
	const agents = details.getByRole("list", { name: `Agents on #${top.number} and its sub-tasks` });
	await expect(agents.locator(":scope > li")).toHaveCount(3);
	await expect(agents.locator(":scope > li").filter({ hasText: "Plan the release" })).toHaveCount(
		1,
	);
	// Under each, the sub-tasks it works on, with their status; a click opens one.
	const building = agents.getByRole("list", { name: "Sub-tasks Build the roll-up works on" });
	await expect(building).toContainText(`#${sub.number}`);
	await expect(building).toContainText("Wire the roll-up");
	await expect(
		agents.getByRole("list", { name: "Sub-tasks Ask about the chip works on" }),
	).toContainText(`#${deep.number}`);
	await expect(
		agents.getByRole("button", { name: "Open Plan the release in a window" }),
	).toBeVisible();

	// Start agent opens a tab for a new agent, keeping the panel's width (the tasks stay in
	// view), and says which agents can't edit tasks.
	await details.getByRole("button", { name: "Start agent", exact: true }).click();
	const views = details.getByRole("tablist", { name: "Task views" });
	await expect(views.getByRole("tab", { name: "New agent" })).toHaveAttribute(
		"aria-selected",
		"true",
	);
	// The task goes as a chip, to work on; the message is the person's to write.
	await expect(details.getByRole("textbox", { name: "Message", exact: true })).toHaveValue("");
	await expect(details.getByRole("list", { name: "Context for the agent" })).toContainText(
		`#${top.number} Ship the agentsWork`,
	);
	await expect(details.getByText("This agent can't edit tasks yet")).toBeVisible();
	await expect(details.getByRole("button", { name: "Widen the panel" })).toBeVisible();
	// Closed unstarted: back to the Overview.
	await views.getByRole("button", { name: "Close the new agent" }).click();
	await expect(views.getByRole("tab", { name: "New agent" })).toHaveCount(0);
	await expect(details.getByRole("button", { name: "Widen the panel" })).toBeVisible();
	await closePanel(page);

	// Finished, not seen, until its task's Agents are opened.
	await page.getByRole("button", { name: "Tidy the docs", exact: true }).click();
	const docs = page.getByRole("complementary", { name: `Task #${other.number}` });
	await expect(docs.locator('li[data-agent-state="finished"]')).toContainText("finished");
	await closePanel(page);
	await expect(
		section(page, "Backlog").getByRole("img", { name: "1 agent finished, not seen" }),
	).toHaveCount(0);
	await expect(rowOf(page, "Tidy the docs").locator('[data-agent-state="idle"]')).toBeVisible();
	await page.reload();
	await expect(page.getByRole("button", { name: "Tidy the docs", exact: true })).toBeVisible();
	await expect(rowOf(page, "Tidy the docs").locator('[data-agent-state="idle"]')).toBeVisible();
});

test("refining in the chat dock, working in tabs: its own keys, Start work, a sheet when narrow", async ({
	page,
}) => {
	const project = await openProject(page);
	const make = async (title: string, extra: Record<string, unknown> = {}) =>
		(await (
			await page.request.post(`/api/v1/projects/${project}/tasks`, { data: { title, ...extra } })
		).json()) as { id: string; number: number; title: string };
	const top = await make("Refine the dock");
	const sub = await make("Keep its keys", { parentId: top.id });
	await page.route(
		(url) => url.pathname === `/api/v1/projects/${project}/sessions`,
		(route) =>
			route.request().method() === "GET"
				? route.fulfill({
						json: {
							items: [
								fakeSession(
									project,
									"s-dock",
									"Ask about keys",
									"needsYou",
									"2026-01-01T00:00:00Z",
								),
								fakeSession(project, "s-work", "Wire the keys", "idle", "2026-01-01T00:00:00Z"),
							],
						},
					})
				: route.fallback(),
	);
	await page.route(
		(url) => url.pathname === `/api/v1/projects/${project}/task-sessions`,
		(route) =>
			route.fulfill({
				json: [
					{ taskId: top.id, sessionId: "s-dock", purpose: "refine" },
					{ taskId: sub.id, sessionId: "s-work", purpose: "work" },
				],
			}),
	);
	await openTasks(page);
	await page.getByRole("button", { name: "Refine the dock", exact: true }).click();
	const details = page.getByRole("complementary", { name: `Task #${top.number}` });
	const dock = details.getByRole("region", { name: "Chat" });
	// Closed until asked for, from the panel's header; it says an agent needs you.
	await expect(dock).toHaveCount(0);
	const ask = details.getByRole("button", { name: /^Ask an agent/ });
	await expect(ask).toHaveAccessibleName("Ask an agent (an agent needs you)");
	await ask.click();
	await expect(dock).toBeVisible();
	await expect(ask).toHaveAttribute("aria-pressed", "true");
	await expect(dock.getByRole("button", { name: "Choose the session" })).toContainText(
		"Ask about keys",
	);
	// Refining is not work: the Agents list only the sub-task's agent.
	const agents = details.getByRole("list", { name: `Agents on #${top.number} and its sub-tasks` });
	await expect(agents.locator(":scope > li")).toHaveCount(1);
	await expect(agents).toContainText("Wire the keys");

	// Keys in the dock stay there: no Status picker, and Esc leaves the panel open.
	const fold = dock.getByRole("button", { name: "Close the chat" });
	await fold.focus();
	await page.keyboard.press("s");
	await expect(page.getByRole("listbox", { name: "Status" })).toHaveCount(0);
	await page.keyboard.press("Escape");
	await expect(details).toBeVisible();

	// Closed, nothing of it stays; Ask an agent opens it again.
	await fold.click();
	await expect(dock).toHaveCount(0);
	await ask.click();
	await expect(dock).toBeVisible();

	// A new agent: the composer asks to refine the task.
	await dock.getByRole("button", { name: "Choose the session" }).click();
	await page.getByRole("menuitem", { name: "New chat about this task" }).click();
	await expect(dock.getByPlaceholder(/Ask an agent to refine this task/)).toBeVisible();

	// Back on its session, the focus goes into the dock.
	await dock.getByRole("button", { name: "Choose the session" }).click();
	await page.getByRole("menuitem", { name: /Ask about keys/ }).click();
	await expect
		.poll(() => page.evaluate(() => Boolean(document.activeElement?.closest("[data-chat-dock]"))))
		.toBe(true);

	// Refined, Start work opens a tab for a new agent, the task's brief ready; no dock beside it.
	await dock.getByRole("button", { name: "Start work" }).click();
	const views = details.getByRole("tablist", { name: "Task views" });
	await expect(views.getByRole("tab", { name: "New agent" })).toHaveAttribute(
		"aria-selected",
		"true",
	);
	await expect(details.getByRole("textbox", { name: "Message", exact: true })).toHaveValue("");
	await expect(details.getByRole("list", { name: "Context for the agent" })).toContainText(
		`#${top.number}`,
	);
	await expect(dock).toHaveCount(0);
	// The task's own actions, Ask an agent and ⋯, are on its Overview only.
	await expect(ask).toHaveCount(0);
	await expect(details.getByRole("button", { name: `Actions for ${top.title}` })).toHaveCount(0);
	// Back on the Overview, the chat is beside it again, as it was left.
	await views.getByRole("tab", { name: "Overview" }).click();
	await expect(dock).toBeVisible();
	await expect(ask).toHaveAttribute("aria-pressed", "true");

	// Agents' Open shows the sub-task's agent in a tab of its own.
	await agents.getByRole("button", { name: "Wire the keys", exact: true }).click();
	await expect(views.getByRole("tab", { name: /Wire the keys/ })).toHaveAttribute(
		"aria-selected",
		"true",
	);
	await expect(dock).toHaveCount(0);
	// The task's header is the tabs' row, on every tab: the most room for the chat, and
	// the tabs stay put.
	await expect(views.getByRole("heading", { name: `#${top.number}` })).toBeVisible();
	await expect(views.getByRole("button", { name: "Close the task" })).toBeVisible();
	await views.getByRole("tab", { name: "Overview" }).click();
	await expect(views.getByRole("heading", { name: `#${top.number}` })).toBeVisible();
	await expect(details.getByRole("heading", { name: `#${top.number}` })).toHaveCount(1);
	await expect(details.getByRole("heading", { name: "Agents", exact: true })).toBeVisible();
	await closePanel(page);

	// Narrow, the dock is a sheet, pulled up from the header's Ask an agent.
	await page.setViewportSize({ width: 420, height: 800 });
	await page.getByRole("button", { name: "Refine the dock", exact: true }).click();
	const sheet = page.getByRole("region", { name: "Chat" });
	await expect(sheet).toHaveCount(0);
	await page.getByRole("button", { name: /^Ask an agent/ }).click();
	await expect(sheet.getByRole("button", { name: "Close the chat" })).toBeVisible();
});
