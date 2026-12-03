/**
 * What a linked address is: an issue or a review on a known tracker, read
 * from its URL alone. Providers are a list, so a plugin's tracker can join it.
 */

type LinkItemKind = "issue" | "review" | "link";

export interface LinkItem {
	/** The provider's id (`github`), when one recognised the address. */
	provider?: string;
	/** Its display name ("GitHub"). */
	providerName?: string;
	kind: LinkItemKind;
	/** The short reference people use: `owner/repo#12`, `group/app!7`, `AHAB-16`. */
	key: string;
	url: string;
}

interface LinkProvider {
	id: string;
	name: string;
	/** The item at the address, or nothing when it is not this provider's. */
	recognise: (url: URL) => Omit<LinkItem, "provider" | "providerName" | "url"> | null;
}

const number = (value: string | undefined) =>
	value && /^\d+$/.test(value) && Number(value) > 0 ? value : undefined;

const github: LinkProvider = {
	id: "github",
	name: "GitHub",
	recognise: (url) => {
		const [owner, repo, kind, id] = url.pathname.split("/").filter(Boolean);
		if (!owner || !repo || !number(id)) return null;
		if (kind !== "issues" && kind !== "pull") return null;
		// GitHub Enterprise has the same paths on its own host.
		if (url.hostname !== "github.com" && !url.hostname.startsWith("github.")) return null;
		return { kind: kind === "pull" ? "review" : "issue", key: `${owner}/${repo}#${id}` };
	},
};

const gitlab: LinkProvider = {
	id: "gitlab",
	name: "GitLab",
	recognise: (url) => {
		// `/group/sub/project/-/issues/7`: the `/-/` marks GitLab, on any host.
		const [, path, kind, id] =
			/^\/(.+?)\/-\/(issues|merge_requests|work_items)\/(\d+)\/?$/.exec(url.pathname) ?? [];
		if (!path || !number(id)) return null;
		const project = path.split("/").slice(-2).join("/");
		const review = kind === "merge_requests";
		return { kind: review ? "review" : "issue", key: `${project}${review ? "!" : "#"}${id}` };
	},
};

const jira: LinkProvider = {
	id: "jira",
	name: "Jira",
	recognise: (url) => {
		const [, key] = /\/browse\/([A-Z][A-Z0-9_]+-\d+)\/?$/.exec(url.pathname) ?? [];
		return key ? { kind: "issue", key } : null;
	},
};

const LINK_PROVIDERS: LinkProvider[] = [github, gitlab, jira];

/** The item an address points at; a plain link when no provider knows it. */
export function linkItem(address: string, providers = LINK_PROVIDERS): LinkItem {
	let url: URL;
	try {
		url = new URL(address);
	} catch {
		return { kind: "link", key: address, url: address };
	}
	for (const provider of providers) {
		const found = provider.recognise(url);
		if (found)
			return { ...found, provider: provider.id, providerName: provider.name, url: address };
	}
	const path = url.pathname.replace(/\/$/, "");
	return { kind: "link", key: `${url.hostname}${path}`, url: address };
}
