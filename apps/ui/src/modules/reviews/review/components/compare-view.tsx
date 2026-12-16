import { cn } from "cn";
import {
	ArrowLeftRight,
	ChevronDown,
	ChevronLeft,
	ChevronRight,
	ChevronsDownUp,
	ChevronsUpDown,
	FileText,
	FolderGit2,
	GitCommitHorizontal,
	ListTree,
} from "lucide-react";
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
import {
	useActivityEvents,
	useComparisonReview,
	useRecordFork,
	useReview,
	writeComment,
} from "@/modules/reviews/review/api";
import {
	CompareFiles,
	CompareFilesPane,
	type FolderCommenting,
} from "@/modules/reviews/review/components/compare-files";
import { FileDiff } from "@/modules/reviews/review/components/file-diff";
import { type ActivityCommit, ReviewOverview } from "@/modules/reviews/review/components/overview";
import { ReviewStart } from "@/modules/reviews/review/components/review-agent";
import { pending, ReviewBar } from "@/modules/reviews/review/components/review-bar";
import {
	AddRepository,
	PartFiles,
	type PartState,
	PartWatch,
	RepositoryHeading,
} from "@/modules/reviews/review/components/review-parts";
import {
	type ReviewPart,
	type ReviewTarget,
	reviewInput,
	usePartNotes,
	useReviewAgent,
	useReviewNotes,
	useReviewParts,
} from "@/modules/reviews/review/hooks";
import {
	checkoutName,
	onFolder,
	type SentComment,
	submitPrompt,
} from "@/modules/reviews/review/model";
import type {
	GitChange,
	GitCommit,
	GitComparison,
	GitDiffGroup,
	ReviewCommentDto,
	ReviewEventDto,
} from "@/shared/api/generated/ahab.schemas";
import { explain } from "@/shared/api/problems";
import { useChatContext } from "@/shared/chat-context/context";
import { ago } from "@/shared/format";
import { useTranslation } from "@/shared/i18n";
import { usePhone } from "@/shared/media";
import {
	gitViewed,
	rememberGitViewed,
	rememberReviewOneFile,
	reviewOneFile,
} from "@/shared/preferences/store";
import { FileIcon } from "@/shared/ui/file-icon";
import type { PickerOption } from "@/shared/ui/picker";
import { Sheet, SheetContent, SheetTrigger } from "@/shared/ui/sheet";
import { toast, toastRefusal } from "@/shared/ui/toast";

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

/** A comment as it is sent to the review's session. */
function sentOf(comment: ReviewCommentDto, repository?: string): SentComment {
	return {
		id: comment.id,
		path: comment.path,
		startLine: comment.startLine,
		endLine: comment.endLine,
		diff: comment.diff,
		body: comment.body,
		repository,
	};
}

/**
 * The files changed since `from` (the commit comments were written at), up
 * to the head now: told up, for marking those comments as changed since.
 */
function ChangedSince({
	projectId,
	repository,
	from,
	head,
	onChanged,
}: {
	projectId: string;
	repository?: string;
	from: string;
	head?: string;
	onChanged: (from: string, paths: readonly string[]) => void;
}) {
	const compared = useCompare(projectId, {
		repository,
		base: from,
		head,
		mode: "direct",
	});
	const files = compared.data?.files;
	const tell = useEffectEvent(onChanged);
	useEffect(() => {
		if (files)
			tell(
				from,
				files.map((file) => file.path),
			);
	}, [from, files]);
	return null;
}

const NO_EVENTS: ReviewEventDto[] = [];

/** At most this many commits comments were written at are checked for changes since. */
const CHANGED_SINCE = 5;

/**
 * Two sides compared, as a review: its Overview (the summary and the
 * activity: commits, comments and what happened), the files changed (a list beside each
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
	const agent = useReviewAgent(projectId, current, comparison.session);
	const events = useActivityEvents(current?.id).data?.items;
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
			setPartStates((states) => ({ ...states, [partKey]: { ...states[partKey], ...state } })),
		[],
	);
	const chat = useChatContext();
	// The next comments sent start a new session, chosen in the bar.
	const [fresh, setFresh] = useState(false);
	const asked = current
		? { id: current.id, comparison, parts: parts.map((part) => part.comparison) }
		: undefined;
	/**
	 * Sends comments to the review's session (`to`: another one, or a new
	 * one), with what it needs to work through them; marked sent once they went.
	 */
	const send = (comments: readonly SentComment[], to?: ReviewTarget | "new") => {
		if (!asked || !comments.length) return;
		const ids = comments.map((comment) => comment.id);
		void agent.ask(
			submitPrompt(asked, comments),
			(session) => {
				notes.markSent(ids, session.title);
				setFresh(false);
				toast(t("reviewBar.sentToast", { count: ids.length, title: session.title }), {
					body: t("reviewBar.sentToastBody"),
					tone: "success",
					action: chat ? { label: t("reviewBar.open"), run: () => chat.show(session) } : undefined,
				});
			},
			to ?? (fresh ? "new" : undefined),
		);
	};
	/** Sends the pending comments where the bar says, from any tab. */
	const submit = () => {
		const waiting = allNotes.filter(pending);
		send(
			waiting.map((note) => ({
				id: note.id,
				path: note.path,
				startLine: note.startLine,
				endLine: note.endLine,
				diff: note.diff,
				body: note.comment,
				repository: note.repository,
			})),
		);
	};
	/** Where the next comments go: a session, the review's from now on, or a new one. */
	const chooseTarget = (to: ReviewTarget | "new") => {
		if (to === "new") {
			setFresh(true);
			return;
		}
		setFresh(false);
		void agent.choose(to);
	};
	/** A comment on the review's own lines or files; `now`: sent at once, on its own. */
	const addNote = (note: Omit<ReviewNote, "id">, now?: boolean) =>
		void notes.add(note).then((written) => {
			if (written && now) send([sentOf(written)]);
		});
	/** A comment on a part's lines or files. */
	const partWritten = (part: ReviewPart) => (written: ReviewCommentDto, now: boolean) => {
		if (now) send([sentOf(written, part.comparison.repository)]);
	};
	/** A comment on the review as a whole, from the bottom of its activity. */
	const commentOnReview = (body: string, now: boolean) =>
		notes
			.add({ path: "", side: "new", startLine: 0, endLine: 0, diff: "", comment: body })
			.then((written) => {
				if (written && now) send([sentOf(written)]);
				return Boolean(written);
			});
	/**
	 * A comment on a folder of the file list (named within the project's
	 * folder when there are parts): on the review of the checkout it is in.
	 */
	const folderTarget = (folder: string) => {
		if (!parts.length) return { review: current?.id, path: `${folder}/`, repository };
		const checkouts = [
			{ review: current?.id, checkout: repository ?? "" },
			...parts.map((part) => ({
				review: part.review.id,
				checkout: part.comparison.repository ?? "",
			})),
		].toSorted((a, b) => b.checkout.length - a.checkout.length);
		for (const { review: id, checkout } of checkouts) {
			// A checkout's own folder: a comment there is on its review as a whole.
			if (folder === checkout) return undefined;
			if (checkout && !folder.startsWith(`${checkout}/`)) continue;
			const rest = checkout ? folder.slice(checkout.length + 1) : folder;
			return { review: id, path: `${rest}/`, repository: checkout || undefined };
		}
		return undefined;
	};
	const commentOnFolder = (folder: string, body: string, now: boolean) => {
		const at = folderTarget(folder);
		if (!at?.review) return Promise.resolve(false);
		return writeComment(at.review, {
			path: at.path,
			side: "new",
			startLine: 0,
			endLine: 0,
			diff: "",
			body,
			kind: "review",
			headCommit: data?.headCommit ?? null,
		}).then(
			(written) => {
				if (now) send([sentOf(written, at.repository === repository ? undefined : at.repository)]);
				return true;
			},
			(error: Error) => {
				toastRefusal(error);
				return false;
			},
		);
	};
	// Comments whose file changed since: by the commit each was written at.
	const [changed, setChanged] = useState<Record<string, readonly string[]>>({});
	const onChanged = useCallback(
		(from: string, paths: readonly string[]) => setChanged((map) => ({ ...map, [from]: paths })),
		[],
	);
	const writtenAt = useMemo(() => {
		const now = data?.headCommit;
		const seen = new Set<string>();
		for (const comment of notes.items.toReversed())
			if (comment.path && comment.headCommit && comment.headCommit !== now)
				seen.add(comment.headCommit);
		return [...seen].slice(0, CHANGED_SINCE);
	}, [notes.items, data?.headCommit]);
	const outdated = useMemo(() => {
		const set = new Set<string>();
		for (const comment of notes.items) {
			const paths = comment.headCommit ? changed[comment.headCommit] : undefined;
			if (!paths || !comment.path) continue;
			const folder = onFolder(comment);
			if (paths.some((path) => (folder ? path.startsWith(comment.path) : path === comment.path)))
				set.add(comment.id);
		}
		return set;
	}, [notes.items, changed]);
	const ownNotes = useMemo(
		() =>
			outdated.size
				? notes.list.map((note) => (outdated.has(note.id) ? { ...note, outdated: true } : note))
				: notes.list,
		[notes.list, outdated],
	);
	// The review's commits for its activity, its parts' too.
	const activityCommits = useMemo<ActivityCommit[]>(
		() => [
			...(data?.commits ?? []).map((commit) => ({ commit })),
			...parts.flatMap((part) =>
				(partStates[part.key]?.commits ?? []).map((commit) => ({
					commit,
					repository: part.comparison.repository,
				})),
			),
		],
		[data?.commits, parts, partStates],
	);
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
		// A comment on the review as a whole, or on a folder, is in the Overview.
		if (!note.path || onFolder(note)) {
			setTab("overview");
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
		setChosenFile(`compare-${fileKey}-${note.path}`);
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
	/** Commenting on a folder of the file list, where it can be (not a checkout's own). */
	const folderCommentable = (folder: string) =>
		folderTarget(folder)
			? (body: string, now: boolean) => commentOnFolder(folder, body, now)
			: undefined;
	const counts = useMemo(() => {
		const map = new Map<string, number>();
		for (const note of allNotes) {
			// A folder's (`src/`) counts on the folder, as the list names it (`src`).
			const path = within(several, note.repository ?? repository, note.path.replace(/\/$/, ""));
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
			// Before Files changed shows it, what this browser remembers ticked.
			const partViewed = state?.viewed ?? new Set(gitViewed(part.key));
			for (const file of state?.files ?? [])
				all.push({
					file: { ...file, path: within(several, part.comparison.repository, file.path) },
					element: `compare-${part.key}-${file.path}`,
					viewed: partViewed.has(file.path),
				});
		}
		return all;
	}, [files, parts, several, partStates, viewed, key, repository]);
	const listedViewed = useMemo(
		() => new Set(listed.filter((item) => item.viewed).map((item) => item.file.path)),
		[listed],
	);
	// One file at a time (this device's choice): the one shown, by its element.
	const [oneFile, setOneFile] = useState(reviewOneFile);
	const [chosenFile, setChosenFile] = useState<string>();
	const shownAt = Math.max(
		0,
		listed.findIndex((item) => item.element === chosenFile),
	);
	const shownFile = oneFile ? listed[shownAt]?.element : undefined;
	const goToFile = (at: number) => {
		const item = listed[(at + listed.length) % listed.length];
		if (!item) return;
		setChosenFile(item.element);
		scroller.current?.scrollTo({ top: 0 });
	};
	// Ticked Viewed, one file at a time: on to the next one not viewed yet.
	const shownViewed = oneFile ? listed[shownAt]?.viewed : undefined;
	const [lastViewed, setLastViewed] = useState({ file: shownFile, viewed: shownViewed });
	if (lastViewed.file !== shownFile || lastViewed.viewed !== shownViewed) {
		setLastViewed({ file: shownFile, viewed: shownViewed });
		// The same file, just ticked: not one picked that was viewed already.
		if (lastViewed.file === shownFile && shownViewed && lastViewed.viewed === false) {
			const next = listed.findIndex((item, index) => index > shownAt && !item.viewed);
			if (next >= 0) setChosenFile(listed[next]?.element);
		}
	}
	// Repositories whose commits are folded away in Commits.
	const [commitsFolded, setCommitsFolded] = useState<ReadonlySet<string>>(new Set());
	const foldCommits = (which: string) =>
		setCommitsFolded((set) => {
			const next = new Set(set);
			if (next.has(which)) next.delete(which);
			else next.add(which);
			return next;
		});
	// Repositories whose files are folded away, a review across several.
	const [folded, setFolded] = useState<ReadonlySet<string>>(new Set());
	const fold = (which: string) =>
		setFolded((set) => {
			const next = new Set(set);
			if (next.has(which)) next.delete(which);
			else next.add(which);
			return next;
		});
	const scrollTo = (path: string) => {
		const item = listed.find((entry) => entry.file.path === path);
		if (oneFile && item) {
			setChosenFile(item.element);
			return;
		}
		pinTo(document.getElementById(item?.element ?? `compare-${key}-${path}`));
	};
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
	// Across every repository of the review: its commits, files and lines.
	const totals = {
		commits:
			(data?.ahead ?? 0) +
			parts.reduce((sum, part) => sum + (partStates[part.key]?.compared?.ahead ?? 0), 0),
		repositories: parts.length + 1,
		files: listed.length,
		added: lineCount(listed, "added"),
		removed: lineCount(listed, "removed"),
		viewed: listedViewed.size,
	};
	// The review's repositories: each one's branches and counts; the own one's sides change here.
	const gitSection = (
		<section aria-labelledby="review-git" className="flex flex-col gap-2">
			<div className="flex items-center gap-2">
				<h3 id="review-git" className="text-heading mr-auto text-sm font-semibold">
					{t("overview.git")}
				</h3>
				{current ? (
					<AddRepository
						projectId={projectId}
						review={current}
						taken={[repository ?? "", ...parts.map((part) => part.comparison.repository ?? "")]}
					/>
				) : null}
			</div>
			<ul className="border-border divide-border bg-card divide-y rounded-lg border">
				<li className="flex min-w-0 flex-col gap-1.5 px-3 py-2">
					<RepositoryLine
						name={checkoutName(repository) || t("compareView.projectFolder")}
						path={repository}
						data={data}
					/>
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
					{data?.behind ? (
						<p className="text-muted-foreground text-xs">
							{t("compareView.behind", { count: data.behind, base })}
						</p>
					) : null}
				</li>
				{parts.map((part) => (
					<li key={part.key} className="flex min-w-0 flex-col gap-1 px-3 py-2">
						<RepositoryLine
							name={checkoutName(part.comparison.repository) || t("compareView.projectFolder")}
							path={part.comparison.repository}
							data={partStates[part.key]?.compared}
						/>
						<p className="text-muted-foreground truncate font-mono text-xs">
							{part.comparison.base} ←{" "}
							{part.comparison.head ??
								t("compareView.filesAsTheyAre", { name: part.comparison.name })}
						</p>
					</li>
				))}
			</ul>
		</section>
	);
	return (
		<div
			tabIndex={-1}
			onKeyDown={onKeyDown}
			className="bg-background relative flex h-full min-h-0 flex-col outline-none"
		>
			{parts.map((part) => (
				<PartWatch key={part.key} projectId={projectId} part={part} onState={onPartState} />
			))}
			{writtenAt.map((from) => (
				<ChangedSince
					key={from}
					projectId={projectId}
					repository={repository}
					from={from}
					head={data?.worktree ? undefined : (data?.headCommit ?? undefined)}
					onChanged={onChanged}
				/>
			))}
			<ReviewStart projectId={projectId} reviewId={current?.id} agent={agent} />
			{allNotes.length ? (
				// Kept at the bottom, whichever tab shows.
				<div className="pointer-events-none absolute inset-x-0 bottom-3 z-30 px-3">
					<ReviewBar
						notes={allNotes}
						focused={focused}
						target={agent.target}
						options={agent.options}
						fresh={fresh}
						onChoose={chooseTarget}
						onJump={jump}
						onSubmit={submit}
					/>
				</div>
			) : null}
			<header className="border-border flex flex-col gap-2 border-b px-4 py-2">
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
						{data ? (
							<Count>
								{data.commits.length +
									parts.reduce(
										(sum, part) => sum + (partStates[part.key]?.commits?.length ?? 0),
										0,
									)}
								{data.moreCommits || parts.some((part) => partStates[part.key]?.more) ? "+" : ""}
							</Count>
						) : null}
					</Tab>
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
					{tab === "commits" && parts.length ? (
						<button
							type="button"
							onClick={() =>
								setCommitsFolded(
									commitsFolded.size ? new Set() : new Set([key, ...parts.map((part) => part.key)]),
								)
							}
							title={commitsFolded.size ? t("compareView.unfoldAll") : t("compareView.foldAll")}
							className="text-muted-foreground hover:text-foreground hover:bg-accent ml-auto flex items-center gap-1.5 rounded-md px-2 py-1 text-xs"
						>
							{commitsFolded.size ? (
								<ChevronsUpDown aria-hidden className="size-3.5" />
							) : (
								<ChevronsDownUp aria-hidden className="size-3.5" />
							)}
							{commitsFolded.size ? t("compareView.unfoldAll") : t("compareView.foldAll")}
						</button>
					) : null}
					{tab === "files" && listed.length > 1 ? (
						<button
							type="button"
							aria-pressed={oneFile}
							title={t("compareView.oneFileHint")}
							onClick={() => {
								setOneFile(!oneFile);
								rememberReviewOneFile(!oneFile);
							}}
							className={cn(
								"hover:text-foreground hover:bg-accent flex items-center gap-1.5 rounded-md px-2 py-1 text-xs",
								oneFile ? "bg-accent text-foreground" : "text-muted-foreground",
							)}
						>
							<FileText aria-hidden className="size-3.5" />
							{t("compareView.oneFile")}
						</button>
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
				<div className={cn("min-h-0 min-w-0 flex-1 overflow-auto", allNotes.length && "pb-14")}>
					<ReviewOverview
						review={current}
						comparison={comparison}
						totals={data ? totals : undefined}
						git={gitSection}
						notes={{ ...notes, items: allItems }}
						events={events ?? NO_EVENTS}
						commits={activityCommits}
						outdated={outdated}
						onAsk={(text) => void agent.ask(text)}
						onComment={commentOnReview}
						onJump={jump}
						parts={parts.map((part) => part.comparison)}
						partOf={(comment) => partOfComment(comment.id)?.comparison}
						contributors={current ? renderContributors?.(current.id) : undefined}
					/>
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
				) : parts.length ? (
					// Across several repositories: each one's commits under its name.
					<div className="min-h-0 flex-1 overflow-auto">
						{[
							{
								key,
								repository,
								commits: data.commits,
								more: data.moreCommits,
							},
							...parts.map((part) => ({
								key: part.key,
								repository: part.comparison.repository,
								commits: partStates[part.key]?.commits,
								more: partStates[part.key]?.more ?? false,
							})),
						].map((section) => (
							<section key={section.key} aria-label={section.repository || undefined}>
								<h3 className="bg-muted/40 border-border sticky top-0 z-10 border-b text-sm font-semibold">
									<button
										type="button"
										onClick={() => foldCommits(section.key)}
										aria-expanded={!commitsFolded.has(section.key)}
										title={section.repository || undefined}
										className="text-heading hover:bg-accent/40 flex w-full items-center gap-1.5 px-3 py-1.5 text-left"
									>
										{commitsFolded.has(section.key) ? (
											<ChevronRight aria-hidden className="text-muted-foreground size-4" />
										) : (
											<ChevronDown aria-hidden className="text-muted-foreground size-4" />
										)}
										{checkoutName(section.repository) || t("compareView.projectFolder")}
										<Count>{section.commits?.length ?? "…"}</Count>
									</button>
								</h3>
								{commitsFolded.has(section.key) ? null : section.commits ? (
									<Commits
										projectId={projectId}
										repository={section.repository}
										commits={section.commits}
										more={section.more}
										onOpenDiff={
											// A commit's diff opens in the review's own repository's window only.
											section.repository === repository ? onOpenDiff : undefined
										}
									/>
								) : (
									<Note>{t("state.loading", { ns: "common" })}</Note>
								)}
							</section>
						))}
					</div>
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
								onCommentFolder={folderCommentable}
								onPick={(path) => {
									scrollTo(path);
									if (narrow()) setList(false);
								}}
							/>
						</CompareFilesPane>
					) : null}
					<div
						ref={scroller}
						className={cn("min-h-0 min-w-0 flex-1 overflow-auto", allNotes.length && "pb-14")}
					>
						{phone && listed.length ? (
							<PhoneFiles
								files={listed.map((item) => item.file)}
								viewed={listedViewed}
								comments={counts}
								onCommentFolder={folderCommentable}
								onPick={(path) =>
									// Once the sheet is gone, so the diffs scroll as they are.
									requestAnimationFrame(() => scrollTo(path))
								}
							/>
						) : null}
						{shownFile !== undefined ? (
							<div className="bg-background/95 border-border sticky top-0 z-20 flex items-center gap-2 border-b px-3 py-1.5 text-xs backdrop-blur">
								<button
									type="button"
									onClick={() => goToFile(shownAt - 1)}
									className="hover:bg-accent flex items-center gap-1 rounded-md border px-2 py-1"
								>
									<ChevronLeft aria-hidden className="size-3.5" />
									{t("compareView.previousFile")}
								</button>
								<span className="text-muted-foreground min-w-0 flex-1 truncate text-center">
									{t("compareView.fileOf", { at: shownAt + 1, count: listed.length })} ·{" "}
									<span className="text-foreground font-mono">{listed[shownAt]?.file.path}</span>
								</span>
								<button
									type="button"
									onClick={() => goToFile(shownAt + 1)}
									className="hover:bg-accent flex items-center gap-1 rounded-md border px-2 py-1"
								>
									{t("compareView.nextFile")}
									<ChevronRight aria-hidden className="size-3.5" />
								</button>
							</div>
						) : null}
						<div className="flex flex-col gap-3 p-3">
							{parts.length &&
							(shownFile === undefined || shownFile.startsWith(`compare-${key}-`)) ? (
								<RepositoryHeading
									name={checkoutName(repository) || t("compareView.projectFolder")}
									comparison={comparison}
									data={data}
									folded={shownFile === undefined && folded.has(key)}
									onFold={shownFile === undefined ? () => fold(key) : undefined}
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
								parts.length ? null : (
									<Note>{t("compareView.noFiles")}</Note>
								)
							) : parts.length && shownFile === undefined && folded.has(key) ? null : (
								data.files
									.filter(
										(file) =>
											shownFile === undefined || shownFile === `compare-${key}-${file.path}`,
									)
									.map((file) => (
										<FileDiff
											key={`${data.from}:${data.headCommit ?? ""}:${file.path}`}
											id={`compare-${key}-${file.path}`}
											projectId={projectId}
											repository={repository}
											file={file}
											from={data.from}
											// Its branch checked out here: the files as they are.
											head={data.worktree ? undefined : (data.headCommit ?? undefined)}
											notes={ownNotes}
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
									only={shownFile}
									folded={shownFile === undefined && folded.has(part.key)}
									onFold={shownFile === undefined ? () => fold(part.key) : undefined}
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
	onCommentFolder,
	onPick,
}: {
	files: GitChange[];
	viewed: ReadonlySet<string>;
	comments: ReadonlyMap<string, number>;
	onCommentFolder?: FolderCommenting;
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
							onCommentFolder={onCommentFolder}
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

/** A repository of the review: its name, with its commits, files and lines once read. */
function RepositoryLine({
	name,
	path,
	data,
}: {
	name: string;
	path?: string;
	data: GitComparison | undefined;
}) {
	const { t } = useTranslation("reviews");
	return (
		<p className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-0.5 text-sm">
			<span className="flex min-w-0 items-center gap-1.5" title={path || undefined}>
				<FolderGit2 aria-hidden className="text-muted-foreground size-4 shrink-0" />
				<span className="text-heading truncate font-semibold">{name}</span>
			</span>
			{data ? (
				<span className="text-muted-foreground flex flex-wrap items-center gap-x-3 text-xs">
					<span>{t("compareView.commits", { count: data.ahead })}</span>
					<span>{t("compareView.files", { count: data.files.length })}</span>
					<span className="font-mono tabular-nums">
						<span className="text-success">+{data.added}</span>{" "}
						<span className="text-destructive">−{data.removed}</span>
					</span>
				</span>
			) : (
				<span className="text-muted-foreground text-xs">
					{t("state.loading", { ns: "common" })}
				</span>
			)}
		</p>
	);
}
