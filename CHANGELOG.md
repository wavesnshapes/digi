# Changelog

Claude Code plugin and OpenCode plugin versions move together with the desktop app page, since all of them are built from `src/`.

## Free tier (Claude Code plugin 0.4.0, OpenCode plugin 0.3.0)

- With nobody signed in, every companion shows free digis only: `makeFreeDigi`, basic layers, Common to Rare. No Epic, no Glitched.
- Every digi starts at the AI stage. Its stock phrases and its seed prompt carry the AI voice.
- A "What a spawned digi unlocks" view in each companion: `/digi unlocks` and a button in the pane (Claude Code), an entry in the generator (OpenCode terminal), a section in the generator window (desktop app and OpenCode Desktop).
- One place decides which digi a seed gives (`src/who.js`). Platforms no longer call a generator themselves.
- A seed you saved before this version is kept. It now shows the free digi of that seed, so a digi you picked earlier looks different.
- Tests: the OpenCode terminal plugin runs in a test rig, the app page and the OpenCode Desktop build run in Chromium, and all of them are checked to make no network request.
