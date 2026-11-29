# digi.directory service: API contract

Version 0.1 (release candidate). Base path `/api/v1`. JSON in, JSON out. Companions build against this file.

Errors always look like `{"error":{"code":"...","message":"..."}}`. Every body is checked strictly: an unknown field is refused with `unknown_field`. That is deliberate. It means chat text, prompts or file names cannot be sent here even by mistake.

There are two kinds of caller and they never mix:

| Caller | Proves who it is with | Can reach |
| :- | :- | :- |
| The owner, in a browser on digi.directory | A session cookie set after wallet sign-in | `/auth/*`, `/me*`, `/pair/*`, `/passes*` |
| A platform (companion, plugin) | A pass in `Authorization: Bearer` | `/platform/*` only |

A platform never sees a wallet, a signature or a key. It never calls the owner routes, and a pass is refused there.

## For platforms

A companion with nobody signed in calls none of this. The first request it ever makes is `pair/start`, and only after its owner chose to sign in.

### 1. Pair

`POST /platform/pair/start`
```json
{ "platform": "opencode-desktop", "install_name": "work laptop" }
```
`platform` is one of `claude-desktop`, `claude-code`, `opencode-desktop`, `opencode-terminal`. `install_name` is up to 40 printable ASCII characters and is shown to the owner.
```json
{ "device_code": "dgd_...", "user_code": "BCDF-GHJK", "verification_uri": "https://digi.directory/account/#pair", "expires_in": 600, "interval": 5 }
```
Show `user_code` and `verification_uri` to the owner. Keep `device_code` secret and in memory.

`POST /platform/pair/poll` with `{ "device_code": "dgd_..." }`, every `interval` seconds.

| Reply | Meaning |
| :- | :- |
| 200 `{"status":"pending"}` | Keep polling. |
| 200 `{"status":"approved","pass":{...}}` | Paired. This answer is given once. |
| 403 `denied` | The owner refused. Stop. |
| 410 `expired` or `already_claimed` | Start again. |
| 429 `slow_down` | Polling faster than `interval`. |

### 2. The pass

```json
{ "access_token": "dga_...", "refresh_token": "dgr_...", "expires_in": 3600, "refresh_expires_in": 2592000 }
```
- Send `Authorization: Bearer <access_token>` on every platform call.
- The access token lasts 1 hour. On `401 pass_expired`, renew.
- `POST /platform/pass/refresh` with `{ "refresh_token": "dgr_..." }` returns a new `pass`. **Both tokens change every time.** Store the new pair before using it. Sending an old refresh token again revokes the whole pass.
- A pass not renewed for 30 days is gone.
- On `401 pass_revoked`, `bad_pass` or `bad_refresh`: forget the pass, fall back to the free digi, offer to pair again.
- `POST /platform/pass/revoke` (with the pass) signs the platform out.

### 3. What a pass can do (and all it can do)

`GET /platform/digis`
```json
{
  "platform": "opencode-desktop",
  "digis": [ { "token_id": "12", "seed": "3735928559", "generator_version": 1, "stage": "AI", "total": 150000 } ],
  "stale": false,
  "settings": { "version": 1, "agi_threshold": 30000000, "asi_threshold": 200000000, "daily_cap": 2000000, "stages": ["AI","AGI","ASI"] }
}
```
- `token_id` and `seed` are decimal strings. Draw the digi with `makeDigi(seed)` from generator `generator_version`.
- `stage` and `total` are for this platform only. The same digi can be at another stage elsewhere.
- `stale: true` means Ethereum could not be reached and this is the last known list.
- Cache this reply. If digi.directory cannot be reached, show the cached digi and sync later.
- A digi that was sold is simply missing from the next reply. Drop it.

`GET /platform/settings` returns `{ "settings": {...} }` alone.

`POST /platform/activity`
```json
{ "report_id": "a-unique-id-per-report", "token_id": "12", "tokens": 4200 }
```
- `tokens` is a whole number from 0 to 1,000,000,000: tokens used while this digi was the active one.
- `report_id` is 1 to 64 characters of `A-Z a-z 0-9 _ -`. A repeated id is counted once, so retries are safe.
- Only a spawned digi the account holds right now can be reported. A free digi has no token id and is never reported.
- Reply: `{ "token_id", "stage", "total", "today": { "counted", "cap" }, "duplicate", "settings" }`. The server applies the daily cap (UTC day) and decides the stage. Treat `stage` as the truth.
- `403 not_your_digi`: the digi left the account. Refresh the list.
- Limit: 60 reports a minute per pass. Batch: one report every minute or so is plenty.

Platform routes allow any web origin (CORS `*`), because they are authorised by the pass alone and never by a cookie.

## For the digi.directory pages

All state-changing owner calls must carry `Origin: https://digi.directory`.

| Route | Does |
| :- | :- |
| `POST /auth/nonce` `{ "address" }` | Returns a one-time `nonce` (5 minutes) and the exact `message` to sign. |
| `POST /auth/verify` `{ "message", "signature" }` | Checks the signed message, sets the session cookie. |
| `POST /auth/logout` | Ends the session. |
| `GET /me` | `{ account_id, addresses }` |
| `GET /me/digis` | Digis the wallet holds now, with growth for every platform. |
| `GET /pair/lookup?code=` | Which platform and install a pending code belongs to. |
| `POST /pair/approve`, `POST /pair/deny` `{ "user_code" }` | Decide a pending code. |
| `GET /passes` | Approved platforms. |
| `POST /passes/revoke` `{ "pass_id" }` | Cut one off. It stops working on its next request. |

### The sign-in message

Sign-In with Ethereum format (EIP-4361), signed with `personal_sign`. One fixed shape, nothing optional:
```
digi.directory wants you to sign in with your Ethereum account:
0x...

Sign in to digi.directory. This is only a signature. It is not a transaction and costs nothing.

URI: https://digi.directory/account/
Version: 1
Chain ID: 11155111
Nonce: <one-time code from the server>
Issued At: <now>
Expiration Time: <now + 5 minutes>
```
The server refuses any other domain, URI, chain, statement, a lifetime over 10 minutes, a used or unknown nonce, and extra lines. Smart contract wallets are accepted through ERC-1271, which is a read, not a transaction.

## Spawning

| Route | Does |
| :- | :- |
| `GET /spawn/info` (public) | The spawn right now: `open`, `price_wei`, `remaining`, `max_per_tx`, `contract`, `chain_id`, the call selectors the spawn page needs, and `card` (`enabled`, `available`, `test_mode`, `unit_amount`, `currency`, `max_quantity`, `hold_seconds`). |
| `POST /checkout` `{ "quantity" }` (owner) | Starts a Stripe Checkout for the signed-in wallet. Returns `{ "url" }`. Refuses up front when the spawn is closed, sold out, or card spawn is paused. |
| `POST /me/delete` `{ "confirm": "delete my account" }` (owner) | Deletes the account, its sessions, passes and growth. |

**Wallet spawn** is a transaction the buyer sends from `/spawn/`: `spawn(quantity)` on the contract with `price * quantity`. This service does not send it and cannot. The digi arrives about two blocks later, when the keeper calls `deliver`.

**Card spawn**: the buyer pays on Stripe's page. Stripe tells the signer worker with a signed webhook. The signer worker orders a held digi for the wallet that was signed in. If the order cannot be placed, the payment is refunded.

Companions never call any of this.

## Public

`GET /growth/settings` returns the current settings and the dated change log.

## Not in this version

A built-in wallet for card buyers who have none (they need a wallet to sign in today), real card payments (test mode only, off until legal review), battles, linking several wallets to one account.
