# Perigee

Esoteric 5D landing page for the indie game Perigee (`og:type` `x:game`).

## Scripts

- `npm ci`
- `npm run typecheck`
- `npm test`
- `npm run build` — writes the static site to `dist/`

## Deploy

Pushes to `main` run `.github/workflows/ci-deploy.yml` and deploy `dist/` to the Cloudflare Pages project `perigee`.

GitHub Actions secrets required for the deploy step:

- `CLOUDFLARE_API_TOKEN` — Cloudflare Pages Edit
- `CLOUDFLARE_ACCOUNT_ID`

Repository variable for the weekly OG check:

- `PERIGEE_LIVE_URL` — for example `https://perigee.pages.dev`

## Gas sponsorship (dry-run)

`src/lib/gasless/` is a zero-dependency fee-payer / paymaster module funded by the
25,000,000 $PRG Operations Reserve. Sponsored fees are charged in integer micro-PRG.
Sink settlements replenish Operations with the same 20% share as `src/lib/economy/engine.ts`;
Raydium LP fees replenish Operations with the same 25% share.

Cloudflare Pages Functions:

- `POST /api/sponsor/quote` — policy decision only; does not charge the reserve
- `POST /api/sponsor` — dry-run simulation by default
- `GET /api/sponsor/reserve` — Operations Reserve snapshot, including the public
  treasury receiving address

Safety defaults:

- `DRY_RUN=true` unless explicitly set to `false`. Dry-run never signs or broadcasts.
- No live broadcaster ships with this repo. Even with `DRY_RUN=false` and
  `ALLOW_LIVE_BROADCAST=true`, requests stay `blocked` / simulated.
- Allowlists start empty, which denies every program, target, selector, and 7702 delegate
  until they are configured.
- SOL/PRG and ETH/PRG conversion rates in `.env.example` are configurable placeholders
  pending live price feeds.
- Solana sponsorship also requires `SOLANA_FEE_PAYER_PUBKEY`; empty wallets, senders,
  and user IDs are rejected.
- `TREASURY_SOLANA_ADDRESS` defaults to the public Operations Reserve receiving
  address `Aip4cMU5ZvSXf6t89bfp6WVH1aoPsM3ffYfoGuc4Bghg`. It is not a fee-payer.
  Config load rejects a fee-payer public key that equals this treasury address.
  The fee-payer remains a separate burner keypair supplied only through
  `SOLANA_FEE_PAYER_SECRET`.
- When `PERIGEE_SESSION_SECRET` is set, quote, sponsor, and reserve require a signed
  session, and quote/sponsor bind `userId` from that session.

Configuration lives in `.env.example`. Pages Functions read the same names from the
Cloudflare Pages project environment. Secret values belong in Cloudflare secret
bindings (`SOLANA_FEE_PAYER_SECRET`, `EVM_PAYMASTER_SIGNER_SECRET`), never in source.
