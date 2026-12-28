# ict

Indy Center's controller tools: a SvelteKit app on Cloudflare Workers at `tools.flyindycenter.com`, used in the browser by controllers. It has a landing page linking to the vNAS tools, Charts and the Library, and a routing watch list at `/routing`, the old tool's path, that flags departures needing a reroute.

[![Build and Deploy](https://github.com/Indy-Center/ict/actions/workflows/build-and-deploy.yml/badge.svg)](https://github.com/Indy-Center/ict/actions/workflows/build-and-deploy.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

## HTTP surface

- `GET /`: the landing page.
- `GET /charts`, `/airspace`, `/restrictions`: the old tool's pages, redirected. `/charts?airport=KIND` goes to that airport in Charts; the other two go to vNAS's airspace manager.
- `next.tools.flyindycenter.com` is the test build: the same app built from the `next` branch, as the Worker `ict-next` (the `next` environment in `wrangler.jsonc`). Every push to `next` deploys it, and its pages carry a "Test build" notice. Unfinished routing work goes there first and reaches the live tools by a merge to `main`.
- `GET /routing`: IFR departures, prefiled or on the ground, in two lists. "Needs attention" has those that need a reroute, or filed a CDR (coded departure route) that needs coordination with traffic management; "Valid", under it, has every other one. It watches the airports the signed-in member is controlling, or all of Indy Center from a center or traffic management position; below center, the watched airports show as chips over the first list. Their position is in one of three universes, which share nothing: the live network, Sweatbox 1 or Sweatbox 2 (vNAS's training environments). Live wins: it is identity's live session when there is one, and only without one are the sweatboxes' controllers searched for the member's CID, Sweatbox 1 first; on none of them, the page says they aren't on a position. The same rules run in each, from that universe's own controllers, and on a sweatbox a badge over the first list names it. VATSIM's flights are the live network's only: a sweatbox has its own, kept in the database, each seen by everyone on that sweatbox whose position watches its departure airport and settled as a live one is. One is listed until it is deleted, and is deleted once it was filed more than 12 hours ago. An instructor files them, from [a panel above Settings](#flights-on-a-sweatbox). Airports staffed at a level below the member's are left out unless they turn on "Show positions below" in Settings; an instructor (vNAS's `role` is `Instructor`), on live or a sweatbox, has the switch on until they turn it off, kept apart from their setting as a controller. Indy Center's airports are those with a tower and those a route or an ADR departs from; an untowered one goes to the approach whose airports it most often shares a route's or an ADR's departure list with, or to none if it shares none. A flight that filed a route it can fly is valid unless its plan shows it can fly a better one, and so is a flight with no route to give; a filed CDR that needs coordination and isn't ruled out needs attention in both cases ([Routing rules](#routing-rules)). Every flight in either list is one row, `FlightRow.svelte`. Its line gives the callsign, the airports, and a chip naming the route it's on or is to be given, by source and id: "ADAR <id>", "ADR <id>" (with "· line <line id>" when it matched by a crossing line), "CDR <code>", "Event <id>", "RMT <id>". Under that, every row in "Needs attention" has an **action line**: one line that tells the controller what needs to be done for the flight, always the row's second line, closed or open. A reroute's is "Amend route to <route>"; a filed CDR that needs coordination's is "Coordinate the filed route, or amend route to <route>", or "Coordinate the filed route" when no other route applies. A copy button beside the row copies the route the action line names. A flight in "Valid" has no action line, there being nothing to do. A valid flight that filed the route that applies is named by that route. Words that aren't a route are badges beside it: "Kept as filed", "Coordinated" and "Assigned". A flight on a silent ADR, one ERAM applies for its own track, has nothing for the controller to do, so its row has no chip and says nothing of the ADR. A flight nothing applies to, or whose matching ADRs the plan rules out, has no chip and no badge. Prefiles aren't marked on the line. Every row opens to the same rows in the same order: Filed, Flight (type, altitude, prefiled or on the ground) and Navigation, the best the plan allows ("RNAV 1", with an "Assumed" badge when the plan neither shows it nor rules it out, "Point-to-point" or "Conventional", by phase where departure and arrival differ). A row with a route to give has two more above them: Reroute, the route to give, and Remarks, the strip remark from Indy Center's SOP. A flight with a controller's choice has a Choice row between those and Filed. A route the flight is already on isn't repeated. Under the rows, "More routes" opens to the other routes the controller could give, each to copy or to assign: every route and CDR for the two airports and every ADR that fits the filed route, for the flight's aircraft class and what its plan shows it can navigate (a conventional route is always offered). One for another altitude says "Update the requested altitude"; one that needs coordination with traffic management has a "Needs coordination" badge beside its name, and one that needs RNAV 1 the plan leaves unsure has a "RNAV 1 assumed" badge. Under that, "Route map" draws the filed route and the route to give, from the departure airport to the arrival, as far as the CMS's fixes, airports, airways, departure procedures and arrivals go: it names what it couldn't place. Each route is a solid line in its own colour, named in the key under the drawing and on the line itself when it's pointed at. A dashed leg, in its route's colour, is one whose path isn't held, and the key then says "Path not held". A filed arrival is drawn from its fixes (the transition filed, then its common route), with a dashed leg from the last of them to the airport, since that part depends on the runway. A departure procedure or arrival with no fixes held is drawn at the fix it is named for, when there is one (`SMPXX` for `SMPXX1`), with a dashed leg either side. Arrivals' fixes and these stand-ins are for the drawing only: matching an ADR never uses them. The view is fitted to the part near Indy Center's area, and the rest of a route runs off its edge, with no dots or names: what it fits are the points in view of every route drawn (the departure airport, a fix the CMS marks as in the area, an airport within 20 nmi of such a fix, and the one point after a route's last of those when it is within 100 nmi of it) and the crossing lines shown, and around a single point it is 100 nmi across. For members with identity's `training:admin` role, and nobody else, it can show the departure airport's ADR crossing lines, with a ring where the filed route crosses one as ADR matching counts a crossing; the map endpoint sends anyone else no lines. A flight with other routes has a "Route to draw" list above the drawing, with each of them after its first option, which is the route to give by name, or "Filed only" when there is none: picking one draws that route in place of the route to give, or beside the filed one when there is none, and the key names it with its text; picking the first option goes back. It changes only the drawing, which stays as it was until the next is read, and it isn't kept when the map or the row is closed. Every route's text in a row is a link that opens the whole route in SkyVector. It is the app's own drawing, with no base map; `GET /routing/map` serves its points, each with `inView` (whether the view is fitted to it) and `dashed` (whether the leg that ends at it is dashed). The remark is `FRC/<fix>`, the fix being where the route given goes back to the filed one: the first point of the tail the two share, or the fix before it when that tail starts with an airway; with none shared it is `FRC` alone. Remarks and the route to give each have a copy button. Prefiles get the same as connected flights. The page refreshes every 15 seconds. A new flight in "Needs attention" flashes the tab's title and, five seconds later if it's still listed, plays a chime at the volume set by the Sound slider in the Settings panel on the right (0 turns it off). A closed reroute row copies the new route. Where several routes are as good, such as ADRs that differ only by departure procedure, the open row lists them and the controller assigns the one for the runway in use. A coordination row offers the route that applies, when there is one, once it's open. The page gives no CRC commands. The controller can move a flight between the lists (ict 0014): "Keep the pilot's filed route" on a reroute row and "Coordinated with traffic management" on a coordination row move it to "Valid" (badges "Kept as filed" and "Coordinated"); there are no Undo buttons, and a choice is changed by making another, such as assigning a route under "More routes"; every choice is a button; "Assign <route>", named as the route that applies is, on a valid CDR row whose route that applies isn't the one filed, moves it to "Needs attention" as a reroute, where "Accept CDR <code>" takes it back. A coordination row has the same "Assign <route>" beside "Coordinated with traffic management", and neither asks anything. A route offered for another requested altitude asks about coordination only if it wouldn't be the route given at that altitude either: the altitude is the pilot's to change. "Assign", beside each route a row offers, on a flight in either list, makes that the route to give: the row shows it, with its remark, in "Needs attention" until the feed has the flight on it, and then in "Valid" with the badge "Assigned", whatever the rules make of that route. A flight given another route though the rules were content with its own has "Keep the pilot's filed route", which takes the given route back without a question. These choices are shared (ict 0015): they are saved on the flight's row in [the shared record](#the-shared-record), every controller sees the same lists, and the open row's "Choice" line says what was chosen, from which position and when, in Zulu. Anyone whose own lists have the flight can make one, and the last one saved wins. Keeping the filed route always asks the controller to confirm it was coordinated, as does assigning a route that needs coordination; cancelling saves nothing. A choice holds while the route it was made against is still filed: a pilot who files another route, other than the one assigned, is settled afresh. A flight moved by anyone's choice, or by one taken back, never chimes; one whose choice stops applying does, since nobody moved it. The page tells them apart by `choiceAt`, sent with each flight: when its choice was made, applied or not. The page saves a choice by posting to one of its form actions (`keep`, `coordinated`, `return`, `assign`, `undo`), which answer 403 when the flight isn't on the member's lists, 409 when its plan has changed and 400 when the coordination isn't confirmed. The browser keeps only the volume, the airports turned off and "Show positions below".
- `GET /routing/search`: the route search, for planning an event or researching routes: every route the tool holds, of every source (event, ADAR, manual, RMT, CDR, ADR), 50 to a page (`page`). For any signed-in member, on a position or not; "Route search" on `/routing` links to it. Its filters are in the address, so a search can be linked: `departure` and `arrival` (three letters are an FAA code), `text` (words that must all be in the route, its id or its notes), `source`, `navigation` (`rnav`, `point-to-point`, `conventional`), `aircraft` (an ICAO type, against the route's classes) and `altitude`. A filter the source says nothing about leaves the route in: a CDR has no altitudes or classes, an ADR no arrival. Each route can be copied, and one with a single airport pair opens in SkyVector. It settles no flight and holds no rule.
- `GET /routing/audit`: the routing audit, every recorded live flight (ict 0015), newest first, 50 to a page (`page`). For members with identity's `training:admin` role, who also get a "Routing audit" link in `/routing`'s header; any other signed-in member gets a 403. The page's load makes that check, and the hooks gate makes it for everything else under `/routing/audit/`. "Clear filters" returns to the last 7 days. Sweatbox flights are never in it. Each flight is one line (callsign, airports, first seen in Zulu, the assigned route's chip as `/routing` names it, result, group) that opens in place to what was filed, assigned and departed with, who covered the airport, when it was first on a controller's list, and the controller's choice, by CID and position; route texts are SkyVector links. The address filters it: `from` and `to` (UTC days a flight was first seen on, both included; the last seven days without them), `departure`, `result` (`amended`, `as-filed`, `other`, `left`, or `open` for a flight that hasn't ended) and `group`. Above the list, for the filters in force, it counts the flights, those that needed a reroute, and of those the ones that departed on the assigned route and the ones kept as filed with coordination confirmed, by [group](#the-audits-groups).
- `GET /routing/audit/csv`: the same flights under the same filters and role as a CSV, one row a flight and one column for each column of the `flights` table; the page's "Download CSV". A text that starts with `=`, `+`, `-` or `@` gets an apostrophe in front, so a spreadsheet doesn't run it.

Pages are drawn in the member's time zone, so they're sent `Cache-Control: private`.

No address serves the shared record: the cron trigger writes it every minute ([The shared record](#the-shared-record)).

`/routing` and the shared record's job read, server side:

- `https://data.vatsim.net/v3/vatsim-data.json`: flight plans, cached 15 seconds. Not read for a member on a sweatbox, whose flights come from ICT's own database. The job reads it afresh each minute, with no earlier copy standing in when it fails.
- `https://<universe>.env.vnas.vatsim.net/data-feed/controllers.json`, where `<universe>` is `live`, `sweatbox1` or `sweatbox2`: vNAS's controllers online, for who is staffed below, each cached 15 seconds. The sweatboxes' are read only for a member with no live session, to find their position there too; ICT reads them itself, identity knowing only the live network. One that fails counts as no one being on it; the live one does too when it is two minutes old. A sweatbox's age isn't read: vNAS writes it only when someone there signs on or off. The job reads only `live`, in a minute when a flight departs, and records who covered it as `unknown` when that read fails or is two minutes old. Public: no token is sent.
- `https://cms.flyindycenter.com/api/public/v1/positions`: vNAS's facility tree, to work out which airports a position covers, cached five minutes, last good copy kept. Public: no token is sent.
- The CMS's routing data, at `https://cms.flyindycenter.com/api/routing/v1/<name>`. The CMS serves it only to a caller with a token, so each request carries `Authorization: Bearer <CMS_API_TOKEN>`. With `ROUTES_SOURCE=cms` and no `CMS_API_TOKEN`, none is asked for and the page says it couldn't load the flights; it never falls back to the sample routes. A refused token (a 401) is logged as one, without the token's text, even while a last good copy is still being served.
  - `adars` and `aircraft-classes`: the routes and what each class code covers, cached five minutes, last good copy kept. The read is named for ERAM's ADAR routes; RMT, manual and event routes are served in it too, told apart by `source`. If either can't be read and no earlier copy is held, the page says it couldn't load the flights.
  - `cdrs`: the FAA's CDRs and when their file was uploaded, cached the same way. If it can't be read, the list is built without CDRs.
  - `adrs`: ERAM's ADRs (departure routes that apply by departure airport and a fix on the filed route, whatever the destination), cached the same way. If it can't be read, the list is built without ADRs.
  - `nav-criteria`: what each navigation criteria asks of a flight plan, from ERAM's adaptation, cached the same way. A built-in copy of `rnav-departure`, `rnav-arrival` and `point-to-point` (`DEFAULT_NAV_CRITERIA` in `pbn.ts`) stands in for any of those it doesn't serve, and for all three if it can't be read or `ROUTES_SOURCE` isn't `cms`.
  - `fixes`, `airports`, `airways`, `departure-procedures` and `arrival-procedures`: what the route map draws from, and, but for the arrivals, what the watch list finds an ADR's transition fix inside a filed airway or procedure with; read together and cached an hour. A route starts at its departure airport and ends at its arrival when `airports` holds them. If `airports` can't be read, routes are drawn without their airports, and if `arrival-procedures` can't, without their arrivals' fixes; if any of the other three can't, nothing is drawn. Each fresh read logs one line: how many of each but the arrivals came back, and the milliseconds.
  - Of `fixes`, only those in Indy Center's area are read that way (`fixes?inArea=true`), never all of them. The rest are asked for by name (`fixes?ids=<names>`, up to 100 names a request), by `GET /routing/map` before it draws, and by the watch list and the shared record's job before they match, in one go for every flight ADRs are tried for: every name its routes file, held or not, because a far fix can share its name with a near one, the fixes a filed airway, departure procedure or arrival passes that aren't held, and the fix a procedure with no fixes is named for (its name without the digit that ends it) when none of that name is held. What comes back is added to the hour's copy, and a name is asked once an hour, whether or not a fix has it. The map adds to a copy of its own, so opening one never changes the lists. Each lookup logs one line: the names asked, the fixes that came back, and the milliseconds. One that fails, or isn't answered in five seconds, is logged and asked again next time; until then a map is drawn from the fixes held.
  - A flight that names a fix a failed lookup leaves unread is on neither list and isn't recorded, so it is never listed as valid and then turned into a reroute. Once it has been in the feed for a minute it is listed and recorded from the fixes held, with the leg to that fix untested. The minute runs from when the Worker first saw the flight, in memory: each instance counts its own, and starts again when it restarts. A flight is held back only for a name with no fix held, or for an unheld fix that its airway, procedure or arrival passes and its route doesn't name.

## Routing rules

A flight is settled in three parts, in `src/lib/routing/`:

1. **Candidate** (`candidate.ts`): the routes the flight might fly, in one shape whatever their source. A route from the CMS is a candidate when it matches the flight's city pair, altitude and aircraft class; while an event route that matches is in its window, only event routes are candidates. They rank ADAR and manual routes before RMT, then routes that need RNAV before those that don't, then lowest order, then lowest id. A CDR (`cdr.ts`) is a candidate when it matches the city pair, unless an event route is a candidate. It is filed only by its whole path, needs RNAV 1 at both ends when the FAA's equipment number is 2 or 3 (the number doesn't say which end), and ranks after every route. ICT accepts a CDR a pilot filed and never gives one. An ADR (`adr.ts`) is a candidate only when no route from the CMS is, and ranks after every CDR:
   - **It fits** when it names the departure airport, the altitude is in its band, the aircraft is in one of its classes, and the filed route contains one of its content criteria side by side; no classes or no content criteria means any.
   - **It matches by transition fix:** the one of its transition fixes earliest along the filed route. A fix counts when the route names it, or passes it without naming it: inside a filed airway, between the points filed either side of it, or inside a filed departure procedure (its common route, then the transition filed). With none on the route, it isn't a candidate. The airways and procedures are the CMS's (`path.ts`, the route map's data): one it doesn't hold, an airway whose entry or exit isn't on it, a vectored procedure and a filed arrival stand for nothing, and with no navigation data only a named fix is found. The auto-route limit isn't applied.
   - **Or by crossing line** (`crossing.ts`), for an ADR none of whose transition fixes is on the route: a line stands for one of its fixes, and matches when the filed route crosses it. The route is drawn as legs from the departure airport (`drawLegs` in `path.ts`), each on a filed airway, on a filed departure procedure, or direct. A crossing counts when it is within the line's distance of the airport along the route, the flight is in the line's own altitudes, airports and aircraft classes as well as the ADR's, the leg is of the kind the line allows (direct, adapted, meaning on an airway or a procedure, or either), and the leg is on one of the routes a required list names, or on none a prohibited list names. One that doesn't count is passed over, and a later crossing of the same line is still looked at. Of an ADR's lines that match, the one crossed earliest. A line marked to come before the transition fixes is tried before them, as ERAM does. Legs stop at the first thing the route names that can't be placed, so nothing past it is guessed; with no navigation data, or no position for the departure airport, no line matches. The row names the line: "ADR SMP21 · line DL999".
   - **It gives only the start of the route:** the ADR's own as far as that fix, then the pilot's route after it. From a fix inside an airway, that is the airway onward (`<ADR's start> SMPBB J99 SMPZZ`); from one inside a procedure, what was filed after the procedure. It is filed when the pilot's route matches the ADR's exactly as far as the fix, or, for a fix it passes without naming, as far as the airway or procedure that passes it. Matched by a line, whose fix the route doesn't pass, the pilot's route follows from the far end of the leg that crossed: the fix a direct leg ends at; the fix an airway's leg ends at, then that airway onward; what was filed after a procedure; nothing after the leg to the arrival airport. This rejoin is provisional, until matches have been looked at on the test build.
   - **Which first:** one that needs an RNAV procedure (not just point-to-point), then the best priority among its navigation requirements, none last, then the lowest order, then the lowest id.
   - **A parked ADR**, one whose altitudes are a band of 1,000 feet or less (ERAM keeps such records at 0 to 1 foot, where no flight files), is dropped when the ADRs are read: it is never matched, offered, drawn or listed.
   - **A silent ADR**, one ERAM applies to its own track without a clearance change, is never given. When it ranks first of those that match, the flight is accepted as filed, unless the plan rules it out: then the flight is settled from the ADRs behind it, as if it weren't there. Ranked behind an ordinary ADR, it's ignored.
   - **Assumptions**, where no ERAM source says: the altitude compared is the filed cruise altitude; content criteria means the filed route contains one of them; priority goes before order; an `implicit` transition fix is written after the ADR's string, as an appended one is; a fix-radial-distance point (`SMPAA045012`) in an ADR that isn't silent is a track to be put on, so it's left out of the route given; a procedure's fixes are its common route and filed transition, without the runway's part, which the plan doesn't say; a flight on the ADR's own airway or procedure through the fix has filed it, though it didn't write the fix. For crossing lines: a line's distance is measured along the drawn route in great-circle legs; the leg from the airport into a procedure's first fix counts as on the procedure, whose runway part isn't drawn; the leg to the arrival airport is tested, as a direct one; a crossing on a filed arrival is never found, arrivals' fixes being read for the map only; the line crossed earliest wins among an ADR's lines; how an ADR matched changes no rank; and when a line that comes before the transition fixes matches and the route passes that line's fix anyway, the route given is the one that fix gives.
2. **Judge** (`pbn.ts`): what the flight plan says about one navigation criteria a route needs. It is the only place equipment is read. The criteria itself is the CMS's (see the reads above); the letters and levels below are the built-in copy's.
   - **Shown:** the plan proves it. For RNAV 1, `R` in Item 10 with `D1`, `D2`, `D4`, `O1` or `O2` in `PBN/`. A level in `NAV/RNV` (`NAV/RNVD1E2A1`) proves nothing: SimBrief writes that line into plans whose pilot never set it, so a 747 filing `PBN/A1B5L1` was shown as RNAV 1 on it alone (changed 2026-12-26). For point-to-point, any of `G`, `I`, `R` or `X` in Item 10.
   - **Ruled out:** the pilot declined it (a 0 for that phase in `NAV/RNV`, the only part of it that is read), or filed equipment or `PBN/` codes that don't include it.
   - **Unsure:** neither, such as `G` with no `R`, or `R` with no `PBN/`. Point-to-point is never unsure. RNAV 1 is then assumed.
3. **Settle** (`settle.ts`): what to do.
   - What the pilot filed can fit several candidates. The best ranked that isn't ruled out counts; if all are ruled out, the best ranked of them.
   - The pilot filed a candidate that isn't ruled out: nothing to do, their equipment included, unless one that ranks higher isn't ruled out either. Then it's a reroute to that one. Two candidates whose ranks differ only in the last number, which settles a tie (the id, for a route from the CMS), are equals: a flight that filed either is valid.
   - They filed a CDR that isn't ruled out: accepted, whatever ranks higher. One that needs coordination needs attention instead, with the best route that isn't ruled out as the other choice.
   - They filed one that is ruled out: a reroute to the best one left, with a note saying why.
   - They filed none: a reroute to the best one that isn't ruled out.
   - A reroute also carries the equals of the route it gives, as `alternatives` for the controller to pick from, when the plan doesn't rule them out.
   - A route the plan leaves unsure is treated as one it shows, and carries `assumed`: the open row has "Assumed" beside "RNAV 1" in the Navigation row; the flight's line doesn't mark it. The pilot isn't asked.
   - With no route to give, the flight is left alone, unless it filed a CDR that needs coordination and isn't ruled out: that one needs attention all the same.

### The shared record

Every minute, `src/lib/server/record.ts` records the departures `/routing` would list for all of Indy Center on the live network, prefiles included, whether or not anyone has the page open (ict 0015). They are settled by the same function as the page's (`settleWithFarFixes` in `watch.ts`). Sweatbox flights aren't recorded: they are rows of the same table, each in its sweatbox's universe, that this job never reads or writes.

- **A flight** is a callsign, departure and arrival. It gets a row in `flights` when it is first listed: its plan, what the rules assigned before any controller's choice, and whether it needed a reroute. One first seen in the air gets none. A flight listed again after its row has closed gets a new one.
- **The route assigned** is the one its chip on `/routing` names: the route to give on a reroute, otherwise the filed route. It is empty when no route fits, even if the pilot filed one the plan rules out.
- **Written on change only:** a new filed route, plan or assignment updates the row. "Needed a reroute" stays set once it is. When it was last seen is brought up to date with any of those, and otherwise every five minutes.
- **Departed:** connected at over 50 knots. The row closes with when, the route then, who covered the airport, and the result: `as-filed` for the route first filed, `amended` for the route assigned, by the rules or by a controller's choice, compared as settling compares them, and `other` for anything else. A flight that filed the route it was assigned is `as-filed`.
- **Not a departure:** a connected flight more than 5 nmi from its departure airport is on no list and makes no row: it has landed somewhere and is still connected. A prefile has no position and is listed without one, as is a flight whose departure airport the CMS holds no position for.
- **A skipped minute:** the job writes nothing when the feed, the routes or the classes can't be read, and also when the ADRs, the CDRs or the navigation data can't, which the page goes on without: what was settled without them would be written over what was settled with them. On the page, a flight ADRs are tried for waits its first minute while the ADRs or the navigation data are unread.
- **Who covered the airport** is the lowest level staffed for it, top-down: a cab there, else the TRACON whose airports include it, else a center, else `none`, with that controller's callsign. So a center with no cab or TRACON below it covers the airport. Someone holding several positions counts for each one's airports at that position's level or the one they signed on to, whichever is higher: a tower also holding its approach is a cab at its own airport and the TRACON at the approach's others, and a center holding a tower is a center there. Observers and inactive controllers don't count. It is `unknown` when vNAS can't say.
- **Left:** gone from the feed for ten minutes without departing. The row closes with when it was last seen.
- **A minute is skipped,** with nothing written and the failure logged, when the feed or the database can't be read, or when the routes, aircraft classes or facilities can't be and no earlier copy is held.

A **leftover prefile**, still in VATSIM's feed after the pilot has connected and logged off, whether or not they departed, is on neither list for anyone and makes no row (`src/lib/server/leftover.ts`). A prefile is one when a live row with the same callsign, departure and arrival was seen connected (its route isn't compared: a new plan is told by when it was updated), and the feed's `last_updated` for the prefile is before that row's "last seen connected". The limits:

- Only a prefile is ever held back: a connected pilot is always listed, one flying the same flight again included.
- A prefile filed or changed after the flight was last seen connected is a new plan, and is listed.
- Nothing is held back once that is more than 24 hours ago, when the feed doesn't say when the prefile was updated, or, on the page, when the database can't be read.
- A pilot who files again without connecting and without changing anything stays held back until they connect.

### Flights on a sweatbox

An instructor (vNAS's `role` is `Instructor`) on a sweatbox has a "Sweatbox flights" panel above Settings on `/routing`, whatever their position. Nobody else is sent it, an instructor on live included.

- **New flight** opens the form, in a dialog. Closing it without filing keeps what was typed.
- **File flight** saves a flight to that sweatbox, with the instructor's CID, which is never sent to the page. Callsign, aircraft type, departure, arrival, altitude (feet or a flight level), navigation and route are required; remarks are optional. Every flight is IFR and parked. The rows it makes on the lists look like any other.
- **Navigation** fills the plan's equipment and `PBN/` codes, so that its Navigation row reads as picked: "RNAV 1" (`R`, with `PBN/A1B1C1D1`), "RNAV 1 (assumed)" (`R`, no `PBN/`), "Point-to-point" (`R`, with `PBN/A1B1C1`) or "Conventional" (no area navigation equipment). Remarks go after the codes. A `PBN/` in them replaces the one filled in, and a `NAV/RNV` is read as on any plan; neither changes the equipment.
- **Refused**, each on its field: an empty required field, an altitude that is neither, a callsign with an open flight on that sweatbox, and a departure that isn't one of the airports the instructor's own lists watch, since they could never see or delete that flight. Three letters for an airport are read as an FAA code: "IND" is filed as KIND. An arrival, type or route that means nothing isn't refused.
- **Amended**, on the line of a flight with a route to give: the flight's plan now reads that route, the rules' or one a controller assigned, as a pilot's does once amended. A sweatbox has no pilot to refile, so nothing else moves a rerouted flight to "Valid" on the route given. It can be assigned another route and amended again. It doesn't ask.
- **Delete**, on the line of each flight in the instructor's own two lists, whoever filed it: the flight leaves every list on that sweatbox. **Delete all**, in the panel, deletes those listed when it was pressed and no others. Deleting asks first. There is no editing: delete the flight and file it again.

The form actions are `file`, `amend` (one `flight` field) and `delete` (one `flight` field, `<callsign>|<departure>|<arrival>`, for each to delete). They answer 403 to anyone but an instructor on a sweatbox, and for a flight that is open but not on the instructor's lists, then changing nothing; 400 for a field that is empty or wrong, and 409 for a callsign already filed or a flight with no route to amend to. One someone else already deleted counts as done.

### The audit's groups

The routing audit groups a flight by how it departed (`src/lib/server/audit.ts`), and a flight that never needed a reroute counts only as a flight:

- **Unstaffed** (`unstaffed`): nobody covered the airport.
- **Staffed, tool not open** (`unlisted`): someone covered it, and the flight was never on a controller's list.
- **Staffed, on a list** (`listed`): someone covered it, and the flight was on a controller's list. Only a flight the member's page was listing counts: not one at an airport traffic management turned off, nor one staffed below a member who hasn't asked to see those. Those settings are the browser's, which names the airports it isn't listing in the `ict-route-view` cookie; until it has, nothing a setting could leave out is marked.
- **In no group**, each counted apart: coverage unknown (vNAS couldn't say), not yet ended, and left without departing (shown as "Never departed"). "All flights" includes them.

## Bindings

| Binding               | Type    | Purpose                                                                                                                                                                                                                                                 |
| --------------------- | ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `DB`                  | D1      | The shared record of flights: `ict-db`, or `ict-next-db` on `ict-next`.                                                                                                                                                                                 |
| `IDENTITY`            | Service | The `identity` Worker (`IdentityRpc`): the signed-in member's session, including the positions they're controlling.                                                                                                                                     |
| `PUBLIC_IDENTITY_URL` | Var     | Identity's address, for the sign-in and sign-out links. Set in `wrangler.jsonc`.                                                                                                                                                                        |
| `ROUTES_SOURCE`       | Var     | `cms` (set in `wrangler.jsonc`) reads routes from the CMS. Unset, `/routing` serves invented sample routes and says so.                                                                                                                                 |
| `CMS_API_TOKEN`       | Secret  | The bearer token for the CMS's routing reads; the CMS knows it as `ICT_API_TOKEN`. Set on both Workers with `npx wrangler secret put CMS_API_TOKEN` (add `--env next` for `ict-next`), never in `wrangler.jsonc`. Needed when `ROUTES_SOURCE` is `cms`. |

## Project layout

- `src/routes/+page.svelte`, `src/lib/tools.ts`, `src/lib/landing/`: the landing page and its list of tools.
- `src/routes/routing/`: the watch list page, its server load, `WatchList.svelte` (needs attention), `ValidList.svelte`, `Choice.svelte` (the button that asks about and saves a controller's choice), `Settings.svelte` (the settings, in the column on the right) and `SweatboxFlights.svelte` (an instructor's panel under them).
- `src/routes/routing/audit/`: the routing audit's page and its load, `AuditFlight.svelte` (an open flight) and the CSV.
- `src/lib/routing/`: the rules, with no I/O beyond the browser's own storage and sound:
  - `candidate.ts`, `pbn.ts`, `settle.ts`: candidate, judge and settle, as [Routing rules](#routing-rules) describes them.
  - `cdr.ts`, `adr.ts`: the CDRs and the ADRs as candidates.
  - `overrides.ts`: whether a filed CDR can be returned to the route that applies.
  - `route-text.ts`: reading a route's text, and whether a filed route is on a given one.
  - `coverage.ts`: which airports a position covers.
  - `remark.ts`: the strip remark for a route that is given.
  - `others.ts`: the other routes a controller could give a flight, for a row's "More routes".
  - `search.ts`: the route search's filters and matching.
  - `path.ts`: a route's text as points, for the route map, and as legs, for crossing lines.
  - `crossing.ts`: where a route's legs cross an ADR's crossing line.
  - `flight.ts`, `types.ts`: the flight and the CMS's route, CDR, ADR and class shapes.
  - `alerts.ts`: the chime, its delay and the volume setting, in the browser.
  - `audit.ts`: the routing audit's filters, read from its address, and its groups.
  - `wording.ts`: a route's name, a flight's navigation, a sweatbox's name and the SkyVector link, for `/routing` and the audit.
- `src/lib/server/`: reading the data:
  - `vatsim.ts`, `routes-api.ts`, `cache.ts`: the VATSIM feed and the CMS, with caching.
  - `vnas.ts`: the controllers online in each universe.
  - `sweatbox.ts`: a sweatbox's flights, from the database, in the shape of VATSIM's feed; and filing and deleting them.
  - `watch.ts`: finds the member's universe and position, and builds the two lists.
  - `choices.ts`: reads controllers' choices and applies them to what the rules said.
  - `leftover.ts`: which prefiles are left over from a flight already flown, from the shared record.
  - `audit.ts`: the routing audit's list, counts and CSV, from the shared record.
  - `auditor.ts`: who may open the audit.
  - `identity.ts`, `member.ts`: the session.
  - `sample-routes.ts`: invented routes, CDRs, ADRs and navigation data for when `ROUTES_SOURCE` isn't `cms`.
  - `demo.ts`: the dev-only demo flights, for the page and for the job that records departures.
  - `db/`: the shared record's database: its schema (Drizzle) and `database()`, which opens it. The migrations are in `drizzle/migrations/`.
  - `scheduled.ts`: `runScheduled()` and the list of jobs it runs every minute. A job that throws is logged and the rest still run. There are three: the clean-up, which at 07:00 UTC each day deletes live flights first seen more than 12 months ago and logs how many; the sweatbox clean-up, which at half past each hour deletes sweatbox flights filed more than 12 hours ago, departed or not, and logs how many; and the departures.
  - `record.ts`: writes [the shared record](#the-shared-record): the departures job, saving a controller's choice and marking flights listed.
- `src/worker.ts`: the Worker's entry: SvelteKit's `fetch`, and `scheduled` for the cron trigger.
- `src/demo-worker.ts`: a dev-only entry that runs the departures job on the demo flights ([Local development](#local-development)). `src/worker.ts` never imports it, so it isn't deployed.
- `scripts/seed-flights.ts`: invented flights for the local database.
- `test/`: Vitest tests.

## Local development

```bash
npm install
npm run db:migrate:local   # make the local database, or bring it up to date
npm run dev                # http://localhost:5173
```

The local database is a SQLite file in `.wrangler/state/v3/d1`. To reset it, delete that folder and migrate again. Never use `wrangler d1 delete`: it deletes the real database.

`npm run db:seed:local` fills it with invented flights (callsigns start `SEED`) in every state the routing audit covers, and with flights on each sweatbox (`SEED911` to `SEED914`) for the demo below; running it again replaces them.

After changing `src/lib/server/db/schema.ts`, `npm run db:generate -- --name <name>` writes the migration. Read its SQL and commit it.

`npm run dev` doesn't run the scheduled jobs. To run them against the local database, build, then start Wrangler:

```bash
npm run build && npx wrangler dev --test-scheduled --port 8787
curl "http://localhost:8787/__scheduled?cron=*+*+*+*+*"   # this minute's jobs
```

To run them as if at another minute, such as 07:00 UTC for the clean-up, give the time in milliseconds:

```bash
curl "http://localhost:8787/cdn-cgi/handler/scheduled?cron=*+*+*+*+*&time=$(date -ud '07:00' +%s)000"
```

That reads the real feeds and the CMS. To record the demo's flights instead, against the sample routes, start the demo Worker (after a build, as above). Only the CMS's public facility tree is read from the network:

```bash
npx wrangler dev src/demo-worker.ts --test-scheduled --port 8787
curl "http://localhost:8787/cdn-cgi/handler/scheduled?cron=ground&time=$(date +%s)000"
npx wrangler d1 execute ict-db --local --command "SELECT callsign, last_seen_at, departed_route, coverage, result FROM flights"
```

`cron` says what the flights are doing: `ground`, `moving` (DEMO1 departs on the route it was given, and DEMO7 on the one it filed) or `failing` (the VATSIM feed is down). Add 60000 to `time` for each minute later. Never deploy this entry or point it at a real database: it would write the demo's flights there.

`/routing` reads the CMS (`ROUTES_SOURCE` is `cms` in `wrangler.jsonc`), which needs the token. Put it in a `.dev.vars` file beside `wrangler.jsonc`, which git ignores:

```
CMS_API_TOKEN=<the token>
```

Without it, `/routing` says it couldn't load the flights; the landing page and `/routing?demo` need no secrets. Without the `IDENTITY` binding the app runs signed out, so `/routing` redirects to identity's sign-in, except for the demo below.

Under `npm run dev` only, `/routing?demo` shows invented flights in every state the two lists handle (`&open` opens every row), against the sample routes. `?demo=IND_APP` shows them as that position sees them, with IND's tower online, and `?demo=none` as someone on no position does. `&universe=sweatbox1` or `&universe=sweatbox2` puts the position on that sweatbox, with its flights from the local database (`npm run db:seed:local` puts some there) instead of the demo's, and `&instructor` makes the member an instructor, who on a sweatbox can file flights there. Choices and flights made there are kept in the local database, so two positions in two tabs see each other's. `&auditor` stands in for the `training:admin` role: `/routing?demo&auditor` has the link to the audit, and on the audit's addresses `?demo&auditor` is a member with the role and `?demo` one without it, both reading the local database.

## Tests

```bash
npm run format:check
npm run check
npm run build
npm test
```

`.github/workflows/ci.yml` runs the same four on every pull request to `main` or `next`, and before every deploy. It runs them on Node 22, so check there too, not only on a newer Node (the installed packages need 22.22.2 or later).

## Deployment

Pushing to `main` runs `.github/workflows/build-and-deploy.yml`, which needs a `CLOUDFLARE_WORKERS_API_KEY` repository secret with `Workers Scripts:Edit` and `D1:Edit` permissions. It runs `ci.yml` first and goes on only if every check passes: it applies the new migrations to `ict-db`, then deploys. Pushing to `next` runs `deploy-next.yml`, which does the same for `ict-next` and its own database, `ict-next-db`.

The old code runs against the new schema until the deploy finishes, so write migrations it survives: add columns and tables, and remove them in a later deploy once nothing reads them.

Manual deploy:

```bash
npx wrangler d1 migrations apply ict-db --remote
npm run build && npx wrangler deploy
```

## Disclaimer

We are not affiliated with the FAA or any aviation governing body. This software is for flight simulation use on the [VATSIM](https://www.vatsim.net) network.
