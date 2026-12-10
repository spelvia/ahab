import { cn } from "cn";
import { Plus } from "lucide-react";
import { type KeyboardEvent, useEffect, useId, useRef, useState } from "react";

import { useCatalog, useEditOrganization } from "@/modules/tasks/organization";
import { useCreateTask } from "@/modules/tasks/task/api";
import { useActions } from "@/modules/tasks/task/components/task-actions";
import { TypeChoice } from "@/modules/tasks/task/components/task-properties";
import { filterDefaults, showsUnder, TITLE_MAX, titleLength } from "@/modules/tasks/task/model";
import type { TaskPriority, TaskStatus } from "@/shared/api/generated/ahab.schemas";
import { useTranslation } from "@/shared/i18n";
import { Button } from "@/shared/ui/button";
import { toast } from "@/shared/ui/toast";

/**
 * Writing a new task in place, at the end of a column or a group: Enter adds
 * it and stays open for the next one, Shift+Enter adds it and closes,
 * Escape closes. Only the title is asked for; the rest comes later.
 */
export function TaskComposer({
	projectId,
	cycleId,
	moduleId,
	parentId,
	status,
	priority = "medium",
	place,
	onClose,
	className,
	row = false,
}: {
	projectId: string;
	/** The cycle it goes into; the Backlog when none. */
	cycleId?: string | null;
	moduleId?: string;
	parentId?: string;
	status: TaskStatus;
	/** Medium unless given. */
	priority?: TaskPriority;
	/** Where the task is added, when not its status's column or group: "High". */
	place?: string;
	onClose: () => void;
	className?: string;
	/** A list's quick add: one line, the height of a row. */
	row?: boolean;
}) {
	const { t } = useTranslation("tasks");
	const [title, setTitle] = useState("");
	const [type, setType] = useState<string | null>(null);
	const field = useRef<HTMLTextAreaElement>(null);
	const line = useRef<HTMLInputElement>(null);
	const form = useRef<HTMLFormElement>(null);
	const create = useCreateTask(projectId);
	const organize = useEditOrganization(projectId);
	const { filters, query, clearFilters } = useActions();
	const typeGroupId = useCatalog().data?.typeGroupId;
	const statusName = place ?? t(`status.${status}`);
	const hint = `task-composer-hint-${useId()}`;

	useEffect(() => {
		const input = field.current ?? line.current;
		input?.focus({ preventScroll: true });
		if (form.current) keepInView(form.current);
		// An on-screen keyboard shrinks the visible screen as it opens: the
		// whole composer (its field, Add and Close) stays above it.
		const screen = window.visualViewport;
		if (!screen) return;
		const keep = () => {
			const current = form.current;
			if (current?.contains(document.activeElement)) keepInView(current);
		};
		screen.addEventListener("resize", keep);
		return () => screen.removeEventListener("resize", keep);
	}, []);

	const length = titleLength(title);
	const tooLong = length > TITLE_MAX;
	const tooLongText = t("titleTooLong", { max: TITLE_MAX, count: length });
	const submit = (close: boolean, written = title) => {
		const text = written.trim();
		if (titleLength(written) > TITLE_MAX) return;
		// Not the same title twice while it saves; the next one may go.
		if (create.isPending && create.variables?.data.title === text) return;
		if (!text) {
			if (close) onClose();
			return;
		}
		// Made under filters, it takes the one Module, type or label they pick.
		const given = filterDefaults(filters, typeGroupId);
		const module = moduleId ?? given.moduleId;
		const typeLabelId = type || given.typeLabelId;
		create.mutate(
			{
				project: projectId,
				data: {
					title: text,
					status,
					priority,
					cycleId: cycleId ?? undefined,
					moduleId: module,
					parentId,
					typeLabelId,
				},
			},
			{
				onSuccess: (task) => {
					const labelIds = [typeLabelId, given.labelId].filter((id): id is string => !!id);
					if (given.labelId)
						organize.mutate({
							kind: "assignLabel",
							taskId: task.id,
							revision: task.revision,
							labelId: given.labelId,
							selected: true,
						});
					// Still hidden (a status, priority or cycle filter, or the search): say so.
					if (
						!showsUnder(task, query.trim().toLowerCase(), filters, { moduleId: module, labelIds })
					)
						toast(t("composer.hidden", { number: task.number }), {
							action: { label: t("composer.show"), run: clearFilters },
						});
					// Typed on while it saved, the next title stays.
					setTitle((current) => (current.trim() === text ? "" : current));
					if (close) onClose();
					else (field.current ?? line.current)?.focus();
				},
			},
		);
	};

	const keys = (event: KeyboardEvent) => {
		if (event.key === "Escape") {
			event.preventDefault();
			onClose();
		} else if (event.key === "Enter" && !event.nativeEvent.isComposing) {
			event.preventDefault();
			submit(event.shiftKey);
		}
	};
	if (row)
		return (
			<form
				ref={form}
				className={cn("flex h-10 min-w-0 items-center gap-2 border-b pr-2 pl-9", className)}
				onSubmit={(event) => {
					event.preventDefault();
					submit(false);
				}}
			>
				<Plus aria-hidden className="text-muted-foreground size-4 shrink-0" />
				<input
					ref={line}
					value={title}
					aria-label={t("composer.label", { status: statusName })}
					placeholder={t("composer.placeholder")}
					title={t("composer.keys")}
					aria-invalid={create.isError || tooLong || undefined}
					aria-describedby={hint}
					readOnly={create.isPending}
					aria-busy={create.isPending || undefined}
					onChange={(event) => setTitle(event.target.value)}
					onKeyDown={keys}
					className="text-heading placeholder:text-muted-foreground min-w-0 flex-1 bg-transparent text-sm outline-none"
				/>
				<span id={hint} className="sr-only">
					{t("composer.hint")}
				</span>
				{tooLong || create.isError ? (
					<span
						role="alert"
						title={tooLong ? tooLongText : create.error?.message}
						className="text-destructive max-w-64 truncate text-xs"
					>
						{tooLong ? tooLongText : create.error?.message}
					</span>
				) : null}
				<TypeChoice value={type} onChange={setType} />
			</form>
		);

	return (
		<form
			ref={form}
			className={cn("bg-card space-y-2 rounded-md border p-2", className)}
			onSubmit={(event) => {
				event.preventDefault();
				submit(false);
			}}
		>
			<textarea
				ref={field}
				value={title}
				rows={2}
				aria-label={t("composer.label", { status: statusName })}
				placeholder={t("composer.placeholder")}
				title={t("composer.keys")}
				aria-invalid={create.isError || tooLong || undefined}
				aria-describedby={hint}
				// Read-only, not disabled, while it adds: focus stays for the next one.
				readOnly={create.isPending}
				aria-busy={create.isPending || undefined}
				onChange={(event) => {
					const value = event.target.value;
					// A phone's Enter may come as a new line rather than a key: it adds the task.
					if (value.includes("\n")) {
						const written = value.replace(/\n/g, " ").trimEnd();
						setTitle(written);
						submit(false, written);
					} else setTitle(value);
				}}
				onKeyDown={keys}
				enterKeyHint="enter"
				className="text-heading placeholder:text-muted-foreground block w-full resize-none bg-transparent px-1 text-sm leading-5 outline-none"
			/>
			{tooLong || create.isError ? (
				<p role="alert" className="text-destructive px-1 text-xs">
					{tooLong ? tooLongText : create.error?.message}
				</p>
			) : (
				<p id={hint} className="text-muted-foreground px-1 text-xs">
					{t("composer.hint")}
				</p>
			)}
			<div className="flex items-center gap-1.5">
				<span className="mr-auto">
					<TypeChoice value={type} onChange={setType} />
				</span>
				<Button type="submit" size="sm" disabled={create.isPending || !title.trim() || tooLong}>
					{create.isPending ? t("composer.adding") : t("composer.add")}
				</Button>
				<Button type="button" size="sm" variant="ghost" onClick={onClose}>
					{t("composer.close")}
				</Button>
			</div>
		</form>
	);
}

/** Scrolls `node` into view, and above the on-screen keyboard where one covers it. */
function keepInView(node: HTMLElement) {
	node.scrollIntoView?.({ block: "nearest", inline: "nearest" });
	const screen = window.visualViewport;
	if (!screen) return;
	const over = node.getBoundingClientRect().bottom - (screen.offsetTop + screen.height);
	if (over <= 0) return;
	let scroller = node.parentElement;
	while (scroller && scroller.scrollHeight <= scroller.clientHeight)
		scroller = scroller.parentElement;
	scroller?.scrollBy({ top: over + 8 });
}
