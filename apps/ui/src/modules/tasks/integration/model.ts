/**
 * What a linked address is, read from its URL alone. A plain link until a
 * plugin's tracker (GitHub, GitLab, Jira) joins the providers and knows it.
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

export interface LinkProvider {
	id: string;
	name: string;
	/** The item at the address, or nothing when it is not this provider's. */
	recognise: (url: URL) => Omit<LinkItem, "provider" | "providerName" | "url"> | null;
}

// Trackers (GitHub, GitLab, Jira) come with their plugins.
const LINK_PROVIDERS: LinkProvider[] = [];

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
