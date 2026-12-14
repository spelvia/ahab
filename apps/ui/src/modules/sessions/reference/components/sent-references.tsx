import { preview, ReferenceChip } from "@/modules/sessions/reference/components/reference-chip";
import type { SentReference } from "@/modules/sessions/reference/model";
import { useChatContext } from "@/shared/chat-context/context";
import { purposeNote } from "@/shared/chat-context/model";
import { QUOTE_AGENT, QUOTE_USER } from "@/shared/chat-context/model";
import { linesLabel } from "@/shared/editor/model";
import { i18n, useTranslation } from "@/shared/i18n";

function label(reference: SentReference): string {
	const path = reference.path ?? "";
	const lines =
		reference.startLine !== undefined
			? linesLabel(path, reference.startLine, reference.endLine ?? reference.startLine)
			: path;
	switch (reference.kind) {
		case "diffHunk":
			return i18n.t("sessions:references.diff", { lines });
		case "terminalOutput":
			return reference.label
				? i18n.t("sessions:references.terminalFrom", { label: reference.label })
				: i18n.t("sessions:references.terminal");
		case "searchResults":
			return reference.label
				? i18n.t("sessions:references.searchFor", { label: reference.label })
				: i18n.t("sessions:references.search");
		case "chatHistory":
			return reference.label
				? i18n.t("sessions:references.historyFrom", { label: reference.label })
				: i18n.t("sessions:references.history");
		case "task":
			return i18n.t("sessions:references.task", {
				number: reference.taskNumber ?? "?",
				title: reference.label ?? "",
			});
		case "chatQuote":
			return reference.label === QUOTE_AGENT
				? i18n.t("sessions:references.quoteAgent")
				: reference.label === QUOTE_USER
					? i18n.t("sessions:references.quoteUser")
					: i18n.t("sessions:references.quote");
		case "other":
			return reference.label ?? path;
		default:
			return lines;
	}
}

/** The context a sent message carried, as chips; files open at their lines. */
export function SentReferences({
	references,
	onOpenFile,
}: {
	references: SentReference[];
	onOpenFile?: (path: string, line?: number) => void;
}) {
	const { t } = useTranslation("sessions");
	const openTask = useChatContext()?.openTask;
	if (references.length === 0) return null;
	return (
		<ul
			aria-label={t("references.sent")}
			className="flex max-w-[85%] flex-wrap justify-end gap-1.5"
		>
			{references.map((reference, index) => (
				// oxlint-disable-next-line no-array-index-key -- a sent message never changes
				<li key={index}>
					<ReferenceChip
						kind={reference.kind}
						label={label(reference)}
						path={reference.path}
						stale={reference.stale}
						note={purposeNote(reference.taskPurpose)}
						title={preview(reference.text)}
						onOpen={
							reference.kind === "task"
								? reference.taskNumber !== undefined && openTask
									? () => openTask(reference.taskNumber ?? 0)
									: undefined
								: reference.path && onOpenFile
									? () => onOpenFile(reference.path ?? "", reference.startLine)
									: undefined
						}
					/>
				</li>
			))}
		</ul>
	);
}
