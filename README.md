# ict

Indy Center's controller tools: a SvelteKit app on Cloudflare Workers at `next.tools.flyindycenter.com`, used in the browser by controllers. It has a landing page linking to the vNAS tools, Charts and the Library, and a routing watch list at `/route` that flags departures needing a reroute or a new altitude.

[![Tests and Verification](https://github.com/Indy-Center/ict/actions/workflows/ci.yml/badge.svg)](https://github.com/Indy-Center/ict/actions/workflows/ci.yml)
[![Build and Deploy](https://github.com/Indy-Center/ict/actions/workflows/build-and-deploy.yml/badge.svg)](https://github.com/Indy-Center/ict/actions/workflows/build-and-deploy.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

## HTTP surface

- `GET /`: the landing page.
- `GET /route`: departures, prefiled or on the ground, that need a reroute or an altitude for their direction of flight. It watches the airports the signed-in member is controlling (from identity's live session), or all of Indy Center when they aren't. A route applies only on a full match of city pair, aircraft class, altitude and RNAV; with no match the flight isn't listed. The page refreshes every 15 seconds, and a new flight flashes the tab's title and plays a quiet chime that the page's Sound switch turns off.

`/route` reads, server side:

- `https://data.vatsim.net/v3/vatsim-data.json`: flight plans, cached 15 seconds.
- `https://cms.flyindycenter.com/api/public/v1/routes` and `/aircraft-classes`: routes and what each class code covers, cached five minutes, last good copy kept.
- `https://cms.flyindycenter.com/api/public/v1/positions`: vNAS's facility tree, to work out which airports a position covers, cached the same way.

## Bindings

| Binding               | Type    | Purpose                                                                                                               |
| --------------------- | ------- | --------------------------------------------------------------------------------------------------------------------- |
| `IDENTITY`            | Service | The `identity` Worker (`IdentityRpc`): the signed-in member's session, including the positions they're controlling.   |
| `PUBLIC_IDENTITY_URL` | Var     | Identity's address, for the sign-in and sign-out links. Set in `wrangler.jsonc`.                                      |
| `ROUTES_SOURCE`       | Var     | `cms` (set in `wrangler.jsonc`) reads routes from the CMS. Unset, `/route` serves invented sample routes and says so. |

## Project layout

- `src/routes/+page.svelte`, `src/lib/tools.ts`, `src/lib/landing/`: the landing page and its list of tools.
- `src/routes/route/`: the watch list page, its server load and `WatchList.svelte`.
- `src/lib/routing/`: the rules, with no I/O:
  - `pick.ts`: which route applies to a flight, and the preference order.
  - `pbn.ts`: RNAV eligibility from Item 18's `PBN/` and Item 10.
  - `review.ts`: what a flight needs (a reroute, an altitude), and whether its filed route follows the route.
  - `altitude.ts`: altitude for direction of flight.
  - `coverage.ts`: which airports a position covers.
  - `flight.ts`, `types.ts`: the flight and the CMS's route and class shapes.
  - `alerts.ts`: the chime and the sound setting, in the browser.
- `src/lib/server/`: reading the data:
  - `vatsim.ts`, `routes-api.ts`, `cache.ts`: the VATSIM feed and the CMS, with caching.
  - `watch.ts`: builds the watch list.
  - `identity.ts`, `member.ts`: the session.
  - `sample-routes.ts`: invented routes for when `ROUTES_SOURCE` isn't `cms`.
  - `demo.ts`: the dev-only demo flights.
  - `airports.json`: airport positions, generated (see below).
- `scripts/airports.mjs`: builds `airports.json`.
- `test/`: Vitest tests.

## Local development

```bash
npm install
npm run dev     # http://localhost:5173
```

No secrets are needed. Without the `IDENTITY` binding the app runs signed out, so `/route` watches all of Indy Center.

Under `npm run dev` only, `/route?demo` shows invented flights in every state the watch list handles (`&open` opens every row), against the sample routes.

### Airport positions

`src/lib/server/airports.json` holds airport positions for the direction-of-flight check, built from [OurAirports](https://ourairports.com/data/)' public-domain list. To refresh it:

```bash
curl -sL https://davidmegginson.github.io/ourairports-data/airports.csv -o airports.csv
node scripts/airports.mjs airports.csv && rm airports.csv
```

## Tests

```bash
npm run format:check
npm run check
npm run build
npm test
```

`.github/workflows/ci.yml` runs the same four on every pull request to `main` and every push to `main`.

## Deployment

Pushing to `main` runs `.github/workflows/build-and-deploy.yml`, which needs a `CLOUDFLARE_WORKERS_API_KEY` repository secret with `Workers Scripts:Edit` permission. The deploy doesn't wait for CI. Manual deploy:

```bash
npm run build && npx wrangler deploy
```

## Disclaimer

We are not affiliated with the FAA or any aviation governing body. This software is for flight simulation use on the [VATSIM](https://www.vatsim.net) network.
