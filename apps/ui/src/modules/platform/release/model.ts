import type { ReleaseNotes } from "@/shared/api/generated/ahab.schemas";

/** A version's parts, as semver orders them. */
interface Parsed {
	core: [number, number, number];
	/** `rc.2` and the like; none for a release. */
	pre: (string | number)[];
}

function parse(version: string): Parsed {
	const [main = "", pre] = version.replace(/^v/, "").split("-", 2) as [string, string?];
	const [major = 0, minor = 0, patch = 0] = main.split(".").map((part) => Number(part) || 0);
	return {
		core: [major, minor, patch],
		pre: pre ? pre.split(".").map((part) => (/^\d+$/.test(part) ? Number(part) : part)) : [],
	};
}

/** Semver's order: 0.1.0-rc.1 < 0.1.0-rc.2 < 0.1.0 < 0.1.1-rc.1. */
export function compareVersions(a: string, b: string): number {
	const x = parse(a);
	const y = parse(b);
	for (let i = 0; i < 3; i++) if (x.core[i] !== y.core[i]) return x.core[i]! - y.core[i]!;
	if (!x.pre.length || !y.pre.length) return y.pre.length - x.pre.length;
	for (let i = 0; i < Math.max(x.pre.length, y.pre.length); i++) {
		const p = x.pre[i];
		const q = y.pre[i];
		if (p === undefined) return -1;
		if (q === undefined) return 1;
		if (p === q) continue;
		if (typeof p === "number" && typeof q === "number") return p - q;
		if (typeof p === "number") return -1;
		if (typeof q === "number") return 1;
		return p < q ? -1 : 1;
	}
	return 0;
}

/** The release a version leads to: `0.1.0` for `0.1.0-rc.2` and for `0.1.0`. */
export function releaseOf(version: string): string {
	return parse(version).core.join(".");
}

export function isCandidate(version: string): boolean {
	return parse(version).pre.length > 0;
}

/** A release and its candidates: out once the release's own notes are here. */
export interface ReleaseGroup {
	release: string;
	/** Whether the release itself is out (not only its candidates). */
	released: boolean;
	/** Whether it holds the version the server runs. */
	current: boolean;
	items: ReleaseNotes[];
}

export type Order = "newest" | "oldest";

/** Every version, in `order`. */
export function sorted(items: readonly ReleaseNotes[], order: Order): ReleaseNotes[] {
	const sign = order === "newest" ? -1 : 1;
	return items.toSorted((a, b) => sign * compareVersions(a.version, b.version));
}

/** The versions by the release they lead to, groups and versions in `order`. */
export function grouped(items: readonly ReleaseNotes[], order: Order): ReleaseGroup[] {
	const groups = new Map<string, ReleaseGroup>();
	for (const item of sorted(items, order)) {
		const release = releaseOf(item.version);
		const group = groups.get(release) ?? { release, released: false, current: false, items: [] };
		group.items.push(item);
		group.released ||= !isCandidate(item.version);
		group.current ||= item.current;
		groups.set(release, group);
	}
	return [...groups.values()];
}
