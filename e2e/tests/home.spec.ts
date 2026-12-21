import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { expect, test } from "./paired";

// `ahab up --foreground` runs the daemon by default, so this computer is a
// machine, connected to its own server.
test("first run opens a folder, and the workbench shows its files", async ({ page }) => {
	const folder = mkdtempSync(join(tmpdir(), "ahab-e2e-"));
	const app = join(folder, "demo");
	mkdirSync(join(app, "src"), { recursive: true });
	writeFileSync(join(app, "src", "main.rs"), "fn main() {}\n");

	await page.goto("/");
	await expect(page.getByRole("heading", { name: "Open a folder to start" })).toBeVisible();

	// Through the API, since the picker starts in the home folder.
	const opened = await page.request.post("/api/v1/projects/open", { data: { path: app } });
	expect(opened.ok()).toBeTruthy();
	const { project } = (await opened.json()) as { project: { id: string; name: string } };
	expect(project.name).toBe("demo");
	await page.goto("/");

	await expect(page).toHaveURL(new RegExp(`/p/${project.id}`));
	// Files is in the right sidebar, open by default.
	await page.getByRole("treeitem", { name: "src" }).click();
	await page.getByRole("treeitem", { name: "main.rs" }).click();
	await expect(page.getByText("fn main() {}")).toBeVisible();
});

/** A small PDF of `pages`, each a line of text, its cross-reference table counted out. */
function pdf(pages: string[]): Buffer {
	const objects: string[] = [];
	const kids = pages.map((_, index) => `${4 + index * 2} 0 R`).join(" ");
	objects.push("<< /Type /Catalog /Pages 2 0 R >>");
	objects.push(`<< /Type /Pages /Kids [${kids}] /Count ${pages.length} >>`);
	objects.push("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>");
	for (const [index, text] of pages.entries()) {
		const content = `BT /F1 24 Tf 72 700 Td (${text}) Tj ET`;
		objects.push(
			`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${5 + index * 2} 0 R >>`,
		);
		objects.push(`<< /Length ${content.length} >>\nstream\n${content}\nendstream`);
	}
	let body = "%PDF-1.4\n";
	const offsets: number[] = [];
	for (const [index, object] of objects.entries()) {
		offsets.push(body.length);
		body += `${index + 1} 0 obj\n${object}\nendobj\n`;
	}
	const xref = body.length;
	body += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
	for (const offset of offsets) body += `${String(offset).padStart(10, "0")} 00000 n \n`;
	body += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
	return Buffer.from(body, "latin1");
}

test("a PDF opens in its viewer: its pages, their text, zoomed", async ({ page }) => {
	const folder = mkdtempSync(join(tmpdir(), "ahab-e2e-pdf-"));
	writeFileSync(join(folder, "guide.pdf"), pdf(["Hello from Ahab", "The second page"]));
	const opened = await page.request.post("/api/v1/projects/open", { data: { path: folder } });
	const { project } = (await opened.json()) as { project: { id: string } };
	await page.goto(`/p/${project.id}`);
	await page.getByRole("treeitem", { name: "guide.pdf" }).click();
	await expect(page.getByText("Page 1 of 2")).toBeVisible();
	// Its text is the page's own, selectable.
	await expect(page.getByText("Hello from Ahab")).toBeVisible();
	await expect(page.getByRole("region", { name: "Page 2" })).toBeAttached();
	await page.getByRole("button", { name: "Zoom in" }).click();
	await expect(page.getByText("110%")).toBeVisible();
	await page.screenshot({ path: "test-results/pdf-view.png" });
	await page.getByRole("button", { name: "Fit the width" }).click();
	await expect(page.getByText("100%")).toBeVisible();
	// Changed on disk, it is read again when asked.
	writeFileSync(join(folder, "guide.pdf"), pdf(["Hello again", "The second page", "A third page"]));
	await page.getByRole("button", { name: "Read the PDF again" }).click();
	await expect(page.getByText("Page 1 of 3")).toBeVisible();
	await expect(page.getByText("Hello again")).toBeVisible();
});

test("Settings lists this computer as an online machine", async ({ page }) => {
	await page.goto("/settings/machines");
	await expect(page.getByRole("heading", { name: /^Machines/ })).toBeVisible();
	// This computer's row, whatever its name.
	const row = page.getByRole("row").filter({ hasText: "This server" });
	await expect(row.getByText("Online", { exact: true })).toBeVisible();
	await expect(page.getByText("1 of 1 online")).toBeVisible();
});
