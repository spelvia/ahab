---
name: ahab-answer
description: Answers the questions a person asks about an Ahab review's changes (on the review, a file or lines), with `ahab reviews reply`. Use when asked to answer a review's questions, or a question about a change in an Ahab review.
---

# Answer questions on an Ahab review

A person reading a review asks how the code works: a `question` comment, on
the review as a whole, on a file, or on lines of one. Answer each one where
it was asked, so the answer sits beside the code it is about.

1. `ahab reviews get <review-id>`: its comments. A `[question]` is one to
   answer; its place says where: `path:12-15` (those lines, with their diff
   below it), `path (the whole file)`, or `(the whole review)`. Replies
   follow each comment (`↳ agent:` or `↳ person:`): a question already
   answered, with nothing new asked after, needs nothing more. A review
   across several repositories lists each other one's questions too.
2. Read what it is about: the lines in their file in that repository's
   checkout, at the review's head, and the code they call or that calls
   them. Check before you claim: run the code or a test when that settles it.
3. Reply to each, in Markdown:

   ```sh
   ahab reviews reply <comment-id> --body "…"
   ahab reviews reply <comment-id> --file - <<'EOF'
   …
   EOF
   ```

How to answer:

- Answer the question first, in a sentence, then why: the code path, with
  `path:line` references, and a short snippet only when it helps.
- A question that points at a bug or a gap: say so plainly, and what would
  fix it. Do not change the code unless the person asked for that.
- Not sure: say what you checked and what is still open; never guess.

A question asked in the chat rather than as a comment: answer in the chat.
