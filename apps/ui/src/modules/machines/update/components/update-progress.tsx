import type { InstallationUpdate } from "@/shared/api/generated/ahab.schemas";
import { formatNumber, useTranslation } from "@/shared/i18n";

const MB = 1024 * 1024;

/** Bytes in megabytes, one decimal. */
function mb(bytes: number) {
	return formatNumber(bytes / MB, { maximumFractionDigits: 1, minimumFractionDigits: 1 });
}

/**
 * A running update: its step in words, and a bar that fills as it
 * downloads (the bytes so far, of how many), then moves without an end for
 * the steps that have none to count.
 */
export function UpdateProgress({ run, to }: { run?: InstallationUpdate; to: string }) {
	const { t } = useTranslation("machines");
	const step = run?.step ?? "starting";
	const downloaded = run?.downloaded ?? undefined;
	const total = run?.total ?? undefined;
	const counting = (step === "downloading" || step === "preparing") && downloaded !== undefined;
	const share = counting && total ? Math.min(1, downloaded / total) : undefined;
	const label = t(`version.progress.${step in STEPS ? (step as Step) : "unknown"}`, {
		version: to,
	});
	const amount = counting
		? total
			? t("version.progress.ofMb", { done: mb(downloaded), total: mb(total) })
			: t("version.progress.mb", { done: mb(downloaded) })
		: undefined;
	return (
		<div className="space-y-1.5" role="status">
			<div className="flex items-baseline justify-between gap-3 text-xs">
				<span className="text-foreground">{label}</span>
				{amount ? (
					<span className="text-muted-foreground font-mono tabular-nums">
						{amount}
						{share !== undefined ? ` · ${formatNumber(share, { style: "percent" })}` : null}
					</span>
				) : null}
			</div>
			<div
				className="bg-muted relative h-1.5 overflow-hidden rounded-full"
				role="progressbar"
				aria-label={label}
				aria-valuemin={0}
				aria-valuemax={100}
				aria-valuenow={share !== undefined ? Math.round(share * 100) : undefined}
			>
				{share !== undefined ? (
					<div
						className="bg-primary h-full rounded-full transition-[width] duration-300 ease-out"
						style={{ width: `${share * 100}%` }}
					/>
				) : (
					<div className="loading-bar bg-primary h-full w-1/3 rounded-full" />
				)}
			</div>
		</div>
	);
}

const STEPS = {
	starting: true,
	preparing: true,
	downloading: true,
	verifying: true,
	installing: true,
	restarting: true,
} as const;
type Step = keyof typeof STEPS;
