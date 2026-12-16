# BlueKing environment variables

## Getting started

Keep the environment file at the Next.js project root, beside package.json:
```sh
cp .env.example .env   # only when there is not already a local .env
npm run dev
```

Next.js natively loads .env files (including .env.local overrides). Public values
are compiled into the browser bundles from direct, statically named
`process.env.NEXT_PUBLIC_BLUEKING_...` references in src/config/public.js.
A missing or invalid value reports its exact variable or contract invariant.
Restart the dev server or rebuild the production output when changing public
variables.

## Public names

The following existing values were renamed by adding `NEXT_PUBLIC_`:

- BLUEKING_TESTNET_CHAIN_ID, BLUEKING_MAINNET_CHAIN_ID
- BLUEKING_TESTNET_ESCROW, BLUEKING_MAINNET_ESCROW
- BLUEKING_TESTNET_TOKEN, BLUEKING_MAINNET_TOKEN
- BLUEKING_FEE_RECIPIENT
- BLUEKING_TESTNET_WALLET_RPC, BLUEKING_MAINNET_WALLET_RPC
- BLUEKING_TESTNET_EXPLORER, BLUEKING_MAINNET_EXPLORER
- BLUEKING_FEE_BPS, BLUEKING_ENTRY_USDC
- BLUEKING_JOIN_WINDOW_SECONDS, BLUEKING_CONFIRMATIONS
- BLUEKING_POINTS_PER_FEE_USDC, BLUEKING_WINNER_SHARE_PERCENT

For example:

```dotenv
NEXT_PUBLIC_BLUEKING_MAINNET_CHAIN_ID=8453
NEXT_PUBLIC_BLUEKING_MAINNET_ESCROW=0xE39fA52Ef23864Eb891777F3341BfB819afe2fD4
NEXT_PUBLIC_BLUEKING_MAINNET_WALLET_RPC=https://mainnet.base.org
```

All 17 are listed with the prior values in .env.example and the included .env.
Do not put credentials in public RPC URLs; if an RPC provider requires a
secret, set a separate server-only endpoint below. Wallet RPCs should use
credential-free public endpoints. Public contract constants and scoring
invariants continue to be validated.

## Server-only values (names unchanged)

```dotenv
BLUEKING_TESTNET_RPC_URL=https://sepolia.base.org
BLUEKING_MAINNET_RPC_URL=https://mainnet.base.org
BLUEKING_MAINNET_RPC_FALLBACKS=https://base.drpc.org/,https://public.1rpc.io/base
BLUEKING_ORACLE_PRIVATE_KEY=
BLUEKING_MAINNET_ORACLE_PRIVATE_KEY=
BLUEKING_MAINNET_VERIFIED_CODE_HASH=
BLUEKING_MAINNET_ENABLED=false
BLUEKING_MAINNET_REUSE_TESTNET_ORACLE=true
BLUEKING_AUTO_RELAY=false
BLUEKING_DB_PATH=.data/blueking.sqlite
PORT=3000
```

These values are consumed only by the trusted server. Do not prefix them with
NEXT_PUBLIC_. The existing hosted Worker can additionally supply
BLUEKING_TESTNET_ESCROW as a server-side legacy runtime override (also used
by disposable EVM integration tests); otherwise the public Sepolia escrow
setting is used. Do not set a conflicting legacy address when using native
Next.js. Any paid match admission still needs on-chain escrow/oracle
verification; Mainnet also requires BLUEKING_MAINNET_ENABLED=true and executable
bytecode verification. Players authenticate with wallet ownership proofs and room sessions. No site-owner token is required.

## Production

Set public values in the environment where you run `npm run build` or the
separate original hosting build `npm run build:site`. Changing a hosted
runtime-only value does not retroactively edit a browser bundle. Set server
secrets through your deployment's protected environment rather than Git.
No custom build JSON, .env parser, generated public config, or prepare step
is used. The native project still supports the original Next commands.

### Mainnet approval verification
The browser refreshes the room's server-verified runtime hash before requesting
USDC approval, and repeats verification after approval before requesting the
actual entry deposit. If the wallet RPC cannot read bytecode, the browser uses
the credential-free NEXT_PUBLIC_BLUEKING_MAINNET_WALLET_RPC endpoint for a
read-only check of Base chain ID and the exact same runtime hash. Nonempty
mismatched bytecode, invalid hashes, and wrong chains block transactions; they
are never overridden. No verification is done using a private key on the client.
The optional server BLUEKING_MAINNET_VERIFIED_CODE_HASH must describe the actual
independently verified deployment, not a hash from an unverified contract.

If the approval screen reports a missing server hash, inspect this safe public
configuration response on the running Next server:
```sh
curl -s http://localhost:3000/api/mainnet/config -H 'X-Player-Key: 11111111-1111-4111-8111-111111111111'
```
A valid response must have verified=true and a 32-byte codeHash; for new
deposits it must also have enabled=true. The hash is computed after reading
and validating deployed runtime code, not copied from an environment setting.
If room JSON omits the proof, the client asks the same server for a new proof
and uses it only if all escrow, chain, token, oracle and fee fields agree;
hash conflicts or failed server verification remain blocked. The optional
manual input BLUEKING_MAINNET_VERIFIED_CODE_HASH is not required to compute
the verified code hash. Use a new build after changing NEXT_PUBLIC_ addresses.

### Solidity metadata formats
BlueKing compares the deployed runtime with locally compiled trusted profiles.
For deployments compiled with Solidity `settings.metadata.appendCBOR=false`,
the checker compares the **entire** deployed code byte-for-byte against an
explicit no-CBOR reference with the actual token, signer, and domain immutables.
It does not accept arbitrary bytecode by discarding an unrecognized trailer.
An enabled Mainnet config must still pass the chain, token, oracle, fee,
signature domain, trusted runtime, and optional pinned-hash checks.
To rebuild the trusted compiler profiles: `npm run contract:compile`.
Run the local EVM test of a metadata-free profile:
`npm run mainnet:test -- --no-cbor`.

### Verified Mainnet compiler profile (supplied deployment)
The provided Base Mainnet creation and deployed bytecode reproduced the
compiled executable sections (excluding compiler metadata) using solc 0.8.30, OpenZeppelin 5.5.0, optimizer 200 and Cancun/Prague EVM targets (identical executable bytes).
OZ 5.5.0 requires Cancun or later.
The default dependency stays at 5.4.0 for existing Testnet contract builds;
the separately pinned npm alias supplies 5.5.0 reference compilation.
The metadata parser includes the newer ReentrancyGuard storage data in the
executable comparison rather than requiring INVALID immediately before CBOR.
The fixture is only a regression test; reference code is compiled from source.
The supplied runtime's full Keccak-256 is
`0x0427cb8d7c4adeb13b7ee36901be82317de87f8e0efcb091abed146a83a8c96e`.
It is not independently observed on-chain by this workspace; the running
server must still fetch actual deployed code and validate it, including all
constructor immutables and the signer. If the server confirms that hash, it
can be used as the optional BLUEKING_MAINNET_VERIFIED_CODE_HASH pin.
