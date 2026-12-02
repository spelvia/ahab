import { cn } from "cn";
import {
	ArrowLeftRight,
	ChevronDown,
	ChevronRight,
	FileText,
	GitCommitHorizontal,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";

import { useCommitDetail, useCompare } from "@/modules/projects/git/api";
import { Counts } from "@/modules/projects/git/components/changes";
import { CompareFiles } from "@/modules/projects/git/components/compare-files";
import { DiffView } from "@/modules/projects/git/components/diff-view";
import { ReviewBar } from "@/modules/projects/git/components/review-bar";
import { type ReviewNote, useReviewNotes } from "@/modules/projects/git/hooks";
import { type Comparison, comparisonKey, statusLetter } from "@/modules/projects/git/model";
import type { GitChange, GitCommit, GitDiffGroup } from "@/shared/api/generated/ahab.schemas";
import { explain } from "@/shared/api/problems";
import { ago } from "@/shared/format";
import { useTranslation } from "@/shared/i18n";
import { gitViewed, rememberGitViewed } from "@/shared/preferences/store";
import { Checkbox } from "@/shared/ui/checkbox";
import { FileIcon } from "@/shared/ui/file-icon";

/** Whether the screen is too narrow for two columns or the file list beside the diffs. */
function narrow(): boolean {
	return typeof window !== "undefined" && window.innerWidth < 900;
}

/** Once `element` has come near the screen: its diff is asked for only then. */
function useSeen<E extends Element>() {
	const ref = useRef<E>(null);
	const [seen, setSeen] = useState(() => typeof IntersectionObserver === "undefined");
	useEffect(() => {
		const element = ref.current;
		if (seen || !element) return;
		const observer = new IntersectionObserver(
			(entries) => {
				if (entries.some((entry) => entry.isIntersecting)) setSeen(true);
			},
			{ rootMargin: "600px" },
		);
		observer.observe(element);
		return () => observer.disconnect();
	}, [seen]);
	return { ref, seen };
}

const STATUS_TONE: Record<string, string> = {
	added: "text-success",
	deleted: "text-destructive",
	renamed: "text-primary",
	copied: "text-primary",
};

/**
 * Two sides compared, as a review: the files changed (a list beside each
 * file's diff, one below the other, each ticked Viewed or folded), and the
 * compared side's commits. The sides swap here.
 */
export function CompareView({
	projectId,
	comparison: initial,
	onOpenFile,
	onOpenDiff,
}: {
	projectId: string;
	comparison: Comparison;
	/** Opens a file of the checkout (`path` relative to its repository). */
	onOpenFile?: (path: string) => void;
	/** Opens one file's diff as a window (a commit's). */
	onOpenDiff?: (change: GitChange, group: GitDiffGroup, commit?: string) => void;
}) {
	const { t } = useTranslation("projects");
	const [comparison, setComparison] = useState(initial);
	// Always as a pull request shows it (earlier comparisons may say `direct`).
	const { repository, base, head } = comparison;
	const mode = "pullRequest" as const;
	const compared = useCompare(projectId, { repository, base, head, mode });
	const data = compared.data;
	const key = comparisonKey(projectId, comparison);
	// The files ticked in this comparison: read again when the sides or mode change.
	const [ticked, setTicked] = useState(() => ({ key, set: new Set(gitViewed(key)) }));
	const viewed: ReadonlySet<string> = ticked.key === key ? ticked.set : new Set(gitViewed(key));
	const setViewed = (set: Set<string>) => setTicked({ key, set });
	const notes = useReviewNotes(key, projectId, comparison);
	// The comment jumped to last (the bar's previous and next, `p` and `n`).
	const [focused, setFocused] = useState<string>();
	const jump = (id: string) => {
		const note = notes.list.find((item) => item.id === id);
		if (!note) return;
		setFocused(id);
		setTab("files");
		// The file first, so its diff loads; then the comment within it.
		document.getElementById(`compare-${key}-${note.path}`)?.scrollIntoView({ block: "start" });
		let tries = 0;
		const find = () => {
			const element = document.getElementById(`review-note-${id}`);
			if (element) element.scrollIntoView({ behavior: "smooth", block: "center" });
			else if (tries++ < 20) setTimeout(find, 100);
		};
		setTimeout(find, 50);
	};
	const onKeyDown = (event: React.KeyboardEvent) => {
		const target = event.target as HTMLElement;
		if (target.closest("input, textarea, [contenteditable=true]")) return;
		if (event.metaKey || event.ctrlKey || event.altKey || !notes.list.length) return;
		if (event.key !== "n" && event.key !== "p") return;
		event.preventDefault();
		const at = notes.list.findIndex((note) => note.id === focused);
		const by = event.key === "n" ? 1 : -1;
		const next = notes.list[(at + by + notes.list.length) % notes.list.length];
		if (next) jump(next.id);
	};
	const counts = useMemo(() => {
		const map = new Map<string, number>();
		for (const note of notes.list) map.set(note.path, (map.get(note.path) ?? 0) + 1);
		return map;
	}, [notes.list]);
	const [tab, setTab] = useState<"files" | "commits">("files");
	const [list, setList] = useState(() => !narrow());
	const toggleViewed = (path: string) => {
		const next = new Set(viewed);
		if (next.has(path)) next.delete(path);
		else next.add(path);
		rememberGitViewed(key, [...next]);
		setViewed(next);
	};
	const files = data?.files ?? [];
	const scrollTo = (path: string) =>
		document
			.getElementById(`compare-${key}-${path}`)
			?.scrollIntoView({ behavior: "smooth", block: "start" });
	const headName = head ?? t("compareView.filesAsTheyAre", { name: comparison.name });
	return (
		<div
			tabIndex={-1}
			onKeyDown={onKeyDown}
			className="bg-background flex h-full min-h-0 flex-col outline-none"
		>
			<header className="border-border flex flex-col gap-2 border-b px-4 py-3">
				{notes.list.length ? (
					<ReviewBar
						projectId={projectId}
						repository={repository}
						notes={notes.list}
						focused={focused}
						session={comparison.session}
						onJump={jump}
						onSent={notes.markSent}
					/>
				) : null}
				<div className="flex min-w-0 flex-wrap items-center gap-2 text-sm">
					<Side label={t("compareView.base")} name={base} />
					<button
						type="button"
						disabled={!head}
						onClick={() => head && setComparison({ ...comparison, base: head, head: base })}
						aria-label={t("compareView.swap")}
						title={head ? t("compareView.swap") : t("compareView.cannotSwap")}
						className="text-muted-foreground hover:text-foreground hover:bg-accent focus-visible:ring-ring grid size-7 place-items-center rounded-md outline-none focus-visible:ring-2 disabled:opacity-40"
					>
						<ArrowLeftRight className="size-4" />
					</button>
					<Side label={t("compareView.compare")} name={headName} />
				</div>
				{data ? (
					<p className="text-muted-foreground flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
						<span>{t("compareView.commits", { count: data.ahead })}</span>
						{data.behind ? (
							<span>{t("compareView.behind", { count: data.behind, base })}</span>
						) : null}
						<span>{t("compareView.files", { count: data.files.length })}</span>
						<span className="font-mono tabular-nums">
							<span className="text-success">+{data.added}</span>{" "}
							<span className="text-destructive">−{data.removed}</span>
						</span>
						{data.files.length ? (
							<span>
								{t("compareView.viewedCount", {
									viewed: data.files.filter((file) => viewed.has(file.path)).length,
									count: data.files.length,
								})}
							</span>
						) : null}
					</p>
				) : null}
				<div className="flex items-center gap-1">
					<Tab active={tab === "files"} onClick={() => setTab("files")}>
						{t("compareView.filesTab")}
						{data ? <Count>{data.files.length}</Count> : null}
					</Tab>
					<Tab active={tab === "commits"} onClick={() => setTab("commits")}>
						{t("compareView.commitsTab")}
						{data ? <Count>{data.commits.length + (data.moreCommits ? "+" : "")}</Count> : null}
					</Tab>
					{tab === "files" ? (
						<span className="ml-auto flex items-center gap-0.5">
							<button
								type="button"
								onClick={() => setList((value) => !value)}
								className="text-muted-foreground hover:text-foreground hover:bg-accent rounded-md px-2 py-1 text-xs"
							>
								{list ? t("compareView.hideList") : t("compareView.showList")}
							</button>
						</span>
					) : null}
				</div>
			</header>
			{!data ? (
				<Note>
					{compared.isError
						? explain(compared.error, t("compareView.cannotCompare"))
						: t("state.loading", { ns: "common" })}
				</Note>
			) : data.ahead === 0 &&
			  data.behind > 0 &&
			  mode === "pullRequest" &&
			  data.files.length === 0 ? (
				<Behind
					base={base}
					head={headName}
					behind={data.behind}
					onSwap={head ? () => setComparison({ ...comparison, base: head, head: base }) : undefined}
				/>
			) : tab === "commits" ? (
				<Commits
					projectId={projectId}
					repository={repository}
					commits={data.commits}
					more={data.moreCommits}
					onOpenDiff={onOpenDiff}
				/>
			) : data.files.length === 0 ? (
				<Note>{t("compareView.noFiles")}</Note>
			) : (
				<div className="flex min-h-0 flex-1">
					{list ? (
						<nav
							aria-label={t("compareView.fileList")}
							className="border-border max-md:bg-background flex w-64 shrink-0 flex-col border-r max-md:absolute max-md:inset-y-0 max-md:left-0 max-md:z-10 max-md:w-[80%] max-md:shadow-lg"
						>
							<CompareFiles
								files={data.files}
								viewed={viewed}
								comments={counts}
								onPick={(path) => {
									scrollTo(path);
									if (narrow()) setList(false);
								}}
							/>
						</nav>
					) : null}
					<div className="min-h-0 min-w-0 flex-1 overflow-auto">
						<div className="flex flex-col gap-3 p-3">
							{files.map((file) => (
								<FileDiff
									key={`${data.from}:${data.headCommit ?? ""}:${file.path}`}
									id={`compare-${key}-${file.path}`}
									projectId={projectId}
									repository={repository}
									file={file}
									from={data.from}
									head={data.headCommit ?? undefined}
									notes={notes.list}
									focused={focused}
									review={notes}
									viewed={viewed.has(file.path)}
									onViewed={() => toggleViewed(file.path)}
									onOpenFile={
										!head && onOpenFile && file.status !== "deleted"
											? () => onOpenFile(file.path)
											: undefined
									}
								/>
							))}
						</div>
					</div>
				</div>
			)}
		</div>
	);
}

/**
 * Nothing to show because the compared side only lags behind the base:
 * as a pull request it adds nothing. Says so, and offers the ways that
 * do show the difference.
 */
function Behind({
	base,
	head,
	behind,
	onSwap,
}: {
	base: string;
	head: string;
	behind: number;
	onSwap?: () => void;
}) {
	const { t } = useTranslation("projects");
	return (
		<div className="mx-auto flex max-w-md flex-col items-center gap-3 p-8 text-center">
			<p className="text-heading text-sm font-semibold">
				{t("compareView.addsNothing", { head, base })}
			</p>
			<p className="text-muted-foreground text-sm text-pretty">
				{t("compareView.onlyBehind", { count: behind, head, base })}
			</p>
			<div className="flex flex-wrap justify-center gap-2">
				{onSwap ? (
					<button
						type="button"
						onClick={onSwap}
						className="bg-primary text-primary-foreground hover:bg-primary/90 rounded-md px-3 py-1.5 text-xs font-medium"
					>
						{t("compareView.swapTo", { head, base })}
					</button>
				) : null}
			</div>
		</div>
	);
}

function Side({ label, name }: { label: string; name: string }) {
	return (
		<span className="flex min-w-0 items-center gap-1.5">
			<span className="text-muted-foreground text-xs">{label}</span>
			<span
				className="bg-muted text-foreground max-w-72 truncate rounded-md px-2 py-0.5 font-mono text-xs"
				title={name}
			>
				{name}
			</span>
		</span>
	);
}

function Tab({
	active,
	onClick,
	children,
}: {
	active: boolean;
	onClick: () => void;
	children: React.ReactNode;
}) {
	return (
		<button
			type="button"
			role="tab"
			aria-selected={active}
			onClick={onClick}
			className={cn(
				"flex items-center gap-1.5 rounded-md px-2.5 py-1 text-sm font-medium",
				active ? "bg-accent text-foreground" : "text-muted-foreground hover:text-foreground",
			)}
		>
			{children}
		</button>
	);
}

function Count({ children }: { children: React.ReactNode }) {
	return (
		<span className="bg-muted text-muted-foreground rounded-full px-1.5 text-[0.6875rem] tabular-nums">
			{children}
		</span>
	);
}

function Note({ children }: { children: React.ReactNode }) {
	return <p className="text-muted-foreground p-6 text-center text-sm">{children}</p>;
}

/** One file of the review: its header, then its diff (folded once viewed). */
function FileDiff({
	id,
	projectId,
	repository,
	file,
	from,
	head,
	viewed,
	onViewed,
	onOpenFile,
	notes,
	focused,
	review,
}: {
	id: string;
	projectId: string;
	repository?: string;
	file: GitChange;
	from: string;
	head?: string;
	viewed: boolean;
	onViewed: () => void;
	onOpenFile?: () => void;
	notes: readonly ReviewNote[];
	/** The comment jumped to: its file opens to show it. */
	focused?: string;
	review: Pick<ReturnType<typeof useReviewNotes>, "add" | "update" | "remove">;
}) {
	const { t } = useTranslation("projects");
	const [open, setOpen] = useState<boolean>();
	const mine = notes.filter((note) => note.path === file.path);
	const holdsFocused = mine.some((note) => note.id === focused);
	const shown = (open ?? !viewed) || holdsFocused;
	const { ref, seen } = useSeen<HTMLElement>();
	return (
		<section
			ref={ref}
			id={id}
			aria-label={file.path}
			className="border-border scroll-mt-3 overflow-hidden rounded-lg border"
		>
			<header className="bg-muted/40 border-border flex min-w-0 items-center gap-2 border-b px-2 py-1.5">
				<button
					type="button"
					onClick={() => setOpen(!shown)}
					aria-expanded={shown}
					aria-label={shown ? t("compareView.fold") : t("compareView.unfold")}
					className="text-muted-foreground hover:text-foreground grid size-6 shrink-0 place-items-center rounded"
				>
					{shown ? <ChevronDown className="size-4" /> : <ChevronRight className="size-4" />}
				</button>
				<FileIcon path={file.path} className="size-3.5 shrink-0" />
				<span className="min-w-0 flex-1 truncate font-mono text-xs" title={file.path}>
					{file.oldPath && file.oldPath !== file.path
						? `${file.oldPath} → ${file.path}`
						: file.path}
				</span>
				<span
					className={cn(
						"shrink-0 font-mono text-[0.625rem] font-bold",
						STATUS_TONE[file.status] ?? "text-amber-500",
					)}
				>
					{statusLetter(file.status)}
				</span>
				<Counts change={file} />
				{onOpenFile ? (
					<button
						type="button"
						onClick={onOpenFile}
						aria-label={t("diffView.openFile")}
						title={t("diffView.openFile")}
						className="text-muted-foreground hover:text-foreground hover:bg-accent grid size-6 place-items-center rounded"
					>
						<FileText className="size-3.5" />
					</button>
				) : null}
				<label className="text-muted-foreground flex shrink-0 cursor-pointer items-center gap-1.5 text-xs">
					<Checkbox
						checked={viewed}
						onCheckedChange={() => {
							onViewed();
							setOpen(undefined);
						}}
						label={t("compareView.viewed")}
					/>
					{t("compareView.viewed")}
				</label>
			</header>
			{shown ? (
				seen ? (
					<DiffView
						projectId={projectId}
						repository={repository}
						path={file.path}
						oldPath={file.oldPath ?? undefined}
						group="compare"
						base={from}
						head={head}
						embedded
						review={{
							notes: mine,
							focused,
							add: review.add,
							update: review.update,
							remove: review.remove,
						}}
					/>
				) : (
					<div className="h-24" />
				)
			) : null}
		</section>
	);
}

/** The compared side's commits, each opening to its files. */
function Commits({
	projectId,
	repository,
	commits,
	more,
	onOpenDiff,
}: {
	projectId: string;
	repository?: string;
	commits: GitCommit[];
	more: boolean;
	onOpenDiff?: (change: GitChange, group: GitDiffGroup, commit?: string) => void;
}) {
	const { t } = useTranslation("projects");
	const [open, setOpen] = useState<string>();
	if (commits.length === 0) return <Note>{t("compareView.noCommits")}</Note>;
	return (
		<ol className="min-h-0 flex-1 overflow-auto p-3">
			{commits.map((commit) => (
				<li key={commit.hash} className="border-border border-b last:border-b-0">
					<button
						type="button"
						onClick={() => setOpen(open === commit.hash ? undefined : commit.hash)}
						aria-expanded={open === commit.hash}
						className="hover:bg-accent/40 flex w-full min-w-0 items-center gap-2 rounded-md px-2 py-2 text-left"
					>
						<GitCommitHorizontal aria-hidden className="text-muted-foreground size-4 shrink-0" />
						<span className="min-w-0 flex-1">
							<span className="block truncate text-sm">{commit.subject}</span>
							<span className="text-muted-foreground text-xs">
								{commit.author} · {ago(commit.time * 1000)}
							</span>
						</span>
						<span className="text-muted-foreground shrink-0 font-mono text-xs">{commit.short}</span>
					</button>
					{open === commit.hash ? (
						<CommitFiles
							projectId={projectId}
							repository={repository}
							hash={commit.hash}
							onOpenDiff={onOpenDiff}
						/>
					) : null}
				</li>
			))}
			{more ? (
				<li className="text-muted-foreground p-2 text-xs">{t("compareView.moreCommits")}</li>
			) : null}
		</ol>
	);
}

function CommitFiles({
	projectId,
	repository,
	hash,
	onOpenDiff,
}: {
	projectId: string;
	repository?: string;
	hash: string;
	onOpenDiff?: (change: GitChange, group: GitDiffGroup, commit?: string) => void;
}) {
	const { t } = useTranslation("projects");
	const detail = useCommitDetail(projectId, repository, hash);
	if (!detail.data)
		return (
			<p className="text-muted-foreground px-8 pb-2 text-xs">
				{t("state.loading", { ns: "common" })}
			</p>
		);
	return (
		<ul className="pb-2 pl-8">
			{detail.data.files.map((file) => (
				<li key={file.path}>
					<button
						type="button"
						disabled={!onOpenDiff}
						onClick={() => onOpenDiff?.(file, "commit", hash)}
						className="hover:bg-accent/40 flex w-full min-w-0 items-center gap-1.5 rounded px-2 py-0.5 text-left text-xs"
					>
						<FileIcon path={file.path} className="size-3.5 shrink-0" />
						<span className="min-w-0 flex-1 truncate font-mono">{file.path}</span>
						<Counts change={file} />
					</button>
				</li>
			))}
		</ul>
	);
}
