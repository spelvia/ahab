import { cn } from "cn";
import { ArrowUpToLine, Search } from "lucide-react";
import { useId, useMemo, useRef, useState } from "react";

import { StatusIcon } from "@/modules/tasks/task/components/status-icon";
import { descendantsOf } from "@/modules/tasks/task/model";
import type { Task } from "@/shared/api/generated/ahab.schemas";
import { useTranslation } from "@/shared/i18n";
import { Button } from "@/shared/ui/button";
import {
	Dialog,
	DialogBody,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
} from "@/shared/ui/dialog";

/**
 * Deleting a task with sub-tasks: "Also delete N sub-tasks?", yes by
 * default (its button has the focus); No deletes the task alone, its
 * sub-tasks moving up to the top level.
 */
export function DeleteTreeDialog({
	task,
	count,
	onAnswer,
	onCloseAutoFocus,
}: {
	task: Task | null;
	/** Its sub-tasks at every depth. */
	count: number;
	/** `true`: with its sub-tasks; `false`: alone; `null`: not at all. */
	onAnswer: (withSubtasks: boolean | null) => void;
	onCloseAutoFocus: (event: Event) => void;
}) {
	const { t } = useTranslation("tasks");
	const yes = useRef<HTMLButtonElement>(null);
	return (
		<Dialog open={task !== null} onOpenChange={(open) => (open ? null : onAnswer(null))}>
			<DialogContent
				size="sm"
				role="alertdialog"
				// Yes by default: Enter deletes them all.
				onOpenAutoFocus={(event) => {
					event.preventDefault();
					yes.current?.focus();
				}}
				onCloseAutoFocus={onCloseAutoFocus}
			>
				<DialogHeader className="pb-6">
					<DialogTitle>{t("deleteTree.title", { count })}</DialogTitle>
					<DialogDescription>
						{task ? t("deleteTree.description", { number: task.number, title: task.title }) : null}
					</DialogDescription>
				</DialogHeader>
				<DialogFooter>
					<Button variant="ghost" onClick={() => onAnswer(null)}>
						{t("deleteTree.cancel")}
					</Button>
					<Button variant="outline" onClick={() => onAnswer(false)}>
						{t("deleteTree.alone")}
					</Button>
					<Button ref={yes} variant="destructive" onClick={() => onAnswer(true)}>
						{t("deleteTree.all", { count: count + 1 })}
					</Button>
				</DialogFooter>
			</DialogContent>
		</Dialog>
	);
}

/**
 * Move under…: a search over the project's tasks (not this one, nor what is
 * under it, nor its parent now), and Make top-level.
 */
export function MoveUnderDialog({
	task,
	items,
	onPick,
	onCloseAutoFocus,
}: {
	task: Task | null;
	items: readonly Task[];
	/** The new parent (`null`: top level); `undefined`: closed without a choice. */
	onPick: (parentId: string | null | undefined) => void;
	onCloseAutoFocus: (event: Event) => void;
}) {
	const { t } = useTranslation("tasks");
	return (
		<Dialog open={task !== null} onOpenChange={(open) => (open ? null : onPick(undefined))}>
			<DialogContent size="md" aria-describedby={undefined} onCloseAutoFocus={onCloseAutoFocus}>
				<DialogHeader>
					<DialogTitle>
						{task ? t("move.title", { number: task.number, title: task.title }) : null}
					</DialogTitle>
				</DialogHeader>
				{task ? <MovePicker task={task} items={items} onPick={onPick} /> : null}
			</DialogContent>
		</Dialog>
	);
}

function MovePicker({
	task,
	items,
	onPick,
}: {
	task: Task;
	items: readonly Task[];
	onPick: (parentId: string | null) => void;
}) {
	const { t } = useTranslation("tasks");
	const [query, setQuery] = useState("");
	const list = useId();
	const candidates = useMemo(() => {
		const below = new Set(descendantsOf(task, items).map((item) => item.id));
		return items.filter(
			(item) => item.id !== task.id && item.id !== task.parentId && !below.has(item.id),
		);
	}, [task, items]);
	const words = query.trim().toLowerCase().replace(/^#/, "");
	const shown = candidates
		.filter(
			(item) =>
				!words || String(item.number).startsWith(words) || item.title.toLowerCase().includes(words),
		)
		.slice(0, 50);
	const option =
		"hover:bg-accent focus-visible:bg-accent focus-visible:ring-ring flex h-9 w-full min-w-0 items-center gap-2 rounded-md px-2 text-left text-sm outline-none focus-visible:ring-2";
	return (
		<DialogBody className="grid gap-2">
			<label className="border-input focus-within:ring-ring/40 flex h-9 items-center gap-2 rounded-md border px-2 focus-within:ring-2">
				<Search aria-hidden className="text-muted-foreground size-4 shrink-0" />
				<input
					autoFocus
					value={query}
					onChange={(event) => setQuery(event.target.value)}
					aria-label={t("move.search")}
					aria-controls={list}
					placeholder={t("move.search")}
					onKeyDown={(event) => {
						// Enter takes the first match.
						if (event.key !== "Enter" || !shown[0]) return;
						event.preventDefault();
						onPick(shown[0].id);
					}}
					className="placeholder:text-muted-foreground min-w-0 flex-1 bg-transparent text-sm outline-none"
				/>
			</label>
			<ul id={list} aria-label={t("move.candidates")} className="max-h-80 overflow-y-auto">
				{task.parentId ? (
					<li>
						<button type="button" className={option} onClick={() => onPick(null)}>
							<ArrowUpToLine aria-hidden className="text-muted-foreground size-4 shrink-0" />
							<span className="text-heading">{t("move.topLevel")}</span>
						</button>
					</li>
				) : null}
				{shown.map((item) => (
					<li key={item.id}>
						<button type="button" className={option} onClick={() => onPick(item.id)}>
							<StatusIcon status={item.status} className="size-3.5 shrink-0" />
							<span className="text-muted-foreground shrink-0 font-mono text-xs tabular-nums">
								#{item.number}
							</span>
							<span className={cn("min-w-0 flex-1 truncate", "text-heading")}>{item.title}</span>
						</button>
					</li>
				))}
				{!shown.length ? (
					<li className="text-muted-foreground px-2 py-2 text-sm">{t("move.none")}</li>
				) : null}
			</ul>
		</DialogBody>
	);
}
