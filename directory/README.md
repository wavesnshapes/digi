# digi.directory service

Accounts, wallet sign-in by signed message, platform passes and growth. Release candidate. **Not deployed anywhere.**

- [API.md](API.md): the contract companions build against.
- [THREAT-MODEL.md](THREAT-MODEL.md): threats, what is stored, known gaps.

It reads the digi contract and never writes to it. It holds no key.

## Layout

```
schema.sql        SQLite / D1 schema
src/app.js        every route, ownership sync, growth
src/siwe.js       the sign-in message
src/eth.js        hashing, addresses, signature recovery
src/chain.js      the only file that knows the contract's interface
src/db.js         D1 backend         src/db-sqlite.js  local and test backend
src/worker.js     Cloudflare entry   src/server.mjs    local Node entry
web/account/      the signed-in pages
```

## Run and test

Needs Node 22.13 or newer.

```
npm install
npm test             # 45 tests: real app, real SQLite, stand-in chain over JSON-RPC
npm run e2e          # real pages in Chromium with a stand-in wallet (needs Playwright)
npm run test:worker  # the Worker in Cloudflare's own runtime, local D1, nothing deployed
```

Local server against a local chain:
```
RPC_URL=http://127.0.0.1:8545 DIGI_CONTRACT=0x... CHAIN_ID=31337 npm run dev
```

## Staging (when Onur says go)

1. `wrangler d1 create digi-directory-staging`, put the id in `wrangler.toml`.
2. `wrangler d1 execute digi-directory-staging --remote --file schema.sql`
3. Fill `SITE_DOMAIN`, `SITE_ORIGIN`, `DIGI_CONTRACT`, `DEPLOY_BLOCK` in `wrangler.toml`.
4. `wrangler secret put RPC_URL` and `wrangler secret put ADMIN_TOKEN`.
5. `wrangler deploy`

Cost, from Cloudflare's pricing and limits pages on 2026-11-29: the free plan gives 100,000 requests a day and D1 gives 5 million row reads and 100,000 row writes a day, with static pages free. But the free plan allows only 10 ms of CPU per request, and checking a wallet signature in JavaScript may not fit in that. I have not measured it on Cloudflare. Plan for the paid plan at 5 USD a month, which includes 10 million requests.

## Growth numbers

Placeholders, Proposed, not decided: daily cap 2,000,000 tokens, AGI at 30,000,000, ASI at 200,000,000. At the cap every day that is 15 days to AGI and 100 days to ASI. Change them with `POST /api/v1/admin/growth-settings`. No deploy needed, and nobody loses a stage.
