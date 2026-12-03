import { cn } from "cn";
import { CircleDot, GitBranch, GitPullRequest, Link2, Plus, Ticket, X } from "lucide-react";
import { useId, useState } from "react";

import { useBranches, useRepositories } from "@/modules/projects";
import { useReferences } from "@/modules/tasks/integration/api";
import { type LinkItem, linkItem } from "@/modules/tasks/integration/model";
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
		<section className="grid grid-cols-1 gap-1.5">
			<div className="flex min-h-7 items-center gap-2">
				<h3 tabIndex={-1} className="text-heading text-sm font-semibold outline-none">
					{t("integration.links")}
				</h3>
				{readOnly || adding ? null : (
					<Button
						type="button"
						size="sm"
						variant="ghost"
						className="ml-auto"
						onClick={() => onAddingChange(true)}
					>
						<Plus aria-hidden />
						<span aria-hidden>{t("panel.link")}</span>
						<span className="sr-only">{t("panel.addLink")}</span>
					</Button>
				)}
			</div>
			{links.list.error ? <p role="alert">{links.list.error.message}</p> : null}
			<ul className="-mx-1.5 grid grid-cols-1">
				{data?.source ? (
					<LinkRow
						item={linkItem(data.source.url)}
						label={t("integration.source", { provider: data.source.provider })}
						note={t("integration.sourceNote")}
					/>
				) : null}
				{data?.links.map((link) => {
					const remove = readOnly ? null : (
						<Button
							variant="ghost"
							size="icon-xs"
							type="button"
							aria-label={t("integration.unlink", { target: link.target })}
							disabled={links.remove.isPending}
							className="opacity-0 group-focus-within/link:opacity-100 group-hover/link:opacity-100 focus-visible:opacity-100 pointer-coarse:opacity-100"
							onClick={() =>
								links.remove.mutate({ id: taskId, link: link.id }, { onError: toastRefusal })
							}
						>
							<X />
						</Button>
					);
					if (link.kind === "branch") {
						const name = [link.repository, link.target].filter(Boolean).join(" · ");
						return (
							<li key={link.id} className={ROW}>
								<GitBranch aria-hidden className="text-muted-foreground size-4 shrink-0" />
								<span
									className="text-heading min-w-0 flex-1 truncate font-mono text-xs"
									title={name}
								>
									{name}
								</span>
								<span className="text-muted-foreground shrink-0 text-xs">
									{t("integration.branch")}
								</span>
								{remove}
							</li>
						);
					}
					return <LinkRow key={link.id} item={linkItem(link.target)} action={remove} />;
				})}
			</ul>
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

const ROW =
	"group/link hover:bg-accent/50 focus-within:bg-accent/50 flex min-h-8 min-w-0 items-center gap-2 rounded-md px-1.5 text-sm transition-colors pointer-coarse:min-h-10";

/** An issue, review or page: the tracker's icon and key, then where it lives. */
function LinkRow({
	item,
	label,
	note,
	action,
}: {
	item: LinkItem;
	/** The link's name, when not its kind and key. */
	label?: string;
	/** What it is, muted at the end (default: the provider). */
	note?: string;
	action?: React.ReactNode;
}) {
	const { t } = useTranslation("tasks");
	const Icon =
		item.kind === "review"
			? GitPullRequest
			: item.provider === "jira"
				? Ticket
				: item.kind === "issue"
					? CircleDot
					: Link2;
	const name =
		label ??
		(item.kind === "link"
			? item.key
			: t(item.kind === "review" ? "integration.reviewName" : "integration.issueName", {
					provider: item.providerName ?? "",
					key: item.key,
				}));
	return (
		<li className={ROW}>
			<Icon aria-hidden className="text-muted-foreground size-4 shrink-0" />
			<a
				className="text-heading focus-visible:ring-ring min-w-0 flex-1 truncate rounded underline-offset-2 outline-none hover:underline focus-visible:ring-2"
				href={item.url}
				target="_blank"
				rel="noreferrer"
				aria-label={name}
				title={item.url}
			>
				<span className={cn(item.kind !== "link" && "font-mono text-xs")}>{item.key}</span>
			</a>
			<span className="text-muted-foreground shrink-0 text-xs">
				{note ?? item.providerName ?? t("integration.web")}
			</span>
			{action}
		</li>
	);
}

const KIND_LABELS = {
	url: "integration.item",
	branch: "integration.branch",
	pullRequest: "integration.review",
} as const;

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
	const [kind, setKind] = useState<"url" | "branch" | "pullRequest">("url");
	const [repository, setRepository] = useState("");
	const [target, setTarget] = useState("");
	const options = useId();
	const repositories = useRepositories(projectId, kind === "branch");
	const branches = useBranches(projectId, repository || undefined, kind === "branch");
	const field = "border-input bg-background min-w-0 rounded-md border px-2 py-1.5 text-sm";
	return (
		<form
			className="bg-muted/40 grid gap-2 rounded-lg border p-3"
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
				{(["url", "branch", "pullRequest"] as const).map((value) => (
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
						{value === "branch" ? (
							<GitBranch aria-hidden />
						) : value === "url" ? (
							<Link2 aria-hidden />
						) : (
							<GitPullRequest aria-hidden />
						)}
						{t(KIND_LABELS[value])}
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
				{t(
					kind === "branch"
						? "integration.branchName"
						: kind === "url"
							? "integration.itemUrl"
							: "integration.reviewUrl",
				)}
				<input
					required
					autoFocus
					data-field-focus="links"
					className={field}
					type={kind === "branch" ? "text" : "url"}
					placeholder={kind === "url" ? t("integration.itemPlaceholder") : undefined}
					list={kind === "branch" ? options : undefined}
					value={target}
					onChange={(e) => setTarget(e.target.value)}
				/>
			</label>
			{kind === "url" && /^https?:\/\/\S+$/.test(target.trim()) ? (
				<Recognised item={linkItem(target.trim())} />
			) : null}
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

/** What the address will show as, while it is typed. */
function Recognised({ item }: { item: LinkItem }) {
	const { t } = useTranslation("tasks");
	if (!item.provider) return null;
	return (
		<p role="status" className="text-muted-foreground flex items-center gap-1.5 text-xs">
			{item.kind === "review" ? (
				<GitPullRequest aria-hidden className="size-3.5" />
			) : (
				<CircleDot aria-hidden className="size-3.5" />
			)}
			{t(item.kind === "review" ? "integration.reviewName" : "integration.issueName", {
				provider: item.providerName ?? "",
				key: item.key,
			})}
		</p>
	);
}
