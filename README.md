# Perigee

Esoteric 5D landing page for the indie game Perigee (`og:type` `x:game`).

## Scripts

- `npm ci`
- `npm run typecheck`
- `npm test`
- `npm run build` — writes the static site to `dist/`
- `npm run demo:devnet` — Solana devnet gasless fee-payer demo (throwaway keys in `.devnet/`)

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
- Live Solana broadcast is **devnet-only**. Even with `DRY_RUN=false` and
  `ALLOW_LIVE_BROADCAST=true`, mainnet stays `blocked`. The demo broadcaster also
  checks the RPC genesis hash against Solana devnet before signing.
- Pages Functions still ship no broadcaster, so the deployed site cannot spend.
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

## Devnet demo

`npm run demo:devnet` generates throwaway fee-payer and player keypairs under
`.devnet/` (gitignored), funds only the fee-payer from the Solana devnet faucet,
and submits a sponsored Memo transaction (`Perigee gasless devnet test`) while the
player wallet stays at 0 SOL. It also shows a denied non-allowlisted program and
the Operations Reserve ledger charge.

Requirements: Node 22+, outbound access to a Solana **devnet** RPC. The script
refuses any RPC whose genesis hash is not devnet. It never sends funds to the
mainnet treasury address.

If the public faucet rate-limits, rerun later or set `SOLANA_RPC_URL` to another
devnet endpoint. Do not point the demo at mainnet.

As of this change, `requestAirdrop` on `https://api.devnet.solana.com` returns
HTTP 410 (`The RPC faucet is closed on this cluster`). The demo then tries the
agent faucet at `https://0tx.io/drip/v1/sol`. That request body uses the field
`devnet_address` (the fee-payer public key), not `address`. If that faucet is
also limited, fund the throwaway fee-payer on devnet and rerun
`npm run demo:devnet`.
