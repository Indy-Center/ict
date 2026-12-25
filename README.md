# ict

Indy Center's controller tools: a SvelteKit app on Cloudflare Workers at `tools.flyindycenter.com`, used in the browser by controllers. It has a landing page linking to the vNAS tools, Charts and the Library, and a routing watch list at `/routing`, the old tool's path, that flags departures needing a reroute.

[![Build and Deploy](https://github.com/Indy-Center/ict/actions/workflows/build-and-deploy.yml/badge.svg)](https://github.com/Indy-Center/ict/actions/workflows/build-and-deploy.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

## HTTP surface

- `GET /`: the landing page.
- `GET /charts`, `/airspace`, `/restrictions`: the old tool's pages, redirected. `/charts?airport=KIND` goes to that airport in Charts; the other two go to vNAS's airspace manager.
- `next.tools.flyindycenter.com` is the test build: the same app built from the `next` branch, as the Worker `ict-next` (the `next` environment in `wrangler.jsonc`). Every push to `next` deploys it, and its pages carry a "Test build" notice. Unfinished routing work goes there first and reaches the live tools by a merge to `main`.
- `GET /routing`: departures, prefiled or on the ground, that need a reroute. It watches the airports the signed-in member is controlling (from identity's live session), or all of Indy Center when they aren't or are on a center position; below center, the watched airports show as chips over the list. A route applies only on a full match of city pair, aircraft class, altitude and RNAV; with no match the flight isn't listed. The page refreshes every 15 seconds. A new flight flashes the tab's title and, five seconds later if it's still listed, plays a chime at the volume set by the Sound slider in the Settings panel on the right (0 turns it off). Each row copies the new route. For a connected flight it also gives the two CRC commands that amend it, in order, to paste in CRC's Messages window: `.fp <callsign>` to load the plan into the Flight Plan Editor, then `.am RTE <route>`. A prefile gets only the route until it connects.

`/routing` reads, server side:

- `https://data.vatsim.net/v3/vatsim-data.json`: flight plans, cached 15 seconds.
- `https://cms.flyindycenter.com/api/public/v1/routes` and `/aircraft-classes`: routes and what each class code covers, cached five minutes, last good copy kept.
- `https://cms.flyindycenter.com/api/public/v1/positions`: vNAS's facility tree, to work out which airports a position covers, cached the same way.

## Bindings

| Binding               | Type    | Purpose                                                                                                                 |
| --------------------- | ------- | ----------------------------------------------------------------------------------------------------------------------- |
| `IDENTITY`            | Service | The `identity` Worker (`IdentityRpc`): the signed-in member's session, including the positions they're controlling.     |
| `PUBLIC_IDENTITY_URL` | Var     | Identity's address, for the sign-in and sign-out links. Set in `wrangler.jsonc`.                                        |
| `ROUTES_SOURCE`       | Var     | `cms` (set in `wrangler.jsonc`) reads routes from the CMS. Unset, `/routing` serves invented sample routes and says so. |

## Project layout

- `src/routes/+page.svelte`, `src/lib/tools.ts`, `src/lib/landing/`: the landing page and its list of tools.
- `src/routes/routing/`: the watch list page, its server load, `WatchList.svelte` and `Settings.svelte` (the settings column).
- `src/lib/routing/`: the rules, with no I/O:
  - `pick.ts`: which route applies to a flight, and the preference order.
  - `pbn.ts`: RNAV eligibility: Item 10's `R`, then Item 18's `PBN/` codes; `G` without `R` asks the controller.
  - `review.ts`: whether a flight needs a reroute: whether its filed route follows the route.
  - `coverage.ts`: which airports a position covers.
  - `crc.ts`: the CRC dot command that amends a route.
  - `flight.ts`, `types.ts`: the flight and the CMS's route and class shapes.
  - `alerts.ts`: the chime, its delay and the volume setting, in the browser.
- `src/lib/server/`: reading the data:
  - `vatsim.ts`, `routes-api.ts`, `cache.ts`: the VATSIM feed and the CMS, with caching.
  - `watch.ts`: builds the watch list.
  - `identity.ts`, `member.ts`: the session.
  - `sample-routes.ts`: invented routes for when `ROUTES_SOURCE` isn't `cms`.
  - `demo.ts`: the dev-only demo flights.
- `test/`: Vitest tests.

## Local development

```bash
npm install
npm run dev     # http://localhost:5173
```

No secrets are needed. Without the `IDENTITY` binding the app runs signed out, so `/routing` watches all of Indy Center.

Under `npm run dev` only, `/routing?demo` shows invented flights in every state the watch list handles (`&open` opens every row), against the sample routes.

## Tests

```bash
npm run format:check
npm run check
npm run build
npm test
```

`.github/workflows/ci.yml` runs the same four on every pull request to `main`, and before every deploy.

## Deployment

Pushing to `main` runs `.github/workflows/build-and-deploy.yml`, which needs a `CLOUDFLARE_WORKERS_API_KEY` repository secret with `Workers Scripts:Edit` permission. It runs `ci.yml` first and deploys only if every check passes. Manual deploy:

```bash
npm run build && npx wrangler deploy
```

## Disclaimer

We are not affiliated with the FAA or any aviation governing body. This software is for flight simulation use on the [VATSIM](https://www.vatsim.net) network.
