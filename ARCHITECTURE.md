# Replacing or extending small modules

The root App Router is `src/app`. All routes are intentionally thin: the shared game route-group layout renders a
composition of independent React sections, and API requests call `src/server/api.js`.
There is no setup/deployment webpage or deployment API.

| Change | Edit here |
|---|---|
| Header or branding | `src/components/layout/Header.jsx`, `Footer.jsx` |
| Network selector | `src/components/layout/NetworkMenu.jsx`, `src/features/wallet/network.js` |
| Wallet dialog/discovery | `src/features/wallet/controller.js` |
| Match entry controls | `src/components/game/Matchmaking.jsx` |
| Board visuals | `src/components/game/Board.jsx`, `src/features/game/board-controller.js` |
| Pawn trajectory/effects | `src/features/game/pawn-motion.js`, `src/styles/pawn-animation.css` |
| Ludo rules | `src/domain/game/engine.js` |
| Match lifecycle | `src/features/game/controller.js`, `src/server/rooms/repository.js` |
| Ranking view | `src/components/leaderboard/Leaderboard.jsx`, `src/features/leaderboard/controller.js` |
| Point allocation | `src/domain/payments/points.js`, `src/server/leaderboard/service.js` (keep both in sync) |
| Funding and settlement UI | `src/components/game/FundingGate.jsx`, `PaymentCard.jsx`, `src/components/feedback/SettlementDialog.jsx` |
| Payment client | `src/features/payments/controller.js` |
| Oracle and chain checks | `src/server/payments/escrow.js`, `mainnet-rpc.js`, `src/domain/payments/mainnet-verification.js` |
| Paid match lifecycle | `src/server/payments/matches.js` |
| API routing | `src/server/api.js` |
| Configuration | `.env`, `src/config/public-schema.js`, `src/config/public.js` (native `NEXT_PUBLIC_` access) |
| Theme and individual effects | `src/styles/` |

## Module boundaries

- Components are server-rendered JSX, composed by `GameShell.jsx`. For incremental
  updates, the browser controllers own the DOM for ongoing matches and share
  `sessionState` in `src/features/game/state.js`. Preserve existing element IDs,
  data attributes, and accessibility roles when replacing components, or update
  the corresponding controller and UI test together.
- Controllers use explicit ES-module imports. Board animation, wallet discovery,
  rankings and payment interactions have separate modules; the game controller
  wires them together. The shared layout keeps the shell mounted across the play and leaderboard routes;
  `GameClient.jsx` loads the native module graph after hydration once.
  Keep shared state transitions in the feature controllers rather than adding
  independent sources of truth.
- Pure domain functions do not use a browser, database, or oracle. They can be
  tested directly. The leaderboard SQL and shared points calculations must agree.
- Only server modules can access oracle secrets and authoritative database or
  trusted RPC state. Browser-side diagnostics are not valid funding/admission
  evidence. Preserve verification before signatures and fund-related actions.
- Next.js inlines direct `NEXT_PUBLIC_` references, validated by the shared public schema, and
  bundles the browser module graph directly. No pre-build preparation files are emitted.
  It does not join scripts with implicit cross-file globals, expose server-only
  environment variables, or maintain a duplicate static HTML template.
- The original Solidity contracts, compilation and security tests are retained;
  changing configuration cannot modify deployed contract constants.

Before deploying a replacement, run `npm test`, `npm run integration:test`,
`npm run payment:test`, `npm run mainnet:test`, `npm run build`, and (only for the original Sites Worker host) `npm run build:site`.
