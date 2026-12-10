import { cn } from "cn";
import { ChevronsDownUp, ChevronsUpDown } from "lucide-react";
import { createContext, type ReactNode, useCallback, useContext, useMemo, useState } from "react";

import { type TaskFold, UNFOLDED, isFolded, toggleFold } from "@/modules/tasks/task/model";
import { useTranslation } from "@/shared/i18n";
import { DropdownMenuItem, DropdownMenuSeparator } from "@/shared/ui/dropdown-menu";

interface FoldContext {
	fold: TaskFold;
	folded: (id: string) => boolean;
	/** Folds or unfolds one task's sub-tasks (toggles without `folded`). */
	toggle: (id: string, folded?: boolean) => void;
	/** Folds or unfolds every task's. */
	setAll: (folded: boolean) => void;
}

const Context = createContext<FoldContext>({
	fold: UNFOLDED,
	folded: () => false,
	toggle: () => {},
	setAll: () => {},
});

/** Which tasks show their sub-tasks, the same in the List and on the Board. */
export function TaskFoldProvider({ children }: { children: ReactNode }) {
	const [fold, setFold] = useState<TaskFold>(UNFOLDED);
	// The same functions throughout: rows given them need not redraw.
	const toggle = useCallback(
		(id: string, folded?: boolean) => setFold((current) => toggleFold(current, id, folded)),
		[],
	);
	const setAll = useCallback((all: boolean) => setFold({ all, except: new Set() }), []);
	const value = useMemo<FoldContext>(
		() => ({ fold, folded: (id) => isFolded(fold, id), toggle, setAll }),
		[fold, toggle, setAll],
	);
	return <Context.Provider value={value}>{children}</Context.Provider>;
}

export function useTaskFold() {
	return useContext(Context);
}

/** Fold all or unfold all, whichever is next: unfold once all are folded as asked. */
function useFoldAll() {
	const { t } = useTranslation("tasks");
	const { fold, setAll } = useTaskFold();
	const unfold = fold.all && fold.except.size === 0;
	return {
		unfold,
		setAll,
		label: t(unfold ? "toolbar.expandAll" : "toolbar.collapseAll"),
		Icon: unfold ? ChevronsUpDown : ChevronsDownUp,
	};
}

/** The toolbar's button folding every task's sub-tasks, or unfolding them all again. */
export function FoldAllButton({ className }: { className?: string }) {
	const { unfold, setAll, label, Icon } = useFoldAll();
	return (
		<button
			type="button"
			aria-label={label}
			title={label}
			onClick={() => setAll(!unfold)}
			className={cn(
				"text-muted-foreground hover:text-foreground hover:bg-accent focus-visible:ring-ring grid size-8 shrink-0 place-items-center rounded-md outline-none focus-visible:ring-2",
				className,
			)}
		>
			<Icon aria-hidden className="size-4" />
		</button>
	);
}

/** The same in the toolbar's ⋯, when the bar has no room for the button. */
export function FoldAllItem() {
	const { unfold, setAll, label, Icon } = useFoldAll();
	return (
		<>
			<DropdownMenuItem onSelect={() => setAll(!unfold)}>
				<Icon />
				{label}
			</DropdownMenuItem>
			<DropdownMenuSeparator />
		</>
	);
}
