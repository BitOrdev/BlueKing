# BlueKing — Next.js project
The project uses the Next.js App Router (React 19), JavaScript, viem, Solidity 0.8.30 and OpenZeppelin Contracts 5.4.0. The original board, animations, wallet workflow and signed escrow admission/settlement logic are preserved. The App Router resides in `src/app`. Modular React components live in `src/components`, controllers in `src/features`, reusable rules in `src/domain`, and backend services in `src/server`. The API uses Next route handlers backed by the same server-authoritative engine and payment validation logic.

## Run locally
1. Install Node.js 22.13+ (Node 24 recommended) and npm.
2. Run `npm ci`.
3. Copy `.env.example` to `.env` if needed (a sanitized `.env` is included in the ZIP).
4. Run `npm run dev -- --hostname 127.0.0.1`; open http://127.0.0.1:3000.
5. For native production: `npm run build`, then `npm run start -- --hostname 127.0.0.1`.
   The explicit hostname option binds the native server to loopback; persistent SQLite data is stored at `BLUEKING_DB_PATH`. Do not expose it to the internet without authenticated HTTPS and an appropriately protected deployment. Site-owner authentication is no longer required; deploy behind HTTPS.

## Original hosted Site
The separate `npm run build:site` command uses Vinext/Cloudflare to compile the same App Router pages and route handlers into the existing Sites Worker format. The original D1 binding is retained; Site sharing is managed independently by the hosting platform. Deploy the resulting `dist/server/index.js` and manifest, not `.next`. The ordinary native Next scripts never invoke this adapter. Hosted runtime variables and signing keys remain in the platform's protected environment; do not copy them into Git or browser bundles.

## Configuration
`.env` is the configuration input for the native project. Public chain IDs, escrow/token addresses, explorers, wallet RPCs and scoring policy are allowlisted and validated by `src/config/public-schema.js`; `src/config/public.js` uses explicit `process.env.NEXT_PUBLIC_BLUEKING_*` references. Native Next loads the .env files. See [ENVIRONMENT.md](ENVIRONMENT.md). Private RPC URLs, oracle signing keys are server-only; no secrets are embedded in the native client chunks. Runtime values on the original Site are supplied by hosted environment settings. The default portable Mainnet flag is false; server-side signing configuration and successful on-chain validation are required before any Mainnet admission. Do not use the same oracle key in an untrusted environment. Blockchain verification must never be bypassed. The deployed contract's fixed immutable/constant values cannot be changed by editing `.env`; the native Next configuration validates the established chain, fee recipient, fee, and scoring rules to avoid inconsistency.

## Access migration
The retired owner-only authorization record is removed by migration 0002. Existing room, match, and leaderboard data are preserved. Apply the SQL migration before deploying to an existing hosted database; native Next applies it automatically on its first API request. Site sharing settings, if any, remain independent of application access.

## Contracts
- `contracts/BlueKingEscrow.sol`: Base Sepolia, chain ID 84532.
- `contracts/BlueKingEscrowMainnet.sol`: supplied Base Mainnet variant, chain ID 8453.
- `contracts/TestUSDC.sol`: test-only mock token.
- `artifacts/`: compiled ABI, bytecode and Mainnet executable comparison references.
- `npm run contract:compile` compiles contracts and reference profiles. The previous browser setup, deployment API and CLI deployment command have been removed. The already deployed contracts do not require redeployment for this migration.
- Manual settlement: any participant who possesses the server-signed validated result can submit settlement with their wallet. No automatic relay. On-chain fee remains 5%, and refunds remain in the Solidity contract as a safety recovery mechanism.

## Tests
`npm run lint` uses ESLint directly because Next.js 16 removed `next lint`.
`npm test`, `npm run integration:test`, `npm run contract:test`, `npm run payment:test`, `npm run mainnet:test`.
Payment/Mainnet integration tests use local simulated EVMs; they are not actual transfers. Production admission remains blocked if a trusted server RPC cannot verify chain, deployed executable, token, oracle and fee. The existing mainnet RPC connectivity limitation cannot be solved by trusting a client wallet alone.
