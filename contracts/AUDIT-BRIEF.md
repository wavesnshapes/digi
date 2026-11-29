# digi contract: audit brief

For the independent auditor. An independent audit is required before any mainnet deployment. This brief is not a substitute for one, and nothing here is a legal or financial judgment.

## Scope

| File | Lines | In scope |
| :- | :- | :- |
| `src/Digi.sol` | about 300 | yes |
| `src/SeedStore.sol` | about 65 | yes |
| `script/Deploy.s.sol`, `script/SeedChunkWriter.sol` | | yes, as the deploy procedure |
| OpenZeppelin Contracts 5.6.1 (`ERC721`, `Ownable2Step`) | | as a dependency, unmodified |

Solidity 0.8.28, EVM version cancun, optimizer 200 runs. Target chain: Ethereum mainnet. Not upgradeable.

## What must always hold

1. **Fixed at spawn.** For a token that exists, `seedOf`, `heldUntil`, `tokenURI`, `GENERATOR_VERSION`, `baseURI`, `SEED_POOL_HASH` and `MAX_SUPPLY` never change, whatever anyone calls, owner included.
2. **No repeats.** Every seed a token has is in the pool, and no two tokens get the same pool position.
3. **Capped.** `totalSupply` never passes `MAX_SUPPLY`, which is the pool size.
4. **Paid for.** Every spawn, card spawns included, pays exactly `price * quantity`. Nobody can spawn for free unless the owner sets the price to zero.
5. **Money adds up.** Wei in the contract equals wei paid in minus wei the owner withdrew. Only the owner can withdraw.
6. **The hold holds.** A token spawned through `spawnHeld` cannot be transferred by anyone before `heldUntil`, and always can be afterward. The hold cannot be changed or added after spawn. Wallet-spawned tokens never have one.
7. **Small admin.** The owner can open and close the spawn, set the price, name the card spawner, withdraw, and hand over or renounce ownership. Nothing else. The full list of state-changing functions is pinned in `script/check-surface.mjs`.

The tests in `test/` check each of these (unit, fuzz, and an invariant suite that mixes random spawns, transfers, time jumps and every admin call).

## Roles and what each could do if compromised

| Role | Powers | Worst case if the key is stolen |
| :- | :- | :- |
| Owner | open and close, price, card spawner, withdraw, ownership | Takes unwithdrawn proceeds. Closes the spawn or prices it absurdly. Names itself card spawner. Cannot change, move, freeze or burn any token. |
| Card spawner | `spawnHeld` at full price | Can spawn held tokens to any address by paying for them. No free spawns, no power over existing tokens. |
| Token owner | standard ERC-721 | n/a |

Recommendation for mainnet: the owner is a multisig. Withdraw often.

## Known tradeoffs, please challenge these

1. **On-chain randomness for the draw (Slither: weak-prng, accepted for the RC).** `_drawSeed` uses `block.prevrandao`, the previous block hash, the recipient and the remaining count. Inside a block this is known. A contract, an account with delegated code (EIP-7702), or a block builder can simulate a spawn and only let it through when the draw is a rare digi. A validator can also skip a slot to change `prevrandao`. Rarity is cosmetic and there is no pay-to-win, but rare digis will be worth more, so this is a real fairness issue at mainnet. Fixes, in order of cost: (a) a two-step spawn, pay and commit in one transaction, draw in a later one from a block hash that did not exist at commit time; (b) a verifiable randomness oracle. Both add a second step and more code. The draw is isolated in `_drawSeed` so either can replace it. Not decided.
2. **The pool is public before the spawn.** Anyone can read the seeds and render every digi in advance. What they cannot know is which token gets which. This is intended: it lets anyone check the pool against `SEED_POOL_HASH` and check rarity counts.
3. **The contract cannot check the pool's contents.** A repeated seed, or two seeds that give the same trait combination, must be caught when the list is built. The deploy script refuses repeated seeds. Trait uniqueness belongs to the list builder, which does not exist yet.
4. **Media is off chain.** The chain holds the seed and generator version. The image, the interactive view and the attribute JSON live behind `baseURI`, which is fixed at deploy. If that storage disappears, the digi can still be redrawn exactly from the seed with the open-source generator, but marketplaces would show nothing. Planned: IPFS with an Arweave copy. Not decided.
5. **`_mint`, not `_safeMint`.** A spawn makes no call to the receiver, so there is no reentrancy during a spawn. Cost: a contract that cannot handle ERC-721s can spawn to itself and strand the token. For `spawnHeld` the card spawner picks the receiver.
6. **A hold is a lock on someone's property.** The buyer holds the key and still cannot move the token until the hold ends. It is bounded (180 days at most, fixed at deploy) and cannot be extended. There is no clawback: a card dispute after delivery does not return the token. Whether that is acceptable is a business and legal question, not settled here.
7. **Approvals are allowed during a hold.** A held token can be approved or listed, but the transfer reverts until the hold ends.
8. **Exact payment.** Overpaying reverts instead of refunding. A price change between signing and inclusion makes the spawn revert, never overcharge.
9. **Block time for the hold (Slither: timestamp).** A validator can shift it by seconds. The hold is measured in days.
10. **Renouncing ownership** is allowed only when the spawn is closed and the balance is zero. Ether forced into the contract afterward would be stuck. There is no `receive`.
11. **No royalty standard (ERC-2981), no burn, no ERC721Enumerable, no pause.** Left out on purpose to keep the contract small.
12. **Constructor cost grows with the pool.** It reads and hashes the whole pool once. Measured: 1,000 seeds deploy in about 3 million gas in total (pool plus contract). 10,000 seeds need two pool transactions.

## Slither

`slither .` with `slither.config.json` reports nothing. Five findings were reviewed and silenced in place with a comment at each: weak-prng (tradeoff 1), timestamp (tradeoff 9), incorrect-equality (`m == 0` on a bookkeeping slot), missing-zero-check (`setCardSpawner(0)` is how the card path is turned off), uninitialized-local (now initialized explicitly).

## Open decisions that can change the code before audit

- Token media location and seed assignment (plan decision 4). Affects `_drawSeed` and `tokenURI`.
- Whether every spawn must be a unique trait combination (decision 5). Affects the pool builder only.
- The card hold and its length, and whether the card provider pays the contract in ETH or settles off chain (decision 6). If the provider needs unpaid spawns, the card spawner becomes a far more powerful role and needs a cap.
- Supply, price, timing, per-wallet limits.

Audit the code only after these are answered.

## Not covered by anything in this repo yet

- No deployment to a public network. No verified source. No marketplace check.
- No token media, no pool built from the frozen generator.
- No test against the real card provider.
- No formal verification.
- Legal review of the card and wallet setup is needed before any card payment work.
