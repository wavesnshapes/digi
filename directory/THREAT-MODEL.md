# digi.directory service: threat model and privacy note

Release candidate, 2026-11-29. This is my own review, not an audit. **Get an independent security review of sign-in and passes before real owners use it.**

## What it protects

1. The owner's wallet. The service must never be a way to get a transaction or a dangerous signature out of an owner.
2. The account: who may see an owner's digis and report growth for them.
3. The promise that a companion sends only token counts, and only when signed in.

What it does **not** protect, by design: the NFT itself (the service cannot move, change or freeze a token, it only reads the chain) and growth as a scarce thing (growth is cosmetic, so faking it gains nothing that matters).

## What is stored, and what never is

| Stored | Why |
| :- | :- |
| Wallet address | It is the account. Public on chain anyway. |
| Token ids, seeds, current owner address | A cache of public chain data. |
| Token counts per account, platform, digi and day | Growth. |
| Platform name and the install name the owner saw | The approved platforms page. |
| SHA-256 hashes of session, pass and pairing secrets | So a database leak does not hand out working logins. |
| One-time sign-in codes, rate limit counters | Short-lived, deleted on a schedule. |

**Never stored, never received:** private keys, seed phrases, chat text, prompts, file names, model output, email, name, card data. There is no column for any of them, and request bodies with unknown fields are refused, so a buggy or modified companion cannot push them in. IP addresses are used as rate limit keys for up to an hour and are not kept in any account record. The host (Cloudflare) keeps its own request logs under its own terms.

## The rules, and where each one is enforced

| Rule | Enforced by | Tested in |
| :- | :- | :- |
| Only digi.directory talks to wallets | Platform routes take a pass only. Pairing input has no wallet field and refuses unknown fields. Platform replies never contain an address. | `pairing.test.js` |
| Sign-in is a signed message, never a transaction | One fixed text message, `personal_sign` only. No code path that sends or builds a transaction exists, and a test fails if one is added. | `auth.test.js`, `e2e.mjs` |
| The NFT is fixed, growth never on chain | The chain reader makes three read calls and nothing else. | `growth.test.js` |
| Growth is cosmetic, per platform, per account | Growth key is account + platform + token. A buyer starts at zero. | `ownership.test.js`, `growth.test.js` |
| Stages only go up | Stored stage is `MAX(old, new)`. | `growth.test.js` |
| Nobody signed in, no requests | The server cannot enforce this, the companions must. The API is shaped so the first call is `pair/start`. Companion RC must test it. | not testable here |
| Chat text never leaves the machine | Strict bodies: three named fields on the activity report, anything else is a 400 and is not stored. | `growth.test.js` |
| The service holds no user keys | It holds no key of any kind today. See "spawn keeper" below. | `auth.test.js` |

## Threats and what answers them

| Threat | Answer |
| :- | :- |
| Replay of a sign-in signature | One-time server code, spent atomically, 5 minute life. Message names the domain, URI and chain. |
| A phishing site asks for the same signature | The message carries `digi.directory` and its URI. Any other domain is refused. Wallets that understand EIP-4361 also warn on a domain mismatch. A user who signs on a fake site that proxies the real nonce can still be phished into a session **for the attacker**. That session can approve platforms and nothing else. It cannot touch the wallet. |
| Someone burns a victim's sign-in code | The code is spent only after the signature checks out. |
| Signature malleability | High-s signatures refused. |
| Cross-site request forgery | Cookie is `SameSite=Lax`, `HttpOnly`, `Secure`, `__Host-`. Every state change checks `Origin`. No CORS on owner routes. |
| Script injection on the pages | Strict content security policy: no inline script, no third-party origin. Pages build DOM with `textContent`, never HTML strings. Install names are limited to printable ASCII. |
| Pairing code phishing ("type this code for a free digi") | The approve step names the platform and install and says what a pass can do. Worst case the attacker's companion can list the victim's digis and report growth. No wallet access. The owner can remove it. |
| Guessing pairing codes | 20^8 codes, 10 minute life, 10 tries a minute per account. A lucky guess binds the guesser's own account to a stranger's companion, which gains nothing. |
| Stolen pass | Access token lasts 1 hour. Refresh tokens rotate, and reuse of an old one revokes the pass. Owner can revoke. A pass can only list digis, read settings and report counts. |
| Database leak | Secrets are hashed. What leaks: addresses, token ids, counts, install names. |
| Fake activity reports | Open-source clients can lie. The server applies the daily cap, growth is cosmetic and never affects battles. |
| Seller keeps using a sold digi | Ownership is confirmed with the contract at most every 60 seconds per account, on sign-in, on every platform sync and report, and on a 5 minute schedule. |
| Chain reorg | Recent blocks are rescanned every sync, and the contract's own answer overwrites the log cache. |
| RPC provider lies or is down | Down: cached list served, marked stale, service stays up. Lying: a malicious RPC could show wrong ownership. Mitigation later: two providers that must agree. Not built. |
| Flooding | Per-IP and per-pass limits in the database. Cloudflare's own protection sits in front. Not load tested. |
| Admin secret leak | The only admin power is adding a growth settings row. Stages never go down, so the damage is cosmetic. The route is off when no secret is set. |

## Known gaps

- Not audited. Not load tested. Not run against a real wallet, a real chain or the real contract yet.
- One wallet per account. No account recovery, because the wallet is the account.
- ERC-6492 (smart wallets not deployed yet) is not supported. Some embedded wallets need it. Check when the card provider is chosen.
- No second RPC provider.
- Rate limits trust the `CF-Connecting-IP` header, which is only safe behind Cloudflare.
- No account deletion route yet. Needed before real users, and part of the legal review.

## Coming changes that add risk (designed for, not built)

- **Spawn keeper.** The two-step spawn needs someone to send the second transaction, and digi.directory is expected to. That means a funded key on a server. It is the service's own key, not a user's, so rule 9 holds, but today the service has no key at all and can sign nothing. Recommendation: a separate small worker with its own low-balance key, no access to the accounts database, and the buyer can always make the call themselves if it is down. Keep it out of this service so "the account service cannot send a transaction" stays true and testable.
- **Card spawn (Stripe).** Needs a webhook, a way to deliver the digi, and the hold. Card buyers still sign in with a signed message from their own wallet, so accounts do not change. Whoever delivers card spawns holds a key that can mint, which is a bigger risk than the keeper. **Legal review comes before any of it.**
