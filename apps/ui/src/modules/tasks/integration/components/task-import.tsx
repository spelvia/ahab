import { cn } from "cn";
import { FileUp } from "lucide-react";
import { useState } from "react";

import { useImportIssues } from "@/modules/tasks/integration/api";
import { ApiError } from "@/shared/api/fetch";
import { useTranslation } from "@/shared/i18n";
import { Button } from "@/shared/ui/button";
import {
	Dialog,
	DialogBody,
	DialogHeader,
	DialogContent,
	DialogFooter,
	DialogTitle,
} from "@/shared/ui/dialog";
import { toast } from "@/shared/ui/toast";

const field =
	"border-input bg-background placeholder:text-muted-foreground focus-visible:ring-ring rounded-md border px-2 py-1.5 text-sm focus-visible:ring-2";
type Provider = "github" | "gitlab" | "jira";
/** Importing issues from an export, opened from the toolbar's ⋯ menu. */
export function TaskIssueImport({
	projectId,
	open,
	onOpenChange: setOpen,
}: {
	projectId: string;
	open: boolean;
	onOpenChange: (open: boolean) => void;
}) {
	const { t } = useTranslation("tasks");
	const [provider, setProvider] = useState<Provider>("github");
	const [site, setSite] = useState("");
	const [file, setFile] = useState<File | null>(null);
	const [reading, setReading] = useState(false);
	const [error, setError] = useState("");
	const change = useImportIssues(projectId);
	function close() {
		if (reading || change.isPending) return;
		setOpen(false);
		setFile(null);
		setError("");
		change.reset();
	}
	async function submit() {
		if (!file || reading || change.isPending) return;
		if (file.size > 1_000_000) {
			setError(t("integration.fileSize"));
			return;
		}
		setReading(true);
		setError("");
		try {
			const content = await file.text();
			const result = await change.mutateAsync({
				project: projectId,
				data: { provider, content, site: provider === "jira" ? site : undefined },
			});
			toast(t("integration.imported", { created: result.created, skipped: result.skipped }));
			setFile(null);
			setOpen(false);
		} catch (reason) {
			setError(
				reason instanceof ApiError
					? (reason.body?.errors?.[0]?.message ?? reason.message)
					: reason instanceof Error
						? reason.message
						: t("integration.failed"),
			);
		} finally {
			setReading(false);
		}
	}
	return (
		<>
			<Dialog
				open={open}
				onOpenChange={(next) => {
					if (!next) close();
				}}
			>
				<DialogContent size="md">
					<DialogHeader>
						<DialogTitle>{t("integration.import")}</DialogTitle>
					</DialogHeader>
					<form
						onSubmit={(e) => {
							e.preventDefault();
							void submit();
						}}
						className="flex min-h-0 flex-col"
					>
						<DialogBody>
							<div
								role="radiogroup"
								aria-label={t("integration.provider")}
								className="flex w-fit rounded-md border p-0.5"
							>
								{(["github", "gitlab", "jira"] as const).map((p) => (
									<button
										key={p}
										type="button"
										role="radio"
										aria-checked={provider === p}
										onClick={() => {
											setProvider(p);
											setFile(null);
											setError("");
										}}
										className={cn(
											"focus-visible:ring-ring h-7 rounded px-3 text-sm outline-none focus-visible:ring-2 pointer-coarse:h-8",
											provider === p
												? "bg-accent text-heading"
												: "text-muted-foreground hover:text-foreground",
										)}
									>
										{t(`integration.${p}`)}
									</button>
								))}
							</div>
							<p className="text-muted-foreground text-sm">{t(`integration.help.${provider}`)}</p>
							{provider === "github" ? (
								<code className="bg-muted rounded px-2 py-1.5 font-mono text-xs break-words select-all">
									gh issue list --state all --limit 250 --json title,body,state,url &gt; issues.json
								</code>
							) : null}
							{provider === "jira" ? (
								<label className="grid gap-1 text-xs">
									{t("integration.site")}
									<input
										className={field}
										type="url"
										placeholder="https://example.atlassian.net"
										value={site}
										onChange={(e) => setSite(e.target.value)}
									/>
								</label>
							) : null}
							<div className="grid gap-1 text-xs">
								<span aria-hidden>{t("integration.file")}</span>
								<label className="has-[:focus-visible]:ring-ring hover:border-input flex h-9 cursor-pointer items-center gap-2 rounded-md border px-1.5 has-[:focus-visible]:ring-2">
									<input
										required
										key={provider}
										aria-label={t("integration.file")}
										className="sr-only"
										type="file"
										accept={provider === "github" ? ".json,application/json" : ".csv,text/csv"}
										onChange={(e) => {
											setFile(e.target.files?.[0] ?? null);
											setError("");
										}}
									/>
									<span className="bg-accent text-foreground inline-flex h-6 shrink-0 items-center gap-1.5 rounded px-2 font-medium">
										<FileUp aria-hidden className="size-3.5" />
										{t("integration.chooseFile")}
									</span>
									<span
										className={cn(
											"min-w-0 truncate",
											file ? "text-foreground" : "text-muted-foreground",
										)}
									>
										{file?.name ?? t("integration.noFile")}
									</span>
								</label>
							</div>
							{error ? (
								<p role="alert" className="text-destructive text-sm">
									{error}
								</p>
							) : null}
						</DialogBody>
						<DialogFooter>
							<Button type="button" variant="ghost" disabled={reading} onClick={close}>
								{t("organization.cancel")}
							</Button>
							<Button disabled={!file || reading || change.isPending}>
								{t("integration.import")}
							</Button>
						</DialogFooter>
					</form>
				</DialogContent>
			</Dialog>
		</>
	);
}
