import { cn } from "cn";
import { ArrowUpCircle, CircleCheck, ExternalLink, TriangleAlert } from "lucide-react";
import { useEffect, useState } from "react";

import { useSetUpdateChannel, useUpdateMachine } from "@/modules/machines/update/api";
import { UpdateDialog } from "@/modules/machines/update/components/update-dialog";
import { UpdateProgress } from "@/modules/machines/update/components/update-progress";
import { useAhabUpdates } from "@/modules/machines/update/hooks";
import type { Installation } from "@/shared/api/generated/ahab.schemas";
import { useTranslation } from "@/shared/i18n";
import { Button } from "@/shared/ui/button";
import {
	Dialog,
	DialogBody,
	DialogContent,
	DialogDescription,
	DialogHeader,
	DialogTitle,
} from "@/shared/ui/dialog";
import { Markdown } from "@/shared/ui/markdown";

/**
 * A machine's Ahab and its update, on its page: the version it runs, the
 * newest release on its channel (its notes a click away), and Update (the
 * server's own computer updates the server), or what to do instead; an
 * update's progress, and why one failed; and which releases it takes.
 */
export function MachineVersion({ machineId }: { machineId: string }) {
	const { t } = useTranslation("machines");
	const { updates, server, serverRunning, startServer, starting, startError } = useAhabUpdates();
	const updateMachine = useUpdateMachine();
	const [asking, setAsking] = useState(false);
	const [notes, setNotes] = useState(false);
	const row = updates.data?.installations.find((item) => item.machineId === machineId);
	// Only the server's own update leaves the page without answers.
	const serverUpdating = row !== undefined && row === server && serverRunning;
	const silent = useSilentFor(serverUpdating ? updates.dataUpdatedAt : undefined, 3_000);
	if (!row) {
		return updates.isPending ? (
			<p className="text-muted-foreground text-sm">{t("version.loading")}</p>
		) : null;
	}
	const isServer = row === server;
	const running = (isServer && serverRunning) || row.run?.state === "running";
	const failed = !running && row.run?.state === "failed" ? row.run : undefined;
	const error = isServer ? startError : updateMachine.error?.message;
	const update = () => {
		if (!row.target) return;
		if (isServer) startServer(row.target);
		else updateMachine.mutate({ id: machineId });
	};

	return (
		<div className="border-border space-y-2 rounded-lg border px-4 py-3 text-sm">
			<div className="flex flex-wrap items-center gap-3">
				<p className="flex-1">
					<span className="font-mono">{row.version ?? "?"}</span>
					{row.target ? (
						<>
							{" → "}
							<button
								type="button"
								onClick={() => setNotes(true)}
								title={t("version.whatsNewIn", { version: row.target })}
								className="text-primary font-mono underline-offset-4 hover:underline"
							>
								{row.target}
							</button>
						</>
					) : null}
					<span className="text-muted-foreground ml-2 text-xs">
						{t(`version.role.${row.role}`)}
					</span>
				</p>
				{running ? null : row.how === "here" ? (
					<Button size="sm" onClick={() => setAsking(true)}>
						<ArrowUpCircle />
						{failed ? t("version.tryAgain") : t("version.update", { version: row.target })}
					</Button>
				) : row.how === "upToDate" ? (
					<span className="text-muted-foreground flex items-center gap-1 text-xs">
						<CircleCheck className="text-success size-3.5" aria-hidden />
						{row.run?.state === "done" ? t("version.updated") : t("version.upToDate")}
					</span>
				) : row.how === "offline" ? (
					<span className="text-muted-foreground text-xs">{t("version.whenOnline")}</span>
				) : row.how === "unknown" ? (
					<span className="text-muted-foreground text-xs">{t("version.unknown")}</span>
				) : null}
			</div>
			{running ? (
				<UpdateProgress
					run={
						// The server silent during its own update: it restarts.
						isServer && silent
							? {
									state: "running",
									to: row.run?.to ?? row.target ?? "",
									step: "restarting",
									at: row.run?.at ?? "",
								}
							: row.run?.state === "running"
								? row.run
								: undefined
					}
					to={row.run?.to ?? row.target ?? ""}
				/>
			) : null}
			{row.how === "command" && row.command ? (
				<p className="text-muted-foreground text-xs">{row.command}</p>
			) : null}
			{failed ? (
				<p className="text-destructive flex items-start gap-1.5 text-xs">
					<TriangleAlert className="mt-0.5 size-3.5 shrink-0" aria-hidden />
					<span>
						{t("version.failed", { version: failed.to })}
						{failed.message ? ` ${failed.message}` : ""}
					</span>
				</p>
			) : null}
			{error ? <p className="text-destructive text-xs">{error}</p> : null}
			<ChannelSwitch row={row} />
			{row.target ? (
				<ReleaseNotesDialog
					open={notes}
					onOpenChange={setNotes}
					version={row.target}
					notes={row.targetNotes}
					url={row.targetUrl}
				/>
			) : null}
			<UpdateDialog
				row={row}
				isServer={isServer}
				open={asking}
				onOpenChange={setAsking}
				pending={starting || updateMachine.isPending}
				onUpdate={() => {
					update();
					setAsking(false);
				}}
			/>
		</div>
	);
}

/** Which releases the machine takes: Stable or Pre-release, side by side. */
function ChannelSwitch({ row }: { row: Installation }) {
	const { t } = useTranslation("machines");
	const set = useSetUpdateChannel();
	const id = row.machineId;
	if (!id) return null;
	const pending = set.isPending ? set.variables?.data.channel : undefined;
	const current = pending ?? row.channel;
	const options = [
		["stable", t("version.channel.stable"), t("version.channel.stableHint")],
		["preRelease", t("version.channel.preRelease"), t("version.channel.preReleaseHint")],
	] as const;
	return (
		<div className="flex flex-wrap items-center gap-3 text-xs">
			<div
				role="radiogroup"
				aria-label={t("version.channel.label")}
				className="bg-muted inline-flex rounded-md p-0.5"
			>
				{options.map(([channel, label, hint]) => (
					<button
						key={channel}
						type="button"
						role="radio"
						aria-checked={current === channel}
						title={hint}
						disabled={set.isPending}
						onClick={() => {
							if (current !== channel) set.mutate({ id, data: { channel } });
						}}
						className={cn(
							"rounded px-3 py-1 font-medium transition-colors focus-visible:ring-ring focus-visible:ring-2 focus-visible:outline-none",
							current === channel
								? "bg-background text-foreground shadow-sm"
								: "text-muted-foreground hover:text-foreground",
						)}
					>
						{label}
					</button>
				))}
			</div>
			<span className="text-muted-foreground">
				{current === "preRelease"
					? t("version.channel.preReleaseHint")
					: t("version.channel.stableHint")}
			</span>
			{set.error ? <span className="text-destructive">{set.error.message}</span> : null}
		</div>
	);
}

/** What changed in the release a machine would be updated to. */
function ReleaseNotesDialog({
	open,
	onOpenChange,
	version,
	notes,
	url,
}: {
	open: boolean;
	onOpenChange: (open: boolean) => void;
	version: string;
	notes?: string | null;
	url?: string | null;
}) {
	const { t } = useTranslation("machines");
	return (
		<Dialog open={open} onOpenChange={onOpenChange}>
			<DialogContent size="lg">
				<DialogHeader>
					<DialogTitle>{t("version.whatsNewIn", { version })}</DialogTitle>
					<DialogDescription>
						{url ? (
							<a
								href={url}
								target="_blank"
								rel="noreferrer"
								className="text-primary inline-flex items-center gap-1 underline-offset-4 hover:underline"
							>
								{t("version.releasePage")}
								<ExternalLink className="size-3.5" aria-hidden />
							</a>
						) : null}
					</DialogDescription>
				</DialogHeader>
				<DialogBody className="overflow-y-auto">
					{notes ? (
						<Markdown text={notes} className="markdown text-sm" />
					) : (
						<p className="text-muted-foreground text-sm">{t("version.noNotes")}</p>
					)}
				</DialogBody>
			</DialogContent>
		</Dialog>
	);
}

/**
 * Whether the last answer (`at`, ms) is older than `ms`: a server that
 * restarts leaves its requests hanging rather than failing. Checked every
 * second while `at` is given.
 */
function useSilentFor(at: number | undefined, ms: number) {
	const [silent, setSilent] = useState(false);
	useEffect(() => {
		if (at === undefined) return;
		const check = () => setSilent(Date.now() - at > ms);
		const timer = setInterval(check, 1000);
		return () => {
			clearInterval(timer);
			setSilent(false);
		};
	}, [at, ms]);
	return silent;
}
