import { cn } from "cn";
import { Check, GitCommitHorizontal, History } from "lucide-react";
import { useState } from "react";

import { useRefLog } from "@/modules/projects/git/api";
import { ago } from "@/shared/format";
import { useTranslation } from "@/shared/i18n";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuLabel,
	DropdownMenuSeparator,
	DropdownMenuTrigger,
} from "@/shared/ui/dropdown-menu";
import { Picker, type PickerOption } from "@/shared/ui/picker";

/**
 * One side of a comparison: a branch (its latest commit, HEAD, by default),
 * and beside it the branch's history, to pick an earlier commit instead.
 */
export function RefSide({
	projectId,
	repository,
	label,
	value,
	options,
	onChange,
	className,
}: {
	projectId: string;
	/** The checkout whose branches and history are offered. */
	repository?: string;
	label: string;
	/** A branch, tag or commit; `""` for an option such as the files as they are. */
	value: string;
	/** The branches (and any other choices). */
	options: PickerOption[];
	onChange: (value: string) => void;
	/** The branch picker's look. */
	className?: string;
}) {
	const { t } = useTranslation("projects");
	// A commit picked from a branch's history: that branch, to show it with it.
	const [picked, setPicked] = useState<{ branch: string; commit: string }>();
	const isOption = options.some((option) => option.value === value);
	const branch = isOption ? value : picked?.commit === value ? picked.branch : undefined;
	// The history listed: the branch's, or a commit's own (a side opened as one).
	const from = branch || value || undefined;
	const [open, setOpen] = useState(false);
	const log = useRefLog(projectId, repository, from, open);
	const shown = isOption
		? options
		: [
				{
					value,
					label: branch ? `${branch} @ ${value}` : value,
					icon: <GitCommitHorizontal className="size-3.5" />,
				},
				...options,
			];
	return (
		<span className="flex min-w-0 items-center gap-0.5">
			<Picker
				label={label}
				value={value}
				options={shown}
				onChange={(next) => {
					setPicked(undefined);
					onChange(next);
				}}
				className={className}
			/>
			{from ? (
				<DropdownMenu open={open} onOpenChange={setOpen}>
					<DropdownMenuTrigger
						aria-label={t("compareView.history", { side: label, name: from })}
						title={t("compareView.history", { side: label, name: from })}
						className="text-muted-foreground hover:text-foreground hover:bg-accent data-[state=open]:bg-accent focus-visible:ring-ring grid size-7 shrink-0 place-items-center rounded-md outline-none focus-visible:ring-2"
					>
						<History className="size-3.5" />
					</DropdownMenuTrigger>
					<DropdownMenuContent align="start" className="max-h-80 w-80 overflow-auto">
						<DropdownMenuLabel className="truncate font-mono text-xs">{from}</DropdownMenuLabel>
						{branch ? (
							<>
								<DropdownMenuItem
									onSelect={() => {
										setPicked(undefined);
										onChange(branch);
									}}
								>
									<Check className={cn(isOption ? "opacity-100" : "opacity-0")} />
									{t("compareView.latest")}
								</DropdownMenuItem>
								<DropdownMenuSeparator />
							</>
						) : null}
						{log.isPending ? (
							<p className="text-muted-foreground px-2 py-1.5 text-xs">
								{t("state.loading", { ns: "common" })}
							</p>
						) : (
							(log.data?.commits ?? []).map((commit) => (
								<DropdownMenuItem
									key={commit.hash}
									onSelect={() => {
										if (branch) setPicked({ branch, commit: commit.short });
										onChange(commit.short);
									}}
									className="text-xs"
								>
									<Check className={cn(commit.short === value ? "opacity-100" : "opacity-0")} />
									<code className="text-muted-foreground shrink-0">{commit.short}</code>
									<span className="min-w-0 flex-1 truncate">{commit.subject}</span>
									<span className="text-muted-foreground shrink-0">{ago(commit.time * 1000)}</span>
								</DropdownMenuItem>
							))
						)}
					</DropdownMenuContent>
				</DropdownMenu>
			) : null}
		</span>
	);
}
