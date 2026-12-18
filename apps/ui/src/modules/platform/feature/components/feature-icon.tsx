import {
	FolderTree,
	GitBranch,
	GitPullRequestArrow,
	type LucideIcon,
	MessagesSquare,
	Search,
	SquareKanban,
	SquareTerminal,
} from "lucide-react";

const ICONS: Record<string, LucideIcon> = {
	sessions: MessagesSquare,
	tasks: SquareKanban,
	terminal: SquareTerminal,
	files: FolderTree,
	git: GitBranch,
	reviews: GitPullRequestArrow,
	search: Search,
};

/** A feature's icon in its tile, bright while it is on. */
export function FeatureIcon({ id, on, large }: { id: string; on: boolean; large?: boolean }) {
	const Icon = ICONS[id] ?? MessagesSquare;
	return (
		<span
			className={`flex shrink-0 items-center justify-center rounded-lg border transition-colors duration-150 ${
				large ? "size-11" : "size-9"
			} ${
				on
					? "border-primary/30 bg-primary/10 text-primary"
					: "border-border bg-muted text-muted-foreground"
			}`}
		>
			<Icon className={large ? "size-5" : "size-4.5"} aria-hidden />
		</span>
	);
}
