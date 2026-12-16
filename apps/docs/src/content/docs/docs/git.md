---
title: Git
description: A project's repositories and worktrees in the Git panel, their branches, switching between them, and comparing two branches, commits or worktrees as a review.
---

The **Git** panel (the branch icon on the right) shows the Git repositories
of the open project: their changes, branches, worktrees and commits.

:::note[Status]
Everything below works from **0.1.0-rc.3** (not released yet). In 0.1.0-rc.2
and earlier, the panel lists every repository and worktree as a section of
its own, with its changes, commit box, branch picker, graph and stashes. A
machine running an older Ahab answers the repository list, worktrees and
comparing with "update this machine".
:::

## Repositories

The panel opens on the project's **repositories**, one card each:
its name and folder, the branch it is on, how many files changed, how far
it is ahead of or behind its upstream, and how many worktrees it has. Cards
can be searched, ordered by name or by most changed files, and pinned to
the top. A worktree is not a card of its own: it belongs to its repository.

Repositories in folders of their own (`repositories/devops/ci/…`) are shown
as a tree of those folders, or as one list. The options button beside the
search field chooses which, how they are ordered (by name or most changes),
and opens or closes every folder. A folder says how many repositories it
holds and how many have changes. The top folders are open at first; which are
open is remembered in this browser. Searching opens every folder with a match,
and pinned repositories stay above the tree.

When the project's folder is a single repository, the panel opens that
repository's page at once. When it is a repository that holds others (a
workspace whose own repositories sit in a folder it ignores), it comes first,
then the ones inside it; its submodules stay part of it.

Folders named in the project's `.ignore` file (gitignore's syntax, the file
tools such as ripgrep read; Git never does) are not looked into, so a line
`archive/` keeps old checkouts out of the list. `.gitignore` is not enough
for this, since a workspace usually ignores the very repositories it holds.

## A repository's page

A card opens the repository's page, still in the panel; the back arrow
returns to the list. It shows:

- **About**: the number of commits, branches, contributors, tags and
  stashes, and the month of the first commit; then the remotes and when the repository last fetched. A remote on
  GitHub, GitLab or another host links to its page; a password or token in
  its address is never shown.
- **Branches & worktrees**: one list. A branch checked out in a worktree
  is marked with the worktree's icon, its folder and how many files
  changed; the repository's own checkout is marked as such; the default
  branch (what `origin/HEAD` names, else `main` or `master`) says so, and so
  does a branch already merged into it. Remote branches are folded at the
  end. A row's buttons switch a worktree's branch, switch to a branch, or
  compare.

The options button beside **Branches & worktrees** orders the branches by latest
commit or by name, and groups them by **status** (checked out, not in sync
with upstream, active, stale: no commit in 30 days, merged into the default
branch), by **last activity** (today, this week, this month, older), or not
at all. Each group folds and opens; merged, stale and older ones start
folded, and this browser remembers the rest. The default branch is always
at the top, above every group; then the page's own checkout.

A row opens its own page:

- **A checkout** (the repository's own, or a worktree): its changes and
  commit box, its stashes, and the graph of commits, folded until opened.
- **A branch checked out nowhere**: its commits the default branch lacks,
  **Switch to it**, and **Compare**.

Git checks a branch out in one worktree at a time, so a branch checked out
in a worktree is that worktree's row.

Changes to images and videos show both sides, before and after, instead of
"binary file".

### Worktrees outside the project

A repository's worktrees often live next to it rather than inside
the project's folder (`~/code/app` and `~/code/app-fix`). Ahab lists every
worktree Git knows of that lies within a few folders above the project's:
by default 2, so for a project at `~/code/app/web` everything under `~/code`.
They can be switched and compared like the others; to open their files,
open their folder as a project.

## Comparing

**Compare** on a repository's page, or the compare button on a branch or
worktree, compares two sides: _base_ and _compare_. Pick a branch for each;
it is taken at its latest commit (`HEAD`). The history button beside a side
lists that branch's commits, to compare from or up to an earlier one instead
(a commit range); **Latest commit (HEAD)** goes back to the branch's tip.
Both sides may be the same branch: `main` at an earlier commit against
`main` shows what `main` gained since. A branch that is
checked out is compared where it is checked out, with its uncommitted and new
files too, so "my branch against `main`" shows what a pull request would hold
if you committed now; there is no separate choice for a worktree's files,
except for a worktree whose head is detached.

A comparison shows what _compare_ adds since it split from _base_
(`base...compare`), as GitHub's and GitLab's _Files changed_ do.

The comparison opens as a page of its own: _base ← compare_ (swap them with one click, or pick another branch for either side there), the number of commits and files and the lines added and removed,
and three tabs:

- **Overview**: the review at a glance, as a merge request shows it (see
  [The Overview](#the-overview)). A comparison opens on it.
- **Files changed**: the changed files as a tree, and each file's diff
  below the other, folded or open, in one column: each line's old and new number, removed
  lines above the ones that replace them. Drag the tree's edge (or move it
  with the arrow keys) to make it wider or narrower; it stays that wide. On
  a phone the tree is a sheet: **Files changed** at the top of the diffs
  opens it, and picking a file closes it and goes there. A file can be
  ticked **Viewed**, as in a review; this browser remembers it for that
  comparison. A file changing more lines than `largeDiffLines` (see
  [Settings](#settings)) starts folded, with **Show the diff**, as drawing it
  is slow. A Markdown file's book button reads its changes rendered: the
  document as it is now, block by block (a paragraph, a list, a table, a
  code block), each block added marked green and each removed one red,
  before what replaced it. Comments are written on its lines, in the diff.
- **Commits**: the commits in _compare_ that are not in _base_; each opens
  its own changes.

## Reviewing with an agent

A comparison is also a review. Choose lines by clicking anywhere on them:
drag over several, or click one and Shift-click another; on a phone, tap
the first and then the last (a touch that scrolls chooses nothing, and the
keyboard waits for a tap on the box). A box opens under them for your comment:
**Add comment** keeps it as a review comment, **Ask agent** asks it of the
review's agent as a question about those lines (see
[The Overview](#the-overview)). The speech-bubble button in a file's header
does the same for the file as a whole: its comments show above its lines. A
comment can be edited or deleted, and says whether it is still a draft or
was sent, and to which chat; one the agent wrote is marked **Agent**.

The bar above the files counts the comments and those not sent yet; it
lists them all, and its arrows, or `n` and `p`, go to the next and previous.
**Add to "a chat"** puts the drafts in that chat's message box, each with
the lines it is about, to send with your next message. The files are listed
as a tree whose folders open and close, all at once too.

A review is kept on the server as its comparison opens, with its comments:
every browser and agent sees the same ones, closing its window or reloading
the page loses nothing, the window's tab counts the comments not sent yet,
and the **Reviews** view opens it again (see [Reviews](#reviews)).
Its head is a branch, so the review follows the branch as it moves; each
comment notes the commit it was written on. The review also keeps where the
branch left its base, as last seen while it had changes of its own: once the
branch is merged into the base (by a fast-forward too), it still shows those
changes instead of nothing. A review started only after the merge starts
where Git remembers the branch was made (its reflog), when it still does;
`ahab tasks reviews start --since <commit>` says it outright. Comments kept in a browser by
earlier versions move to the server the first time the project's Git opens
there. A review can be linked to a task, and started from one (see
[Tasks](/docs/)); an agent reads its comments with `ahab tasks reviews show`.

The comments go to the chat used last, or another one chosen with the arrow
beside **Add to "a chat"**. A review starts from the Git panel, the
**Reviews** view or a task, not from a chat's message box.

### Reviews

The **Reviews** view (in the right sidebar beside Git, or behind **More** on
a phone) lists the project's reviews: each one's summary's first line (or
what it compares), its repositories by their folder's name, as the Git view
names them (the project's own folder by the project's name; the whole path
on hover), how many comments it has, how many are not sent yet, how
many questions the agent has not answered, and whether it has an agent of
its own. Its icon counts the reviews that wait on you: comments to send, or
questions open. A review opens again where it was; **+** starts a new one
(which repository or worktree, and the two sides), and the bin removes one
with its comments.

The button beside **+** sorts the reviews by latest activity (the start),
date created or name, and groups them by repository (the start; the
project's own folder first, a worktree's reviews under the repository it
checks out, and no headings while there is only one) or not at all. The choice is kept on this device.

The archive button on a review puts it under **Archived** at the end of the
list, folded; there, the same button brings it back. A review across several
repositories is archived with its parts. Ahab also archives a review by
itself after `autoArchiveDays` without activity (see [Settings](#settings)),
unless comments wait to be sent or questions to be answered; it reads
**Auto-archived**. A new comment or reply on an archived review brings it
back; opening it to look does not.

### Across several repositories

A change often spans repositories in the project's folder: a server and its
client, say. **Add a repository** in **Files changed** takes another one into
the review, compared as a review starts, on the same branch when it has it.
Each repository is then a section of **Files changed** under its name, and
the tree names its files within the project's folder (`api/server.ts`). Each
keeps its own comparison, comments and files viewed; the **Overview** and the
bar above the files hold every repository's comments, and sending them gives
each its own folder. The summary and the agent are the review's: asked to
summarise, it reads every repository's changes. The × beside a section takes
that repository out of the review, with its comments. The **Commits** tab
shows the first repository's.

### The Overview

The **Overview** tab shows the review's name, what it compares, and:

- **Summary**: what the changes do, in Markdown, as a merge request's
  description. Click it to edit it in place; while editing, **Write with
  AI** (**Update with AI** once there is one) asks the review's agent to read
  the changes and write it, starting from what you typed, if anything. Until
  one is written, the review shows only its name.
- **Agents**: the agent sessions behind the changes, when the review is
  linked to a task: each session that worked on the task (or a task under
  it), not one that only refined it, with those tasks and how many branches
  and commits it linked there (the sessions with commits first). A session
  opens in a window; a task, in its own. Nothing is written into commit
  messages for this: it comes from the links agents make as they work (see
  [Tasks](/docs/)).
- **Discussion**: every comment, those on lines of a file or a file as a
  whole (each leads to it in **Files changed**) and those on the whole
  review, with their replies. A comment is either a **Review** comment (feedback, or a change
  to make: sent to the chat making the changes, as above) or a **Question**
  (how the code works, why it changed, what it affects), which the review's
  agent answers as a reply. Comments and questions are written on lines in
  **Files changed**; here you read them, reply, and ask the agent a question
  again. The filter shows all, or one kind. Anyone can reply; the agent's
  replies are marked as its own. **Review with agent** asks the review's
  agent to review the changes itself: it reads them and leaves its own
  comments, on lines, files or the whole review, marked **Agent**; keep the
  ones you agree with and send them on like your own.
- **Agent**: the chat about the review, beside the Overview when the window
  is wide enough, else behind **Agent** above it. Its first message starts a
  session of its own, _Review: name_, kept with the review. Talk with it
  there to rework the summary or to understand the changes; it writes the
  summary, its answers and its comments into the review with `ahab reviews`
  (see the [command line](/docs/installation/cli/#project-reviews)), as
  Ahab's skills teach it (see
  [Agent skills](/docs/installation/cli/#agent-skills)). Claude Code and
  Codex can; with another agent, they stay in its chat.

## Settings

In **Settings → Features → Git**, for the server or for one
project:

| Setting          | Default | What it does                                                                                                      |
| ---------------- | ------- | ----------------------------------------------------------------------------------------------------------------- |
| `worktreeLevels` | `2`     | How many folders above the project's a worktree may be to be listed (0: only inside the project's folder).        |
| `largeDiffLines` | `1500`  | In a comparison, a file changing more lines than this starts folded until you ask for its diff (0: never folded). |

Below them, under **Reviews**, also for the server or for one project (in
the project's settings):

| Setting           | Default | What it does                                                                                                                                                     |
| ----------------- | ------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `autoArchiveDays` | `7`     | Archive a review after this many days without activity (comments, replies, its summary), unless comments wait to be sent or questions to be answered (0: never). |
