# Writing release notes

`docs/releases/<version>.md` is Ahab's changelog: the GitHub Release's
text, and what Settings → About shows for each version. Every file has the
same shape, so the changelog reads as one.

## Shape

```markdown
<One sentence: what this release is about, for someone who uses Ahab.>

## Highlights

- **<Name>.** <One or two sentences: what you can do now, and where.>

## Changes

- <One line per smaller visible change.>

## Fixes

- <One line per bug fixed, said as the behaviour that is now right.>

## Upgrading

- <Only what someone has to know or do.>
```

- Only these sections, in this order; leave out one with nothing in it.
  A first release (`0.1.0-rc.1`, `0.1.0`) may add `## Install` and
  `## Known limits` after Upgrading. `release/model.rs` checks the
  headings.
- No title: the version is the release's name.

## What goes in

- What a person using Ahab notices: what they can see and do, named as the
  app names it ("Settings → Machines", **Import sessions…**). Not how it is
  built: no modules, files, types or protocol details outside Upgrading.
- A release candidate: what changed since the previous candidate. A stable
  release: everything since the previous stable release, its candidates
  folded together.
- **Upgrading** always lists, when there are any: database migrations,
  daemon methods a machine needs, changed defaults or settings, removed or
  renamed commands, and the Stubb version.
- Point to the documentation for how-to; do not repeat it.

## How it reads

- Short: a release candidate stays under about 250 words. At most five
  Highlights; every other bullet is one line.
- Present tense, plain English, no "we". Commands and settings in
  backticks, buttons and menu entries in bold.
- One idea per bullet; no nested lists.
