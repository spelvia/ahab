import { cn } from "cn";
import { ChevronRight } from "lucide-react";
import { useState } from "react";

import { useReleaseNotes } from "@/modules/platform/release/api";
import { grouped, isCandidate, type Order, sorted } from "@/modules/platform/release/model";
import type { ReleaseNotes as Notes } from "@/shared/api/generated/ahab.schemas";
import { useTranslation } from "@/shared/i18n";
import { Markdown } from "@/shared/ui/markdown";

const select =
	"border-input bg-background focus-visible:ring-ring/50 h-8 rounded-md border px-2 text-sm outline-none focus-visible:ring-[3px]";

/**
 * Settings → About's changelog: each version's release notes. By default
 * grouped by the release they lead to (0.1.0's candidates under 0.1.0),
 * newest first; every group and version folds, and only the version the
 * server runs starts open.
 */
export function ReleaseNotes() {
	const { t } = useTranslation("shell");
	const notes = useReleaseNotes();
	const [order, setOrder] = useState<Order>("newest");
	const [group, setGroup] = useState<"release" | "none">("release");
	const items = notes.data?.items ?? [];

	return (
		<section className="space-y-3">
			<div className="flex flex-wrap items-center gap-2">
				<h2 className="text-heading flex-1 text-base font-semibold">
					{t("settings.about.changelog")}
				</h2>
				<select
					aria-label={t("settings.about.groupBy")}
					className={select}
					value={group}
					onChange={(event) => setGroup(event.target.value as "release" | "none")}
				>
					<option value="release">{t("settings.about.groupByRelease")}</option>
					<option value="none">{t("settings.about.groupByNone")}</option>
				</select>
				<select
					aria-label={t("settings.about.sortBy")}
					className={select}
					value={order}
					onChange={(event) => setOrder(event.target.value as Order)}
				>
					<option value="newest">{t("settings.about.newestFirst")}</option>
					<option value="oldest">{t("settings.about.oldestFirst")}</option>
				</select>
			</div>
			{notes.isPending ? (
				<p className="text-muted-foreground text-sm">{t("settings.about.changelogLoading")}</p>
			) : notes.isError ? (
				<p className="text-muted-foreground text-sm">{t("settings.about.changelogFailed")}</p>
			) : group === "release" ? (
				<div className="border-border divide-border divide-y border-y">
					{grouped(items, order).map((release) => (
						<Fold
							key={release.release}
							open={release.current}
							summary={
								<>
									<span className="font-mono font-semibold">{release.release}</span>
									<span className="text-muted-foreground text-xs font-normal">
										{release.released
											? t("settings.about.released")
											: t("settings.about.candidatesOnly", { count: release.items.length })}
									</span>
								</>
							}
						>
							<div className="border-border ml-5 divide-y border-l pl-3">
								{release.items.map((item) => (
									<Version key={item.version} item={item} />
								))}
							</div>
						</Fold>
					))}
				</div>
			) : (
				<div className="border-border divide-border divide-y border-y">
					{sorted(items, order).map((item) => (
						<Version key={item.version} item={item} />
					))}
				</div>
			)}
		</section>
	);
}

/** One version: its number, what it is, and its notes when open. */
function Version({ item }: { item: Notes }) {
	const { t } = useTranslation("shell");
	return (
		<Fold
			open={item.current}
			summary={
				<>
					<span className="font-mono">{item.version}</span>
					<span className="text-muted-foreground text-xs font-normal">
						{isCandidate(item.version)
							? t("settings.about.candidate")
							: t("settings.about.release")}
					</span>
					{item.current ? (
						<span className="text-primary text-xs font-medium">
							{t("settings.about.thisVersion")}
						</span>
					) : null}
				</>
			}
		>
			<Markdown text={item.notes} className="markdown max-w-3xl pb-3 pl-5 text-sm" />
		</Fold>
	);
}

/** A row that folds, open at first when `open`. */
function Fold({
	open,
	summary,
	children,
}: {
	open: boolean;
	summary: React.ReactNode;
	children: React.ReactNode;
}) {
	const [shown, setShown] = useState(open);
	return (
		<div className="py-1">
			<button
				type="button"
				aria-expanded={shown}
				onClick={() => setShown(!shown)}
				className="hover:bg-accent/50 focus-visible:ring-ring flex w-full items-baseline gap-2 rounded-md px-1 py-1.5 text-left text-sm font-medium outline-none focus-visible:ring-2"
			>
				<ChevronRight
					aria-hidden
					className={cn(
						"text-muted-foreground size-3.5 shrink-0 self-center transition-transform",
						shown && "rotate-90",
					)}
				/>
				{summary}
			</button>
			{shown ? <div className="pt-1">{children}</div> : null}
		</div>
	);
}
