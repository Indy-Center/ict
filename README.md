# ict

Indy Center's controller tools: a SvelteKit app deployed to `next.tools.flyindycenter.com`. Today it is a landing page linking to the vNAS tools, Charts and the Library; route lookup is planned.

[![Build and Deploy](https://github.com/Indy-Center/ict/actions/workflows/build-and-deploy.yml/badge.svg)](https://github.com/Indy-Center/ict/actions/workflows/build-and-deploy.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

## Bindings

- `IDENTITY`: service binding to the `identity` Worker, used to read the signed-in member's session.

## Local development

```bash
npm install
npm run dev     # http://localhost:5173
```

No secrets are needed. Without the `IDENTITY` binding the app runs signed out.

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
