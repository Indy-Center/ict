# CLAUDE.md

Guidance for Claude Code when working in this repository.

## Project

ICT rework: Indy Center's controller tools, at `tools.flyindycenter.com`. It replaced the old `controller-tools` app there; `next.tools.flyindycenter.com`, its address before the move, redirects.

Scope:

- **Launcher** to the vNAS tools.
- **Charts.**
- **Routing**, kept quick and dirty. It looks up the route for a flight from CMS data.
- **Sign-in** through Indy Center's `identity` service. An OAuth toggle comes later.
- **Layout** can be app style or dashboard style.

Routing rules:

- A lookup always ends in exactly one route, never a list to choose from.
- `LowerAltitude` and `UpperAltitude` are a range: a route only applies if the flight's filed altitude falls between them.
- The tool lives at `/routing`, the old tools.flyindycenter.com/routing path, so the wiki's links keep working. Flight plans come from the VATSIM data feed; there's no callsign lookup, only the watch list below.
- RNAV routes depend on the flight plan, as `src/lib/routing/pbn.ts` decides. Check Item 10 first (set by the user on 2026-12-24):
  - Item 10 has `R`: Item 18's `PBN/` codes decide. Codes that meet the requirement mean it can; anything else, `PBN/` missing included, means it can't.
  - No `R`, but `G` in Item 10 or an FAA `/G` suffix (only `/G`, not `/L` or other GNSS suffixes): the controller is prompted to ask the pilot whether they're RNAV 1 capable. If they filed the RNAV route, the row asks the controller to confirm RNAV 1 (if not, amend to the conventional route; once confirmed, the filed route stands). If they filed neither, the conventional route is the default and the RNAV route shows once the controller says the pilot confirmed; with no conventional route, the RNAV one shows marked "only if the pilot confirms". If they filed the conventional route, they're left alone.
  - Neither: it can't. DME with inertial doesn't count. With `R`, `PBN/D2` (DME/DME/IRU) counts as RNAV 1.
  - The codes:
    - `rnav-departure` and `rnav-arrival` need RNAV 1: `D1`, `D2`, `D4`, `O1` or `O2`. `D3` (DME/DME only) doesn't count, and RNAV 2 (`C` codes) isn't enough.
    - `point-to-point` needs any area navigation, `C` codes included.
- `/routing` watches departures (prefiled, or connected under 50 knots) and lists only those needing a reroute (the filed route doesn't run through the route that applies). There's no altitude-for-direction check: the user removed it on 2026-12-24. A flight no route fits isn't listed: there's nothing to amend it to. Which airports: those of the positions the signed-in member is controlling, from identity's `activeSession` (center: all of ZID; approach: its towers and the untowered fields beside them; others: their own airport), or all of ZID when they aren't controlling.
- The chime plays five seconds after a flight is listed, only if it's still listed, at the volume on a 0-100 slider (0 is off). The slider is a native range input, not Centerline (which has none): Hayden approved that on 2026-12-24.
- Page layout (the user, 2026-12-24): settings live in a "Settings" `Panel` in a column on the right (below the list on phones), in `Settings.svelte`; put future settings there. Above the list, no explanatory text: when the member controls a non-center position, the watched departure airports show as `Chip`s; center and not controlling show nothing.
- Amending in CRC (decided by the user on 2026-12-24): a web page can't push an amendment into CRC, so rows give a command to copy. A connected flight gets the route and two steps, each with a copy button: `.fp <callsign>`, then `.am RTE <route>`. `.am RTE` amends the plan loaded in the Flight Plan Editor, not a clicked aircraft, so `.fp` comes first (tested by the user); dot commands work in ERAM and STARS alike. No `.rte` step: ATM gives the clearance by voice. A prefile gets only the route, with no commands until it connects (the user's call). One alias can't run both commands (aliases expand to one line of text, and take only nine words). The closed row's copy button copies the route. A Confirm RNAV row is laid out like a reroute row (the conventional route to amend to, the filed route, then "Pilot confirms RNAV 1"), and its one line reads "Amend route to …" until the pilot confirms.
- Several routes can fit. Prefer an event route inside its window, then ADAR and manual routes, then RMT. Within each, an RNAV route beats a conventional one when the aircraft is RNAV capable or possibly capable (the user's rule, 2026-12-24), then lowest `Order`; a remaining tie goes to the lowest id.
- Route data comes only from the CMS API (live since 2026-12-24). `ROUTES_SOURCE=cms` in `wrangler.jsonc` reads it; without it the app serves invented sample routes.
- The user's `ADAR.xml` is an example of the structure only. Never use it, or values copied from it, in production, tests, fixtures or seed data, and never commit it. Tests, fixtures and samples use invented data, never values copied from the CMS either.
- Source fields: `ADARAutoRouteAlphas.RouteString`, `ADARDepartureList`, `ADARArrivalList`, and `ADARACClassCriteriaList` (`AircraftClassCriteriaID`, `AircraftClassCriteriaFac`). The CMS serves them as `GET /api/public/v1/routes` and `/aircraft-classes`; `src/lib/routing/types.ts` has the shape. A flight fits a class on its aircraft type or its airline (`carriers`).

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
