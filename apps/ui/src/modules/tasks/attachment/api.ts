import { addTaskAttachment } from "@/shared/api/generated/tasks-attachment/tasks-attachment";

/**
 * Keeps files with a task on the server, one after another (in the order
 * given), and answers the markdown that shows each in its description.
 */
export async function attachToTask(taskId: string, files: File[]): Promise<string[]> {
	const added: string[] = [];
	for (const file of files) {
		// One at a time: their markdown keeps the files' order.
		// oxlint-disable-next-line no-await-in-loop
		const attachment = await addTaskAttachment(taskId, file, { name: file.name || "file" });
		added.push(attachment.markdown);
	}
	return added;
}
