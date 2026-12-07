/**
 * Math in markdown (KaTeX): `$…$` inline and `$$…$$` on lines of their own,
 * and the `\(…\)` and `\[…\]` many agents write, turned into those, as is
 * `$$…$$` written on one line (remark-math would set it inline; GitHub and
 * editors show it on its own). Code, fenced or inline, is left as it is.
 */

/** Whether `text` may hold math, so KaTeX is worth loading. */
export function mayHoldMath(text: string): boolean {
	return /\$|\\\(|\\\[/.test(text);
}

/**
 * `text` with `\(…\)` as `$…$`, and `\[…\]` and a line of `$$…$$` as a
 * `$$` block, outside code.
 */
export function normalizeMath(text: string): string {
	if (!/\\\(|\\\[|^[ \t]*\$\$/m.test(text)) return text;
	// Fenced blocks and inline code are kept: odd pieces are code.
	return text
		.split(/(^(?:```|~~~)[^\n]*\n[\s\S]*?^(?:```|~~~)[ \t]*$|`[^`\n]+`)/m)
		.map((piece, at) =>
			at % 2 === 1
				? piece
				: piece
						.replace(/\\\[([\s\S]+?)\\\]/g, (_, math: string) => `\n$$\n${math.trim()}\n$$\n`)
						// Kept at its indentation, so it stays in its list item.
						.replace(
							/^([ \t]*)\$\$((?:(?!\$\$)[^\n])+)\$\$[ \t]*$/gm,
							(line: string, indent: string, math: string) =>
								math.trim() ? `\n${indent}$$\n${indent}${math.trim()}\n${indent}$$\n` : line,
						)
						.replace(/\\\(([\s\S]+?)\\\)/g, (_, math: string) => `$${math.trim()}$`),
		)
		.join("");
}
