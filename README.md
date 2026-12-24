# ict

Indy Center's controller tools: a SvelteKit app deployed to `next.tools.flyindycenter.com`. It has a landing page linking to the vNAS tools, Charts and the Library, and a routing watch list at `/route`.

## HTTP surface

- `GET /`: the landing page.
- `GET /route`: departures, prefiled or on the ground, that need a reroute or an altitude for their direction of flight: from the airports the signed-in member is controlling (identity's live session), or all of Indy Center when they aren't. Reads flight plans from the VATSIM data feed (cached 15 seconds) and routes from the CMS route API (cached five minutes, last good copy kept). It refreshes every 15 seconds, and a new flight flashes the tab's title and plays a quiet chime that the page's Sound switch turns off.

## Airport positions

`src/lib/server/airports.json` holds airport positions for the direction-of-flight check, built from [OurAirports](https://ourairports.com/data/)' public-domain list. To refresh it:

```bash
curl -sL https://davidmegginson.github.io/ourairports-data/airports.csv -o airports.csv
node scripts/airports.mjs airports.csv && rm airports.csv
```

[![Build and Deploy](https://github.com/Indy-Center/ict/actions/workflows/build-and-deploy.yml/badge.svg)](https://github.com/Indy-Center/ict/actions/workflows/build-and-deploy.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

## Bindings

- `IDENTITY`: service binding to the `identity` Worker, used to read the signed-in member's session.
- `ROUTES_SOURCE` (var): `cms`, set in `wrangler.jsonc`, reads routes from `cms.flyindycenter.com/api/public/v1`. Unset, `/route` serves invented sample routes and says so, for working without the CMS.

## Local development

```bash
npm install
npm run dev     # http://localhost:5173
```

No secrets are needed. Without the `IDENTITY` binding the app runs signed out.

Under `npm run dev` only, `/route?demo` shows invented flights in every state the watch list handles (`&open` opens every row), against the sample routes.

## Tests

```bash
npm run check
npm test
```

## Deployment

Pushing to `main` runs `.github/workflows/build-and-deploy.yml`, which needs a `CLOUDFLARE_WORKERS_API_KEY` repository secret with `Workers Scripts:Edit` permission. Manual deploy:

```bash
npm run build && npx wrangler deploy
```

## Disclaimer

We are not affiliated with the FAA or any aviation governing body. This software is for flight simulation use on the [VATSIM](https://www.vatsim.net) network.
