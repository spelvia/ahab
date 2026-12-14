import { useMutation } from "@tanstack/react-query";
import { LoaderCircle, Sparkles, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import type { ImproveRequest } from "@/modules/sessions/chat/model";
import { useTranslation } from "@/shared/i18n";
import { mac } from "@/shared/platform";
import { Button } from "@/shared/ui/button";

/** Asks the agent to rewrite a draft; the new text. */
export type ImprovePrompt = (request: ImproveRequest, signal: AbortSignal) => Promise<string>;

/** What is being improved: the whole draft, or the part `from`–`to` of it. */
export interface ImproveTarget {
	from: number;
	to: number;
	/** The text from `from` to `to` when it was chosen. */
	text: string;
	/** The whole draft, when `text` is only a part of it. */
	draft?: string;
}

/** Improve prompt's shortcut, as the tooltip says it. */
export const IMPROVE_KEY = mac ? "⇧⌘E" : "Ctrl+Shift+E";

/** Whether `event` is Improve prompt's shortcut (⌘/Ctrl+Shift+E). */
export function isImproveKey(event: {
	key: string;
	metaKey: boolean;
	ctrlKey: boolean;
	shiftKey: boolean;
	altKey: boolean;
}): boolean {
	return (
		event.key.toLowerCase() === "e" &&
		event.shiftKey &&
		!event.altKey &&
		(mac ? event.metaKey : event.ctrlKey)
	);
}

/**
 * Improve prompt, above the composer's text: an optional word on how, then
 * the agent's rewrite beside the original, to accept (in place, undoable)
 * or discard. Cancel stops waiting at any point.
 */
export function PromptImprover({
	target,
	run,
	onAccept,
	onClose,
}: {
	target: ImproveTarget;
	run: ImprovePrompt;
	onAccept: (text: string) => void;
	onClose: () => void;
}) {
	const { t } = useTranslation("sessions");
	const [instruction, setInstruction] = useState("");
	const asking = useRef<AbortController | null>(null);
	const improve = useMutation({
		mutationFn: (request: ImproveRequest) => {
			asking.current?.abort();
			const controller = new AbortController();
			asking.current = controller;
			return run(request, controller.signal);
		},
	});
	// Closing stops waiting for the agent.
	useEffect(() => () => asking.current?.abort(), []);
	const start = () =>
		improve.mutate({
			text: target.text,
			...(target.draft !== undefined && { draft: target.draft }),
			...(instruction.trim() && { instruction: instruction.trim() }),
		});
	const cancel = () => {
		asking.current?.abort();
		onClose();
	};
	const result = improve.data;
	return (
		<section
			aria-label={t(target.draft !== undefined ? "improve.titlePart" : "improve.title")}
			data-prompt-improver
			className="border-border bg-background mb-2 flex flex-col gap-2 rounded-lg border p-2 text-sm"
			onKeyDown={(event) => {
				if (event.key === "Escape") {
					event.preventDefault();
					event.stopPropagation();
					cancel();
				}
			}}
		>
			<header className="flex items-center gap-1.5">
				<Sparkles className="text-primary size-3.5 shrink-0" aria-hidden />
				<span className="min-w-0 flex-1 truncate font-medium">
					{t(target.draft !== undefined ? "improve.titlePart" : "improve.title")}
				</span>
				<button
					type="button"
					onClick={cancel}
					aria-label={t("improve.close")}
					className="text-muted-foreground hover:text-foreground focus-visible:ring-ring grid size-6 place-items-center rounded-sm outline-none focus-visible:ring-2"
				>
					<X className="size-3.5" />
				</button>
			</header>
			{improve.isIdle ? (
				<form
					className="flex flex-wrap items-center gap-2"
					onSubmit={(event) => {
						event.preventDefault();
						start();
					}}
				>
					<input
						// oxlint-disable-next-line jsx-a11y/no-autofocus
						autoFocus
						aria-label={t("improve.instruction")}
						placeholder={t("improve.instructionPlaceholder")}
						value={instruction}
						maxLength={500}
						onChange={(event) => setInstruction(event.target.value)}
						className="border-input bg-background min-h-9 min-w-0 flex-1 rounded-md border px-2 text-base outline-none focus-visible:ring-2 sm:min-h-8 sm:text-sm"
					/>
					<Button type="submit" size="sm">
						{t("improve.run")}
					</Button>
				</form>
			) : improve.isPending ? (
				<div role="status" className="text-muted-foreground flex items-center gap-2">
					<LoaderCircle className="size-3.5 shrink-0 motion-safe:animate-spin" aria-hidden />
					<span className="flex-1">{t("improve.running")}</span>
					<Button type="button" size="sm" variant="ghost" onClick={cancel}>
						{t("improve.cancel")}
					</Button>
				</div>
			) : improve.isError ? (
				<div role="alert" className="flex flex-wrap items-center gap-2">
					<p className="text-destructive min-w-0 flex-1">
						{t("improve.failed", { reason: improve.error.message })}
					</p>
					<Button type="button" size="sm" onClick={start}>
						{t("improve.retry")}
					</Button>
					<Button type="button" size="sm" variant="ghost" onClick={onClose}>
						{t("improve.close")}
					</Button>
				</div>
			) : result !== undefined ? (
				<>
					<div className="grid gap-2 sm:grid-cols-2">
						<figure className="min-w-0">
							<figcaption className="text-muted-foreground mb-1 text-xs">
								{t("improve.before")}
							</figcaption>
							<p className="bg-muted/40 text-muted-foreground max-h-48 overflow-y-auto rounded-md p-2 break-words whitespace-pre-wrap">
								{target.text}
							</p>
						</figure>
						<figure className="min-w-0">
							<figcaption className="text-muted-foreground mb-1 text-xs">
								{t("improve.after")}
							</figcaption>
							<p
								data-improved
								className="bg-card max-h-48 overflow-y-auto rounded-md border p-2 break-words whitespace-pre-wrap"
							>
								{result}
							</p>
						</figure>
					</div>
					<div className="flex flex-wrap items-center justify-end gap-2">
						<Button type="button" size="sm" variant="ghost" onClick={start}>
							{t("improve.again")}
						</Button>
						<Button type="button" size="sm" variant="ghost" onClick={onClose}>
							{t("improve.discard")}
						</Button>
						<Button
							type="button"
							size="sm"
							// oxlint-disable-next-line jsx-a11y/no-autofocus
							autoFocus
							onClick={() => onAccept(result)}
						>
							{t("improve.accept")}
						</Button>
					</div>
				</>
			) : null}
		</section>
	);
}

/**
 * Where `original` now is in `text`, to replace it: still at `from`, else
 * its one other place; `undefined` when it changed or is ambiguous.
 */
export function placeOf(text: string, original: string, from: number): number | undefined {
	if (text.slice(from, from + original.length) === original) return from;
	const first = text.indexOf(original);
	if (first === -1 || text.indexOf(original, first + 1) !== -1) return undefined;
	return first;
}
