import { cn } from "cn";
import { ExternalLink, GitBranch, GitPullRequest, Link2, X } from "lucide-react";
import { useId, useState } from "react";

import { useBranches, useRepositories } from "@/modules/projects";
import { useReferences } from "@/modules/tasks/integration/api";
import { useTranslation } from "@/shared/i18n";
import { Button } from "@/shared/ui/button";
import { Picker } from "@/shared/ui/picker";
import { toastRefusal } from "@/shared/ui/toast";

/**
 * A task's links: its source issue, branches and reviews. Nothing shows
 * while there are none and none is being added; `adding` opens the form
 * (from the panel's action row).
 */
export function TaskExternalLinks({
	taskId,
	projectId,
	adding,
	onAddingChange,
	readOnly = false,
}: {
	taskId: string;
	projectId: string;
	adding: boolean;
	onAddingChange: (adding: boolean) => void;
	/** Links show, but none is removed. */
	readOnly?: boolean;
}) {
	const { t } = useTranslation("tasks");
	const links = useReferences(taskId);
	const data = links.list.data;
	if (!adding && !links.list.error && !data?.source && !data?.links.length) return null;
	return (
		<section className="grid gap-2">
			<h3 className="text-heading text-sm font-semibold">{t("integration.links")}</h3>
			{links.list.error ? <p role="alert">{links.list.error.message}</p> : null}
			{data?.source ? (
				<a
					className="text-heading flex min-w-0 items-center gap-1.5 text-sm underline-offset-2 hover:underline"
					href={data.source.url}
					target="_blank"
					rel="noreferrer"
				>
					<ExternalLink className="size-3.5 shrink-0" />
					<span className="truncate">
						{t("integration.source", { provider: data.source.provider })}
					</span>
				</a>
			) : null}
			{data?.links.map((link) => (
				<div key={link.id} className="flex min-w-0 items-center gap-2 text-sm">
					{link.kind === "branch" ? (
						<>
							<GitBranch aria-hidden className="text-muted-foreground size-3.5 shrink-0" />
							<span
								className="flex-1 truncate font-mono text-xs"
								title={[link.repository, link.target].filter(Boolean).join(" · ")}
							>
								{[link.repository, link.target].filter(Boolean).join(" · ")}
							</span>
						</>
					) : (
						<>
							<GitPullRequest aria-hidden className="text-muted-foreground size-3.5 shrink-0" />
							<a
								className="text-heading min-w-0 flex-1 truncate underline-offset-2 hover:underline"
								href={link.target}
								target="_blank"
								rel="noreferrer"
							>
								{link.target}
							</a>
						</>
					)}
					{readOnly ? null : (
						<Button
							variant="ghost"
							size="icon-xs"
							type="button"
							aria-label={t("integration.unlink", { target: link.target })}
							disabled={links.remove.isPending}
							onClick={() =>
								links.remove.mutate({ id: taskId, link: link.id }, { onError: toastRefusal })
							}
						>
							<X />
						</Button>
					)}
				</div>
			))}
			{adding ? (
				<LinkForm
					taskId={taskId}
					projectId={projectId}
					add={links.add}
					close={() => {
						links.add.reset();
						onAddingChange(false);
					}}
				/>
			) : null}
		</section>
	);
}

/** Adding a link: a fresh form each time it opens. */
function LinkForm({
	taskId,
	projectId,
	add,
	close,
}: {
	taskId: string;
	projectId: string;
	add: ReturnType<typeof useReferences>["add"];
	close: () => void;
}) {
	const { t } = useTranslation("tasks");
	const [kind, setKind] = useState<"branch" | "pullRequest">("branch");
	const [repository, setRepository] = useState("");
	const [target, setTarget] = useState("");
	const options = useId();
	const repositories = useRepositories(projectId, kind === "branch");
	const branches = useBranches(projectId, repository || undefined, kind === "branch");
	const field = "border-input bg-background min-w-0 rounded-md border px-2 py-1.5 text-sm";
	return (
		<form
			className="grid gap-2"
			onKeyDown={(e) => {
				if (e.key !== "Escape") return;
				// Esc closes the form, not the panel around it.
				e.preventDefault();
				e.stopPropagation();
				close();
			}}
			onSubmit={(e) => {
				e.preventDefault();
				if (!target.trim()) return;
				add.mutate(
					{
						id: taskId,
						data: {
							kind,
							target: target.trim(),
							repository: kind === "branch" ? repository : undefined,
						},
					},
					{ onSuccess: () => close() },
				);
			}}
		>
			<div
				role="radiogroup"
				aria-label={t("integration.linkKind")}
				className="flex w-fit rounded-md border p-0.5"
			>
				{(["branch", "pullRequest"] as const).map((value) => (
					<button
						key={value}
						type="button"
						role="radio"
						aria-checked={kind === value}
						onClick={() => {
							setKind(value);
							setTarget("");
							add.reset();
						}}
						className={cn(
							"focus-visible:ring-ring flex h-7 items-center gap-1.5 rounded px-2 text-xs outline-none focus-visible:ring-2 [&_svg]:size-3.5",
							kind === value
								? "bg-accent text-heading"
								: "text-muted-foreground hover:text-foreground",
						)}
					>
						{value === "branch" ? <GitBranch aria-hidden /> : <GitPullRequest aria-hidden />}
						{t(value === "branch" ? "integration.branch" : "integration.review")}
					</button>
				))}
			</div>
			{kind === "branch" && repositories.data?.repositories.length ? (
				<Picker
					label={t("integration.repository")}
					value={repository}
					className="w-fit"
					options={[
						{ value: "", label: t("integration.projectFolder") },
						...repositories.data.repositories
							.filter((repo) => repo.path && repo.path !== ".")
							.map((repo) => ({ value: repo.path, label: repo.path })),
					]}
					onChange={(value) => {
						setRepository(value);
						setTarget("");
					}}
				/>
			) : null}
			<label className="grid gap-1 text-xs">
				{t(kind === "branch" ? "integration.branchName" : "integration.reviewUrl")}
				<input
					required
					autoFocus
					className={field}
					type={kind === "branch" ? "text" : "url"}
					list={kind === "branch" ? options : undefined}
					value={target}
					onChange={(e) => setTarget(e.target.value)}
				/>
			</label>
			{kind === "branch" ? (
				<datalist id={options}>
					{branches.data?.local.map((branch) => (
						<option key={branch.name} value={branch.name} />
					))}
				</datalist>
			) : null}
			{add.error ? (
				<p role="alert" className="text-destructive text-sm">
					{add.error.body?.errors?.[0]?.message ?? add.error.message}
				</p>
			) : null}
			<div className="flex gap-2">
				<Button size="sm" disabled={add.isPending || !target.trim()}>
					<Link2 />
					{t("integration.addLink")}
				</Button>
				<Button type="button" size="sm" variant="ghost" onClick={() => close()}>
					{t("organization.cancel")}
				</Button>
			</div>
		</form>
	);
}
