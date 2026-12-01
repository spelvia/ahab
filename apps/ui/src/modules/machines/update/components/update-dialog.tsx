import { ArrowUpCircle, Download, ExternalLink, LoaderCircle, RotateCw, Undo2 } from "lucide-react";
import type { ReactNode } from "react";

import type { Installation } from "@/shared/api/generated/ahab.schemas";
import { useTranslation } from "@/shared/i18n";
import { Button } from "@/shared/ui/button";
import {
	Dialog,
	DialogBody,
	DialogContent,
	DialogFooter,
	DialogHeader,
	DialogTitle,
} from "@/shared/ui/dialog";
import { Markdown } from "@/shared/ui/markdown";

/**
 * Before an update: from which version to which (and on which channel),
 * what is new in it, and what happens, in three steps.
 */
export function UpdateDialog({
	row,
	isServer,
	open,
	onOpenChange,
	pending,
	onUpdate,
}: {
	row: Installation;
	isServer: boolean;
	open: boolean;
	onOpenChange: (open: boolean) => void;
	pending: boolean;
	onUpdate: () => void;
}) {
	const { t } = useTranslation("machines");
	const to = row.target ?? "";
	const from = row.version ?? "?";
	return (
		<Dialog open={open} onOpenChange={onOpenChange}>
			<DialogContent size="md">
				<DialogHeader className="gap-3">
					<DialogTitle>{t("version.dialog.title", { name: row.name })}</DialogTitle>
					<div className="flex flex-wrap items-center gap-2 text-sm">
						<span className="text-muted-foreground font-mono">{from}</span>
						<span className="text-muted-foreground" aria-hidden>
							→
						</span>
						<span className="text-primary font-mono font-semibold">{to}</span>
						<span className="pill pill-muted">
							{t(`version.channel.${row.channel ?? "stable"}`)}
						</span>
					</div>
				</DialogHeader>
				<DialogBody className="gap-5">
					<section className="space-y-2">
						<div className="flex items-center justify-between gap-2">
							<h3 className="text-heading text-sm font-semibold">{t("version.dialog.whatsNew")}</h3>
							{row.targetUrl ? (
								<a
									href={row.targetUrl}
									target="_blank"
									rel="noreferrer"
									className="text-primary inline-flex items-center gap-1 text-xs underline-offset-4 hover:underline"
								>
									{t("version.releasePage")}
									<ExternalLink className="size-3" aria-hidden />
								</a>
							) : null}
						</div>
						{row.targetNotes ? (
							<div className="border-border bg-muted/30 max-h-64 overflow-y-auto rounded-lg border px-4 py-3">
								<Markdown text={row.targetNotes} className="markdown text-sm" />
							</div>
						) : (
							<p className="text-muted-foreground text-sm">{t("version.noNotes")}</p>
						)}
					</section>
					<section className="space-y-2">
						<h3 className="text-heading text-sm font-semibold">
							{t("version.dialog.whatHappens")}
						</h3>
						<ol className="space-y-2 text-sm">
							<Step icon={<Download />}>
								{isServer
									? t("version.dialog.download", { version: to })
									: t("version.dialog.downloadThrough", { version: to })}
							</Step>
							<Step icon={<RotateCw />}>
								{isServer ? t("version.dialog.restartServer") : t("version.dialog.restartMachine")}
							</Step>
							<Step icon={<Undo2 />}>{t("version.dialog.rollBack", { version: from })}</Step>
						</ol>
					</section>
				</DialogBody>
				<DialogFooter>
					<Button variant="ghost" onClick={() => onOpenChange(false)}>
						{t("version.dialog.notNow")}
					</Button>
					<Button disabled={pending} onClick={onUpdate}>
						{pending ? <LoaderCircle className="animate-spin" /> : <ArrowUpCircle />}
						{t("version.update", { version: to })}
					</Button>
				</DialogFooter>
			</DialogContent>
		</Dialog>
	);
}

function Step({ icon, children }: { icon: ReactNode; children: ReactNode }) {
	return (
		<li className="flex items-start gap-3">
			<span className="bg-muted text-muted-foreground mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-md [&_svg]:size-3.5">
				{icon}
			</span>
			<span className="text-muted-foreground pt-0.5">{children}</span>
		</li>
	);
}
