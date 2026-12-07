import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import type { PropsWithChildren } from "react";
import { expect, it } from "vitest";

import { useProjectLayout } from "@/modules/projects/layout/api";
import { clientProjectLayout } from "@/shared/preferences/store";
import { mockServer } from "@/testing/mock-server";

const updatedAt = "2026-11-24T00:00:00Z";

function mount(project: string) {
	const client = new QueryClient();
	const wrapper = ({ children }: PropsWithChildren) => (
		<QueryClientProvider client={client}>{children}</QueryClientProvider>
	);
	return renderHook(() => useProjectLayout(project, "desktop"), { wrapper });
}

it("starts from the server's layout, then keeps this client's own", async () => {
	const project = "client-own";
	const url = `*/api/v1/projects/${project}/layouts/desktop`;
	let puts = 0;
	mockServer.use(
		http.get(url, () => HttpResponse.json({ layout: { tiles: 1 }, revision: 4, updatedAt })),
		http.put(url, () => {
			puts += 1;
			return HttpResponse.json({});
		}),
	);
	const first = mount(project);
	await waitFor(() => expect(first.result.current.layout?.layout).toEqual({ tiles: 1 }));
	first.result.current.stage?.({ tiles: 2 }, 4);
	expect(await first.result.current.save({ tiles: 2 }, 4)).toBe(5);
	first.unmount();
	// Another client saving changes nothing here: this client's layout wins.
	mockServer.use(
		http.get(url, () => HttpResponse.json({ layout: { tiles: 9 }, revision: 9, updatedAt })),
	);
	const reopened = mount(project);
	expect(reopened.result.current.layout).toEqual({ layout: { tiles: 2 }, revision: 5 });
	expect(clientProjectLayout(`project:${project}:desktop`)?.layout).toEqual({ tiles: 2 });
	expect(puts).toBe(0);
});

it("starts empty when the server has no layout", async () => {
	const project = "client-new";
	mockServer.use(
		http.get(`*/api/v1/projects/${project}/layouts/desktop`, () =>
			HttpResponse.json(
				{ title: "Not found", status: 404, code: "layout_not_found" },
				{ status: 404 },
			),
		),
	);
	const view = mount(project);
	await waitFor(() => expect(view.result.current.layout).toBeNull());
	expect(view.result.current.failed).toBe(false);
});
