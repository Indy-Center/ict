# CLAUDE.md

Guidance for Claude Code when working in this repository.

## Project

ICT rework: Indy Center's controller tools, at `next.tools.flyindycenter.com`.

Scope:

- **Launcher** to the vNAS tools.
- **Charts.**
- **Routing**, kept quick and dirty. It looks up the route for a flight from CMS data.
- **Sign-in** through Indy Center's `identity` service. An OAuth toggle comes later.
- **Layout** can be app style or dashboard style.

Routing rules:

- A lookup always ends in exactly one route, never a list to choose from.
- `LowerAltitude` and `UpperAltitude` are a range: a route only applies if the flight's filed altitude falls between them.
- RNAV routes depend on the flight plan. Check Item 18 first, then Item 10:
  - Item 18 has a PBN D code (`D1`-`D4`): the aircraft can fly the RNAV route.
  - Item 18 is filed without a D code: it can't, even if Item 10 has `G`.
  - Item 18 is missing: use Item 10, where `G` means assume it can.
- Route data comes only from the CMS API, which isn't built yet.
- The user's `ADAR.xml` is an example of the structure only. Never use it, or values copied from it, in production, tests, fixtures or seed data, and never commit it. Until the API exists, use invented data.
- Source fields: `ADARAutoRouteAlphas.RouteString`, `ADARDepartureList`, `ADARArrivalList`, and `ADARACClassCriteriaList` (`AircraftClassCriteriaID`, `AircraftClassCriteriaFac`).

Stack, from the tech docs' default for an app with pages: SvelteKit on Cloudflare Workers with the upstream adapter, Svelte 5, Tailwind v4, Centerline, Node 22. `charts` is the repository to copy from.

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
- Never open pull requests; the user opens them. Once a branch is pushed, give the user the compare link and a suggested title and description.
- Keep the commit history intact: add new commits instead of rewriting existing ones. Avoid amend, rebase, squash, `reset` on committed work, and force-push. If one seems necessary, explain why and ask first.

## Commands

_To be filled in: build, run, test, lint._
