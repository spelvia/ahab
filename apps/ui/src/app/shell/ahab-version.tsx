import { useNavigate } from "@tanstack/react-router";
import { cn } from "cn";
import { ArrowUpCircle, LoaderCircle, TriangleAlert } from "lucide-react";

import { useAhabUpdates } from "@/modules/machines";
import { useServerVersion } from "@/modules/platform";
import { useTranslation } from "@/shared/i18n";
import { statusItemClass } from "@/shared/ui/status-bar";

/**
 * The status bar's right end (and a phone's status sheet): the version the
 * server runs, marked when there is news (a newer release, an update
 * running or failed). It opens the server's machine page, where it is
 * updated (the Machines list updates them all).
 */
export function AhabVersionItem({ className }: { className?: string }) {
	const { t } = useTranslation("shell");
	const navigate = useNavigate();
	const { updates, server, serverRunning } = useAhabUpdates();
	const fallback = useServerVersion();
	const version = server?.version ?? fallback;
	if (!version) return null;
	const failed = !serverRunning && server?.run?.state === "failed" ? server.run : undefined;
	const checkFailed = updates.data?.checkFailed;

	const [icon, title, tone] = serverRunning
		? [
				<LoaderCircle key="i" className="size-3.5 animate-spin" aria-hidden />,
				t("ahabVersion.updating", { version: server?.target ?? server?.run?.to ?? "" }),
				"text-primary",
			]
		: failed
			? [
					<TriangleAlert key="i" className="size-3.5" aria-hidden />,
					`${t("ahabVersion.updateFailed", { version: failed.to })}: ${failed.message ?? ""}`,
					"text-destructive",
				]
			: server?.target
				? [
						<ArrowUpCircle key="i" className="size-3.5" aria-hidden />,
						t("ahabVersion.newerTitle", { version: server.target, current: version }),
						"text-primary hover:text-primary",
					]
				: checkFailed
					? [
							<TriangleAlert key="i" className="text-warning size-3" aria-hidden />,
							t("ahabVersion.failedTitle", { version, reason: checkFailed }),
							"",
						]
					: [null, t("ahabVersion.openMachine", { version }), ""];

	return (
		<button
			type="button"
			onClick={() =>
				void (server?.machineId
					? navigate({
							to: "/settings/machines/$id",
							params: { id: server.machineId },
							hash: "version",
						})
					: navigate({ to: "/settings/machines" }))
			}
			title={title}
			aria-label={title}
			className={cn(statusItemClass, "px-2", tone, className)}
		>
			{icon}
			{version}
		</button>
	);
}
