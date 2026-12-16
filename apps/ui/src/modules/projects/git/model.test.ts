import { describe, expect, it } from "vitest";

import {
	checkoutOf,
	isMarkdownPath,
	markdownBlocks,
	markdownBlockDiff,
	markdownChanges,
	selectedLines,
	comparisonKey,
	repositoryCards,
	shownCards,
	cardOrder,
	refGroups,
	sortRefRows,
	repositoryTree,
	repositoryFolders,
	groupCheckouts,
	allBut,
	applyLines,
	badges,
	hunks,
	hunkText,
	entries,
	fold,
	graph,
	sideBySide,
	stagedOf,
	statusLetter,
	tree,
} from "@/modules/projects/git/model";

describe("sideBySide", () => {
	it("faces removed lines with added ones and marks the changed words", () => {
		const rows = sideBySide("a\nold line\nc\n", "a\nnew line\nc\nd\n");
		expect(rows.map((row) => row.kind)).toEqual(["same", "change", "same", "add"]);
		const change = rows[1];
		if (change?.kind !== "change") throw new Error("expected a change");
		expect(change.left).toMatchObject({ line: 2, text: "old line" });
		expect(change.right).toMatchObject({ line: 2, text: "new line" });
		expect(change.left.pieces?.filter((p) => p.changed).map((p) => p.text)).toEqual(["old"]);
		expect(change.right.pieces?.filter((p) => p.changed).map((p) => p.text)).toEqual(["new"]);
		expect(rows[3]).toMatchObject({ kind: "add", right: { line: 4, text: "d" } });
	});

	it("shows new and deleted files on one side", () => {
		expect(sideBySide("", "x\ny\n").map((row) => row.kind)).toEqual(["add", "add"]);
		expect(sideBySide("x\n", "").map((row) => row.kind)).toEqual(["remove"]);
	});
});

function text(n: number): string {
	return Array.from({ length: n }, (_, i) => `line ${i + 1}`).join("\n");
}

describe("fold", () => {
	it("folds long unchanged runs, keeping lines around changes", () => {
		const before = `${text(20)}\n`;
		const after = `${text(20).replace("line 10", "line ten")}\n`;
		const rows = fold(sideBySide(before, after));
		expect(rows.map((row) => row.kind)).toEqual([
			"fold",
			"same",
			"same",
			"same",
			"change",
			"same",
			"same",
			"same",
			"fold",
		]);
		const first = rows[0];
		if (first?.kind !== "fold") throw new Error("expected a fold");
		expect(first.hidden).toBe(6);
		expect(fold(sideBySide(before, after), new Set([first.at]))).toHaveLength(14);
	});
});

describe("statusLetter", () => {
	it("names statuses as VS Code does", () => {
		expect(["modified", "added", "deleted", "untracked", "conflicted"].map(statusLetter)).toEqual([
			"M",
			"A",
			"D",
			"U",
			"!",
		]);
	});
});

function changed(path: string, status = "modified") {
	return { path, status };
}

describe("the one list of changes", () => {
	it("puts each file once, checked when staged and mixed when partly", () => {
		const list = entries({
			staged: [changed("b.ts"), changed("c.ts", "added")],
			changes: [changed("b.ts"), changed("a.ts")],
			untracked: [changed("d.ts", "untracked")],
		});
		expect(list.map((entry) => [entry.path, entry.staged, entry.group])).toEqual([
			["a.ts", "none", "changes"],
			["b.ts", "some", "changes"],
			["c.ts", "all", "staged"],
			["d.ts", "none", "untracked"],
		]);
		expect(stagedOf(list)).toBe("some");
		expect(stagedOf(list.filter((entry) => entry.path === "c.ts"))).toBe("all");
	});

	it("makes a tree with lone folders joined", () => {
		const nodes = tree([
			{ path: "src/app/shell/a.ts" },
			{ path: "src/app/shell/b.ts" },
			{ path: "README.md" },
			{ path: "src/main.ts" },
		]);
		expect(nodes.map((node) => (node.kind === "folder" ? node.name : node.entry.path))).toEqual([
			"src",
			"README.md",
		]);
		const src = nodes[0];
		if (src?.kind !== "folder") throw new Error("a folder");
		expect(src.files).toHaveLength(3);
		expect(
			src.children.map((node) => (node.kind === "folder" ? node.path : node.entry.path)),
		).toEqual(["src/app/shell", "src/main.ts"]);
	});
});

describe("the commit graph", () => {
	it("keeps a straight line on one lane", () => {
		const { rows, width } = graph([
			{ hash: "c", parents: ["b"] },
			{ hash: "b", parents: ["a"] },
			{ hash: "a", parents: [] },
		]);
		expect(width).toBe(1);
		expect(rows.map((row) => [row.lane, row.out, row.child])).toEqual([
			[0, [0], false],
			[0, [0], true],
			[0, [], true],
		]);
	});

	it("branches out at a merge and joins again at the fork", () => {
		// m merges f into b; f and b both come from a.
		const { rows, width } = graph([
			{ hash: "m", parents: ["b", "f"] },
			{ hash: "f", parents: ["a"] },
			{ hash: "b", parents: ["a"] },
			{ hash: "a", parents: [] },
		]);
		expect(width).toBe(2);
		expect(rows[0]).toMatchObject({ lane: 0, out: [0, 1] });
		expect(rows[1]).toMatchObject({ lane: 1, through: [0], out: [1] });
		// a is already awaited on lane 1: that line joins b's, which stays straight.
		expect(rows[2]).toMatchObject({ lane: 0, through: [], out: [0], joins: [1] });
		expect(rows[3]).toMatchObject({ lane: 0, into: [], out: [] });
	});

	it("shows refs as badges, the current branch first", () => {
		expect(
			badges(
				["HEAD", "feature/search", "origin/feature/search", "main", "tag: v1", "origin/dev"],
				["origin"],
			),
		).toEqual([
			{ name: "feature/search", kind: "head" },
			{ name: "main", kind: "branch" },
			{ name: "v1", kind: "tag" },
			{ name: "origin/dev", kind: "remote" },
		]);
		expect(badges(["HEAD", "tag: v2"])).toEqual([
			{ name: "HEAD", kind: "head" },
			{ name: "v2", kind: "tag" },
		]);
	});
});

describe("staging part of a file", () => {
	const before = "one\ntwo\nthree\nfour\n";
	const after = "one\n2\nthree\nfour\nfive\n";

	it("finds the hunks", () => {
		const rows = sideBySide(before, after);
		expect(hunks(rows)).toEqual([
			{ at: 1, removed: [2], added: [2] },
			{ at: 4, removed: [], added: [5] },
		]);
	});

	it("makes only the chosen changes", () => {
		expect(applyLines(before, after, { removed: new Set(), added: new Set([5]) })).toBe(
			"one\ntwo\nthree\nfour\nfive\n",
		);
		expect(applyLines(before, after, { removed: new Set([2]), added: new Set([2]) })).toBe(
			"one\n2\nthree\nfour\n",
		);
		expect(applyLines(before, after, { removed: new Set([2]), added: new Set() })).toBe(
			"one\nthree\nfour\n",
		);
		// Line endings stay as they were.
		expect(
			applyLines("a\r\nb\r\n", "a\r\nB\r\n", { removed: new Set([2]), added: new Set([2]) }),
		).toBe("a\r\nB\r\n");
	});

	it("unstages by taking every other change", () => {
		const rows = sideBySide(before, after);
		const keep = allBut(rows, { removed: new Set(), added: new Set([5]) });
		expect(applyLines(before, after, keep)).toBe("one\n2\nthree\nfour\n");
	});
});

describe("groupCheckouts", () => {
	it("puts a repository's worktrees together, and keeps lone repositories apart", () => {
		const groups = groupCheckouts([
			{ path: "api", branch: "main", repository: "api" },
			{ path: "clients/app/fix", branch: "fix", repository: "clients/app" },
			{ path: "clients/app/main", branch: "main", repository: "clients/app" },
			{ path: "svc", branch: "main", repository: "svc" },
			{ path: "svc-next", branch: "next", repository: "svc" },
			{ path: "old", branch: "main" },
		]);
		expect(groups.map((group) => [group.repository, group.checkouts.map((c) => c.label)])).toEqual([
			["api", ["api"]],
			["clients/app", ["fix", "main"]],
			["svc", ["svc", "svc-next"]],
			["old", ["old"]],
		]);
	});
});

describe("a hunk for an agent", () => {
	it("is its changed lines with a little context, and the new lines it covers", () => {
		const rows = sideBySide("a\nb\nc\nd\ne\n", "a\nb\nC\nd\ne\nf\n");
		const [first, second] = hunks(rows);
		if (!first || !second) throw new Error("two hunks expected");
		expect(hunkText(rows, first, 1)).toEqual({ text: " b\n-c\n+C\n d", startLine: 2, endLine: 4 });
		expect(hunkText(rows, second, 1)).toEqual({ text: " e\n+f", startLine: 5, endLine: 6 });
	});
});

describe("the repository list", () => {
	const found = [
		{ path: "web", branch: "main", repository: "web" },
		{ path: "api", branch: "dev", repository: "api" },
		{ path: "api/fix", branch: "fix", repository: "api" },
		{ path: "tools/Zed", branch: "main", repository: "tools/Zed" },
	];
	const cards = repositoryCards(found);

	it("makes one card per repository, its worktrees inside", () => {
		expect(cards.map((card) => [card.name, card.branch, card.checkouts.length])).toEqual([
			["web", "main", 1],
			["api", "dev", 2],
			["Zed", "main", 1],
		]);
	});

	const shown = (options: Partial<Parameters<typeof shownCards>[1]>) =>
		shownCards(cards, {
			query: "",
			sort: "name",
			pinned: [],
			changes: new Map(),
			...options,
		}).map((card) => card.name);

	it("searches names, folders and branches, pinned first, then by name or changes", () => {
		expect(shown({})).toEqual(["api", "web", "Zed"]);
		expect(shown({ pinned: ["tools/Zed"] })).toEqual(["Zed", "api", "web"]);
		expect(
			shown({
				sort: "changes",
				changes: new Map([
					["web", 3],
					["api", 1],
				]),
			}),
		).toEqual(["web", "api", "Zed"]);
		expect(shown({ query: "fix" })).toEqual(["api"]);
		expect(shown({ query: "TOOLS" })).toEqual(["Zed"]);
	});

	it("nests repositories in their folders, a lone folder joined to its child", () => {
		const nested = repositoryCards([
			{ path: "", branch: "main", repository: "" },
			{ path: "repos/devops/ci/pipelines", repository: "repos/devops/ci/pipelines" },
			{ path: "repos/devops/helm/chart", repository: "repos/devops/helm/chart" },
			{ path: "repos/docs/guide", repository: "repos/docs/guide" },
			{ path: "repos/docs/api", repository: "repos/docs/api" },
		]);
		const order = cardOrder({ sort: "name", pinned: [], changes: new Map() });
		const shape = (nodes: ReturnType<typeof repositoryTree>): unknown[] =>
			nodes.map((node) =>
				node.kind === "card"
					? node.card.repository
					: { [node.name]: shape(node.children), count: node.cards.length },
			);
		const nodes = repositoryTree(nested, order);
		expect(shape(nodes)).toEqual([
			"",
			{
				repos: [
					{
						devops: [
							{ ci: ["repos/devops/ci/pipelines"], count: 1 },
							{ helm: ["repos/devops/helm/chart"], count: 1 },
						],
						count: 2,
					},
					{ docs: ["repos/docs/api", "repos/docs/guide"], count: 2 },
				],
				count: 4,
			},
		]);
		expect(repositoryFolders(nodes)).toEqual([
			"repos",
			"repos/devops",
			"repos/devops/ci",
			"repos/devops/helm",
			"repos/docs",
		]);
	});

	it("keys a comparison by its sides and mode", () => {
		const key = comparisonKey("p", { name: "api", base: "main", head: "fix", mode: "pullRequest" });
		expect(key).toBe("compare:p::main:fix:pullRequest");
		expect(
			comparisonKey("p", { repository: "../x", name: "x", base: "main", mode: "direct" }),
		).toBe("compare:p:../x:main::direct");
	});
});

describe("lines chosen for a review comment", () => {
	const rows = sideBySide("a\nb\nc\nd\n", "a\nB\nc\nd\ne\n");

	it("are the new side's lines and the rows as diff text", () => {
		const first = rows.findIndex((row) => row.kind !== "same");
		expect(selectedLines(rows, first - 1, first + 1)).toEqual({
			side: "new",
			startLine: 1,
			endLine: 3,
			diff: " a\n-b\n+B\n c",
		});
	});

	it("are the old side's when only removed lines are chosen", () => {
		const removed = sideBySide("a\nb\n", "a\n");
		const at = removed.findIndex((row) => row.kind === "remove");
		expect(selectedLines(removed, at, at)).toEqual({
			side: "old",
			startLine: 2,
			endLine: 2,
			diff: "-b",
		});
	});
});

const branchNames = (list: { branch?: { name: string } }[]) => list.map((row) => row.branch?.name);

describe("a repository's branches", () => {
	const now = new Date("2026-12-02T12:00:00").getTime();
	const at = (days: number) => Math.floor((now - days * 24 * 60 * 60 * 1000) / 1000);
	const rows = [
		{ branch: { name: "main", time: at(0.1) }, tree: { path: "" }, here: true },
		{ branch: { name: "feat/b", time: at(2), ahead: 1 } },
		{ branch: { name: "feat/a", time: at(10) } },
		{ branch: { name: "old", time: at(90) } },
		{ branch: { name: "done", time: at(3), merged: true } },
	];
	it("are ordered by latest commit or by name, the page's checkout first", () => {
		expect(branchNames(sortRefRows(rows, "recent"))).toEqual([
			"main",
			"feat/b",
			"done",
			"feat/a",
			"old",
		]);
		expect(branchNames(sortRefRows(rows, "name"))).toEqual([
			"main",
			"done",
			"feat/a",
			"feat/b",
			"old",
		]);
	});

	it("are grouped by status or by last activity, keeping their order", () => {
		const sorted = sortRefRows(rows, "recent");
		expect(refGroups(sorted, "status", now).map((g) => [g.key, branchNames(g.rows)])).toEqual([
			["checkedOut", ["main"]],
			["outOfSync", ["feat/b"]],
			["active", ["feat/a"]],
			["stale", ["old"]],
			["merged", ["done"]],
		]);
		expect(refGroups(sorted, "activity", now).map((g) => [g.key, branchNames(g.rows)])).toEqual([
			["today", ["main"]],
			["week", ["feat/b", "done"]],
			["month", ["feat/a"]],
			["older", ["old"]],
		]);
		expect(refGroups(sorted, "none", now)).toHaveLength(1);
	});
});

describe("checkoutOf", () => {
	const branches = {
		current: "main",
		local: [
			{ name: "main" },
			{ name: "fix", worktree: "wt-fix" },
			{ name: "far", worktree: "../far" },
			{ name: "free", worktree: null },
		],
	};
	it("finds the checkout a branch is current in, or its worktree inside the project", () => {
		expect(checkoutOf(branches, "main", undefined)).toBe("");
		expect(checkoutOf(branches, "main", "app")).toBe("app");
		expect(checkoutOf(branches, "fix", undefined)).toBe("wt-fix");
	});
	it("finds none for a branch checked out nowhere, or outside the project", () => {
		expect(checkoutOf(branches, "free", undefined)).toBeUndefined();
		expect(checkoutOf(branches, "far", undefined)).toBeUndefined();
		expect(checkoutOf(undefined, "main", undefined)).toBeUndefined();
	});
});

describe("markdownChanges", () => {
	it("splits a document into blocks, a fenced code block whole", () => {
		expect(markdownBlocks("# Title\n\nOne\ntwo\n\n```sh\na\n\nb\n```\n\n- x\n- y\n")).toEqual([
			{ text: "# Title", start: 1, end: 1 },
			{ text: "One\ntwo", start: 3, end: 4 },
			{ text: "```sh\na\n\nb\n```", start: 6, end: 10 },
			{ text: "- x\n- y", start: 12, end: 13 },
		]);
	});

	it("marks the blocks added and removed, the rest as they were", () => {
		expect(
			markdownChanges("# Title\n\nOld text.\n\nEnd\n", "# Title\n\nNew text.\n\nEnd\n\nMore\n"),
		).toEqual([
			{ kind: "same", side: "new", text: "# Title", start: 1, end: 1 },
			{ kind: "removed", side: "old", text: "Old text.", start: 3, end: 3 },
			{ kind: "added", side: "new", text: "New text.", start: 3, end: 3 },
			{ kind: "same", side: "new", text: "End", start: 5, end: 5 },
			{ kind: "added", side: "new", text: "More", start: 7, end: 7 },
		]);
		expect(markdownBlockDiff({ kind: "added", side: "new", text: "a\nb", start: 1, end: 2 })).toBe(
			"+a\n+b",
		);
		expect(isMarkdownPath("docs/README.md")).toBe(true);
		expect(isMarkdownPath("src/a.rs")).toBe(false);
	});
});
