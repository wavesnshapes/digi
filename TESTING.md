# What was tested, and where

Updated with each release candidate. "Rig" means the real plugin code run against stand-ins for the host. It shows what the plugin does, not how the host draws it.

## Owned digis (plugin 0.5.0, OpenCode 0.4.0)

The service in these tests is the real digi.directory code from `directory/` with its real database and a stand-in Ethereum node. Requests go straight into it, with no socket. No deployed digi.directory exists yet, so nothing here has talked to a live one.

| Part | Automated | Real host |
| :- | :- | :- |
| Account layer (`src/account.js`) | `test/account.test.mjs`, 15 tests against the real service code: nothing sent when signed out, pairing, the only routes and fields it sends, growth to AGI and ASI with lowered thresholds, a report retried under the same id, offline cache, a transferred digi dropped, pass renewal, two windows sharing a pass, revoke, denied and expired codes, sign out | Not applicable |
| OpenCode terminal | `test/owned.test.mjs`, 4 tests, the built plugin in the rig against the real service code: sign in, the spawned digi floats, tokens of `session.step.ended` grow it to AGI, a free digi is never reported, offline, transfer, sign out | Not run in a real OpenCode terminal |
| Claude Code plugin | `claude plugin test`, 3 more tests (13 in all) against a stand-in service written from `directory/API.md`: sign in from the command and the pane, growth from `turn.step` usage, free digi never reported, sign out goes silent, revoked and unreachable | Not run in a real Claude Code session. The `turn.step` usage fields and `$.http.fetch` are used as the mod docs describe them and have not been seen against the real app |
| Claude desktop app page | `test/app.e2e.mjs` in Chromium against the real service code, through real cross-origin requests: sign in with a code, the spawned digi floats, its lines are counted, it grows to AGI, only platform routes and allowed fields are sent, sign out goes silent | Not run inside Claude. There the page cannot call digi.directory at all. The curl route for the installed app with full access has never been run |
| OpenCode Desktop | The same account code as the page, built with platform `opencode-desktop` and OpenCode's store. Mounted in Chromium: still no request with nobody signed in | Sign-in not run in the built file or in the real app. Whether OpenCode Desktop lets a plugin call another site is not known |

Known limits:

- Two windows of the same platform renewing the same pass at the same instant would make digi.directory revoke it, since it treats a reused refresh token as theft. The account layer rereads the saved pass before renewing and renews at a random time 5 to 15 minutes early, which makes this unlikely, not impossible. A short grace period for the previous refresh token on the service would close it.
- Growth in the Claude desktop app is an estimate: the lines it asks Claude for, at four letters a token.
- Claude Code counts input plus output tokens of each step. Cache reads are not counted.

## Free tier (plugin 0.4.0, OpenCode 0.3.0)

| Companion | Automated | Real host |
| :- | :- | :- |
| Claude Code plugin | `claude plugin validate` and `claude plugin test` (10 tests, Claude Code 2.1.332, Linux): terminal and desktop surfaces, free digi, AI stage, unlocks view, no network request over a whole session | Not run in a real Claude Code session for this version |
| OpenCode terminal | Rig (`test/companions.test.mjs`): hatch, draw, talk, fight, generator, sheet, unlocks, no network request | Not run in a real OpenCode terminal for this version |
| OpenCode Desktop | The built file mounted in Chromium with stand-ins for OpenCode's modules (`test/app.e2e.mjs`): hatch, AI stage voice, no network request | Not run in the real OpenCode Desktop app for this version |
| Claude desktop app | `src/app.html` opened in Chromium on its own (`test/app.e2e.mjs`): generator, 40 free digis, unlocks, keep, poke, screen effects inside the screen, no network request | Not published and not installed in the Claude desktop app for this version |

Not tested anywhere: macOS and Windows, model-written lines against a real model, floating as an installed desktop app, the menu bar item, "Stay with the Claude app".
