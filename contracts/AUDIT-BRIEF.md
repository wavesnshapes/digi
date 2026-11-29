# digi contract: audit brief

For the independent auditor. An independent audit is required before any mainnet deployment. This brief is not a substitute for one, and nothing here is a legal or financial judgment.

## Scope

| File | Lines | In scope |
| :- | :- | :- |
| `src/Digi.sol` | about 400 | yes |
| `src/SeedStore.sol` | about 65 | yes |
| `script/Deploy.s.sol`, `script/SeedChunkWriter.sol` | | yes, as the deploy procedure |
| OpenZeppelin Contracts 5.6.1 (`ERC721`, `Ownable2Step`) | | as a dependency, unmodified |

Solidity 0.8.28, EVM version cancun, optimizer 200 runs. Target chain: Ethereum mainnet. Not upgradeable.

## How a spawn works

1. **Order.** `spawn(quantity)` (wallet, pays `price * quantity`) or `spawnHeld(to, quantity)` (card spawner, no ether, uses up an allowance the owner set). The order records the receiver, the quantity, the hold end if any, and `readyBlock = block.number + 1`. It reserves supply. It cannot be cancelled or refunded.
2. **Deliver.** `deliver(maxOrders)`, callable by anyone, walks the orders oldest first. For each, once `block.number > readyBlock`, it takes `blockhash(readyBlock)`, draws `quantity` seeds from the pool without repeats, mints, and deletes the order. If the hash is no longer available (older than 256 blocks and not in the EIP-2935 history contract), it moves that order's `readyBlock` to the next block and stops.

Card buyers pay through Stripe, off chain. The card spawner is a key held by the digi.directory service. It is not a user key.

## What must always hold

1. **Fixed at spawn.** For a token that exists, `seedOf`, `heldUntil`, `tokenURI`, `GENERATOR_VERSION`, `baseURI`, `SEED_POOL_HASH` and `MAX_SUPPLY` never change, whatever anyone calls, owner included.
2. **No repeats.** Every seed a token has is in the pool, and no two tokens get the same pool position.
3. **Capped.** `totalSupply + pending` never passes `MAX_SUPPLY`, which is the pool size.
4. **Paid for or allowed.** Every wallet order pays exactly `price * quantity`. Card orders never exceed the allowance the owner set.
5. **Money adds up.** Wei in the contract equals wei paid in minus wei the owner withdrew. Only the owner can withdraw.
6. **Orders are honored.** Everything ordered is either delivered to the receiver named in the order or still pending. Delivery needs no admin and still works when the spawn is closed or ownership is renounced.
7. **Timing cannot steer the draw.** What an order gets depends only on the hashes of the ready blocks of it and the orders before it. Who calls `deliver`, when, and in what batches makes no difference, as long as the hash is still available.
8. **The hold holds.** A token from `spawnHeld` cannot be transferred by anyone before `heldUntil`, and always can be afterward. The hold cannot be changed or added after the order. Wallet-spawned tokens never have one.
9. **Small admin.** The owner can open and close the spawn, set the price, name the card spawner and its allowance, withdraw, and hand over or renounce ownership. Nothing else. The full list of state-changing functions is pinned in `script/check-surface.mjs`.

The tests in `test/` check each of these (unit, fuzz, and an invariant suite that mixes random orders, deliveries, transfers, block and time jumps and every admin call).

## Roles and what each could do if compromised

| Role | Powers | Worst case if the key is stolen |
| :- | :- | :- |
| Owner | open and close, price, card spawner and allowance, withdraw, ownership | Takes unwithdrawn proceeds. Closes the spawn or prices it absurdly. Names itself card spawner and orders unpaid held digis up to the remaining supply. Cannot change, move, freeze or burn any token that exists. |
| Card spawner | `spawnHeld`, no payment, up to the allowance | Orders unpaid digis to any address, up to whatever allowance is left. They are held like any card spawn. No power over existing tokens. |
| Anyone | `deliver` | Nothing. It only moves the queue forward. |
| Token owner | standard ERC-721 | n/a |

Recommendation for mainnet: the owner is a multisig, the card allowance is topped up in small amounts, and proceeds are withdrawn often.

## Known tradeoffs, please challenge these

1. **The draw uses a block hash (Slither: weak-prng, accepted).** Two steps stop the common attack: nobody can simulate the draw before paying, and payment cannot be taken back. What is left: whoever builds the ready block can grind its hash to pick the result for an order they placed in the block before. That takes being the builder of one specific block, and the order is paid for whether or not they win it. A verifiable randomness oracle would remove this at the cost of an outside dependency. Not planned for the RC.
2. **Re-roll by stalling.** If the order at the front is not delivered while its block hash is available, it is rescheduled to a fresh block. So someone at the front could try to wait out the window to get a new draw. Anyone can deliver for them, and every order behind is stuck until someone does, so a single delivery by anyone defeats it. The window is 256 blocks (about 51 minutes), or about 27 hours where the EIP-2935 history contract exists. digi.directory must run a job that calls `deliver`. Is relying on that acceptable?
3. **The EIP-2935 lookup is tested only against a stand-in.** `_hashOf` falls back to a `staticcall` to `0x0000F90827F1C53a10cb7A02335B175320002935` with the block number as 32 bytes. Please check the address, the calling convention and the failure behaviour against mainnet. A failed or odd answer is treated as "no hash" and only reschedules.
4. **Delivery is first in, first out.** One order at the front that cannot be delivered would block all others. The only causes found: `block.number <= readyBlock` (wait) and a missing hash (rescheduled by the same call). `_mint` makes no external call, so a receiver cannot block the queue. Please try to break this.
5. **The pool is public before the spawn.** Anyone can read the seeds and render every digi in advance. What they cannot know is which order gets which. This lets anyone check the pool against `SEED_POOL_HASH`.
6. **The contract cannot check the pool's contents.** A repeated seed, or two seeds that give the same trait combination, must be caught when the list is built. The deploy script refuses repeated seeds. Trait rules belong to the list builder, which does not exist yet.
7. **Media is off chain.** The chain holds the seed and generator version. The image, the interactive view and the attribute JSON live behind `baseURI`, which is fixed at deploy. If that storage disappears, the digi can still be redrawn exactly from the seed with the open-source generator, but marketplaces would show nothing. Planned: IPFS with an Arweave copy. Not decided.
8. **`_mint`, not `_safeMint`.** No call to the receiver, so no reentrancy and no way to block the queue. Cost: a contract that cannot handle ERC-721s can order to itself and strand the token.
9. **Card spawns are unpaid on chain.** The contract trusts the card spawner that a card payment happened. The allowance is the limit on that trust.
10. **A hold is a lock on someone's property.** The buyer holds the key and still cannot move the token until the hold ends. It is bounded (180 days at most, fixed at deploy) and cannot be extended. There is no clawback: a card dispute after delivery does not return the token. Whether that is acceptable is a business and legal question, not settled here.
11. **Approvals are allowed during a hold.** A held token can be approved or listed, but the transfer reverts until the hold ends.
12. **Exact payment, no refunds.** Overpaying reverts. A price change between signing and inclusion makes the order revert, never overcharge. A placed order cannot be cancelled.
13. **Block time for the hold (Slither: timestamp).** A validator can shift it by seconds. The hold is measured in days.
14. **Renouncing ownership** is allowed only when the spawn is closed and the balance is zero. Ether forced into the contract afterward would be stuck. There is no `receive`.
15. **No royalty standard (ERC-2981), no burn, no ERC721Enumerable, no pause.** Left out on purpose to keep the contract small.
16. **Constructor cost grows with the pool.** Measured on a local chain: 1,000 seeds deploy in about 3.3 million gas in total (pool plus contract). An order costs about 98,000 gas and delivering one digi about 174,000.

## Slither

`slither .` with `slither.config.json` reports nothing. The findings below were reviewed and silenced in place, with a comment at each: weak-prng (tradeoff 1), timestamp (tradeoff 13, plus block-number comparisons Slither files under the same name), incorrect-equality (comparing a hash or a bookkeeping slot to zero), calls-loop (the history lookup inside the delivery loop, tradeoff 3), missing-zero-check (`setCardSpawner(0)` is how the card path is turned off).

## Open decisions that can change the code before audit

- Token media location (plan decision 4). Affects `tokenURI`.
- Whether every spawn must be a unique trait combination, and which rarities are in the pool (decision 5). Affects the pool builder only.
- The hold length (decision 6).
- Supply, price, timing, per-wallet limits.

Audit the code only after these are answered.

## Not covered by anything in this repo yet

- No deployment to a public network. No verified source. No marketplace check.
- No token media, no pool built from the frozen generator.
- No test against the real card provider.
- No formal verification.
- Legal review of the card and wallet setup is needed before any card payment work.
