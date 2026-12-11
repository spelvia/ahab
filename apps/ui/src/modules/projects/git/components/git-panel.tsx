import { FolderOpen, GitCompareArrows } from "lucide-react";
import { type ComponentType, type ReactNode, useMemo, useState } from "react";

import { useBranches } from "@/modules/projects/git/api";
import { type GitOpeners, GitView } from "@/modules/projects/git/components/git-view";
import { BranchPage, RefHeader } from "@/modules/projects/git/components/ref-pages";
import {
	AboutSection,
	BranchesSection,
	CompareForm,
	type RefTarget,
	RepositoryHeaderBar,
	apiPath,
	defaultBase,
} from "@/modules/projects/git/components/repository-detail";
import { RepositoryList } from "@/modules/projects/git/components/repository-list";
import {
	checkoutOf,
	type Comparison,
	repositoryCards,
	withOwn,
} from "@/modules/projects/git/model";
import type { GitRepository, Project } from "@/shared/api/generated/ahab.schemas";
import { useTranslation } from "@/shared/i18n";
import { Button } from "@/shared/ui/button";

/**
 * The Git panel: the project's repositories as cards, and a repository's
 * own page (its checkout's changes, compare, branches, worktrees, graph
 * and stashes). A project that is one repository opens its page at once.
 */
export function GitPanel({
	project,
	repository,
	repositories: nested,
	inside,
	onChooseRepository,
	edited,
	onOpenDiff,
	onOpenFile,
	onCompare,
	checkoutActions,
	reveal,
	reviews,
}: {
	/**
	 * A branch's page to show, asked from elsewhere (a task's branch): on the
	 * checkout at `repository` (`""` for the project's folder); `at` tells
	 * one ask from the next.
	 */
	reveal?: { repository: string; branch: string; at: number };
	project: Project;
	/** The current checkout (the status bar's); absent for the project's own folder. */
	repository?: string;
	/** The repositories inside the project's folder (nested in it, when it is one). */
	repositories: GitRepository[];
	/** The project's folder is a repository itself. */
	inside: boolean;
	onChooseRepository?: (path: string) => void;
	edited?: readonly string[];
	/** Opens a comparison as a window of its own. */
	onCompare: (comparison: Comparison) => void;
	/** Buttons for a repository or one of its worktrees (Pin, from language tooling). */
	checkoutActions?: CheckoutActions;
	/** The project's reviews, listed on a repository's page (from the reviews module). */
	reviews?: ReactNode;
} & GitOpeners) {
	// A folder that is a repository lists itself first, as the project.
	const repositories = useMemo(
		() =>
			withOwn(nested, inside, {
				path: "",
				branch: null,
				repository: "",
				kind: "project",
			} as GitRepository),
		[nested, inside],
	);
	const cards = useMemo(() => repositoryCards(repositories), [repositories]);
	// The repository whose page is open: the current one's, when only one.
	const [opened, setOpened] = useState<string | null>(() =>
		cards.length === 1 ? (cards[0]?.repository ?? null) : null,
	);
	// A branch asked for opens its repository, then the branch's page.
	const [revealed, setRevealed] = useState<number>();
	const revealIn = reveal
		? (cards.find((item) =>
				item.checkouts.some((checkout) => checkout.path === reveal.repository),
			) ?? cards.find((item) => item.repository === reveal.repository))
		: undefined;
	if (reveal && revealIn && revealed !== reveal.at) {
		setRevealed(reveal.at);
		setOpened(revealIn.repository);
	}
	const branchPage = (at: string): RefTarget | undefined =>
		reveal && revealed === reveal.at && revealIn?.repository === at
			? { kind: "branch", name: reveal.branch, remote: false }
			: undefined;
	if (inside && !nested.length)
		return (
			<RepositoryPage
				key={`:${revealed ?? ""}`}
				initialPage={branchPage("")}
				project={project}
				name={project.name}
				current={repository}
				onChooseRepository={onChooseRepository}
				edited={edited}
				onOpenDiff={onOpenDiff}
				onOpenFile={onOpenFile}
				onCompare={onCompare}
				reviews={reviews}
			/>
		);
	const card = cards.find((item) => item.repository === opened);
	if (!card)
		return <RepositoryList project={project} repositories={repositories} onOpen={setOpened} />;
	const holdsCurrent = card.checkouts.some((checkout) => checkout.path === (repository ?? ""));
	return (
		<RepositoryPage
			key={`${card.repository}:${revealIn?.repository === card.repository ? (revealed ?? "") : ""}`}
			initialPage={branchPage(card.repository)}
			project={project}
			repository={card.repository || undefined}
			name={card.name || project.name}
			current={holdsCurrent ? repository : card.repository || undefined}
			onBack={cards.length > 1 ? () => setOpened(null) : undefined}
			known={new Set(repositories.map((item) => item.path))}
			onChooseRepository={onChooseRepository}
			edited={edited}
			onOpenDiff={onOpenDiff}
			onOpenFile={onOpenFile}
			onCompare={onCompare}
			checkoutActions={checkoutActions}
			reviews={reviews}
		/>
	);
}

type CheckoutActions = ComponentType<{
	projectId: string;
	repository: string;
	worktree: string | null;
}>;

function RepositoryPage({
	project,
	repository,
	name,
	current,
	onBack,
	known,
	onChooseRepository,
	edited,
	onOpenDiff,
	onOpenFile,
	onCompare,
	checkoutActions: Actions,
	initialPage,
	reviews,
}: {
	project: Project;
	/** The repository's folder; absent for the project's own. */
	repository?: string;
	name: string;
	/** The checkout to start on. */
	current?: string;
	onBack?: () => void;
	/** The checkouts the status bar can follow (found in the project's folder). */
	known?: ReadonlySet<string>;
	onChooseRepository?: (path: string) => void;
	edited?: readonly string[];
	onCompare: (comparison: Comparison) => void;
	checkoutActions?: CheckoutActions;
	/** A branch's or checkout's page to start on (the status bar's branch). */
	initialPage?: RefTarget;
	reviews?: ReactNode;
} & GitOpeners) {
	const { t } = useTranslation("projects");
	// The repository's own checkout (or the current one): what its overview
	// lists branches from and compares in.
	const checkout = current;
	const [asked, setPage] = useState<RefTarget | null>(initialPage ?? null);
	const [comparing, setComparing] = useState(false);
	const branches = useBranches(project.id, checkout);
	// A local branch checked out somewhere shows that checkout, as the list does.
	const holder =
		asked?.kind === "branch" && !asked.remote
			? checkoutOf(branches.data, asked.name, checkout)
			: undefined;
	const page: RefTarget | null =
		asked?.kind === "branch" && holder !== undefined
			? { kind: "checkout", path: holder, branch: asked.name }
			: asked;
	const base = branches.data ? defaultBase(branches.data) : undefined;
	const nameOf = (at: string | undefined) => (at && at !== repository ? at : name);
	const compare = (head: string | undefined, at = checkout) => {
		if (!base) return;
		// A branch is compared where it is checked out, so its uncommitted files count.
		const held = head ? checkoutOf(branches.data, head, checkout) : undefined;
		const where = held === undefined ? at : apiPath(held);
		onCompare({ repository: where, name: nameOf(where), base, head, mode: "pullRequest" });
	};
	const open = (target: RefTarget) => {
		setPage(target);
		// The status bar follows a checkout opened here, when it is in the folder.
		if (target.kind === "checkout" && known?.has(target.path)) onChooseRepository?.(target.path);
	};
	const back = () => setPage(null);
	if (page?.kind === "checkout") {
		const at = apiPath(page.path);
		const folder = page.path || name;
		return (
			<div className="flex min-h-0 flex-1 flex-col">
				<RefHeader
					repositoryName={name}
					name={page.branch ?? folder}
					kind={page.path && page.path !== repository ? "worktree" : "checkout"}
					folder={folder}
					onBack={back}
					actions={
						<>
							{Actions && repository ? (
								<Actions
									projectId={project.id}
									repository={repository}
									worktree={at && at !== repository ? at : null}
								/>
							) : null}
							{/* Its branch compared counts its files as they are; without one, its files. */}
							{page.branch ? null : (
								<Button
									size="icon-xs"
									variant="ghost"
									onClick={() => compare(undefined, at)}
									aria-label={t("gitPanel.compareWorktree", { path: folder })}
									title={t("gitPanel.compareWorktree", { path: folder })}
								>
									<FolderOpen />
								</Button>
							)}
							{page.branch ? (
								<Button
									size="icon-xs"
									variant="ghost"
									onClick={() => compare(page.branch ?? undefined, at)}
									aria-label={t("gitPanel.compareBranch", { branch: page.branch })}
									title={t("gitPanel.compareBranch", { branch: page.branch })}
								>
									<GitCompareArrows />
								</Button>
							) : null}
						</>
					}
				/>
				<GitView
					key={at ?? ""}
					project={project}
					repository={at}
					edited={edited}
					onOpenDiff={onOpenDiff}
					onOpenFile={onOpenFile}
				/>
			</div>
		);
	}
	if (page?.kind === "branch")
		return (
			<div className="flex min-h-0 flex-1 flex-col">
				<RefHeader
					repositoryName={name}
					name={page.name}
					kind={page.remote ? "remote" : "branch"}
					onBack={back}
				/>
				<BranchPage
					key={page.name}
					project={project}
					checkout={checkout}
					name={page.name}
					remote={page.remote}
					base={base}
					onSwitched={() =>
						open({
							kind: "checkout",
							path: checkout ?? "",
							branch: page.remote ? page.name.split("/").slice(1).join("/") : page.name,
						})
					}
					onCompare={() => compare(page.name)}
				/>
			</div>
		);
	return (
		<div className="flex min-h-0 flex-1 flex-col">
			<RepositoryHeaderBar
				name={name}
				onBack={onBack}
				compareOpen={comparing}
				onToggleCompare={() => setComparing((value) => !value)}
				extra={
					Actions && repository ? (
						<Actions projectId={project.id} repository={repository} worktree={null} />
					) : null
				}
			/>
			{comparing ? (
				<CompareForm
					project={project}
					checkout={checkout}
					checkoutName={nameOf(checkout)}
					onCompare={onCompare}
				/>
			) : null}
			<div className="flex min-h-0 flex-1 flex-col overflow-auto pb-2">
				<AboutSection project={project} checkout={checkout} />
				{reviews}
				<BranchesSection
					project={project}
					repository={repository}
					checkout={checkout}
					onOpen={open}
					onCompare={(head) => compare(head)}
					onCompareFiles={(path) => compare(undefined, apiPath(path))}
				/>
			</div>
		</div>
	);
}
