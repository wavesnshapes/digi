# digi contract

The NFT contract for spawned digis. Release candidate for Sepolia. **Not audited. Not for mainnet.**

One small ERC-721 (`src/Digi.sol`, OpenZeppelin 5.6.1 underneath) and a helper that stores the seed pool (`src/SeedStore.sol`). No proxy, no upgrade path, no metadata setter.

## What it does

- **A digi is fixed at spawn.** Each token gets a seed, drawn from a pool of seeds that is written to the chain before the contract is deployed. The seed, the generator version, the media address and the hold are written once. No function changes them.
- **Supply is the size of the seed pool.** Nobody can raise it.
- **Spawning takes two steps**, so nobody can know which digi they will get before they have paid for it:
  1. `spawn(quantity)` places an order. Pay `price * quantity` exactly. No refund, no cancel.
  2. `deliver(maxOrders)` draws the seeds and mints, from two blocks later. Anyone can call it for anyone. digi.directory calls it, so a buyer signs one transaction. Orders are delivered oldest first, and the draw uses the hash of a block that did not exist when the order was placed, so when or by whom `deliver` is called cannot change what an order gets.
- **Card spawn (Stripe):** the buyer pays by card off chain. The digi.directory service, as the card spawner, calls `spawnHeld(to, quantity)` with no ether. It can only order as many digis as the owner has allowed it (`setCardAllowance`). Those digis cannot be transferred until `CARD_HOLD` seconds have passed. The hold is set at the order and cannot be shortened, extended or added later.
- **The owner can only run the spawn:** open and close it, set the price, name the card spawner and its allowance, withdraw proceeds, hand over or give up ownership. Nothing the owner can call touches a token that exists.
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
| event `Spawned(tokenId, to, seed, heldUntil)` | once per digi, at delivery |
| event `Ordered(orderId, to, quantity, readyBlock, heldUntil)` | once per order |
| `orderOf(uint256)`, `orderCount()`, `lastDelivered()`, `pending()` | orders waiting for delivery |

The ABI is in `abi/Digi.json`. No ERC721Enumerable: index `Transfer` logs.

## Decided

- Two-step spawn (Onur, 2026-11-29), instead of a one-transaction draw that bots could game.
- Card payments go through Stripe (Onur, 2026-11-29), so the card path takes no ether.

## Still waiting on a decision

Each sits behind one function so it can be swapped before deploy without touching the rest.

| Open question | What the RC does | Where |
| :- | :- | :- |
| Token media | Off chain behind a base address fixed at deploy. | `tokenURI` |
| Card hold | A transfer lock with an end time set at the order, card spawns only, length fixed at deploy (180 days at most). | `spawnHeld`, `_update` |
| Free vs spawned look | Nothing on chain. It is a generator and drawing question. | not in the contract |

## Run it

Needs [Foundry](https://getfoundry.sh) and Node.

```
cd contracts
npm ci        # newer npm refuses git dependencies by default: use `npm ci --allow-git=all` (forge-std comes from its git tag)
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

Then the dry run (open, order, deliver, read back, transfer, card path, close, withdraw):

```
RPC_URL=... DIGI=0x... OWNER_KEY=0x... BUYER_KEY=0x... CARD_KEY=0x... ./script/dry-run.sh
```

On a local anvil chain add `LOCAL_CHAIN=1`.

Use throwaway test keys only.

## Status

Tested: 55 unit and fuzz tests and 7 invariant tests pass, 100% line coverage of `src/`. Slither reports nothing beyond the items reviewed in `AUDIT-BRIEF.md`. The deploy script and the dry run were run end to end on a local chain (anvil).

Not done: no deploy to Sepolia or any public network, no Etherscan verification, no marketplace check, no token media built, no independent audit. The lookup of old block hashes through the chain's history contract (EIP-2935) is tested only against a stand-in, because the local chain does not have that contract. See `AUDIT-BRIEF.md`.
