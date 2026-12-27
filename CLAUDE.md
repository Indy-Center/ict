# CLAUDE.md

Guidance for Claude Code when working in this repository.

## Project

ICT rework: Indy Center's controller tools, at `tools.flyindycenter.com`. It replaced the old `controller-tools` app there; `next.tools.flyindycenter.com` is the test build, deployed from the `next` branch; unfinished routing work is pushed there and reaches the live tools by a merge to `main`.

Scope:

- **Launcher** to the vNAS tools.
- **Charts.**
- **Routing**, kept quick and dirty. It looks up the route for a flight from CMS data.
- **Sign-in** through Indy Center's `identity` service. An OAuth toggle comes later.
- **Layout** can be app style or dashboard style.

Routing rules:

- A lookup ends in one route to give. A reroute also carries `alternatives`, the routes that tie with it on everything but the last number of their rank, such as ADRs that differ only by procedure: the controller picks one on the row, and the row gives that one (ict 0019). The pick is kept in the browser for the session, as the choices in `overrides.ts` are.
- `LowerAltitude` and `UpperAltitude` are a range: a route only applies if the flight's filed altitude falls between them.
- The tool lives at `/routing`, the old tools.flyindycenter.com/routing path, so the wiki's links keep working. Flight plans come from the VATSIM data feed; there's no callsign lookup, only the watch list below.
- Every source's routes become candidates (`src/lib/routing/candidate.ts`), `judge` (`pbn.ts`) is the only place equipment is read, and `settle` (`settle.ts`) is the only place the rules live. A new source is a new candidate builder and adds no rules (ict 0018).
- The filed route is checked first. If it's right, the flight is valid and its equipment isn't questioned; a pilot who filed the RNAV route is taken at their word unless the plan rules it out (ict 0016). Where the filed text fits several candidates, the best ranked one the plan doesn't rule out is the one filed (ict 0016, 0020).
- What a criteria asks of a plan comes from the CMS's `nav-criteria`, used as served; `DEFAULT_NAV_CRITERIA` (`pbn.ts`) stands in for a name it doesn't serve, and for all of them if the read fails (ict 0017). The letters and levels below are that built-in copy's.
- A plan says one of three things about each criteria a route needs (ict 0016):
  - Shown: a better route needing it is given outright, even over a valid filed route. `rnav-departure` and `rnav-arrival` need RNAV 1: `R` in Item 10, with `PBN/` `D1`, `D2`, `D4`, `O1` or `O2`. `D3` (DME/DME only) doesn't count, and RNAV 2 (`C1`, `C2`, `C4`) is enough only for a served criteria that asks for level 2. `NAV/RNV` proves nothing (the user, 2026-12-26; ict 0026; before, a level 1 there counted): SimBrief writes `NAV/RNVD1E2A1` into plans whose pilot never set it, so a 747 filing `PBN/A1B5L1` was shown as RNAV 1 on that line alone. Only its 0, a decline, is read. `point-to-point` needs any of `G`, `I`, `R` or `X` in Item 10, and nothing in Item 18.
  - Ruled out: a 0 for the phase in `NAV/RNV`; `R` with `PBN/` codes none of which is RNAV 1; or neither `R` nor `G`, nor an FAA `/G` suffix. A filed route needing it is a reroute when there's another route to give, with a note saying why (ict 0016).
  - Unsure: `G` in Item 10 or an FAA `/G` suffix (only `/G`, not `/L` or other GNSS suffixes) with no `R`; or `R` with no `PBN/`, whatever level `NAV/RNV` gives. RNAV 1 is assumed (the user, 2026-12-26; before that the controller was told to ask the pilot, ict 0016): an unsure plan is settled as a shown one is, so the RNAV route is given, even over a filed conventional one. The route carries `assumed`, and the page marks it: a "RNAV 1 assumed" badge on the flight's line and on a route under "More routes", and "Assumed" beside "RNAV 1" in the Navigation row. There is no "Pilot confirms RNAV 1" button and no route to ask about.
- A CDR is accepted when filed and never given. One that needs no coordination is valid; one that does needs attention until it's coordinated, with the route that applies as the other choice; one the plan rules out is a reroute when there's another route to give (ict 0016). While an event route that applies is in its window, no CDR is recognised (ict 0006, 0013, 0014).
- An ADR is tried only when no event, ADAR, manual or RMT route fits the flight (ict 0010). It matches by a transition fix named in the filed route and replaces the route only as far as that fix (ict 0020). A flight whose best match is a silent ADR is valid, with nothing to give; its row opens to the ADR's route, and amending to it is optional (ict 0020). A silent ADR the plan rules out counts as if it weren't there: the flight is settled from the ADRs behind it (the user, 2026-12-25). README's Routing rules mark what is assumed (ict 0019, 0021).
- `/routing` watches IFR departures (prefiled, or connected at 50 knots or less) and puts each in exactly one of two lists (ict 0014): "Needs attention", those needing a reroute (as `settle`'s rules decide, ict 0014, 0016) or a CDR coordinated; and "Valid", every other one, with a `Badge` saying why it's fine (the user, 2026-12-25). Only "Needs attention" chimes, flashes the title or is counted in it. There's no altitude-for-direction check: the user removed it on 2026-12-24. A flight no route fits is valid, there being nothing to amend it to, unless it filed a CDR that needs coordination and isn't ruled out (ict 0014). Which airports: those of the positions the signed-in member is controlling, from identity's `activeSession` (center: all of ZID; approach: its towers and the untowered fields beside them; cab: their own airport), or the ones they pick, for traffic management. An airport an ADR names counts as a departure airport as one a route names does (the user, 2026-12-25).
- The controller can move a flight between the lists (ict 0014), in `src/lib/routing/overrides.ts`: keep the filed route on any reroute, mark a CDR coordinated, or return a filed CDR to the route that applies and accept it again. A move never chimes. The choices are kept in the browser for the session.
- Staffed below (the user, 2026-12-24): each airport is watched by the lowest level staffed there: cab (DEL, GND and TWR as one), then TRACON, then center. A staffed cab takes its airport from the TRACON and center; a staffed TRACON takes its airports from center. Who's online comes from vNAS's controller feed (`src/lib/server/vnas.ts`); if it's down or over two minutes old, nothing is taken away. My choices, not the user's: a controller counts only at the level they signed on to, not for positions held top-down, and a ramp isn't cab. Read a position's level from its callsign suffix, never `positionType`, which is the facility's kind (`CVG_TWR` is `Tracon`).
- Sign-in (the user, 2026-12-24): `/routing` needs it. The gate is in `hooks.server.ts`, as the tech docs say, and sends signed-out visitors to identity. The landing page stays open (my reading: it only links to tools). If identity can't answer, the page loads without flights rather than redirecting.
- Seeing below (the user, 2026-12-24): a TRACON or center can turn on "Show positions below" in Settings (a `Switch`, off by default, kept in the browser) to list the airports staffed below them too.
- Ramps and other ARTCCs (the user, 2026-12-24): a ramp, or any position outside ZID (vNAS's `artccId`), gets no list or settings, only a message that their position doesn't use the tool.
- Not on a position (the user, 2026-12-24): a member who is neither controlling nor observing gets only the message "Not logged into a position".
- Observers (the user, 2026-12-24) see what the position they're observing sees. vNAS gives it as their primary position, marked inactive; observers never count as staffing.
- Picking departure airports (the user, 2026-12-24): traffic management picks which of ZID's departure airports to watch, as `FilterChip`s in Settings, kept in the browser. They start with all of ZID, and staffing below takes nothing from them.
- The chime plays five seconds after a flight is listed as needing attention, only if it still is, at the volume on a 0-100 slider (0 is off). The slider is a native range input, not Centerline (which has none): Hayden approved that on 2026-12-24.
- Page layout (the user, 2026-12-24): settings live in a "Settings" `Panel` in a column on the right (below the list on phones), in `Settings.svelte`; put future settings there. Above the list, no explanatory text: when the member controls a non-center position, the watched departure airports show as `Chip`s; everyone else sees nothing there.
- Giving a route (the user, 2026-12-26; this replaces the `.fp` and `.am RTE` steps of 2026-12-24): a web page can't push an amendment into CRC, so a row with a route to give shows two things, prefiles included. "Reroute" (the user renamed it from "Route" the same day): the whole amended route, with a copy button. "Remarks", under it: the strip remark from Indy Center's SOP, `FRC/<fix>`, with a copy button. The fix is where the route given goes back to the filed one: the first point of the tail the two share (`src/lib/routing/remark.ts`). With no shared tail the remark is `FRC` alone. No line to read: the user added one and removed it the same day. No CRC commands: the user removed them, to be looked at again later if at all. The closed row's copy button copies the route.
- One row for every flight (the user, 2026-12-26): both lists use `FlightRow.svelte`. Its line has a chip naming the route the flight is on or is to be given, by source and id ("ADAR <id>", "ADR <id>", "CDR <code>"), a flight that filed its route included; words that aren't a route are badges ("No adapted route" when routes, CDRs and ADRs were all looked at and nothing applies). There is no "As filed" or "Prefile" chip. Every row opens to the same rows in the same order (Reroute, Remarks, Filed, Flight, Navigation, the first two only with a route to give; a route the flight is already on isn't repeated, the chip names it), in a `DescriptionList`. Navigation, last, names the best the plan allows: "RNAV 1" (with an "Assumed" badge when the plan leaves it unsure), "Point-to-point" or "Conventional", by phase where departure and arrival differ. A silent ADR's route, which the plan doesn't have, shows as "ADR route" to copy (my choice). Put a new fact about a flight there, not in one list.
- More routes (the user, 2026-12-26): at the foot of every open row, "More routes (n)" opens to the other routes the controller could give (`src/lib/routing/others.ts`): every route and CDR for the city pair and every ADR that fits the filed route, for the flight's aircraft class and navigation. A route the plan rules out is left out; a conventional route is always offered, to an RNAV aircraft too. The requested altitude doesn't leave a route out: the route says "Update the requested altitude: <range>." A CDR that needs it says "Coordinate with traffic management." One the plan leaves unsure has a "RNAV 1 assumed" badge. Each can be copied; picking one changes nothing else.
- The route map (the user, 2026-12-26; ict 0020): "Route map", under "More routes" on every open row, opens in place to `RouteMap.svelte`: ICT's own SVG, with no base map, no outline and no outside map service, because neither Centerline nor the tech docs covers maps. It draws the filed route (dashed) and the route to give, from the CMS's `fixes`, `airways` and `departure-procedures` (`src/lib/routing/path.ts`, read through `GET /routing/map` only when a map is opened), as far as that data goes: what can't be placed is listed as "Not drawn". For the whole of a route, every route text in a row (Reroute, ADR route, Filed, and each under "More routes") is itself a link that opens it in SkyVector in a new tab (the user, 2026-12-26: more use than one link under the map). A switch shows the departure airport's ADR crossing lines. It opens in the row, not a `Modal`: Centerline keeps Modal for a short task. Not there yet: airports (the CMS serves no positions for them), arrival procedures, a procedure's runway part, and drawing a route picked under "More routes".
- Several routes can fit. Prefer an event route inside its window, then ADAR and manual routes, then RMT. Within each, an RNAV route beats a conventional one unless the plan rules RNAV out, then lowest `Order`; a remaining tie goes to the lowest id, which decides only the route to give: a flight that filed any of the tied routes is valid (ict 0021, applied to every source).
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
