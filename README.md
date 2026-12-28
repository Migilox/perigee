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
