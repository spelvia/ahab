---
title: Introduction
description: A minimal, self-hosted agentic workspace you can configure and extend with your own plugins.
---

Ahab is a minimal, self-hosted agentic workspace you can configure and extend
with your own plugins. **Build your own agentic workspace.**

Start with bundled tools for coding agents, files, terminals and Git. Keep
what you need, replace what you want to work differently, and build plugins
for the workflows that are yours. The workspace grows around how you work.

Pi Coding Agent and Obsidian are references for this approach: a small
foundation with extensions shaping the experience. In Ahab, that foundation
connects your machines, projects and tools through one web interface.

:::note[In development]
This page describes the product we are building. Today, the server, the CLI
and the web app work, with your own computer as the first machine: projects
(each one folder on one machine), agent sessions (Claude Code, Codex, Pi, and any
agent that speaks the Agent Client Protocol) with attachments and permission
modes, files, search, Git and terminals, and plugins: a first, experimental
version (see the [Plugin SDK](/docs/plugins/)). Dedicated review, sandboxing and
cross-agent orchestration are planned for later.
:::

## Build the workspace you need

Ahab keeps its core small: connected machines, projects, shared history,
commands and the foundation for plugins and views. Everyday tools such as
Agents, Terminal, Files and Git are bundled plugins, enabled by default.
You can disable or replace them.

Your own plugins use the same extension contracts as the bundled tools.
They can add views, commands and integrations. For example, you could build
a panel for a service you use, add a command for a project task, or create
a different view of an agent conversation.

Arrange those views in tabs and split panes, choose your settings and agent
profiles, and keep the tools that fit your workflow. Customization is part
of the product's foundation.

## Work with your agents

Start agent conversations inside your projects. Choose a model, attach files
or other context, follow responses and tool activity, and answer questions
and permission requests as they arrive.

Ahab works with the agent harnesses you already use. Each keeps its own
capabilities and configuration: model choices, planning controls, skills and
permission settings depend on what that agent supports.

Save reusable agent profiles with your preferred settings, instructions,
skills and MCP servers so you can start another session with the same setup.

## Keep your tools together

Arrange agent conversations, files, terminals and Git changes beside one
another in tabs and split panes. Read an agent's response, inspect the files
it changed, edit a document or run a test without leaving the workspace.

The bundled tools are designed to cover everyday work:

- **Agents:** conversations, streamed activity, questions, approvals and usage.
- **Terminal:** persistent shells and commands on your connected machines.
- **Files:** browsing, search and editing, including Markdown and an optional
  Vim keymap.
- **Git:** status, diffs, history, branches and explicit Git operations.

## Plan work with Tasks

Open **Tasks** from the project's activity bar. It is one page: the
project's open **cycles** in order, each a section you can fold (its header
a shaded band, set apart from the next), then the **Backlog**. A cycle is a named group of tasks for when you'll do them, such
as a release or a sprint; a task is in at most one cycle, and a task in none
is in the Backlog. Drag a task between sections, or use its **Move to cycle**
menu, to plan. Tasks are in the order you give them, not sorted by status:
drag a task above another, whatever their statuses, and changing a task's
status keeps its place. Done tasks get out of the way: a task that is done,
with every sub-task under it done, waits at the end of its section under
**Show N done tasks**. A done task with a sub-task still open stays in its
place, and so does a done sub-task of an open task, struck through. Choosing
**Done** in the Status filter shows them in their places, and a completed
cycle, the record of what got done, always does. Each section counts its tasks by status and ends with
**Create task**; click a cycle's name to rename it, and use **Create cycle**
on the Backlog to add one.

**Complete cycle** moves the cycle's unfinished tasks to another open cycle
or the Backlog; done tasks stay with the completed cycle as its record. A task
and its sub-tasks move together: if anything in the tree is unfinished, all
of it moves on, done sub-tasks included.
Completed cycles are hidden until you choose **Show completed cycles** in the
toolbar's **⋯** menu; each then has **Reopen**. A completed cycle's tasks are
read-only until it is reopened. Completing a cycle says how many tasks moved
where, with **Undo** to reopen it and move them back. Deleting a cycle moves all its tasks to the
Backlog.

Switch from **List** to **Board** for the status columns of one cycle,
picked at the start of the toolbar. The Board keeps the List's order, by
status: dropping a card on another card puts it before that card, and
dropping it on an empty column only changes its status. A sub-task in the
same column as its parent stacks under the parent's card, a level in on a
rail, and folds away with the card's arrow; elsewhere it says whose it is
(↳ #4). **Collapse all sub-tasks** in the toolbar folds every task's
sub-tasks, in the List and on the Board, and **Expand all sub-tasks** shows
them again (in a narrow window it is in **⋯**). Add a task with
**Create task** in a section or column (or **New task** at the foot, on a
phone). The toolbar and filters belong to the List and Board only. Click a
task's title to open it in a panel beside the tasks, the window's whole
height (over them in a narrow window, the whole screen on a phone); drag its left edge to make it wider or narrower (double-click it to
fit the window again). Opening an agent's chat or tab keeps the panel's
width, so the tasks stay in view; **⤢** widens it by hand. Once the panel
has tabs, split it into panes, side by side or stacked, as many as fit:
drag a tab to the left, right, top or bottom edge of a pane to open it there
in a pane of its own (the pane shades where it will go), or into the middle
of another pane to show it there; right-clicking a tab opens it to the left,
right or below too.
Each pane has the tabs and shows one of them (a tab shows in one pane at
a time; clicking it in another goes to that pane); drag a divider, or focus it
and use the arrow keys, to resize them. The panes stay as you left them, per
task; on a phone the panel shows one. Once the task has tabs, the panel's
header is the row of tabs, on every tab: the back arrow (narrow windows) and
the task's number stay at its start, **⤢** and close at its end, however far
the tabs scroll, so switching tabs moves nothing and an agent's chat, shown
compact, has the room. **Ask an agent** and **⋯** (the task's cycle, Move
under, Delete) are the task's own: they show on its Overview only. New tasks start at Medium priority. The description
is markdown, shown as it reads while you type; `/` offers headings, lists,
to-dos, quotes, code and dividers, and **Image or file**. Pasting or dropping
files attaches them too: they are kept on the server with the task, an image
shows in place and another file is a link to it. Below it are the task's fields:
**Sub-tasks**, **Git** (the branches and worktrees the task is worked on:
**Link** picks one of the project's repositories, then one of its branches; a
branch checked out in a worktree is linked on that worktree), **Reviews** (the reviews of those branches), **Links** (an issue or page by its address, with GitHub, GitLab
and Jira issues and reviews recognised, or a pull request) and **Agent
sessions** (start an agent on the task or link a running
session); it lists each agent on the task or its sub-tasks once, with the
sub-tasks it works on under it. An agent working on a task links its session
to each sub-task it takes on, so that sub-task shows the work too. A
session's window shows its linked tasks at the end of its tab bar: the first
two as chips (`#28`, the title on hover; a click opens the task), the rest
counted on the **Tasks** button (in the header, on a phone). **Tasks** lists the
linked tasks and, under **Same parent**, a linked sub-task's parent and its
other sub-tasks, to open, link or unlink; **Link a task** links another. An
agent's tab in a task's panel (and its chat docked under the details) shows
the session as its window does, with a row above it for what the window's
tab and tab bar hold: which of its chats and terminals shows (and **+** for
another), the context waiting in its composer, its linked tasks (the task
itself is no chip, and **This task** in the list) and its **⋯** actions. Git lists the task's own
branches, then each sub-task's under its number and title, and the commits
linked to the task itself, each with the files and lines it changed (a
sub-task's commits show in that sub-task): agents link the branch they work on, and a sub-task's share of a
branch other tasks use too (`ahab tasks branches` and `commits`, in
[the command line](/docs/installation/cli/)). Clicking a branch opens its page
in the Git panel (its checkout's, when it is checked out in the project); clicking
a commit opens it to its files, as in the Git panel's graph, and a file opens its
diff in a tab of the task's panel, beside Overview and the agents. Reviews lists the reviews linked to the
task and its sub-tasks the same way, each as base ← head with its comments and
those not yet sent; clicking anywhere on one opens it in a tab of the task's
panel too.
**Review** offers the linked branches first (each against its checkout's
default branch), and **Choose branches…** for any other comparison; without a
linked branch it goes straight to that choice. The review is linked to the
task and opens; agents use `ahab tasks reviews`.
Git, Reviews, Sub-tasks and
Agent sessions always show; Links shows once it has
something, or once **Add field** adds it. Each sub-task says its status in
words beside its icon (the icon alone in a narrow panel). **Ask an agent**, at the bottom of the panel, chats with an agent
about the task to refine it or split it into sub-tasks. **Activity** lists
who changed what, the latest first, with **Undo latest change**.
In its **Sub-tasks**, Enter adds one and leaves the row open for the next,
and pasting several lines adds one sub-task per line; a ring shows how many
are done. In the List, a row's **+** (or **Add sub-task** in its **⋯**)
opens the same row under it, so you can split a task without opening it;
Esc closes it. Sub-tasks nest to any depth and are always in their parent's
cycle: moving a task to another cycle (or dropping it in another section)
moves its sub-tasks too, and one **Undo** brings them all back. A sub-task's
own Cycle says "Follows #N's cycle"; to plan it apart, make it top-level
first. A task put under another joins that task's cycle. **Move under…** (in a task's **⋯**) puts a task under another one, or
**Make top-level** takes it out again. Dropping a task on the lower half of
another task's row or card also makes it that task's sub-task (the upper half
places it before). Deleting a task with sub-tasks asks
"Also delete its N sub-tasks?" (yes unless you choose **Only this task**),
and **Undo** brings the whole set back. A sub-task restored while its parent
stays deleted becomes a top-level task. The "Done when" checklists of
earlier versions became sub-tasks when the server was updated.
**Modules** group related tasks by what they're part of. The toolbar's
**Module**, **Type** and **Label** menus filter the page, as does **Filter**
(status, priority, cycle); the filters that apply show as chips under the
toolbar. **Manage modules** in the **Module** menu renames, describes,
reorders or deletes them, and **Display** chooses what each task shows.
Changing a task's status, cycle or parent, or deleting it, offers **Undo** for a few
seconds; deleted tasks are also under **Recently deleted** in **⋯**, with
**Keyboard shortcuts**.

To keep a task in view while you work in another, open it in a window of
its own: middle-click its title, or use **Open in a window** in its panel's
header or its **⋯** menu. The window, titled with the task's number and
title, opens beside Tasks; open as many as you like and arrange them like
any other window, side by side or as tabs. Each shows the task's details as
its panel in Tasks does, and is kept as you left it when you come back.

To change several tasks at once, select them: a row's checkbox (on hover),
Ctrl or ⌘-click on a title, Shift-click for a range, `x` on the task with the
focus, or **Select** in its **⋯**. A bar at the foot of the tasks then sets
their **Status**, **Priority** or **Cycle**, or deletes them (their sub-tasks
too), with one **Undo** for all of them; Esc lets go of the selection. A
sub-task keeps following its parent's cycle, and a completed cycle's tasks
are left as they are.

Use **Plan with agent…** in the Tasks toolbar's **⋯** menu to turn an idea into tasks, or **Refine
with agent** inside a task to work on its definition. Under **Settings →
Features → Tasks**, you can manage labels for the whole server. Labels in
the **Type** group give quick creation an optional type picker.

Starting an agent on a task (**Start agent**, **Ask an agent**, **Start
work**) puts the task in the composer as a chip, `#22 Title` with what it is
for (Work, Refine or Plan), as a file or an image would be: the message is
yours to write, or send the chip alone. The agent gets what to do with the
task (using the `ahab tasks` command line), its title, description and
sub-tasks. In the conversation your message shows the chip, and clicking it
opens the task.

## Work across your machines

Connect a laptop, server or VM and see which agents are installed and ready
on each one. Choose where a session runs and which folder it works in.

Files stay on the machine that holds them. Ahab brings access to those
machines into one interface without copying or mounting their folders across
hosts. A session runs on one machine; linking another machine's folder into
a project does not automatically give that session access to it.

## Organize work into projects

A project is one folder on one machine: its path, and read-only or
read-write access for agents and tools. The folder can hold one repository,
several repositories or ordinary files. Agent sessions, terminals, files,
search and Git all work in the project's folder.

Give a project an optional **group** to list it under that heading in the
project switcher and the projects list; projects without a group come last.
Names need not be unique: where two projects share a name, the lists show
each one's machine and folder. The same folder can also be more than one
project, on one machine or on several.

The project switcher numbers the projects in the order it lists them:
Alt+1 to Alt+9 (⌥1 to ⌥9 on a Mac) switch to the first nine, and each row
shows its key. Drag a project by its handle, or press Alt+↑ and Alt+↓ on
it, to move it within its group; Settings → Projects keeps the same order.

Deleting a project removes it from Ahab; it does not delete the folder.

## Pick up where you left off

Session activity is recorded in a durable history. Reload the web app or
reconnect after a connection drops to recover the conversation and follow
new activity.

A new session is named after its first message. When the agent gives the
conversation a title of its own (ACP agents, Codex when its thread is
renamed, Claude Code when it writes one to its transcript), the chat and its
session take that title instead. A session or chat you rename keeps your
name.

Closing a browser tab or project view leaves its agents and terminals running. Closing an individual terminal tab inside a session asks for confirmation, then stops the process and removes its output.
Stopping work is an explicit action. Running processes still depend on the
machine that runs them staying online.

## Get started

Install the [CLI](/docs/installation/cli/): run Ahab on your computer and open
the web app in your browser. To develop Ahab, run it
[from source](/docs/installation/from-source/).
