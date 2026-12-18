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

The comparison opens as a page of its own, with three tabs:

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
  is slow. A Markdown file reads rendered at first: the document as it is
  now, block by block (a paragraph, a list, a table, a code block), each
  block added marked green and each removed one red, before what replaced
  it. Each block takes a comment on its lines (its comment button shows on
  hover), shown below it, and the same comment shows on those lines in the
  source. The book button switches to its source, line by line, and back.
  The filter button, beside the tree's search (in the bar above while the
  tree is hidden), narrows the list and the diffs both: to files not viewed
  yet, files with comments, some repositories, file types (by extension) or
  kinds of change (added, modified, deleted…); it counts the filters on and
  clears them. The **Single file** button shows one file at a time, with
  **Previous** and **Next** above it; ticking it **Viewed** moves on to the
  next one not viewed yet. This device remembers that choice. The panel
  button hides or shows the file list. In a review across several
  repositories, each repository's heading folds its files away.
- **Commits**: the commits in _compare_ that are not in _base_. Clicking one
  shows its changes alone in **Files changed**, its files beside its diffs,
  under a bar with the commit, the arrows to the newer and older one, and
  **All changes** to go back; its chevron lists its files, each opening the
  commit at that file. Comments written there keep the commit they were
  written on. Back in **Commits**, the list is where it was left. In a
  review across several repositories each one's commits sit under its name,
  which folds them; **Fold all** and **Unfold all** do every repository at
  once.

## Reviewing with an agent

A comparison is also a review, while **Reviews** is on in **Settings →
Features** (it needs Git). Switched off, for everyone, a comparison shows
only its **Files changed** and **Commits**, with no Overview, comments or
submitting; the **Reviews** view and the reviews on tasks are hidden, and the
server refuses the review requests (`ahab reviews` included) until it is on
again. The reviews are kept meanwhile. Choose lines by clicking anywhere on them:
drag over several, or click one and Shift-click another; on a phone, tap
the first and then the last (a touch that scrolls chooses nothing, and the
keyboard waits for a tap on the box). A box opens under them for your
comment. The speech-bubble button in a file's header does the same for the
file as a whole (its comments show above its lines), and the one on a folder
of the file tree for the folder as a whole (the tree counts its comments).
There is one kind of comment: ask for a change, or ask a question, in your
own words; the agent tells which from what you wrote.

- **Add to review** keeps it pending, with the others, until you submit
  them together.
- **Comment now** sends it to the review's session at once, on its own.

A comment can be edited or deleted, and says whether it is still pending or
was sent, and to which session; one the agent wrote is marked **Agent**.
One written before its file changed again reads **Changed since**.

The bar at the bottom of the review, whichever tab shows, counts the
comments and those pending; it lists them all, and its arrows, or `n` and
`p`, go to the next and previous. Beside **Submit**, **To** says where the
pending comments go: the review's session by name, or **A new session**.
Choose another session there and it is the review's from then on; choose
**A new session** and submitting opens a form to start one. **Submit** sends
the pending comments as one message: the review, each comment's place and
lines, and how to reply to each. A note then says where they went, with a
button that opens that session. The agent works through them in order,
makes the change each asks for or answers it, and replies to every one (see
the [command line](/docs/installation/cli/#project-reviews)).

The review's session is the one chosen for it, else the session it was
started from (a task's agent that started it, say), else none: the first
message sent then opens a form to start one, _Review: name_, holding that
message. The summary's **Write with AI** and **Review with agent** go to the
same session. Claude Code and Codex write into the review with `ahab
reviews`, as Ahab's skills teach them (see
[Agent skills](/docs/installation/cli/#agent-skills)); with another agent,
their answers stay in its chat.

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
A review starts from the Git panel, the **Reviews** view or a task, not from
a chat's message box.

### Reviews

The **Reviews** view (in the right sidebar beside Git, or behind **More** on
a phone) lists the project's reviews: each one's summary's first line (or
what it compares), its repositories by their folder's name, as the Git view
names them (the project's own folder by the project's name; the whole path
on hover), how many comments it has, how many are pending, how many
questions of earlier versions the agent has not answered, and whether it has
a session of its own. Its icon counts the reviews that wait on you: comments
to submit, or questions open. A review opens again where it was; **+** starts a new one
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
client, say. **Add a repository** takes another one into
the review, compared as a review starts, on the same branch when it has it;
it is in the Overview's **Git** section.
Each repository is then a section of **Files changed** under its name, and
the tree names its files within the project's folder (`api/server.ts`). Each
keeps its own comparison, comments and files viewed; the **Overview** and the
bar at the bottom hold every repository's comments, and submitting them
names each one's repository. The summary and the session are the review's:
asked to summarise, the agent reads every repository's changes. The × beside
a section takes that repository out of the review, with its comments; any of
them can go, the first one too, whose place the next one takes (the review
keeps its name, summary, session and activity). The
**Commits** tab lists each repository's commits under its name.

### The Overview

The **Overview** tab shows the review's name, its counts across every
repository (commits, repositories, files, lines added and removed, files
viewed), then the **Summary**, **Git**, **Agents** and the **Activity**, one
above the other:

- **Summary**: what the changes do, in Markdown, as a merge request's
  description. Click it to edit it in place; while editing, **Write with
  AI** (**Update with AI** once there is one) asks the review's agent to read
  the changes and write it, starting from what you typed, if anything. Until
  one is written, the review shows only its name. An agent that starts a
  review of its work writes one by itself. It is an introduction, as a merge
  request's description: a heading of what the change does (the review's
  title in **Reviews**), a few sentences on what changes and why, a line with
  its scope, risk and tasks, a few bullets on its parts, and a diagram only
  where one explains it faster. A long one shows its first lines, faded
  out, with **Show all**. Its heading folds it away, and this device
  remembers that.
- **Git**: each repository of the review, by its folder's name, with its
  base and compared branch, its commits, files and lines. Clicking one shows
  its changes in **Files changed**. Its pencil changes what it compares:
  another branch or commit on either side, or the two swapped. In a review
  of one repository that compares other sides as another review, as the Git
  panel does; in a review across several, the repository's own comparison
  changes, its comments kept. The × takes a repository out of the review,
  with its comments (the first one too: the next takes its place), and
  **Add a repository** takes in another one.
- **Agents**: the agent sessions behind the changes, when the review is
  linked to a task: each session that worked on the task (or a task under
  it), not one that only refined it, with those tasks and how many branches
  and commits it linked there (the sessions with commits first). A session
  opens in a window; a task, in its own. Nothing is written into commit
  messages for this: it comes from the links agents make as they work (see
  [Tasks](/docs/)).
- **Activity**: everything tied to the review as it grows, oldest first, as
  a merge request's: its commits (those in a row as one entry, folded past
  five: **Show more commits** lists the rest), its comments
  with their replies, and what happened to it, by you, an agent or Ahab: the
  summary written, the base changed, a repository taken in or out, comments
  sent, archived and brought back. A comment on lines or a file leads to it
  in **Files changed**; anyone can reply, and the agent's replies are marked
  as its own. **Review with agent** asks the review's session to review the
  changes itself: it leaves its own comments, on lines, files, folders or the
  whole review, marked **Agent**. At the bottom, a box comments on the review
  as a whole: **Add to review** or **Comment now**, as on lines.

## Settings

In **Settings → Features → Git**, for the server or for one
project:

| Setting          | Default | What it does                                                                                               |
| ---------------- | ------- | ---------------------------------------------------------------------------------------------------------- |
| `worktreeLevels` | `2`     | How many folders above the project's a worktree may be to be listed (0: only inside the project's folder). |

In **Settings → Features → Reviews**, also for the server or for one project
(in the project's settings); `largeDiffLines` is kept with Git's settings:

| Setting           | Default | What it does                                                                                                                                                     |
| ----------------- | ------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `autoArchiveDays` | `7`     | Archive a review after this many days without activity (comments, replies, its summary), unless comments wait to be sent or questions to be answered (0: never). |
| `largeDiffLines`  | `1500`  | In a comparison, a file changing more lines than this starts folded until you ask for its diff (0: never folded).                                                |
