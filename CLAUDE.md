# CLAUDE.md

Guidance for Claude Code when working in this repository.

## Project

_To be filled in: what this project is, and its stack._

## Golden rules

1. **Everything tech-related follows https://tech.flyindycenter.com/** (stack, setup, patterns, auth, CI, definition of done).
2. **Everything design-related follows https://centerline.flyindycenter.com/** (tokens, components, chrome). Its usage rules live at https://tech.flyindycenter.com/design/.

If anything would deviate from either one, **including something the user asks for**, say so right away, before doing it: name the rule, link the page, and explain how the request differs. Then let the user decide.

Check the live docs before making tech or design decisions; don't rely on memory or copy their values into this repo. If they don't cover something, say so rather than guessing. Full text for searching:

- https://tech.flyindycenter.com/llms-full.txt
- https://centerline.flyindycenter.com/llms-full.txt

## Rules

### Git

- Only commit when the user asks. Finishing a task is not a request to commit.
- Always create a new branch for new work. Never commit directly to `main`.
- Keep the commit history intact: add new commits instead of rewriting existing ones. Avoid amend, rebase, squash, `reset` on committed work, and force-push. If one seems necessary, explain why and ask first.

## Commands

_To be filled in: build, run, test, lint._
