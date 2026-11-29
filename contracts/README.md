# digi contract

The NFT contract for spawned digis. Release candidate for Sepolia. **Not audited. Not for mainnet.**

One small ERC-721 (`src/Digi.sol`, OpenZeppelin 5.6.1 underneath) and a helper that stores the seed pool (`src/SeedStore.sol`). No proxy, no upgrade path, no metadata setter.

## What it does

- **A digi is fixed at spawn.** Each token gets a seed, drawn at spawn from a pool of seeds that is written to the chain before the contract is deployed. The seed, the generator version, the media address and the hold are written once. No function changes them.
- **Supply is the size of the seed pool.** Nobody can raise it.
- **Wallet spawn:** `spawn(quantity)`, pay `price * quantity` exactly.
- **Card spawn:** `spawnHeld(to, quantity)`, callable only by the card spawner address, which pays the same price. Those digis cannot be transferred until `CARD_HOLD` seconds have passed. The hold is set at spawn and cannot be shortened, extended or added later.
- **The owner can only run the spawn:** open and close it, set the price, name the card spawner, withdraw proceeds, hand over or give up ownership. Nothing the owner can call touches a token that exists.
- **Token media:** `tokenURI` is `baseURI + <seed as 8 hex digits> + ".json"`. `baseURI` is fixed at deploy.

## Reading a digi (for digi.directory)

| Call | Returns |
| :- | :- |
| `ownerOf(uint256)` | owner, reverts if the token does not exist |
| `seedOf(uint256)` | `uint32` seed |
| `GENERATOR_VERSION()` | `uint16`, one value for the whole contract |
| `digi(uint256)` | `(address owner, uint32 seed, uint16 generatorVersion, uint64 heldUntil)` |
| `totalSupply()` | token ids run from 1 to this |
| event `Transfer(from, to, tokenId)` | standard ERC-721 |
| event `Spawned(tokenId, to, seed, heldUntil)` | once per spawn |

The ABI is in `abi/Digi.json`. No ERC721Enumerable: index `Transfer` logs.

## The three parts still waiting on a decision

Each sits behind one function so it can be swapped before deploy without touching the rest.

| Open question | What the RC does | Where |
| :- | :- | :- |
| Token media and seed assignment | Seeds on chain in a pool, one drawn at random per spawn. Media off chain behind a base address fixed at deploy. | `_drawSeed`, `tokenURI` |
| Card hold | A transfer lock with an end time set at spawn, card spawns only, length fixed at deploy (180 days at most). | `spawnHeld`, `_update` |
| Free vs spawned look | Nothing on chain. It is a generator and drawing question. | not in the contract |

## Run it

Needs [Foundry](https://getfoundry.sh) and Node.

```
cd contracts
npm ci
forge build
forge test
node script/check-surface.mjs
```

`check-surface.mjs` fails if the contract gains or loses a state-changing function, or if `abi/Digi.json` is stale.

## Deploy (test networks only)

```
node script/make-seeds.mjs 1000 > seeds/sepolia.hex     # throwaway pool, already committed

export DIGI_OWNER=0x...                 # who runs the spawn
export DIGI_BASE_URI=ipfs://<cid>/      # fixed forever
export DIGI_SEEDS_FILE=sepolia.hex
export DIGI_GENERATOR_VERSION=1
export DIGI_PRICE_WEI=1000000000000000
export DIGI_CARD_HOLD_SECONDS=1209600   # fixed forever
export DIGI_MAX_PER_TX=5                # fixed forever

forge script script/Deploy.s.sol --rpc-url $RPC_URL --broadcast --verify
```

The script refuses a pool with a repeated seed, deploys the pool and the contract, and checks the pool on chain against the file. The spawn starts closed.

Then the dry run (open, spawn, read back, transfer, card path, close, withdraw):

```
RPC_URL=... DIGI=0x... OWNER_KEY=0x... BUYER_KEY=0x... CARD_KEY=0x... ./script/dry-run.sh
```

Use throwaway test keys only.

## Status

Tested: 39 unit and fuzz tests and 5 invariant tests pass, 100% line coverage of `src/`. Slither reports nothing beyond the items reviewed in `AUDIT-BRIEF.md`. The deploy script and the dry run were run end to end on a local chain (anvil).

Not done: no deploy to Sepolia or any public network, no Etherscan verification, no marketplace check, no token media built, no independent audit. See `AUDIT-BRIEF.md`.
