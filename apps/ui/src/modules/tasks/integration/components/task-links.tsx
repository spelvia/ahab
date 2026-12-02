import { ExternalLink, GitBranch, GitPullRequest, Link2, Plus, X } from "lucide-react";
import { useId, useState } from "react";

import { useBranches, useRepositories } from "@/modules/projects";
import { useReferences } from "@/modules/tasks/integration/api";
import { useTranslation } from "@/shared/i18n";
import { Button } from "@/shared/ui/button";
import { toastError } from "@/shared/ui/toast";

export function TaskExternalLinks({ taskId, projectId }: { taskId: string; projectId: string }) {
	const { t } = useTranslation("tasks");
	const links = useReferences(taskId);
	const [adding, setAdding] = useState(false);
	const [kind, setKind] = useState<"branch" | "pullRequest">("branch");
	const [repository, setRepository] = useState("");
	const [target, setTarget] = useState("");
	const options = useId();
	const repositories = useRepositories(projectId, adding && kind === "branch");
	const branches = useBranches(projectId, repository || undefined, adding && kind === "branch");
	const data = links.list.data;
	const field = "border-input bg-background min-w-0 rounded-md border px-2 py-1.5 text-sm";
	const open = () => {
		setAdding(true);
		setTarget("");
		links.add.reset();
	};
	return (
		<section className="space-y-2 border-t pt-3">
			<header className="flex items-center justify-between gap-2">
				<h3 className="text-sm font-medium">{t("integration.links")}</h3>
				{!adding ? (
					<Button size="xs" variant="ghost" onClick={open}>
						<Plus />
						{t("integration.addLink")}
					</Button>
				) : null}
			</header>
			{links.list.error ? <p role="alert">{links.list.error.message}</p> : null}
			{data?.source ? (
				<a
					className="text-primary flex min-w-0 items-center gap-1.5 text-sm underline"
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
								className="text-primary min-w-0 flex-1 truncate underline"
								href={link.target}
								target="_blank"
								rel="noreferrer"
							>
								{link.target}
							</a>
						</>
					)}
					<Button
						variant="ghost"
						size="icon-xs"
						type="button"
						aria-label={t("integration.unlink", { target: link.target })}
						disabled={links.remove.isPending}
						onClick={() =>
							links.remove.mutate({ id: taskId, link: link.id }, { onError: toastError })
						}
					>
						<X />
					</Button>
				</div>
			))}
			{adding ? (
				<form
					className="grid gap-2"
					onSubmit={(e) => {
						e.preventDefault();
						if (!target.trim()) return;
						links.add.mutate(
							{
								id: taskId,
								data: {
									kind,
									target: target.trim(),
									repository: kind === "branch" ? repository : undefined,
								},
							},
							{ onSuccess: () => setAdding(false) },
						);
					}}
				>
					<label className="grid gap-1 text-xs">
						{t("integration.linkKind")}
						<select
							value={kind}
							className={field}
							onChange={(e) => {
								setKind(e.target.value as typeof kind);
								setTarget("");
								links.add.reset();
							}}
						>
							<option value="branch">{t("integration.branch")}</option>
							<option value="pullRequest">{t("integration.review")}</option>
						</select>
					</label>
					{kind === "branch" && repositories.data?.repositories.length ? (
						<label className="grid gap-1 text-xs">
							{t("integration.repository")}
							<select
								className={field}
								value={repository}
								onChange={(e) => {
									setRepository(e.target.value);
									setTarget("");
								}}
							>
								<option value="">{t("integration.projectFolder")}</option>
								{repositories.data.repositories
									.filter((repo) => repo.path && repo.path !== ".")
									.map((repo) => (
										<option value={repo.path} key={repo.path}>
											{repo.path}
										</option>
									))}
							</select>
						</label>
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
					{links.add.error ? (
						<p role="alert" className="text-destructive text-sm">
							{links.add.error.body?.errors?.[0]?.message ?? links.add.error.message}
						</p>
					) : null}
					<div className="flex gap-2">
						<Button size="sm" disabled={links.add.isPending || !target.trim()}>
							<Link2 />
							{t("integration.addLink")}
						</Button>
						<Button type="button" size="sm" variant="ghost" onClick={() => setAdding(false)}>
							{t("organization.cancel")}
						</Button>
					</div>
				</form>
			) : null}
		</section>
	);
}
