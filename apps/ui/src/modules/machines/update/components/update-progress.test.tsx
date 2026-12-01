import { render, screen } from "@testing-library/react";
import { expect, it } from "vitest";

import { UpdateProgress } from "@/modules/machines/update/components/update-progress";

const run = (fields: object) => ({
	state: "running" as const,
	to: "0.1.0-rc.3",
	at: "2026-12-01T10:00:00Z",
	...fields,
});

it("fills as it downloads, with the megabytes so far and of how many", () => {
	render(
		<UpdateProgress
			to="0.1.0-rc.3"
			run={run({ step: "downloading", downloaded: 13 * 1024 * 1024, total: 52 * 1024 * 1024 })}
		/>,
	);
	expect(screen.getByText("Downloading 0.1.0-rc.3…")).toBeInTheDocument();
	expect(screen.getByText(/13\.0 of 52\.0 MB · 25%/)).toBeInTheDocument();
	expect(screen.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "25");
});

it("says each later step, its bar without an end", () => {
	const view = render(<UpdateProgress to="0.1.0-rc.3" run={run({ step: "verifying" })} />);
	expect(screen.getByText("Checking its SHA-256 and that it starts…")).toBeInTheDocument();
	expect(screen.getByRole("progressbar")).not.toHaveAttribute("aria-valuenow");
	view.rerender(<UpdateProgress to="0.1.0-rc.3" run={run({ step: "restarting" })} />);
	expect(screen.getByText("Restarting, and waiting for 0.1.0-rc.3 to answer…")).toBeInTheDocument();
	view.rerender(<UpdateProgress to="0.1.0-rc.3" />);
	expect(screen.getByText("Starting the update to 0.1.0-rc.3…")).toBeInTheDocument();
});
