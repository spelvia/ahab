---
name: ahab-answer
description: Works through the comments a person leaves on an Ahab review (on the review, a folder, a file or lines): makes the change each one asks for or answers it, then replies to each with `ahab reviews reply`. Use when an Ahab review's comments are sent to you, or when asked to answer or address a review's comments.
---

# Work through the comments on an Ahab review

A person reading a review leaves comments: on the review as a whole, on a
folder, on a file, or on lines of one. There is one kind of comment: read
its words to tell what it wants. Some ask for a change ("rename this",
"handle the empty case"); some ask a question ("why a new table?"); some do
both. Work through each one, then reply to it where it was left, so the
answer sits beside the code it is about.

1. `ahab reviews get <review-id>`: its comments. Each starts with who wrote
   it (`[person]` or `[agent]`), its ID and its place: `path:12-15` (those
   lines, with their diff below it), `path (the whole file)`, `path/ (the
   folder)` or `(the whole review)`. Replies follow each comment
   (`↳ agent:` or `↳ person:`). The comments sent to you are the ones to
   work through; one already replied to, with nothing new said after,
   needs nothing more. A review across several repositories lists each
   other one's comments too.
2. Read what each is about: the lines in their file in that repository's
   checkout, at the review's head, and the code they call or that calls
   them. Check before you claim: run the code or a test when that settles it.
3. Do what it wants:
   - A change: make it in that repository's checkout, on the review's
     branch, as the rest of the work is done (tests, commits). Ask the
     person first when it is not clearly wanted, or is larger than the
     comment suggests.
   - A question: answer it. Do not change the code for a question alone.
4. Reply to each, in Markdown:

   ```sh
   ahab reviews reply <comment-id> --body "…"
   ahab reviews reply <comment-id> --file - <<'EOF'
   …
   EOF
   ```

How to reply:

- A change made: say what changed and where (`path:line`, the commit), in a
  sentence or two. Not made: say why, plainly.
- A question: the answer first, in a sentence, then why: the code path,
  with `path:line` references, and a short snippet only when it helps.
- A comment that points at a bug or a gap you did not fix: say so, and what
  would fix it.
- Not sure: say what you checked and what is still open; never guess.

When done, say in the chat how many comments you worked through and what
changed. A question asked in the chat rather than as a comment: answer in
the chat.
