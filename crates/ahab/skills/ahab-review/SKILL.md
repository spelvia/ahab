---
name: ahab-review
description: Reviews an Ahab review's changes as a careful reviewer would and leaves comments on the lines, files or the review itself with `ahab reviews comment`. Use when asked to review the changes of an Ahab review, or to look over a branch in an Ahab review.
---

# Review the changes of an Ahab review

The person wants a second reader: you go through the change and leave
comments where they matter, on the lines they are about. They then read
your comments beside the diff and in the review's activity, and reply.

1. `ahab reviews get <review-id>`: what it compares, in which repository,
   its summary and the comments already there (do not repeat one). A review
   across several repositories lists each other one with its ID: review
   every part, commenting on each part's own ID.
2. Read the change in Git in that repository's checkout: the commits and
   the diff (`git diff <base>...<head>`, or from the fork point the review
   keeps; no head: `git diff <base>`), and the code around it. Run the
   tests or the code where that settles a doubt.
3. Comment where something is wrong or could be better:

   ```sh
   ahab reviews comment <review-id> --path src/a.rs --lines 12-15 --body "…"
   ahab reviews comment <review-id> --path src/a.rs --lines 7 --old --body "…"  # removed lines: the base's numbers
   ahab reviews comment <review-id> --path src/a.rs --body "…"                   # the file as a whole
   ahab reviews comment <review-id> --path src/cache/ --body "…"                 # a folder as a whole
   ahab reviews comment <review-id> --body "…"                                   # the change as a whole
   ```

   `--lines` are the head's line numbers in that file (`--old`: the base's).
   Each comment is marked as yours, the agent's.

What to comment on, most important first:

- Bugs: wrong behaviour, unhandled cases, races, data loss, security holes.
- Changes that break what others rely on: an API, a migration, a format.
- Missing tests for behaviour that changed.
- Clarity that matters: misleading names, dead code, a simpler way that is
  clearly better.

How to comment:

- One point per comment, on the narrowest place it is about: the lines, else
  the file, else the folder, else the review.
- Say what is wrong, why it matters (a case where it fails), and what would
  fix it. Mark a matter of taste as such ("Nit:"), or leave it out.
- No comments that only praise or restate the code. Few strong comments beat
  many weak ones.

When done, say in the chat how many comments you left and the main ones.
Write the review's summary only if asked (the `ahab-summarize` skill).
