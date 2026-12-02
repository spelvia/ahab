import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { test as base } from "@playwright/test";

/**
 * Tests run in a browser paired with the server: with this
 * computer's credential, which the server writes into its data folder,
 * as the cookie a paired browser has.
 */
export const test = base.extend<{ paired: undefined }>({
	paired: [
		async ({ context, baseURL }, use) => {
			const file = fileURLToPath(new URL("../../target/e2e/credential", import.meta.url));
			const credential = readFileSync(file, "utf8").trim();
			await context.addCookies([
				{
					name: "ahab_device",
					value: credential,
					url: baseURL ?? "http://127.0.0.1",
					httpOnly: true,
					sameSite: "Lax",
				},
			]);
			// A pairing request left by another test (the pairing screen's) would
			// show its toast over this one's page: refuse any still waiting.
			const waiting = await context.request.get("/api/v1/pairing-requests");
			if (waiting.ok()) {
				const body = (await waiting.json()) as { items?: { id: string }[] } | { id: string }[];
				const requests = Array.isArray(body) ? body : (body.items ?? []);
				await Promise.all(
					requests.map((request) =>
						context.request.post(`/api/v1/pairing-requests/${request.id}/deny`),
					),
				);
			}
			await use(undefined);
		},
		{ auto: true },
	],
});

export { expect } from "@playwright/test";
