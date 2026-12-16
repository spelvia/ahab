import { cn } from "cn";
import { useMemo } from "react";

import { useDiff } from "@/modules/projects/git/api";
import { type MarkdownChange, markdownChanges } from "@/modules/projects/git/model";
import { explain } from "@/shared/api/problems";
import { useTranslation } from "@/shared/i18n";
import { Markdown } from "@/shared/ui/markdown";
import { Note } from "@/shared/ui/note";

const TONE: Record<MarkdownChange["kind"], string> = {
	same: "border-transparent",
	added: "border-success bg-success/[0.06]",
	removed: "border-destructive bg-destructive/[0.06] opacity-70",
};

/**
 * A Markdown file's changes, read rendered rather than as lines: the
 * document as it is now, each block added marked green and each removed
 * one (before what replaced it) red, the rest as it was.
 */
export function MarkdownDiff({
	projectId,
	repository,
	path,
	oldPath,
	base,
	head,
}: {
	projectId: string;
	/** A repository inside the project's folder; absent for the one it is in. */
	repository?: string;
	/** Relative to the repository. */
	path: string;
	oldPath?: string;
	/** The commits the two sides are at (`head` absent: the files as they are). */
	base: string;
	head?: string;
}) {
	const { t } = useTranslation("projects");
	// The same answer as the file's diff: asked for once.
	const diff = useDiff(projectId, { path, oldPath, group: "compare", base, head, repository });
	const text = diff.data && !diff.data.binary && !diff.data.tooLarge ? diff.data : undefined;
	const changes = useMemo(
		() => (text ? markdownChanges(text.old ?? "", text.new ?? "") : []),
		[text],
	);
	if (diff.isPending) return <Note>{t("state.loading", { ns: "common" })}</Note>;
	if (diff.isError) return <Note>{explain(diff.error, t("diffView.cannotShow"))}</Note>;
	if (!text) return <Note>{t("diffView.tooLarge")}</Note>;
	if (!changes.length) return <Note>{t("diffView.noChanges")}</Note>;
	const imageBase = { project: projectId, path: repository ? `${repository}/${path}` : path };
	return (
		<div className="flex flex-col gap-1 px-2 py-3">
			{changes.map((change, index) => (
				<div
					// A block's place is what it is: the list never reorders.
					// oxlint-disable-next-line react/no-array-index-key
					key={index}
					data-change={change.kind}
					aria-label={change.kind === "same" ? undefined : t(`markdownDiff.${change.kind}`)}
					role={change.kind === "same" ? undefined : "group"}
					className={cn("rounded-r border-l-[3px] px-3 py-0.5", TONE[change.kind])}
				>
					<Markdown html text={change.text} imageBase={imageBase} className="text-sm" />
				</div>
			))}
		</div>
	);
}
