# Native Next.js command migration

## What the old preparation script did

| Operation in scripts/prepare.mjs | Existing consumers / reason | Replacement |
|---|---|---|
| Read public config from scripts/config.mjs, itself reading .env.example, .env and process.env | Four shared/frontend consumers and the escrow service (domain/payments/networks.js, domain/payments/points.js, features/payments/controller.js, features/wallet/network.js, server/payments/escrow.js) imported src/generated/config.js | The same allowlist and validation live in src/config/public-schema.js; src/config/public.js uses direct NEXT_PUBLIC_ references, validated by the public schema and shared by browser, API and direct Node tests. No custom next.config env mapping. No generated file. |
| ESBuild bundled src/features/game/controller.js into public/app.js (minified IIFE, target ES2022) | Game.jsx loaded this via next/script on both game routes | GameClient.jsx is a client component that dynamically imports the existing controller after hydration. Next bundles its ESM dependency graph. The shared (game) layout keeps the shell mounted; module caching prevents duplicate initialization. No app.js or custom bundling. |
| Delete historical public/testnet-setup.js, generated/views.mjs, generated/server-core.mjs | Cleanup of removed setup/template/concatenated server files | Delete stale local artifacts once. The removed files are no longer produced or referenced. Legacy ignore paths prevent accidental check-in. |
| Build/development/test startup via prepare:app | package.json build, dev, build:next, test, integration:test, payment:test, mainnet:test; scripts/build.mjs also directly imported it | Native Next commands, Node env-file flags for direct Node test suites, and a separate hosted build command. Retired scripts/prepare.mjs, scripts/dev.mjs, scripts/build.mjs and scripts/preview.mjs. |

The native commands are:

```sh
npm ci
npm run dev -- --hostname 127.0.0.1
npm run build
npm run start -- --hostname 127.0.0.1
npm run lint
```

Next.js 16 removed `next lint`; the lint script runs the ESLint CLI with
the matching Next.js ESLint config. No framework downgrade. Static asset
and anonymous default-export warnings are pre-existing conventions;
the controller's header anchor navigation intentionally retains browser history
and modified-click behavior.

## Hosted deployment compatibility (separate from native Next)

The original platform URL is backed by a Cloudflare Worker and
a D1 database binding. Its deployment manifest requires a Worker ES module
at `dist/server/index.js`; native `next build` instead produces a Node.js
application in `.next`. These outputs are not interchangeable.

For the original platform only, run `npm run build:site`, then package
the resulting dist output and publish with the existing Site manifest.
The existing vite.config.sites.js, worker/index.js, scripts/vite plugin, and
their Vinext/Vite/Cloudflare peer dependencies are retained solely for this
adapter. The generic native build command must not be used to publish
to this Worker host. The native server uses its own SQLite runtime; the
hosted version keeps the existing D1 match data; platform sharing is separate from app-level access.

ESBuild remains as a dev-only dependency for the React SSR structure
test (scripts/render-game-shell.mjs); it is no longer used by startup or
production bundling. Solidity compilers, ABI artifacts, contract tests,
and simulated payment tests remain unchanged.

## Configuration and behavior

Keep the existing `.env` values using the renamed public keys documented in ENVIRONMENT.md. Public environment parameters are read
at build time and validated before exposure, just as before; rebuilding
is necessary to update these parameters in client output. Signing keys,
and authenticated server RPCs are never inlined.
Native Next.js handles server-only .env variables at runtime. For direct
Node tests, environment-file flags provide the example defaults with any
local .env overrides. No code generation or database seed is required.
SQLite migrations still initialize lazily on the first native API request.

Native Next binds to its normal default interface unless --hostname is
specified, so use the explicit loopback option above for private local
testing. Production hosting access policy remains unchanged.

The legacy managed preview runner sends Vite-only flags (--host and
--strictPort), which native next dev does not accept. The native dev and
start commands are tested directly with their supported flags, not by
restoring a startup wrapper to accommodate preview tooling.
