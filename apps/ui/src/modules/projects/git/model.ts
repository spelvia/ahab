import { diffArrays, diffLines, diffWordsWithSpace } from "diff";

/** A piece of a changed line: changed or not. */
interface Piece {
	text: string;
	changed: boolean;
}

/** One side of a row: its line number and text (with its changed pieces). */
export interface Cell {
	line: number;
	text: string;
	pieces?: Piece[];
}

/** A row of a side-by-side diff. */
export type Row =
	| { kind: "same" | "change"; left: Cell; right: Cell }
	| { kind: "remove"; left: Cell }
	| { kind: "add"; right: Cell }
	/** Unchanged lines folded away; `at` names the fold. */
	| { kind: "fold"; at: number; hidden: number };

function lines(text: string): string[] {
	const all = text.split("\n");
	if (all.at(-1) === "") all.pop();
	return all;
}

/** The changed and unchanged pieces of a line, on one side. */
function pieces(before: string, after: string): [Piece[], Piece[]] {
	const left: Piece[] = [];
	const right: Piece[] = [];
	for (const part of diffWordsWithSpace(before, after)) {
		if (!part.added) left.push({ text: part.value, changed: Boolean(part.removed) });
		if (!part.removed) right.push({ text: part.value, changed: Boolean(part.added) });
	}
	return [left, right];
}

/**
 * Two versions of a file as rows side by side: unchanged lines face each
 * other, removed lines face added ones (with the changed words marked),
 * the rest stand alone.
 */
export function sideBySide(before: string, after: string): Row[] {
	const rows: Row[] = [];
	let left = 1;
	let right = 1;
	const parts = diffLines(before, after);
	for (let i = 0; i < parts.length; i++) {
		const part = parts[i];
		if (!part) continue;
		const next = parts[i + 1];
		if (part.removed && next?.added) {
			const removed = lines(part.value);
			const added = lines(next.value);
			for (let j = 0; j < Math.max(removed.length, added.length); j++) {
				const old = removed[j];
				const now = added[j];
				if (old !== undefined && now !== undefined) {
					const [a, b] = pieces(old, now);
					rows.push({
						kind: "change",
						left: { line: left++, text: old, pieces: a },
						right: { line: right++, text: now, pieces: b },
					});
				} else if (old !== undefined) {
					rows.push({ kind: "remove", left: { line: left++, text: old } });
				} else if (now !== undefined) {
					rows.push({ kind: "add", right: { line: right++, text: now } });
				}
			}
			i++;
		} else if (part.removed) {
			for (const text of lines(part.value))
				rows.push({ kind: "remove", left: { line: left++, text } });
		} else if (part.added) {
			for (const text of lines(part.value))
				rows.push({ kind: "add", right: { line: right++, text } });
		} else {
			for (const text of lines(part.value))
				rows.push({
					kind: "same",
					left: { line: left++, text },
					right: { line: right++, text },
				});
		}
	}
	return rows;
}

/** Unchanged lines kept around each change. */
const CONTEXT = 3;

/**
 * Folds long runs of unchanged lines, keeping {@link CONTEXT} lines next to
 * each change; folds whose `at` is in `open` stay unfolded.
 */
export function fold(rows: Row[], open: ReadonlySet<number> = new Set()): Row[] {
	const shown: Row[] = [];
	let i = 0;
	while (i < rows.length) {
		if (rows[i]?.kind !== "same") {
			shown.push(rows[i] as Row);
			i++;
			continue;
		}
		let end = i;
		while (end < rows.length && rows[end]?.kind === "same") end++;
		const keepBefore = i === 0 ? 0 : CONTEXT;
		const keepAfter = end === rows.length ? 0 : CONTEXT;
		const hidden = end - i - keepBefore - keepAfter;
		if (hidden > 1 && !open.has(i)) {
			shown.push(...rows.slice(i, i + keepBefore));
			shown.push({ kind: "fold", at: i, hidden });
			shown.push(...rows.slice(end - keepAfter, end));
		} else {
			shown.push(...rows.slice(i, end));
		}
		i = end;
	}
	return shown;
}

/** Git's status of a file as one letter, as in VS Code. */
export function statusLetter(status: string): string {
	switch (status) {
		case "added":
			return "A";
		case "deleted":
			return "D";
		case "renamed":
			return "R";
		case "copied":
			return "C";
		case "typeChanged":
			return "T";
		case "untracked":
			return "U";
		case "conflicted":
			return "!";
		default:
			return "M";
	}
}

/** The parts of a file's change the one list needs. */
export interface ChangeLike {
	path: string;
	oldPath?: string | null;
	status: string;
	added?: number | null;
	removed?: number | null;
}

/** Whether a file's changes are staged: all, some, or none. */
export type Staged = "all" | "some" | "none";

/** A file in the one list of changes: staged and unstaged parts together. */
export interface Entry<C extends ChangeLike = ChangeLike> {
	path: string;
	/** What the row shows: the working tree's change, else the staged one. */
	change: C;
	staged: Staged;
	/** Which side its diff shows when opened. */
	group: "changes" | "staged" | "untracked";
}

/**
 * Git's staged, unstaged and untracked groups as one list, each file once,
 * sorted by path: checked when its changes are all staged, mixed when only
 * some are.
 */
export function entries<C extends ChangeLike>(status: {
	staged: C[];
	changes: C[];
	untracked: C[];
}): Entry<C>[] {
	const byPath = new Map<string, Entry<C>>();
	for (const change of status.staged)
		byPath.set(change.path, { path: change.path, change, staged: "all", group: "staged" });
	for (const change of status.changes) {
		const before = byPath.get(change.path);
		byPath.set(change.path, {
			path: change.path,
			change,
			staged: before ? "some" : "none",
			group: "changes",
		});
	}
	for (const change of status.untracked)
		byPath.set(change.path, { path: change.path, change, staged: "none", group: "untracked" });
	return [...byPath.values()].toSorted((a, b) => a.path.localeCompare(b.path));
}

/** How a set of files is staged, taken together. */
export function stagedOf(items: { staged: Staged }[]): Staged {
	if (items.length === 0) return "none";
	if (items.every((item) => item.staged === "all")) return "all";
	if (items.every((item) => item.staged === "none")) return "none";
	return "some";
}

/** A folder of the tree of changes, or a file in it. */
export type TreeNode<E> =
	| { kind: "folder"; path: string; name: string; children: TreeNode<E>[]; files: E[] }
	| { kind: "file"; entry: E };

/**
 * Files as a tree of folders, folders first, each sorted by name. A folder
 * holding only one folder shows as one (`src/app/shell`), as in VS Code.
 */
export function tree<E extends { path: string }>(items: E[]): TreeNode<E>[] {
	interface Draft {
		folders: Map<string, Draft>;
		files: E[];
	}
	const root: Draft = { folders: new Map(), files: [] };
	for (const item of items) {
		const parts = item.path.split("/");
		let at = root;
		for (const part of parts.slice(0, -1)) {
			let next = at.folders.get(part);
			if (!next) {
				next = { folders: new Map(), files: [] };
				at.folders.set(part, next);
			}
			at = next;
		}
		at.files.push(item);
	}
	const all = (draft: Draft): E[] => [...draft.files, ...[...draft.folders.values()].flatMap(all)];
	const build = (draft: Draft, prefix: string): TreeNode<E>[] => {
		const folders = [...draft.folders.entries()]
			.toSorted(([a], [b]) => a.localeCompare(b))
			.map(([name, child]): TreeNode<E> => {
				let label = name;
				let node = child;
				let only = node.files.length === 0 ? [...node.folders.entries()] : [];
				while (only.length === 1 && only[0]) {
					const [next, inner] = only[0];
					label = `${label}/${next}`;
					node = inner;
					only = node.files.length === 0 ? [...node.folders.entries()] : [];
				}
				const path = `${prefix}${label}`;
				return {
					kind: "folder",
					path,
					name: label,
					children: build(node, `${path}/`),
					files: all(node),
				};
			});
		const files = draft.files
			.toSorted((a, b) => a.path.localeCompare(b.path))
			.map((entry): TreeNode<E> => ({ kind: "file", entry }));
		return [...folders, ...files];
	};
	return build(root, "");
}

/** A commit's row of the graph: its lane, and the lines through the row. */
export interface GraphRow {
	/** The commit's lane. */
	lane: number;
	/** Lanes passing straight through the row (the same lane at top and bottom). */
	through: number[];
	/** Lanes coming in from above that end at this commit (its children). */
	into: number[];
	/** Lanes leaving the commit below, towards its parents. */
	out: number[];
	/** Lanes from above that bend into the commit's lane below it (same parent). */
	joins: number[];
	/** Lanes at the bottom of the row, for drawing below it (a commit's files). */
	below: number[];
	/** Whether a lane comes into the commit from above (it has a child shown). */
	child: boolean;
}

/**
 * The lanes of a commit graph, from each commit's parents. Commits come
 * newest first, parents after their children (`--topo-order`); each lane
 * waits for the commit it leads to, and a commit takes the lane waiting for
 * it, or a free one when nothing is.
 */
export function graph(commits: { hash: string; parents: string[] }[]): {
	rows: GraphRow[];
	width: number;
} {
	const lanes: (string | null)[] = [];
	let width = 1;
	const rows = commits.map((commit) => {
		const waiting = lanes.flatMap((hash, index) => (hash === commit.hash ? [index] : []));
		const free = () => {
			const index = lanes.indexOf(null);
			return index === -1 ? lanes.length : index;
		};
		const lane = waiting[0] ?? free();
		const before = lanes.slice();
		for (const index of waiting) lanes[index] = null;
		const out: number[] = [];
		const joins: number[] = [];
		commit.parents.forEach((parent, index) => {
			const already = lanes.indexOf(parent);
			// A line to the right waiting for the same parent joins this one,
			// so the first parent's line stays straight (git's `|/`).
			if (index === 0 && already > lane) {
				lanes[already] = null;
				lanes[lane] = parent;
				joins.push(already);
				out.push(lane);
				return;
			}
			if (already !== -1) {
				out.push(already);
				return;
			}
			const target = index === 0 ? lane : free();
			lanes[target] = parent;
			out.push(target);
		});
		while (lanes.length && lanes.at(-1) === null) lanes.pop();
		const through = before.flatMap((hash, index) =>
			hash !== null && hash !== commit.hash && lanes[index] === hash ? [index] : [],
		);
		width = Math.max(width, before.length, lanes.length, lane + 1);
		const below = lanes.flatMap((hash, index) => (hash === null ? [] : [index]));
		return {
			lane,
			through,
			into: waiting.filter((index) => index !== lane),
			out,
			joins,
			below,
			child: waiting.length > 0,
		};
	});
	return { rows, width };
}

/** A ref on a commit, as the graph shows it. */
export interface Badge {
	name: string;
	kind: "head" | "branch" | "remote" | "tag";
}

/**
 * `%D`'s refs as badges: the current branch first (`HEAD` itself only when
 * detached), local branches, tags, then remote branches. A remote branch
 * at the same commit as its local one is left out (it is in step).
 */
export function badges(refs: string[], remotes: string[] = ["origin"]): Badge[] {
	const head = refs.indexOf("HEAD");
	const current = head !== -1 ? refs[head + 1] : undefined;
	const isRemote = (ref: string) => remotes.some((remote) => ref.startsWith(`${remote}/`));
	const locals = new Set(refs.filter((ref) => !isRemote(ref) && !ref.startsWith("tag: ")));
	const list: Badge[] = [];
	if (head !== -1 && (!current || isRemote(current) || current.startsWith("tag: ")))
		list.push({ name: "HEAD", kind: "head" });
	for (const ref of refs) {
		if (ref === "HEAD" || ref.endsWith("/HEAD")) continue;
		if (ref.startsWith("tag: ")) list.push({ name: ref.slice(5), kind: "tag" });
		else if (isRemote(ref)) {
			const local = ref.slice(ref.indexOf("/") + 1);
			if (!locals.has(local)) list.push({ name: ref, kind: "remote" });
		} else list.push({ name: ref, kind: ref === current ? "head" : "branch" });
	}
	const order = { head: 0, branch: 1, tag: 2, remote: 3 };
	return list.toSorted((a, b) => order[a.kind] - order[b.kind]);
}

/** A run of changed rows: a hunk, with the lines it removes and adds. */
export interface Hunk {
	/** Index of its first row in the rows. */
	at: number;
	/** Old lines it removes and new lines it adds, by number. */
	removed: number[];
	added: number[];
}

/** Lines to take from the new side, by number on each side. */
export interface Taken {
	removed: ReadonlySet<number>;
	added: ReadonlySet<number>;
}

/** The hunks of a diff's rows. */
export function hunks(rows: Row[]): Hunk[] {
	const list: Hunk[] = [];
	let current: Hunk | undefined;
	rows.forEach((row, index) => {
		if (row.kind === "same" || row.kind === "fold") {
			current = undefined;
			return;
		}
		if (!current) {
			current = { at: index, removed: [], added: [] };
			list.push(current);
		}
		if ("left" in row) current.removed.push(row.left.line);
		if ("right" in row) current.added.push(row.right.line);
	});
	return list;
}

/** A text's lines with their line endings, as diffLines counts them. */
function rawLines(text: string): string[] {
	return text.match(/[^\n]*\n|[^\n]+$/g) ?? [];
}

/**
 * `before` with only some of the changes towards `after` made: removed
 * lines in `take.removed` go, added lines in `take.added` come; the rest
 * stays as in `before`. Staging lines makes the index this from the index
 * and the file; unstaging makes it from the last commit and the index,
 * taking every change but those unstaged.
 */
export function applyLines(before: string, after: string, take: Taken): string {
	const out: string[] = [];
	let left = 1;
	let right = 1;
	for (const part of diffLines(before, after)) {
		for (const line of rawLines(part.value)) {
			if (part.added) {
				if (take.added.has(right)) out.push(line);
				right++;
			} else if (part.removed) {
				if (!take.removed.has(left)) out.push(line);
				left++;
			} else {
				out.push(line);
				left++;
				right++;
			}
		}
	}
	return out.join("");
}

/** Every change of the rows, less some: what unstaging those leaves. */
export function allBut(rows: Row[], but: Taken): Taken {
	const removed = new Set<number>();
	const added = new Set<number>();
	for (const row of rows) {
		if (row.kind === "same" || row.kind === "fold") continue;
		if ("left" in row && !but.removed.has(row.left.line)) removed.add(row.left.line);
		if ("right" in row && !but.added.has(row.right.line)) added.add(row.right.line);
	}
	return { removed, added };
}

/** A checkout in a repository group: its path, branch and short name. */
export interface Checkout {
	path: string;
	branch?: string | null;
	/** Its name within the group: its folder in the repository's, else its own. */
	label: string;
}

/** Checkouts of one repository; a group of one is shown as before. */
export interface RepositoryGroup {
	/** The repository's folder (relative to the project's when inside it). */
	repository: string;
	checkouts: Checkout[];
}

/**
 * The checkouts found in a folder, grouped by the repository they check out
 * (a repository and its worktrees), in the order first seen.
 */
export function groupCheckouts(
	found: { path: string; branch?: string | null; repository?: string | null }[],
): RepositoryGroup[] {
	const groups = new Map<string, RepositoryGroup>();
	for (const item of found) {
		const repository = item.repository ?? item.path;
		const label = item.path.startsWith(`${repository}/`)
			? item.path.slice(repository.length + 1)
			: (item.path.split("/").at(-1) ?? item.path);
		const group = groups.get(repository) ?? { repository, checkouts: [] };
		group.checkouts.push({ path: item.path, branch: item.branch, label });
		groups.set(repository, group);
	}
	return [...groups.values()];
}

/**
 * A hunk as unified diff text, for an agent: its removed (`-`)
 * and added (`+`) lines with up to `context` unchanged lines around them,
 * and the new side's lines it covers.
 */
export function hunkText(
	rows: Row[],
	hunk: Hunk,
	context = 3,
): { text: string; startLine: number; endLine: number } {
	let end = hunk.at;
	while (end + 1 < rows.length && rows[end + 1]?.kind !== "same" && rows[end + 1]?.kind !== "fold")
		end++;
	let from = hunk.at;
	for (let n = 0; n < context && from > 0 && rows[from - 1]?.kind === "same"; n++) from--;
	let to = end;
	for (let n = 0; n < context && to + 1 < rows.length && rows[to + 1]?.kind === "same"; n++) to++;
	const out: string[] = [];
	const covered: number[] = [];
	for (let index = from; index <= to; index++) {
		const row = rows[index];
		if (!row || row.kind === "fold") continue;
		if (row.kind === "same") {
			out.push(` ${row.right.text}`);
			covered.push(row.right.line);
			continue;
		}
		if ("left" in row) out.push(`-${row.left.text}`);
		if ("right" in row) {
			out.push(`+${row.right.text}`);
			covered.push(row.right.line);
		}
	}
	const startLine = covered.length ? Math.min(...covered) : 1;
	const endLine = covered.length ? Math.max(...covered) : startLine;
	return { text: out.join("\n"), startLine, endLine };
}

/** How the repository list is ordered, pinned ones first. */
export type RepositorySort = "name" | "changes";

/** A repository as the Git panel's list shows it: one card, its worktrees inside. */
export interface RepositoryCard {
	/** The repository's folder, relative to the project's. */
	repository: string;
	/** Its folder's own name. */
	name: string;
	/** The branch its own checkout is on (else its first checkout's). */
	branch?: string | null;
	checkouts: Checkout[];
}

/**
 * The repositories to list: when the project's folder is a repository, it
 * first (its path `""`), then those nested in it.
 */
export function withOwn<
	R extends { path: string; branch?: string | null; repository?: string | null },
>(repositories: R[], inside: boolean, own: R): R[] {
	return inside ? [own, ...repositories] : repositories;
}

/** The repositories found in the project's folder, one card each. */
export function repositoryCards(
	found: { path: string; branch?: string | null; repository?: string | null }[],
): RepositoryCard[] {
	return groupCheckouts(found).map((group) => {
		const own =
			group.checkouts.find((checkout) => checkout.path === group.repository) ?? group.checkouts[0];
		return {
			repository: group.repository,
			name: group.repository.split("/").at(-1) || group.repository,
			branch: own?.branch,
			checkouts: group.checkouts,
		};
	});
}

/** How cards are ordered: pinned first, then by `sort` (most changed files: unknown counts last), then by name. */
export function cardOrder({
	sort,
	pinned,
	changes,
}: {
	sort: RepositorySort;
	pinned: readonly string[];
	changes: ReadonlyMap<string, number>;
}): (a: RepositoryCard, b: RepositoryCard) => number {
	return (a, b) => {
		const pin = Number(pinned.includes(b.repository)) - Number(pinned.includes(a.repository));
		if (pin) return pin;
		if (sort === "changes") {
			const more = (changes.get(b.repository) ?? -1) - (changes.get(a.repository) ?? -1);
			if (more) return more;
		}
		return (
			a.name.localeCompare(b.name, undefined, { sensitivity: "base" }) ||
			a.repository.localeCompare(b.repository)
		);
	};
}

/** The cards matching `query`: in their name, folder or a branch. */
export function matchingCards(cards: RepositoryCard[], query: string): RepositoryCard[] {
	const words = query.toLowerCase().split(/\s+/).filter(Boolean);
	return cards.filter((card) => {
		const text = [card.repository, ...card.checkouts.map((c) => `${c.path} ${c.branch ?? ""}`)]
			.join(" ")
			.toLowerCase();
		return words.every((word) => text.includes(word));
	});
}

/**
 * The cards matching `query` (in their name, folder or a branch), pinned
 * first, then by `sort`: by name, or most changed files first (`changes`
 * by repository; unknown counts last).
 */
export function shownCards(
	cards: RepositoryCard[],
	options: {
		query: string;
		sort: RepositorySort;
		pinned: readonly string[];
		changes: ReadonlyMap<string, number>;
	},
): RepositoryCard[] {
	return matchingCards(cards, options.query).toSorted(cardOrder(options));
}

/** A folder of repositories in the Git panel's tree, or a repository's card. */
export type RepositoryNode =
	| {
			kind: "folder";
			/** Its folder, relative to the project's: also its key. */
			path: string;
			/** Its name, folders holding only one folder joined (`devops/ci`). */
			name: string;
			children: RepositoryNode[];
			/** Every card under it. */
			cards: RepositoryCard[];
	  }
	| { kind: "card"; card: RepositoryCard };

/**
 * Cards as a tree of their folders: at each level the repositories first,
 * in `order`, then the folders by name. A folder holding only one folder
 * shows as one, as in the files' tree.
 */
export function repositoryTree(
	cards: RepositoryCard[],
	order: (a: RepositoryCard, b: RepositoryCard) => number,
): RepositoryNode[] {
	const convert = (nodes: TreeNode<{ path: string; card: RepositoryCard }>[]): RepositoryNode[] => {
		const here: RepositoryCard[] = [];
		const folders: RepositoryNode[] = [];
		for (const node of nodes) {
			if (node.kind === "file") here.push(node.entry.card);
			else
				folders.push({
					kind: "folder",
					path: node.path,
					name: node.name,
					children: convert(node.children),
					cards: node.files.map((file) => file.card),
				});
		}
		return [
			...here.toSorted(order).map((card): RepositoryNode => ({ kind: "card", card })),
			...folders,
		];
	};
	return convert(tree(cards.map((card) => ({ path: card.repository, card }))));
}

/** Every folder of a tree, for opening or closing them all. */
export function repositoryFolders(nodes: RepositoryNode[]): string[] {
	return nodes.flatMap((node) =>
		node.kind === "folder" ? [node.path, ...repositoryFolders(node.children)] : [],
	);
}

/** A comparison, as the panel and its window name it. */
export interface Comparison {
	/** The checkout it is compared in: a path as the API takes it; absent for the project's own. */
	repository?: string;
	/** Its name, for the window's title. */
	name: string;
	base: string;
	/** A branch, tag or commit; absent for the checkout's files as they are. */
	head?: string;
	mode: "pullRequest" | "direct";
	/** The chat its review comments go to: the session it was started from. */
	session?: { sessionId: string; title: string };
}

/** A comparison's stable key: its window, and the files ticked viewed in it. */
export function comparisonKey(projectId: string, comparison: Comparison): string {
	const { repository, base, head, mode } = comparison;
	return `compare:${projectId}:${repository ?? ""}:${base}:${head ?? ""}:${mode}`;
}

/**
 * The rows `from`–`to` chosen for a review comment: the side they are on
 * (the new one, unless only removed lines were chosen), its first and last
 * line, and the rows as unified diff text.
 */
export function selectedLines(
	rows: Row[],
	from: number,
	to: number,
): { side: "new" | "old"; startLine: number; endLine: number; diff: string } {
	const text: string[] = [];
	const now: number[] = [];
	const before: number[] = [];
	for (let index = Math.min(from, to); index <= Math.max(from, to); index++) {
		const row = rows[index];
		if (!row || row.kind === "fold") continue;
		if (row.kind === "same") {
			text.push(` ${row.right.text}`);
			now.push(row.right.line);
			continue;
		}
		if ("left" in row) {
			text.push(`-${row.left.text}`);
			before.push(row.left.line);
		}
		if ("right" in row) {
			text.push(`+${row.right.text}`);
			now.push(row.right.line);
		}
	}
	const side = now.length ? "new" : "old";
	const numbers = side === "new" ? now : before;
	const startLine = numbers.length ? Math.min(...numbers) : 1;
	return {
		side,
		startLine,
		endLine: numbers.length ? Math.max(...numbers) : startLine,
		diff: text.join("\n"),
	};
}

/** How a file is shown whole, when its change is not text: an image or a video. */
export function mediaKind(path: string): "image" | "video" | undefined {
	const extension = path.split(".").at(-1)?.toLowerCase() ?? "";
	if (["png", "jpg", "jpeg", "gif", "webp", "avif", "svg", "ico", "bmp"].includes(extension))
		return "image";
	if (["mp4", "m4v", "webm", "mov", "ogv"].includes(extension)) return "video";
	return undefined;
}

/**
 * The revisions a change's two sides are at, as `git/blob` names them:
 * `index`, `worktree`, `HEAD`, a commit (`^` for its parent); none for a
 * side the change has not.
 */
export function mediaSides(change: {
	group: "changes" | "staged" | "untracked" | "conflicts" | "commit" | "compare";
	commit?: string;
	base?: string;
	head?: string;
}): { old?: string; new?: string } {
	switch (change.group) {
		case "changes":
		case "conflicts":
			return { old: "index", new: "worktree" };
		case "staged":
			return { old: "HEAD", new: "index" };
		case "untracked":
			return { new: "worktree" };
		case "commit":
			return change.commit ? { old: `${change.commit}^`, new: change.commit } : {};
		case "compare":
			return { old: change.base, new: change.head ?? "worktree" };
	}
}

/** How a repository's branches are ordered: latest commit first, or by name. */
export type BranchSort = "recent" | "name";

/** How a repository's branches are grouped. */
export type BranchGrouping = "none" | "status" | "activity";

/** A row of Branches & worktrees: a branch, a worktree, or a branch checked out in one. */
export interface RefRowItem<
	B extends { name: string; time: number; ahead?: number; behind?: number; merged?: boolean },
	T extends { path: string; branch?: string | null },
> {
	branch?: B;
	tree?: T;
	/** The page's checkout: first in its group. */
	here?: boolean;
}

/** A row's name, for ordering by name. */
function refName(
	row: RefRowItem<{ name: string; time: number }, { path: string; branch?: string | null }>,
) {
	return row.branch?.name ?? row.tree?.branch ?? row.tree?.path ?? "";
}

/** The rows in `sort`'s order, the page's checkout first. */
export function sortRefRows<R extends RefRowItem<{ name: string; time: number }, { path: string }>>(
	rows: R[],
	sort: BranchSort,
): R[] {
	return rows.toSorted(
		(a, b) =>
			Number(Boolean(b.here)) - Number(Boolean(a.here)) ||
			(sort === "recent" ? (b.branch?.time ?? 0) - (a.branch?.time ?? 0) : 0) ||
			refName(a).localeCompare(refName(b), undefined, { numeric: true, sensitivity: "base" }),
	);
}

/** A branch with no commit for this long is stale. */
const STALE_DAYS = 30;

/** The status groups, in the order shown: what is in use first, merged last. */
const REF_STATUSES = ["checkedOut", "outOfSync", "active", "stale", "merged"] as const;
/** The activity groups, newest first. */
const REF_ACTIVITIES = ["today", "week", "month", "older"] as const;

/**
 * The rows (already ordered) in groups, keeping their order: by status
 * (checked out in a worktree, ahead of or behind its upstream, merged
 * into the default branch, no commit for 30 days, else active) or by
 * the last commit's age. Empty groups are left out; `none` is one group.
 */
export function refGroups<
	R extends RefRowItem<
		{ name: string; time: number; ahead?: number; behind?: number; merged?: boolean },
		{ path: string }
	>,
>(rows: R[], grouping: BranchGrouping, now = Date.now()): { key: string; rows: R[] }[] {
	if (grouping === "none") return [{ key: "all", rows }];
	const day = 24 * 60 * 60 * 1000;
	const midnight = new Date(now).setHours(0, 0, 0, 0);
	const keyOf = (row: R): string => {
		const time = (row.branch?.time ?? 0) * 1000;
		if (grouping === "activity") {
			if (time >= midnight) return "today";
			if (time >= now - 7 * day) return "week";
			if (time >= now - STALE_DAYS * day) return "month";
			return "older";
		}
		if (row.tree) return "checkedOut";
		if (row.branch?.ahead || row.branch?.behind) return "outOfSync";
		if (row.branch?.merged) return "merged";
		if (time < now - STALE_DAYS * day) return "stale";
		return "active";
	};
	const order: readonly string[] = grouping === "status" ? REF_STATUSES : REF_ACTIVITIES;
	return order
		.map((key) => ({ key, rows: rows.filter((row) => keyOf(row) === key) }))
		.filter((group) => group.rows.length > 0);
}

/**
 * Where local branch `name` is checked out: `checkout` (the folder its
 * branches were read in, `""` for the project's) when it is the current one,
 * else its worktree inside the project's folder; `undefined` when nowhere
 * that can be shown.
 */
export function checkoutOf(
	branches:
		| { current?: string | null; local: { name: string; worktree?: string | null }[] }
		| undefined,
	name: string,
	checkout: string | undefined,
): string | undefined {
	if (!branches) return undefined;
	if (branches.current === name) return checkout ?? "";
	const worktree = branches.local.find((branch) => branch.name === name)?.worktree;
	if (worktree == null || worktree.startsWith("../") || worktree.startsWith("/")) return undefined;
	return worktree;
}

/** A comment on lines of a comparison's file. */
export interface ReviewNote {
	id: string;
	/** Relative to the repository. */
	path: string;
	/** Which side's lines: the new one, unless only removed lines were chosen. */
	side: "new" | "old";
	/** The lines chosen, on that side. */
	startLine: number;
	endLine: number;
	/** The lines chosen, as unified diff text. */
	diff: string;
	comment: string;
	/** The chat it was sent to, once it was. */
	sentTo?: string;
	/** Its file changed since it was written (its lines may be elsewhere now). */
	outdated?: boolean;
	/** Written by an agent reviewing the changes, not the person. */
	agent?: boolean;
	/** The head's commit it was written on, when known. */
	headCommit?: string;
	/**
	 * The checkout it is in, in a review across several repositories: one
	 * of its parts' (absent: the review's own).
	 */
	repository?: string;
}

/** A Markdown file, by its name: one whose changes can be read rendered too. */
export function isMarkdownPath(path: string): boolean {
	return /\.(md|markdown|mdx)$/i.test(path);
}

/** A block of a Markdown document: its text, and the lines it spans (from 1). */
export interface MarkdownBlock {
	text: string;
	start: number;
	end: number;
}

/**
 * A Markdown document's blocks, as it renders them: runs of lines between
 * blank lines, a fenced code block whole (blank lines and all).
 */
export function markdownBlocks(text: string): MarkdownBlock[] {
	const blocks: MarkdownBlock[] = [];
	let block: string[] = [];
	let start = 0;
	let fence: string | undefined;
	const close = (end: number) => {
		if (block.length) blocks.push({ text: block.join("\n"), start, end });
		block = [];
	};
	lines(text).forEach((line, index) => {
		const number = index + 1;
		const mark = /^\s*(`{3,}|~{3,})/.exec(line)?.[1];
		if (fence) {
			block.push(line);
			if (mark?.startsWith(fence)) fence = undefined;
			return;
		}
		if (mark) fence = mark;
		if (!line.trim() && !fence) {
			close(number - 1);
			return;
		}
		if (!block.length) start = number;
		block.push(line);
	});
	close(start + block.length - 1);
	return blocks;
}

/**
 * A block of a Markdown document's changes: as it was, added or removed,
 * with the lines it spans on its side (the old one for a removed block).
 */
export interface MarkdownChange {
	kind: "same" | "added" | "removed";
	text: string;
	side: "new" | "old";
	start: number;
	end: number;
}

/**
 * How a Markdown document changed, block by block, to read rendered: the
 * blocks kept, and those removed (each before what replaced it) and added.
 */
export function markdownChanges(before: string, after: string): MarkdownChange[] {
	const old = markdownBlocks(before);
	const now = markdownBlocks(after);
	const changes: MarkdownChange[] = [];
	let [atOld, atNew] = [0, 0];
	const parts = diffArrays(
		old.map((block) => block.text),
		now.map((block) => block.text),
	);
	for (const part of parts) {
		for (let index = 0; index < part.value.length; index++) {
			if (part.removed) {
				const block = old[atOld++];
				if (block) changes.push({ kind: "removed", side: "old", ...block });
				continue;
			}
			const block = now[atNew++];
			if (!part.added) atOld++;
			if (block) changes.push({ kind: part.added ? "added" : "same", side: "new", ...block });
		}
	}
	return changes;
}

/** A Markdown block as the lines a comment on it quotes, unified diff style. */
export function markdownBlockDiff(change: MarkdownChange): string {
	const mark = change.kind === "added" ? "+" : change.kind === "removed" ? "-" : " ";
	return change.text
		.split("\n")
		.map((line) => `${mark}${line}`)
		.join("\n");
}
