---
name: ahab-summarize
description: Writes an Ahab review's summary of its changes for the person reviewing them, with `ahab reviews summary`. Use when asked to summarise or explain an Ahab review, or the changes a review compares.
---

# Summarise an Ahab review

The person opens a review to judge a change; the summary is the first thing
they read. It tells them what the change does and why, so they read the diff
knowing what to look for.

1. `ahab reviews get <review-id>`: what it compares (`base ← head`), in which
   repository (a path in the project's folder; none: the folder itself), its
   summary so far, its comments. A review across several repositories lists
   each other one too ("Also in this review"), with its own ID.
2. Read the changes in Git, in each repository's checkout: the commits
   (`git log <base>..<head>`) and the diff (`git diff <base>...<head>`, or
   from the fork point the review keeps). No head: the files as they are,
   `git diff <base>`. Read the code around the changes where it explains
   them.
3. Write it, in Markdown, from standard input:

   ```sh
   ahab reviews summary <review-id> --file - <<'EOF'
   …
   EOF
   ```

What a good summary holds:

- **One or two sentences first**: what changes for whom, and why.
- **The changes, grouped by what they do**, not file by file: a short heading
  or bullet per part, naming the files or functions it is in (`path/to/file.rs`).
  Across several repositories, say what each one's part is and how they fit.
- **What to look at closely**: the risky or subtle parts, decisions a reviewer
  may disagree with, migrations, changed behaviour, anything not tested.
- Short. No restating the diff line by line, no praise, no guesses: say what
  you could not tell.

Write the summary on the review the person asked about (the first one, for a
review across several repositories): it covers every part. `--body ""`
clears it. Questions left as comments are the `ahab-answer` skill's work.
