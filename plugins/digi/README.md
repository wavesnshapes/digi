# digi

A digi is a small screen-headed entity. This plugin gives you one as a companion in Claude Code. It floats above your prompt, you drag it wherever there is room, and it stays there. This is the free companion from digi.directory: no wallet, no NFT.

## What it does

- **Lives in your session, in one of two views.** Floating: it sits above the prompt and you drag it anywhere there is room. Widget: a sharper drawing with the glow and colour split, in a corner widget of the Claude desktop app, which stays where the app puts it.
- **Hover and click it.** Its eyes follow the pointer. A click mostly makes it say something, and sometimes makes it cast one of its moves, skills or combos.
- **Click it too much and it fights you.** It yells, casts at you and dodges the pointer for a while, then calls a truce.
- **Talks on its face.** What it says scrolls across its screen where the mouth is. There is no speech bubble.
- **Claude writes its lines.** Each digi has its own tendencies and a seed prompt, and a small Claude model speaks in that voice. Turn this off and it only uses its stock phrases.
- **Watches the session.** It counts turns, tool calls and failures, and after a rough turn it has a comment.

## Free digis

Your digi here is a free one: basic layers, Common to Rare, at the AI stage. `/digi unlocks`, or the button at the bottom of the `/digi` pane, says what a spawned digi adds. Spawning is not open yet.

## Install it

In Claude Code (the terminal, or the Code tab of the Claude desktop app), run:

    /plugin marketplace add wavesnshapes/digi
    /plugin install digi@digi-directory

On recent versions of Claude Code, one line does both:

    /plugin install digi --marketplace wavesnshapes/digi

To get a newer version later, run `/plugin marketplace update digi-directory`.

## Settings

Change them in the `/digi` pane, under **Settings**. The same settings are also on the plugin's own page in the terminal: run `/plugin`, open **Installed**, pick **digi**, then **Configure options**. A choice made in the pane wins.

| Setting | What it does |
| :- | :- |
| View | `float` or `widget`. If floating shows nothing in your app, run `/digi debug` and switch to `widget` |
| Size when floating | `small` or `large` |
| Claude writes its lines | Off: stock phrases only |
| Comments on your session | Off: its lines never mention your session |

## Commands

| Command | What it does |
| :- | :- |
| `/digi` | Open the pane: flip through eight random digis and keep one |
| `/digi talk` | Make it say something |
| `/digi move` | Make it cast a move |
| `/digi new` | Swap to a new random digi |
| `/digi unlocks` | What a spawned digi adds over a free one |
| `/digi signin` | Sign in to digi.directory with a code, to float a spawned digi you own |
| `/digi use 12` | With several spawned digis, float token 12 here |
| `/digi sync` | Ask digi.directory for your digis now |
| `/digi signout` | Sign out. The free digi comes back and the plugin goes silent |
| `/digi float` or `/digi widget` | Switch views without opening the settings |
| `/digi hide` or `/digi show` | Put it away or bring it back |

## What it reads and sends

The plugin runs on your computer inside Claude Code. When Claude writes a line for it, the request goes to Claude on your own plan and counts toward your usage. That request holds the digi's own description and, if session comments are on, a few facts about your session: how many turns and tool calls there were, how many failed, which tools were used most, and the last message you typed, cut to 160 characters with long key-like strings removed. It saves your digi and settings in the plugin's own store. It reads no files, and with nobody signed in it makes no network requests of its own.

Signed in to digi.directory (`/digi signin`, or the button in the pane), it talks to digi.directory and nowhere else. It sends the code you approve, a pass it got in return, the token id of the digi that floats, and how many tokens your session used while it floated (input plus output), as a number about once a minute. That number is what grows a spawned digi to AGI and ASI. It never sends prompts, replies, file names or anything else from your session, and it never asks for a wallet, a signature or a key: your wallet stays on digi.directory. The pass is saved in the plugin's own store and `/digi signout` removes it.

## Where it works

It draws in the Code tab of the Claude desktop app and in the terminal's fullscreen layout. The widget view exists only in the desktop app: anywhere else it floats. It does not draw in regular chat, where plugins cannot draw. In a terminal without the fullscreen layout, use `/digi` to see it in the pane.

## License

Apache License 2.0. See `LICENSE` and `NOTICE`.
