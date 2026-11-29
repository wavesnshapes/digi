opencode

https://github.com/user-attachments/assets/77374ed4-decf-4654-8a35-1c78de360fbe

this digi has the "terminally online" character trait which is why it constantly says meme bro things. 


claude code via artifact/desktop app

https://github.com/user-attachments/assets/10fa8b88-dda6-4955-adbf-f6bc92ab64ab

# digi

A small screen-headed mascot for Claude from [digi.directory](https://digi.directory). Think tamagotchi: it floats on your screen next to Claude, talks on its face, casts its moves, and fights back if you click it too much.

## Get it: the desktop app

**[Open Digi companion](https://claude.ai/artifact/EwEJPtBhnkQ76raMpPDSjb)** in the Claude desktop app and press **Install as app**.

Generate digis one at a time, keep the one you like, and it floats on your screen. Drag it wherever it works for you. It runs on your own computer and your own Claude account.

## Or: in OpenCode

Use [OpenCode](https://opencode.ai)? The digi floats right inside it, in the desktop app and in the terminal, and you can drag it around:

    opencode plugin add git+https://github.com/wavesnshapes/digi.git

More: [opencode/README.md](opencode/README.md).

## Status of the Claude Code plugin

I first built this as a Claude Code plugin, and that code is still in this repo, under `plugins/digi`. Right now I can't make it work the way I want as a plugin or extension: the Code tab of the Claude desktop app doesn't yet give a plugin a place to float a draggable digi. I've asked the Anthropic team for help. Until that changes, the app above is the way to get a digi.

The plugin does still install, and floating should work in Claude Code's fullscreen terminal. In the desktop app it only shows in its own pane.

    /plugin marketplace add wavesnshapes/digi
    /plugin install digi@digi-directory

More on the plugin: [plugins/digi/README.md](plugins/digi/README.md).

## Free digis and spawned digis

Every companion here is free. With nobody signed in to digi.directory it shows a free digi: basic layers, Common to Rare, at the AI stage. It makes no network request at all. Each companion has a "What a spawned digi unlocks" view that says what spawning adds. Spawning is not open yet.

If you own a spawned digi, sign in from the companion: it shows a code, you type it on digi.directory where your wallet is, and your digi floats in place of the free one. No companion ever asks for a wallet, a signature or a key. From then on the companion talks to digi.directory, and only to it: it fetches your digis and reports how many tokens were used while one floated, as a number, so the digi can grow to AGI and ASI. Chat text is never sent. Sign out and it goes silent again.

## Source

The code in `plugins/digi/hooks` and `opencode` is generated. Edit the files in `src`, then run `node build.mjs`. `src/app.html` is the desktop app itself, and the OpenCode Desktop part is built from it.

## Tests

    (cd directory && npm ci)                        # the service code the account tests run against
    npm test                                        # golden vectors, free tier rules, the OpenCode terminal plugin in a test rig, signing in and growth
    NODE_PATH=$(npm root -g) npm run e2e            # the app page and the OpenCode Desktop build in Chromium (needs Playwright)
    claude plugin validate plugins/digi && claude plugin test plugins/digi

What has and has not been run in a real host is in [TESTING.md](TESTING.md). Changes per version are in [CHANGELOG.md](CHANGELOG.md).

## Contract

`contracts/` holds the digi NFT contract, a release candidate for the Sepolia test network. It is not audited and not for mainnet. See [contracts/README.md](contracts/README.md).

## License

Apache License 2.0. See `LICENSE` and `NOTICE`.

## The generator is versioned

A digi is a seed and a generator version. `GEN_VERSION` in `src/data.js` is 1, and `test/golden/v1.json` holds what version 1 gives for a fixed list of seeds. A change to a trait table or to `makeDigi` changes every existing digi, so the test fails and CI blocks the merge. A new look is a new version beside the old one, never an edit.

Version 1 is frozen: `node test/golden.mjs` will not rewrite its file.

Free digis come from `makeFreeDigi` in `src/free.js`, which has its own tables and cannot change a spawned digi. They roll Common, Uncommon or Rare. Stage phrases (AI, AGI, ASI) are in `src/stages.js`. The small screen glitches of Rare and Epic digis are in `src/glitch.js`.

```
node build.mjs     # rebuild the plugins and the digi.directory page from src/
npm test           # golden vectors, the rest of the core checks, and the built page
npm run e2e        # the built page in Chromium (needs Playwright)
```

## The digi.directory page

`src/demo.html` is the public page of digi.directory. `build.mjs` writes it into `directory/web/` (`index.html`, `demo.css`, `demo.js`, `digi.js`, `fonts/`) with the core, the look odds, the canvas drawing and the effects put in from `src/`, so the page shows the same digi as every companion for the same seed. It loads nothing from any other site: the font is the bundled DotGothic16 subset. `digi.js` is also what the signed-in pages and the spawn page draw with.

The service in `directory/` serves that folder. It also works as plain static files. Links: `#digi-<8 hex digits>` opens a spawned digi, `#free-<8 hex digits>` a free one.
