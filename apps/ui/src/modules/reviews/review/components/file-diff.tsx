import { cn } from "cn";
import { BookOpen, ChevronDown, ChevronRight, FileText, MessageSquarePlus } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import {
	Counts,
	DiffView,
	isMarkdownPath,
	MarkdownDiff,
	type ReviewNote,
	statusLetter,
} from "@/modules/projects";
import type { GitChange } from "@/shared/api/generated/ahab.schemas";
import { useTranslation } from "@/shared/i18n";
import { Checkbox } from "@/shared/ui/checkbox";
import { FileIcon } from "@/shared/ui/file-icon";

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

/** About how tall a file's diff will be before it loads (20px a line, and its folds). */
function estimatedHeight(file: GitChange): number {
	const lines = (file.added ?? 0) + (file.removed ?? 0);
	return Math.min(96 + lines * 22, 40_000);
}

const STATUS_TONE: Record<string, string> = {
	added: "text-success",
	deleted: "text-destructive",
	renamed: "text-primary",
	copied: "text-primary",
};

/** One file of the review: its header, then its diff (folded once viewed). */
export function FileDiff({
	id,
	projectId,
	repository,
	file,
	from,
	head,
	viewed,
	largeDiff,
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
	/** Lines changed beyond which its diff starts folded (0: never). */
	largeDiff: number;
	onViewed: () => void;
	onOpenFile?: () => void;
	notes: readonly ReviewNote[];
	/** The comment jumped to: its file opens to show it. */
	focused?: string;
	/** Commenting, in a review (absent: a comparison alone, while Reviews is off). */
	review?: {
		/** Adds it to the review, pending until sent (`now`: sent at once, on its own). */
		add: (note: Omit<ReviewNote, "id">, now?: boolean) => void;
		update: (id: string, comment: string) => void;
		remove: (id: string) => void;
	};
}) {
	const { t } = useTranslation("reviews");
	const [open, setOpen] = useState<boolean>();
	// Writing a comment on the file as a whole.
	const [commenting, setCommenting] = useState(false);
	// A Markdown file's changes read rendered at first; its source is a click away.
	const markdown = isMarkdownPath(file.path) && file.status !== "deleted";
	const [renderedChoice, setRendered] = useState(true);
	const rendered = markdown && renderedChoice;
	const mine = notes.filter((note) => note.path === file.path);
	const holdsFocused = mine.some((note) => note.id === focused);
	const changedLines = (file.added ?? 0) + (file.removed ?? 0);
	// A very large diff waits to be asked for.
	const large = largeDiff > 0 && changedLines > largeDiff;
	const shown = (open ?? (!viewed && !large)) || holdsFocused || commenting;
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
				<FileIcon path={file.path} className="size-4 shrink-0" />
				<span className="min-w-0 flex-1 truncate font-mono text-[0.8125rem]" title={file.path}>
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
				{markdown ? (
					<button
						type="button"
						onClick={() => {
							setRendered(!rendered);
							setOpen(true);
						}}
						aria-pressed={rendered}
						aria-label={t("compareView.rendered")}
						title={rendered ? t("compareView.sourceHint") : t("compareView.renderedHint")}
						className={cn(
							"hover:text-foreground hover:bg-accent grid size-6 place-items-center rounded",
							rendered ? "bg-accent text-foreground" : "text-muted-foreground",
						)}
					>
						<BookOpen className="size-3.5" />
					</button>
				) : null}
				{review ? (
					<button
						type="button"
						onClick={() => setCommenting(true)}
						aria-label={t("compareView.commentOnFile")}
						title={t("compareView.commentOnFileHint")}
						className="text-muted-foreground hover:text-foreground hover:bg-accent grid size-6 place-items-center rounded"
					>
						<MessageSquarePlus className="size-3.5" />
					</button>
				) : null}
				{onOpenFile ? (
					<button
						type="button"
						onClick={onOpenFile}
						aria-label={t("compareView.openFile")}
						title={t("compareView.openFile")}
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
				seen && rendered ? (
					<MarkdownDiff
						projectId={projectId}
						repository={repository}
						path={file.path}
						oldPath={file.oldPath ?? undefined}
						base={from}
						head={head}
						review={
							review
								? {
										notes: mine,
										focused,
										add: review.add,
										update: review.update,
										remove: review.remove,
										commentingFile: commenting,
										onCommentingFileDone: () => setCommenting(false),
									}
								: undefined
						}
					/>
				) : seen ? (
					<DiffView
						projectId={projectId}
						repository={repository}
						path={file.path}
						oldPath={file.oldPath ?? undefined}
						group="compare"
						base={from}
						head={head}
						embedded
						review={
							review
								? {
										notes: mine,
										focused,
										add: review.add,
										update: review.update,
										remove: review.remove,
										commentingFile: commenting,
										onCommentingFileDone: () => setCommenting(false),
									}
								: undefined
						}
					/>
				) : (
					// About its height, so what is below it stays where it is when it loads.
					<div style={{ height: estimatedHeight(file) }} />
				)
			) : large && open === undefined && !viewed ? (
				<div className="text-muted-foreground flex flex-wrap items-center justify-center gap-x-3 gap-y-1 p-4 text-xs">
					<span>{t("compareView.largeFolded", { count: changedLines })}</span>
					<button
						type="button"
						onClick={() => setOpen(true)}
						className="text-foreground hover:bg-accent rounded-md border px-2 py-1 font-medium"
					>
						{t("compareView.showDiff")}
					</button>
				</div>
			) : null}
		</section>
	);
}
