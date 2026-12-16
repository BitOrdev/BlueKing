# BlueKing

A private, wallet-connected Ludo game on Base, with a Next.js App Router frontend,
online matchmaking, Free Play, and server-validated escrow for paid matches.

## Run the project

Install Node.js 22.13 or later (Node 24 recommended), then:

```sh
npm ci
cp .env.example .env    # skip if the supplied .env already exists
npm run dev -- --hostname 127.0.0.1
```

Open http://127.0.0.1:3000. Native production uses `npm run build` and
`npm run start -- --hostname 127.0.0.1`. No preparation step or generated client
assets are required. The plain scripts also accept all native Next.js options.
For the existing Cloudflare-backed Site only, use `npm run build:site` to package
the Worker with its existing D1 binding. Do not deploy the Node-only .next output
to this Worker host. See [NATIVE-NEXT-MIGRATION.md](NATIVE-NEXT-MIGRATION.md).

## Structure

```text
src/
  app/                  Next.js routes and root layout
    api/[...path]/       API request entry
    (game)/              Persistent play/leaderboard layout and routes
  components/            Independent React UI sections
    layout/              Header, network menu, wallet button, footer
    game/                Matchmaking, board, funding and match status
    leaderboard/         Ranking UI
    feedback/            Toasts, modal, result and settlement dialogs
  domain/
    game/                Pure Ludo rules and mode definitions
    payments/            Contract ABI, typed signatures, networks and points
  features/
    game/                Session state, match and board controllers, animation
    leaderboard/         Leaderboard navigation and data controller
    payments/            Wallet payments, settlement and fund status UI
    wallet/              Provider discovery, wallet modal and network switching
  server/
    rooms/               Room persistence
    leaderboard/         Ranked-match accounting query
    payments/            Escrow verification, RPC and paid match lifecycle
    runtime/             Hosted D1 / local SQLite adapter
    api.js               Request dispatch
  styles/                Ordered feature stylesheet layers
  config/                Shared public configuration schema and accessor
contracts/               Existing Base Sepolia and Base Mainnet escrow contracts
artifacts/               Contract ABI/bytecode & runtime reference profiles
drizzle/                 Database migrations
scripts/                 Config/contract/test tools and hosted Worker adapter
public/                  Static logo assets
```

See [ARCHITECTURE.md](ARCHITECTURE.md) for the module replacement guide and
[MIGRATION.md](MIGRATION.md) for environment, hosting, and operational notes.

## Configuration and security

Configure the existing deployed escrows in the project-root `.env` (or
`.env.local` for local overrides). Browser-safe addresses, chain IDs, wallet RPC
URLs, explorer URLs and scoring parameters use `NEXT_PUBLIC_BLUEKING_*`.
Next.js statically inlines these direct references when building, so restart
development or rebuild production after public settings change. Do not place
an oracle private key or private RPC credentials in a
`NEXT_PUBLIC_` variable. See [ENVIRONMENT.md](ENVIRONMENT.md). The website has no contract
deployment/setup screen or endpoint. Testnet remains a game mode; Free Play never
requests token transfers. Mainnet admission remains fail-closed unless the server
verifies deployed bytecode, oracle, fee, token and chain. Mainnet is disabled by
default. Paid players prove wallet ownership and use their own room sessions;
no site-owner login is required.

Oracle signing keys must only be installed in the trusted server environment.
The ZIP intentionally contains empty secret placeholders. No live escrow
transactions are needed to run the automated tests.

## Tests

```sh
npm run lint
npm test
npm run integration:test
npm run contract:test
npm run payment:test
npm run mainnet:test
```

Payment tests use disposable local EVMs and mock tokens, not real transfers.
