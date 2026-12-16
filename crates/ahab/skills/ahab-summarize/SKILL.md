---
name: ahab-summarize
description: Writes an Ahab review's summary, a short introduction to its changes for the person reviewing them, with `ahab reviews summary`. Use after starting a review of your work, or when asked to summarise or explain an Ahab review or the changes it compares.
---

# Summarise an Ahab review

A review's summary is the introduction to its changes, as a merge request's
description is: what the change is about and why, in a few plain sentences,
so the person reads the diff knowing what it does. It is not a review of the
code and not a list of files.

Write one right after you start a review of your own work
(`ahab tasks reviews start`), and whenever asked to (again after new commits:
rewrite it whole, never append).

1. `ahab reviews get <review-id>`: what it compares (`base ← head`), in which
   repository, its summary so far. A review across several repositories
   lists each other one ("Also in this review"): cover them all, in one
   summary on the first review.
2. Read the changes in Git, in each repository's checkout: the commits
   (`git log <base>..<head>`), the diff (`git diff --stat` and
   `git diff <base>...<head>`, or from the fork point the review keeps; no
   head: `git diff <base>`), and the task it is for (`ahab tasks get <n>`).
3. Write it, in Markdown, from standard input:

   ```sh
   ahab reviews summary <review-id> --file - <<'EOF'
   …
   EOF
   ```

## Its shape

```markdown
# Reviews left alone archive themselves

The Reviews list kept every review ever started, so the ones still open got
lost among finished ones. A review now archives itself after a week without
activity, unless comments wait to be sent, and comes back with the next one.

**Scope** 2 repositories · 9 files · +310 −40 · **Risk** medium: a background job and a migration · **Tasks** #109

- **Archiving** (server): an hourly job archives reviews idle longer than the
  project's `autoArchiveDays`; a new comment or reply brings one back.
- **Reviews list** (web): archived reviews sit folded at the end, with a
  button to archive or bring one back by hand.
- **Migration**: a `review_archives` table records when and how.
```

- **The first line is a heading of the change, at most 60 characters**: the
  Reviews list shows it as the review's title. Say what it does ("Reviews left
  alone archive themselves"), not the branch's name.
- **Then the introduction**: one short paragraph, two or three sentences,
  on what changes for whom and why (the problem it solves, from the task).
- **The line of facts**: **Scope** (repositories, files, lines added and
  removed, from `git diff --shortstat`), **Risk** (low, medium or high, and
  the reason in a few words: high for data migrations, security, public APIs
  or deployment; low for local changes covered by tests) and **Tasks** (the
  task numbers it is for). Leave out what does not apply.
- **The changes**: a few bullets, each a part of the change by what it does,
  in a sentence; its repository in parentheses when there are several. Name
  a file or function only when it helps find the part. A small change needs
  no bullets: the introduction says it all.
- **A diagram only when it says it faster than words**: a change across
  several services or repositories, a new flow, a state machine, a new
  schema. Then one Mermaid diagram after the bullets, at most about a dozen
  nodes: a `sequenceDiagram` for calls between services, a `flowchart` for
  how parts depend on each other, a `stateDiagram-v2` for a lifecycle, an
  `erDiagram` for tables. Most changes need none.

Keep it plain and short, about 150 words before any diagram. No headings
besides the first, no restated diff or commit list (the review shows those),
no praise, no guesses: what you could not tell, leave out. Problems you notice
are not for the summary: leave them as comments (the `ahab-review` skill).
`--body ""` clears it.
