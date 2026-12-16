import { cn } from "cn";
import { ArrowLeftRight, Bot, GitCommitHorizontal, ListTree } from "lucide-react";
import { useCallback, useEffect, useEffectEvent, useMemo, useRef, useState } from "react";

import { useSettings } from "@/modules/platform";
import {
	type Comparison,
	comparisonKey,
	Counts,
	RefSide,
	type ReviewNote,
	useCommitDetail,
	useCompare,
	useRefOptions,
} from "@/modules/projects";
import { useComparisonReview, useRecordFork, useReview } from "@/modules/reviews/review/api";
import { CompareFiles, CompareFilesPane } from "@/modules/reviews/review/components/compare-files";
import { FileDiff } from "@/modules/reviews/review/components/file-diff";
import { ReviewOverview } from "@/modules/reviews/review/components/overview";
import { ReviewAgent } from "@/modules/reviews/review/components/review-agent";
import { ReviewBar } from "@/modules/reviews/review/components/review-bar";
import {
	AddRepository,
	PartFiles,
	type PartState,
	RepositoryHeading,
} from "@/modules/reviews/review/components/review-parts";
import {
	type ReviewPart,
	reviewInput,
	usePartNotes,
	useReviewAgent,
	useReviewNotes,
	useReviewParts,
} from "@/modules/reviews/review/hooks";
import { checkoutName, questionPrompt } from "@/modules/reviews/review/model";
import type {
	GitChange,
	GitCommit,
	GitDiffGroup,
	ReviewCommentDto,
} from "@/shared/api/generated/ahab.schemas";
import { explain } from "@/shared/api/problems";
import { ago } from "@/shared/format";
import { useTranslation } from "@/shared/i18n";
import { usePhone } from "@/shared/media";
import { gitViewed, rememberGitViewed } from "@/shared/preferences/store";
import { FileIcon } from "@/shared/ui/file-icon";
import type { PickerOption } from "@/shared/ui/picker";
import { Sheet, SheetContent, SheetTrigger } from "@/shared/ui/sheet";

/** Lines added or removed in `listed`'s files, all told. */
function lineCount(listed: readonly { file: GitChange }[], which: "added" | "removed"): number {
	return listed.reduce((sum, { file }) => sum + (file[which] ?? 0), 0);
}

/** Whether the screen is too narrow for two columns or the file list beside the diffs. */
/**
 * A file's path in the file list. In a review across `several` repositories
 * it is named within the project's folder: its checkout's folder first.
 */
function within(several: boolean, checkout: string | undefined, path: string): string {
	return several && checkout ? `${checkout}/${path}` : path;
}

function narrow(): boolean {
	return typeof window !== "undefined" && window.innerWidth < 900;
}

/** How wide `element` is, as it changes (a tile is resized, a panel opens). */
function useWidth<E extends Element>() {
	const ref = useRef<E>(null);
	const [width, setWidth] = useState(0);
	useEffect(() => {
		const element = ref.current;
		if (!element || typeof ResizeObserver === "undefined") return;
		const observer = new ResizeObserver(([entry]) => {
			if (entry) setWidth(entry.contentRect.width);
		});
		observer.observe(element);
		return () => observer.disconnect();
	}, []);
	return { ref, width };
}

/** How wide a review's window must be for its agent to sit beside the Overview. */
const AGENT_BESIDE = 1000;

/**
 * Lines changed beyond which a file's diff starts folded, as drawing it is
 * slow: the Git setting `largeDiffLines` (0: never), this until it loads.
 */
const LARGE_DIFF = 1500;

function largeDiffLines(values: Record<string, unknown> | undefined): number {
	const value = values?.largeDiffLines;
	return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : LARGE_DIFF;
}

/**
 * Brings `element` to the top (or the middle) of `scroller` and keeps it
 * there while the diffs around it load and change height (each loads as it
 * comes near the screen, so a jump moves what is above it), until the
 * person scrolls or a second and a half passes. Returns what stops it.
 */
function pin(
	scroller: HTMLElement,
	element: HTMLElement,
	align: "start" | "center" = "start",
): () => void {
	const place = () => {
		if (!element.isConnected) return;
		const view = scroller.getBoundingClientRect();
		const box = element.getBoundingClientRect();
		// What stays at the top of the scroller (a phone's Files bar) covers that much.
		const kept = scroller.querySelector<HTMLElement>("[data-kept-on-top]")?.offsetHeight ?? 0;
		const delta =
			align === "start"
				? box.top - view.top - 12 - kept
				: box.top + box.height / 2 - (view.top + view.height / 2);
		if (Math.abs(delta) > 1) scroller.scrollTop += delta;
	};
	place();
	const observer = new ResizeObserver(place);
	for (const child of scroller.children) observer.observe(child);
	const events = ["wheel", "touchstart", "pointerdown"] as const;
	const stop = () => {
		observer.disconnect();
		clearTimeout(timer);
		for (const name of events) scroller.removeEventListener(name, stop);
		window.removeEventListener("keydown", stop, true);
	};
	const timer = setTimeout(stop, 1500);
	for (const name of events) scroller.addEventListener(name, stop, { passive: true });
	window.addEventListener("keydown", stop, true);
	return stop;
}

/**
 * Two sides compared, as a review: its Overview (the summary, the comments
 * and the agent's chat about them), the files changed (a list beside each
 * file's diff, one below the other, each ticked Viewed or folded), and the
 * compared side's commits. The sides swap here.
 */
export function CompareView({
	projectId,
	comparison: initial,
	onOpenFile,
	onOpenDiff,
	renderContributors,
}: {
	projectId: string;
	comparison: Comparison;
	/** The agent sessions behind a review's changes, for its Overview (the app's). */
	renderContributors?: (reviewId: string) => React.ReactNode;
	/** Opens a file of the checkout (`path` relative to its repository). */
	onOpenFile?: (path: string) => void;
	/** Opens one file's diff as a window (a commit's). */
	onOpenDiff?: (change: GitChange, group: GitDiffGroup, commit?: string) => void;
}) {
	const { t } = useTranslation("reviews");
	const [comparison, setComparison] = useState(initial);
	// Always as a pull request shows it (earlier comparisons may say `direct`).
	const { repository, base, head } = comparison;
	const mode = "pullRequest" as const;
	const key = comparisonKey(projectId, comparison);
	// Its review keeps where the head left the base: once the head is merged
	// into it, the review shows the changes since then, not nothing.
	const input = reviewInput(comparison);
	const review = useComparisonReview(projectId, key, input);
	const since = review.data?.fork ?? undefined;
	const compared = useCompare(
		projectId,
		{ repository, base, head, mode, since },
		!review.isPending,
	);
	const data = compared.data;
	const recordFork = useRecordFork(projectId, key, input);
	const seenFork =
		review.data && data && data.ahead > 0 && data.from !== data.headCommit ? data.from : undefined;
	// Once per fork seen.
	const forkSeen = useEffectEvent((fork: string) => void recordFork(fork));
	useEffect(() => {
		if (seenFork && seenFork !== since) forkSeen(seenFork);
	}, [seenFork, since]);
	// The files ticked in this comparison: read again when the sides or mode change.
	const [ticked, setTicked] = useState(() => ({ key, set: new Set(gitViewed(key)) }));
	const viewed: ReadonlySet<string> = useMemo(
		() => (ticked.key === key ? ticked.set : new Set(gitViewed(key))),
		[ticked, key],
	);
	const setViewed = (set: Set<string>) => setTicked({ key, set });
	const notes = useReviewNotes(key, projectId, comparison, data?.headCommit);
	// The review as it is now: its summary and chat, written from anywhere.
	const current = useReview(projectId, review.data).data ?? review.data;
	const agent = useReviewAgent(projectId, current);
	// A review across several repositories: its other repositories' comparisons and comments.
	const parts = useReviewParts(projectId, current);
	const partNotes = usePartNotes(parts);
	const allNotes = useMemo(
		() => (parts.length ? [...notes.list, ...partNotes.notes] : notes.list),
		[parts.length, notes.list, partNotes.notes],
	);
	const allItems = useMemo(
		() => (parts.length ? [...notes.items, ...partNotes.items] : notes.items),
		[parts.length, notes.items, partNotes.items],
	);
	const partFor = (checkout: string | undefined) =>
		checkout === undefined
			? undefined
			: parts.find((part) => (part.comparison.repository ?? "") === checkout);
	const partOfComment = (id: string) =>
		partFor(partNotes.notes.find((note) => note.id === id)?.repository);
	// What each part lists in Files changed, as its section reads it.
	const [partStates, setPartStates] = useState<Record<string, PartState>>({});
	const onPartState = useCallback(
		(partKey: string, state: PartState) =>
			setPartStates((states) => ({ ...states, [partKey]: state })),
		[],
	);
	const { ref: root, width } = useWidth<HTMLDivElement>();
	const beside = width >= AGENT_BESIDE;
	// On a narrow window the agent's chat takes the Overview's place.
	const [agentShown, setAgentShown] = useState(false);
	/** Asks the review's agent; without a chat yet, its start form opens holding it. */
	const askAgent = (text: string) => {
		void agent.ask(text);
		if (agent.chat) return;
		setTab("overview");
		// Beside the Overview it is in view already.
		if (!beside) setAgentShown(true);
	};
	/** A comment on lines; a question goes on to the agent, to answer as a reply. */
	const addNote = (note: Omit<ReviewNote, "id">) =>
		void notes.add(note).then((written) => {
			if (written && note.kind === "question" && current)
				askAgent(questionPrompt({ id: current.id, comparison }, written));
		});
	/** A comment on a part's lines: a question there is asked about that repository's changes. */
	const partWritten =
		(part: ReviewPart) => (written: ReviewCommentDto, note: Omit<ReviewNote, "id">) => {
			if (note.kind === "question" && current)
				askAgent(questionPrompt({ id: current.id, comparison: part.comparison }, written));
		};
	const gitSettings = useSettings("git", projectId);
	const largeDiff = largeDiffLines(gitSettings.data?.values as Record<string, unknown> | undefined);
	// The comment jumped to last (the bar's previous and next, `p` and `n`).
	const [focused, setFocused] = useState<string>();
	// The diffs' scrolling area, and what keeps the last jump's target in place.
	const scroller = useRef<HTMLDivElement>(null);
	const pinned = useRef<() => void>(undefined);
	useEffect(() => () => pinned.current?.(), []);
	const pinTo = (element: HTMLElement | null, align: "start" | "center" = "start") => {
		pinned.current?.();
		pinned.current =
			element && scroller.current ? pin(scroller.current, element, align) : undefined;
	};
	const jump = (id: string) => {
		const note = allNotes.find((item) => item.id === id);
		if (!note) return;
		setFocused(id);
		// A comment on the review as a whole is in the Overview.
		if (!note.path) {
			setTab("overview");
			setAgentShown(false);
			setTimeout(
				() =>
					document
						.getElementById(`review-overview-${id}`)
						?.scrollIntoView({ block: "center", behavior: "smooth" }),
				50,
			);
			return;
		}
		setTab("files");
		// The file first, so its diff loads; then the comment within it.
		const fileKey = partFor(note.repository)?.key ?? key;
		pinTo(document.getElementById(`compare-${fileKey}-${note.path}`));
		let tries = 0;
		const find = () => {
			const element = document.getElementById(`review-note-${id}`);
			if (element) pinTo(element, "center");
			else if (tries++ < 20) setTimeout(find, 100);
		};
		setTimeout(find, 50);
	};
	const onKeyDown = (event: React.KeyboardEvent) => {
		const target = event.target as HTMLElement;
		if (target.closest("input, textarea, [contenteditable=true]")) return;
		if (event.metaKey || event.ctrlKey || event.altKey || !allNotes.length) return;
		if (event.key !== "n" && event.key !== "p") return;
		event.preventDefault();
		const at = allNotes.findIndex((note) => note.id === focused);
		const by = event.key === "n" ? 1 : -1;
		const next = allNotes[(at + by + allNotes.length) % allNotes.length];
		if (next) jump(next.id);
	};
	const several = parts.length > 0;
	const counts = useMemo(() => {
		const map = new Map<string, number>();
		for (const note of allNotes) {
			const path = within(several, note.repository ?? repository, note.path);
			map.set(path, (map.get(path) ?? 0) + 1);
		}
		return map;
	}, [allNotes, several, repository]);
	const [tab, setTab] = useState<"overview" | "files" | "commits">("overview");
	const [list, setList] = useState(() => !narrow());
	// A phone lists the files in a sheet from the bottom, not beside the diffs.
	const phone = usePhone();
	const toggleViewed = (path: string) => {
		const next = new Set(viewed);
		if (next.has(path)) next.delete(path);
		else next.add(path);
		rememberGitViewed(key, [...next]);
		setViewed(next);
	};
	const files = data?.files;
	// Every file of the review for the list: the review's own repository's,
	// then each part's, named within the project's folder when there are parts.
	const listed = useMemo(() => {
		const all = (files ?? []).map((file) => ({
			file: { ...file, path: within(several, repository, file.path) },
			element: `compare-${key}-${file.path}`,
			viewed: viewed.has(file.path),
		}));
		for (const part of parts) {
			const state = partStates[part.key];
			for (const file of state?.files ?? [])
				all.push({
					file: { ...file, path: within(several, part.comparison.repository, file.path) },
					element: `compare-${part.key}-${file.path}`,
					viewed: state?.viewed.has(file.path) ?? false,
				});
		}
		return all;
	}, [files, parts, several, partStates, viewed, key, repository]);
	const listedViewed = useMemo(
		() => new Set(listed.filter((item) => item.viewed).map((item) => item.file.path)),
		[listed],
	);
	const scrollTo = (path: string) =>
		pinTo(
			document.getElementById(
				listed.find((item) => item.file.path === path)?.element ?? `compare-${key}-${path}`,
			),
		);
	const headName = head ?? t("compareView.filesAsTheyAre", { name: comparison.name });
	// The compared side only lags behind the base: as a pull request it adds nothing.
	const behindOnly = Boolean(
		data && data.ahead === 0 && data.behind > 0 && mode === "pullRequest" && !data.files.length,
	);
	// Each side can be changed here, to any of the checkout's branches or
	// latest commits (a range). The files as they are come with the branch
	// checked out; an older review of them alone keeps that choice.
	const {
		refs,
		files: asTheyAre,
		worktreeOf,
	} = useRefOptions(projectId, repository, comparison.name);
	return (
		<div
			ref={root}
			tabIndex={-1}
			onKeyDown={onKeyDown}
			className="bg-background flex h-full min-h-0 flex-col outline-none"
		>
			<header className="border-border flex flex-col gap-2 border-b px-4 py-3">
				{allNotes.length ? (
					<ReviewBar
						projectId={projectId}
						repository={repository}
						notes={allNotes}
						focused={focused}
						session={comparison.session}
						onJump={jump}
						onSent={notes.markSent}
					/>
				) : null}
				<div className="flex min-w-0 flex-wrap items-center gap-2 text-sm">
					<Side
						label={t("compareView.base")}
						value={base}
						projectId={projectId}
						repository={repository}
						options={refs}
						// Either side may be the other's branch: one of its earlier commits
						// against its latest, say.
						onChange={(next) => setComparison({ ...comparison, base: next })}
					/>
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
					<Side
						label={t("compareView.compare")}
						value={head ?? ""}
						projectId={projectId}
						repository={repository}
						options={head ? refs : [asTheyAre, ...refs]}
						onChange={(next) => {
							// Compared where it is checked out, so its uncommitted files count.
							const at = next ? worktreeOf(next) : undefined;
							setComparison({
								...comparison,
								head: next || undefined,
								...(at === undefined ? {} : { repository: at || undefined }),
							});
						}}
					/>
				</div>
				{data ? (
					<p className="text-muted-foreground flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
						<span>{t("compareView.commits", { count: data.ahead })}</span>
						{data.behind ? (
							<span>{t("compareView.behind", { count: data.behind, base })}</span>
						) : null}
						{parts.length ? (
							<span>{t("compareView.repositories", { count: parts.length + 1 })}</span>
						) : null}
						<span>{t("compareView.files", { count: listed.length })}</span>
						<span className="font-mono tabular-nums">
							<span className="text-success">+{lineCount(listed, "added")}</span>{" "}
							<span className="text-destructive">−{lineCount(listed, "removed")}</span>
						</span>
						{listed.length ? (
							<span>
								{t("compareView.viewedCount", { viewed: listedViewed.size, count: listed.length })}
							</span>
						) : null}
					</p>
				) : null}
				<div className="flex items-center gap-1">
					<Tab active={tab === "overview"} onClick={() => setTab("overview")}>
						{t("compareView.overviewTab")}
						{allItems.length ? <Count>{allItems.length}</Count> : null}
					</Tab>
					<Tab active={tab === "files"} onClick={() => setTab("files")}>
						{t("compareView.filesTab")}
						{data ? <Count>{listed.length}</Count> : null}
					</Tab>
					<Tab active={tab === "commits"} onClick={() => setTab("commits")}>
						{t("compareView.commitsTab")}
						{data ? <Count>{data.commits.length + (data.moreCommits ? "+" : "")}</Count> : null}
					</Tab>
					{tab === "overview" && !beside ? (
						<span className="ml-auto flex items-center gap-0.5">
							<button
								type="button"
								aria-pressed={agentShown}
								onClick={() => setAgentShown((value) => !value)}
								className="text-muted-foreground hover:text-foreground hover:bg-accent flex items-center gap-1.5 rounded-md px-2 py-1 text-xs"
							>
								<Bot aria-hidden className="size-3.5" />
								{t("agent.title")}
							</button>
						</span>
					) : null}
					{tab === "files" ? (
						<span className="ml-auto flex items-center gap-0.5">
							{current ? (
								<AddRepository
									projectId={projectId}
									review={current}
									taken={[
										repository ?? "",
										...parts.map((part) => part.comparison.repository ?? ""),
									]}
								/>
							) : null}
						</span>
					) : null}
					{tab === "files" && !phone ? (
						<span className="flex items-center gap-0.5">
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
			{tab === "overview" ? (
				<div className="flex min-h-0 flex-1">
					{beside || !agentShown ? (
						<div className="min-h-0 min-w-0 flex-1 overflow-auto">
							<ReviewOverview
								review={current}
								comparison={comparison}
								data={data}
								notes={{ ...notes, items: allItems }}
								agent={agent}
								onJump={jump}
								parts={parts.map((part) => part.comparison)}
								partOf={(comment) => partOfComment(comment.id)?.comparison}
								onShowAgent={beside ? undefined : () => setAgentShown(true)}
								contributors={current ? renderContributors?.(current.id) : undefined}
							/>
						</div>
					) : null}
					{beside || agentShown ? (
						<aside
							className={cn(
								"min-h-0 min-w-0",
								beside ? "border-border w-[26rem] shrink-0 border-l" : "flex-1",
							)}
						>
							<ReviewAgent
								projectId={projectId}
								reviewId={current?.id}
								agent={agent}
								onBack={beside ? undefined : () => setAgentShown(false)}
							/>
						</aside>
					) : null}
				</div>
			) : tab === "commits" ? (
				!data ? (
					<Note>
						{compared.isError
							? explain(compared.error, t("compareView.cannotCompare"))
							: t("state.loading", { ns: "common" })}
					</Note>
				) : behindOnly ? (
					<Behind
						base={base}
						head={headName}
						behind={data.behind}
						onSwap={
							head ? () => setComparison({ ...comparison, base: head, head: base }) : undefined
						}
					/>
				) : (
					<Commits
						projectId={projectId}
						repository={repository}
						commits={data.commits}
						more={data.moreCommits}
						onOpenDiff={onOpenDiff}
					/>
				)
			) : (
				<div className="flex min-h-0 flex-1">
					{list && !phone && listed.length ? (
						<CompareFilesPane>
							<CompareFiles
								files={listed.map((item) => item.file)}
								viewed={listedViewed}
								comments={counts}
								onPick={(path) => {
									scrollTo(path);
									if (narrow()) setList(false);
								}}
							/>
						</CompareFilesPane>
					) : null}
					<div ref={scroller} className="min-h-0 min-w-0 flex-1 overflow-auto">
						{phone && listed.length ? (
							<PhoneFiles
								files={listed.map((item) => item.file)}
								viewed={listedViewed}
								comments={counts}
								onPick={(path) =>
									// Once the sheet is gone, so the diffs scroll as they are.
									requestAnimationFrame(() => scrollTo(path))
								}
							/>
						) : null}
						<div className="flex flex-col gap-3 p-3">
							{parts.length ? (
								<RepositoryHeading
									name={checkoutName(repository) || t("compareView.projectFolder")}
									comparison={comparison}
									data={data}
								/>
							) : null}
							{!data ? (
								<Note>
									{compared.isError
										? explain(compared.error, t("compareView.cannotCompare"))
										: t("state.loading", { ns: "common" })}
								</Note>
							) : behindOnly ? (
								<Behind
									base={base}
									head={headName}
									behind={data.behind}
									onSwap={
										head
											? () => setComparison({ ...comparison, base: head, head: base })
											: undefined
									}
								/>
							) : data.files.length === 0 ? (
								<Note>{t("compareView.noFiles")}</Note>
							) : (
								data.files.map((file) => (
									<FileDiff
										key={`${data.from}:${data.headCommit ?? ""}:${file.path}`}
										id={`compare-${key}-${file.path}`}
										projectId={projectId}
										repository={repository}
										file={file}
										from={data.from}
										// Its branch checked out here: the files as they are.
										head={data.worktree ? undefined : (data.headCommit ?? undefined)}
										notes={notes.list}
										focused={focused}
										review={{ ...notes, add: addNote }}
										viewed={viewed.has(file.path)}
										largeDiff={largeDiff}
										onViewed={() => toggleViewed(file.path)}
										onOpenFile={
											(!head || data.worktree) && onOpenFile && file.status !== "deleted"
												? () => onOpenFile(file.path)
												: undefined
										}
									/>
								))
							)}
							{parts.map((part) => (
								<PartFiles
									key={part.key}
									projectId={projectId}
									part={part}
									largeDiff={largeDiff}
									focused={focused}
									onState={onPartState}
									onWritten={partWritten(part)}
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
 * A phone's way to the changed files: a bar kept at the top of the diffs
 * whose button opens them as a tree in a sheet; picking one closes it and
 * goes there.
 */
function PhoneFiles({
	files,
	viewed,
	comments,
	onPick,
}: {
	files: GitChange[];
	viewed: ReadonlySet<string>;
	comments: ReadonlyMap<string, number>;
	onPick: (path: string) => void;
}) {
	const { t } = useTranslation("reviews");
	const [open, setOpen] = useState(false);
	const seen = files.filter((file) => viewed.has(file.path)).length;
	return (
		<div
			data-kept-on-top
			className="bg-background/95 border-border sticky top-0 z-10 border-b px-3 py-1.5 backdrop-blur"
		>
			<Sheet open={open} onOpenChange={setOpen}>
				<SheetTrigger className="border-border hover:bg-accent flex h-9 w-full items-center gap-2 rounded-md border px-3 text-sm">
					<ListTree aria-hidden className="text-muted-foreground size-4 shrink-0" />
					<span className="font-medium">{t("compareView.filesTab")}</span>
					<span className="text-muted-foreground ml-auto text-xs tabular-nums">
						{t("compareView.viewedCount", { viewed: seen, count: files.length })}
					</span>
				</SheetTrigger>
				<SheetContent title={t("compareView.fileList")}>
					<div className="flex h-[70svh] min-h-0 flex-col">
						<CompareFiles
							files={files}
							viewed={viewed}
							comments={comments}
							onPick={(path) => {
								setOpen(false);
								onPick(path);
							}}
						/>
					</div>
				</SheetContent>
			</Sheet>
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
	const { t } = useTranslation("reviews");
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

/** `options` with `value` among them: a side may be a tag or commit no list has. */
/** One side of the comparison: a branch, or a commit from its history. */
function Side({
	label,
	...props
}: {
	label: string;
	projectId: string;
	repository?: string;
	value: string;
	options: PickerOption[];
	onChange: (value: string) => void;
}) {
	return (
		<span className="flex min-w-0 items-center gap-1.5">
			<span className="text-muted-foreground text-xs">{label}</span>
			<RefSide
				label={label}
				{...props}
				className="bg-muted text-foreground max-w-72 font-mono text-xs [&>span]:truncate"
			/>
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
				"flex items-center gap-1.5 rounded-md px-2.5 py-1 text-sm font-medium whitespace-nowrap",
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
	const { t } = useTranslation("reviews");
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
	const { t } = useTranslation("reviews");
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
