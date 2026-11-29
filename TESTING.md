# What was tested, and where

Updated with each release candidate. "Rig" means the real plugin code run against stand-ins for the host. It shows what the plugin does, not how the host draws it.

## Free tier (plugin 0.4.0, OpenCode 0.3.0)

| Companion | Automated | Real host |
| :- | :- | :- |
| Claude Code plugin | `claude plugin validate` and `claude plugin test` (10 tests, Claude Code 2.1.332, Linux): terminal and desktop surfaces, free digi, AI stage, unlocks view, no network request over a whole session | Not run in a real Claude Code session for this version |
| OpenCode terminal | Rig (`test/companions.test.mjs`): hatch, draw, talk, fight, generator, sheet, unlocks, no network request | Not run in a real OpenCode terminal for this version |
| OpenCode Desktop | The built file mounted in Chromium with stand-ins for OpenCode's modules (`test/app.e2e.mjs`): hatch, AI stage voice, no network request | Not run in the real OpenCode Desktop app for this version |
| Claude desktop app | `src/app.html` opened in Chromium on its own (`test/app.e2e.mjs`): generator, 40 free digis, unlocks, keep, poke, screen effects inside the screen, no network request | Not published and not installed in the Claude desktop app for this version |

Not tested anywhere: macOS and Windows, model-written lines against a real model, floating as an installed desktop app, the menu bar item, "Stay with the Claude app".
