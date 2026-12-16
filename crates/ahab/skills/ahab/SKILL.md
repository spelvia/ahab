---
name: ahab
description: Reads and updates the Ahab project's tasks, cycles and session links with the `ahab` CLI. Use when working in an Ahab session, or when the user mentions Ahab tasks, the Backlog, a cycle, a task by number, or asks to plan, track, file or finish work.
---

# Ahab

Ahab tracks a project's work as numbered tasks (`#12`), grouped in cycles or
the Backlog. In an Ahab session the shell already holds the project, session
and a credential (`AHAB_PROJECT`, `AHAB_SESSION`, `AHAB_TOKEN`): run `ahab`
with no setup. That credential reaches this project's tasks and cycles only.
Elsewhere, add `--project <name>` (the user must have run `ahab login`).

## Tasks

```sh
ahab tasks list                          # every task: number, status, cycle, title
ahab tasks list --status inProgress      # also --cycle <name|backlog>, --parent <n|none>, --search <text>
ahab tasks get 12                        # status, revision, description, parent, sub-tasks
ahab tasks create "Title" --description "…" [--parent 12] [--cycle "0.2"]
ahab tasks edit 12 [--title …] [--description …] [--priority high] [--parent 7|none] [--cycle …|backlog]
ahab tasks move 12 inReview              # todo | inProgress | inReview | done; keeps its place
ahab tasks move 12 --before 9            # reorder: tasks share one order, whatever their status
ahab tasks delete 12 [--with-subtasks]   # soft delete; restorable
```

- Refer to tasks by number. Priority: `none`, `low`, `medium`, `high`, `urgent`.
- After a `get`, pass `--revision <n>` to `edit`, `move` or `delete` so a
  change someone made meanwhile is refused instead of overwritten.
- `ahab --json tasks …` prints the API's JSON (IDs, timestamps); use it only
  when you need those.

## Working on a task

While you work on a task, keeping it current is your job, without being
asked: the people watching it see where it is from its status and the
sessions linked to it.

1. `ahab tasks get <n>`, then `ahab tasks sessions link <n>` and
   `ahab tasks move <n> inProgress`. Working on a branch or in a worktree:
   `ahab tasks branches link <n>` there.
2. A task with sub-tasks: as you take each one on, link this session to it
   and move it to `inProgress`; when its part is ready, `inReview`. Its row
   then shows the work going on.
3. Record follow-ups the user agrees to as sub-tasks: `ahab tasks create "…" --parent <n>`.
4. When the work is ready for the user, `ahab tasks move <n> inReview`.
   A sub-task on a branch other tasks share: first link its commits once,
   `ahab tasks commits link <n> <first>^..HEAD` (oldest first). On a branch
   of its own, the branch says it all: link no commits.
   Asked for a review, `ahab tasks reviews start <n>` on the branch, before
   it is merged into its base: the review keeps where the branch left the
   base, so it still shows the work after a merge. Already merged (say, a
   fast-forward to deploy): `--since <the commit before the work>`.
   Then write its summary, the introduction to the changes (the
   `ahab-summarize` skill): `ahab reviews summary <review-id> --file -`.
   Work across several repositories of the project gets one review, never
   one per repository: link the branch in each repository the work touched
   (`ahab tasks branches link <n>`, run in that checkout), check them with
   `ahab tasks branches list <n>`, then `ahab tasks reviews start <n>
   --linked` (one review, each repository a part of it). A repository
   touched later: `ahab reviews add <review-id> --checkout <path>`. Each
   repository is compared with the branch its work left (`develop`
   rather than the `master` behind it); check the bases in `ahab reviews
   get` and pass `--base` when the work goes elsewhere. A wrong base is
   fixed in place, never with a second review: `ahab reviews base <id>
   develop` (a part's ID for one repository). Started twice anyway:
   `ahab reviews remove <id>` deletes the spare (or takes a repository out
   of a review), `ahab reviews archive <id>` sets one aside.
   Asked to summarise a review, work through its comments or review its
   changes: the `ahab-summarize`, `ahab-answer` and `ahab-review` skills.
   In short, read it (`ahab reviews get`) and its changes in Git, then
   write the summary with `ahab reviews summary`, make the change each
   comment sent to you asks for (or answer it) and reply to it with
   `ahab reviews reply`, or comment on lines with `ahab reviews comment`. A review across several repositories lists the
   others' comparisons and comments too: read each one's changes in its own
   folder.
   Move to `done` only when the user says so.

Link this session only to tasks you work on.

## Many changes: batch

Several changes in one call, checked before any runs, stopping at the first
failure. Each step is an `op` (`create`, `edit`, `move`, `delete`, `get`,
`cycles.create`, `cycles.rename`, `cycles.complete`, `labels.add`,
`labels.remove`, `sessions.link`, `sessions.unlink`) with that command's
arguments by name. `$N` in `task`, `parent` or `before` is the task step N
made; in `cycle` or `to`, the cycle it made.

```sh
ahab tasks batch - <<'EOF'
[
  {"op": "create", "title": "Compare review", "cycle": "0.2"},
  {"op": "edit", "task": "20", "parent": "$1"},
  {"op": "move", "task": "21", "status": "inReview"}
]
EOF
```

## Cycles, labels, sessions, branches and commits

Each is its own group of commands:

```sh
ahab tasks cycles list                             # open and completed, with counts
ahab tasks cycles create "0.3"
ahab tasks cycles rename "0.3" "0.4"
ahab tasks cycles complete "0.2" [--to "0.3"|backlog]  # unfinished tasks move on
ahab tasks labels list
ahab tasks labels add 12 Bug                       # remove: ahab tasks labels remove 12 Bug
ahab tasks sessions list 12                        # the sessions working on or refining #12
ahab tasks sessions link 12                        # this session, as you work on #12; unlink to undo
ahab tasks branches list 12                        # its branches and its sub-tasks'
ahab tasks branches link 12                        # the branch checked out here (--branch, --checkout)
ahab tasks branches unlink 12
ahab tasks commits list 12
ahab tasks commits link 31 abc123..HEAD            # read from Git here; unlinks rebased-away ones
ahab tasks commits unlink 31 abc123
ahab tasks reviews list 12                         # reviews of #12's work and its sub-tasks'
ahab tasks reviews start 31                        # review the branch here; links it to #31 (--since <commit> once merged)
ahab tasks reviews start 31 --linked               # one review of every branch linked to #31, across repositories
ahab reviews add <review-id> --checkout services/api  # take another repository's branch into a review
ahab reviews base <review-id> develop              # compare it (or a part) with another branch; comments stay
ahab reviews remove <review-id>                    # take a part out, or delete a review (not one with the person's comments)
ahab reviews archive <review-id>                   # set it aside; unarchive brings it back
ahab tasks reviews show <review-id>                # the comments to work through
ahab reviews get <review-id>                       # its summary, comments (who wrote each) and replies; other repositories' too
ahab reviews summary <review-id> --file -          # write its summary (Markdown, from stdin); --body "" clears it
ahab reviews reply <comment-id> --body "…"         # say what you changed, or answer it
ahab reviews comment <review-id> --path src/a.rs --lines 12-15 --body "…"  # your own review comment; no --lines: the file
ahab tasks attachments list 12                     # files kept with #12 (screenshots, specs)
ahab tasks attachments get 12 <id|name|address>    # saves one here, to open it
ahab tasks attachments add 12 shot.png             # prints the markdown that shows it
```

Branches and commits read Git in the current folder: run them in the
checkout you work in (the project's folder or a worktree inside it). Nothing
is written into commit messages.

A description's images and files link `/api/v1/tasks/…/attachments/…`:
`attachments get` with that address saves the file so you can read it.

## Errors

- `task_scope_required`: the command is outside this project's tasks; the
  session's credential cannot run it. Ask the user instead.
- A conflict on `edit`/`move`: the task changed. `get` it again and retry with
  the new revision.
- `ahab <command> --help` lists every option.
