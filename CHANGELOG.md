# Changelog

Claude Code plugin and OpenCode plugin versions move together with the desktop app page, since all of them are built from `src/`.

## Owned digis (Claude Code plugin 0.5.0, OpenCode plugin 0.4.0)

- Sign in to digi.directory from a companion with a code: the companion shows a code, you type it on digi.directory where your wallet is, and the companion gets a pass. No companion asks for a wallet, a signature or a key.
- A spawned digi in your account floats in place of the free one. With several, you pick which one floats on each platform. The generator still makes free digis.
- Growth: while a spawned digi floats, the tokens your sessions use are counted and reported to digi.directory as a number, about once a minute. It grows to AGI and ASI per platform. Its phrases and seed prompt change with the stage, AGI and ASI cast moves more often, and ASI gets a bright line that runs down the screen of its head.
- Offline: when digi.directory cannot be reached the companion keeps showing the last digi it knew. When digi.directory signs the platform out, or the digi leaves your wallet, the free digi comes back.
- One file does all of it for every companion (`src/account.js`). It sends nothing until you sign in, talks only to digi.directory's platform routes, and never sees chat text.
- Commands: `/digi signin`, `/digi signout`, `/digi sync` in Claude Code and the OpenCode terminal, `/digi use <token>` in Claude Code. A "digi.directory" section in the pane and in the generator window.
- `DIGI_DIRECTORY_URL` points Claude Code and the OpenCode terminal at a staging service (https, or http on localhost). The OpenCode terminal also takes a `directory` plugin option.
- Claude desktop app: the page cannot call digi.directory from inside Claude. Signed in, it works when opened as a plain page, and in the installed app only with full access, through the computer's own curl. Its growth is an estimate from the lines it asks Claude for, since it cannot see what your chats use.

## Free tier (Claude Code plugin 0.4.0, OpenCode plugin 0.3.0)

- With nobody signed in, every companion shows free digis only: `makeFreeDigi`, basic layers, Common to Rare. No Epic, no Glitched.
- Every digi starts at the AI stage. Its stock phrases and its seed prompt carry the AI voice.
- A "What a spawned digi unlocks" view in each companion: `/digi unlocks` and a button in the pane (Claude Code), an entry in the generator (OpenCode terminal), a section in the generator window (desktop app and OpenCode Desktop).
- One place decides which digi a seed gives (`src/who.js`). Platforms no longer call a generator themselves.
- A seed you saved before this version is kept. It now shows the free digi of that seed, so a digi you picked earlier looks different.
- Tests: the OpenCode terminal plugin runs in a test rig, the app page and the OpenCode Desktop build run in Chromium, and all of them are checked to make no network request.
