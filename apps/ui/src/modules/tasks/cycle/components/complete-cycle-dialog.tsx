import { ChevronDown } from "lucide-react";
import { useState } from "react";

import type { TaskCycle } from "@/shared/api/generated/ahab.schemas";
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
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuRadioGroup,
	DropdownMenuRadioItem,
	DropdownMenuSeparator,
	DropdownMenuTrigger,
} from "@/shared/ui/dropdown-menu";

/** The Backlog, as the destination's value. */
const BACKLOG = "";

/**
 * Completing a cycle: where its unfinished tasks go (another open cycle, by
 * default the next one, or the Backlog). Done tasks stay with it.
 */
export function CompleteCycleDialog({
	cycle,
	cycles,
	unfinished,
	open,
	onOpenChange,
	pending,
	onComplete,
	onCloseAutoFocus,
}: {
	cycle: TaskCycle;
	/** The project's cycles, in order. */
	cycles: readonly TaskCycle[];
	/** How many of its tasks are not done. */
	unfinished: number;
	open: boolean;
	onOpenChange: (open: boolean) => void;
	pending?: boolean;
	onComplete: (destinationId: string | null) => void;
	onCloseAutoFocus?: (event: Event) => void;
}) {
	return (
		<Dialog open={open} onOpenChange={onOpenChange}>
			<DialogContent size="sm" onCloseAutoFocus={onCloseAutoFocus}>
				{/* Remounted each time it opens, so it starts from the next cycle. */}
				{open ? (
					<CompleteForm
						cycle={cycle}
						cycles={cycles}
						unfinished={unfinished}
						pending={pending}
						onCancel={() => onOpenChange(false)}
						onComplete={onComplete}
					/>
				) : null}
			</DialogContent>
		</Dialog>
	);
}

function CompleteForm({
	cycle,
	cycles,
	unfinished,
	pending,
	onCancel,
	onComplete,
}: {
	cycle: TaskCycle;
	cycles: readonly TaskCycle[];
	unfinished: number;
	pending?: boolean;
	onCancel: () => void;
	onComplete: (destinationId: string | null) => void;
}) {
	const { t } = useTranslation("tasks");
	const others = cycles.filter((other) => other.state !== "completed" && other.id !== cycle.id);
	const after = cycles.slice(cycles.findIndex((other) => other.id === cycle.id) + 1);
	const next = after.find((other) => others.includes(other)) ?? others[0];
	const [destination, setDestination] = useState(next?.id ?? BACKLOG);
	const chosen = others.find((other) => other.id === destination);
	return (
		<form
			className="flex min-h-0 flex-col"
			onSubmit={(event) => {
				event.preventDefault();
				onComplete(destination || null);
			}}
		>
			<DialogHeader>
				<DialogTitle>{t("cycle.completeTitle", { name: cycle.name })}</DialogTitle>
				<DialogDescription>{t("cycle.completeDone")}</DialogDescription>
			</DialogHeader>
			<DialogBody>
				{unfinished ? (
					<div className="flex flex-wrap items-center gap-2 text-sm">
						<span id={`complete-${cycle.id}`}>{t("cycle.unfinished", { count: unfinished })}</span>
						<DropdownMenu>
							<DropdownMenuTrigger asChild>
								<Button
									type="button"
									variant="outline"
									size="sm"
									aria-labelledby={`complete-${cycle.id} complete-${cycle.id}-value`}
									className="max-w-full"
								>
									<span id={`complete-${cycle.id}-value`} className="truncate">
										{chosen?.name ?? t("cycle.backlog")}
									</span>
									<ChevronDown aria-hidden />
								</Button>
							</DropdownMenuTrigger>
							<DropdownMenuContent align="start" className="min-w-48">
								<DropdownMenuRadioGroup value={destination} onValueChange={setDestination}>
									{others.map((other) => (
										<DropdownMenuRadioItem key={other.id} value={other.id}>
											<span className="truncate">{other.name}</span>
										</DropdownMenuRadioItem>
									))}
									{others.length ? <DropdownMenuSeparator /> : null}
									<DropdownMenuRadioItem value={BACKLOG}>
										{t("cycle.backlog")}
									</DropdownMenuRadioItem>
								</DropdownMenuRadioGroup>
							</DropdownMenuContent>
						</DropdownMenu>
					</div>
				) : (
					<p className="text-sm">{t("cycle.allDone")}</p>
				)}
			</DialogBody>
			<DialogFooter>
				<Button type="button" variant="ghost" onClick={onCancel}>
					{t("cycle.cancel")}
				</Button>
				<Button type="submit" disabled={pending}>
					{t("cycle.complete")}
				</Button>
			</DialogFooter>
		</form>
	);
}
