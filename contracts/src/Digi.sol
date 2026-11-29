// SPDX-License-Identifier: Apache-2.0
pragma solidity 0.8.28;

import {ERC721} from "@openzeppelin/contracts/token/ERC721/ERC721.sol";
import {Ownable, Ownable2Step} from "@openzeppelin/contracts/access/Ownable2Step.sol";
import {SeedStore} from "./SeedStore.sol";

/// @title digi
/// @notice Screen-headed entities, spawned as NFTs. A digi is fixed at spawn: its seed, the generator version that
///         draws it, where its media lives and (for card spawns) when its hold ends are all written once and there
///         is no function that changes any of them.
/// @dev Not upgradeable. No metadata setter. The owner can only run the spawn (open, close, price, who the card
///      spawner is and how many digis it may deliver) and withdraw proceeds. Nothing the owner can call touches a token that exists.
///
///      Three parts are kept apart so each can be replaced before deploy without touching the others:
///        1. seed assignment  -> deliver, _drawSeed
///        2. token media      -> tokenURI
///        3. the card hold    -> spawnHeld and the check in _update
contract Digi is ERC721, Ownable2Step {
    // ------------------------------------------------------------------------------------------------------------
    // Fixed at deploy
    // ------------------------------------------------------------------------------------------------------------

    /// @notice The generator version every digi of this contract is drawn with. Old versions must keep working.
    uint16 public immutable GENERATOR_VERSION;

    /// @notice How many digis can ever exist. It is the size of the seed pool, so nobody can raise it.
    uint256 public immutable MAX_SUPPLY;

    /// @notice keccak256 of every seed in the pool, 4 bytes each, in pool order. Publish the list and anyone can
    ///         check it against this.
    bytes32 public immutable SEED_POOL_HASH;

    /// @notice How long a card-spawned digi cannot be transferred, in seconds.
    uint64 public immutable CARD_HOLD;

    /// @notice The most digis one call can order, at most 255.
    uint256 public immutable MAX_PER_TX;

    /// @dev The chain's block hash history contract (EIP-2935).
    address private constant HISTORY = 0x0000F90827F1C53a10cb7A02335B175320002935;

    /// @notice The longest hold a deploy can choose, so a hold can never be a permanent lock.
    uint64 public constant MAX_CARD_HOLD = 180 days;

    /// @dev Where token media lives. Written in the constructor, no setter.
    string private _base;

    /// @dev The data contracts that hold the seed pool. Written in the constructor, never changed.
    address[] private _chunks;

    // ------------------------------------------------------------------------------------------------------------
    // Spawn settings (owner)
    // ------------------------------------------------------------------------------------------------------------

    /// @notice Price of one digi in wei.
    uint256 public price;

    /// @notice Whether spawning is open.
    bool public open;

    /// @notice The one address allowed to call spawnHeld: the digi.directory service that delivers digis bought by
    ///         card. Zero means nobody.
    address public cardSpawner;

    /// @notice How many more digis the card spawner may deliver. Card buyers pay off chain, so these spawns send no
    ///         ether. The owner tops this up in small amounts, which caps what a stolen card spawner key can take.
    uint256 public cardAllowance;

    // ------------------------------------------------------------------------------------------------------------
    // Tokens
    // ------------------------------------------------------------------------------------------------------------

    struct Token {
        uint32 seed;
        uint40 heldUntil; // 0 for wallet spawns
    }

    /// @dev One storage slot.
    struct Order {
        address to;
        uint48 readyBlock; // the draw uses this block's hash
        uint40 heldUntil; // 0 for wallet spawns
        uint8 quantity;
    }

    /// @notice How many digis exist. Token ids run from 1 to totalSupply.
    uint256 public totalSupply;

    /// @notice How many digis are ordered and paid for but not delivered yet. They count against MAX_SUPPLY.
    uint256 public pending;

    /// @notice How many orders were ever placed. Order ids run from 1.
    uint256 public orderCount;

    /// @notice The id of the last order delivered. Orders are delivered in the order they were placed.
    uint256 public lastDelivered;

    mapping(uint256 orderId => Order) private _orders;

    mapping(uint256 tokenId => Token) private _tokens;

    /// @dev Bookkeeping for drawing from the pool without repeats. Position -> pool index + 1, 0 means untouched.
    mapping(uint256 position => uint256 indexPlusOne) private _moved;

    // ------------------------------------------------------------------------------------------------------------
    // Events and errors
    // ------------------------------------------------------------------------------------------------------------

    event Ordered(uint256 indexed orderId, address indexed to, uint256 quantity, uint256 readyBlock, uint64 heldUntil);
    event OrderRescheduled(uint256 indexed orderId, uint256 readyBlock);
    event Spawned(uint256 indexed tokenId, address indexed to, uint32 seed, uint64 heldUntil);
    event PriceSet(uint256 price);
    event OpenSet(bool open);
    event CardSpawnerSet(address indexed cardSpawner);
    event CardAllowanceSet(uint256 cardAllowance);
    event Withdrawn(address indexed to, uint256 amount);

    error EmptySeedPool();
    error BadSeedChunk(uint256 index);
    error HoldTooLong();
    error BadMaxPerTx();
    error SpawnClosed();
    error BadQuantity();
    error WrongPayment(uint256 expected, uint256 sent);
    error SoldOut();
    error NotCardSpawner();
    error CardAllowanceUsedUp();
    error ZeroAddress();
    error TokenHeld(uint256 tokenId, uint64 heldUntil);
    error WithdrawFailed();
    error CloseAndWithdrawFirst();

    // ------------------------------------------------------------------------------------------------------------
    // Deploy
    // ------------------------------------------------------------------------------------------------------------

    /// @param initialOwner     Who runs the spawn and withdraws. Use a multisig on mainnet.
    /// @param generatorVersion The frozen generator version the seeds are drawn with.
    /// @param baseURI_         Where token media lives, for example "ipfs://<cid>/". Fixed forever.
    /// @param chunks_          Data contracts written with SeedStore.write, in pool order. All but the last full.
    /// @param price_           Starting price in wei.
    /// @param cardHold_        Hold on card spawns in seconds, at most MAX_CARD_HOLD.
    /// @param maxPerTx_        The most digis one call can spawn.
    constructor(
        address initialOwner,
        uint16 generatorVersion,
        string memory baseURI_,
        address[] memory chunks_,
        uint256 price_,
        uint64 cardHold_,
        uint256 maxPerTx_
    ) ERC721("digi", "DIGI") Ownable(initialOwner) {
        if (cardHold_ > MAX_CARD_HOLD) revert HoldTooLong();
        if (maxPerTx_ == 0 || maxPerTx_ > type(uint8).max) revert BadMaxPerTx();

        uint256 n = chunks_.length;
        if (n == 0) revert EmptySeedPool();
        uint256 total = 0;
        bytes memory all = "";
        for (uint256 i; i < n; ++i) {
            uint256 c = SeedStore.count(chunks_[i]);
            // every chunk but the last must be full, so a pool index maps to exactly one chunk
            if (c > SeedStore.SEEDS_PER_CHUNK || (i + 1 < n && c != SeedStore.SEEDS_PER_CHUNK)) revert BadSeedChunk(i);
            total += c;
            all = bytes.concat(all, SeedStore.readAll(chunks_[i]));
            _chunks.push(chunks_[i]);
        }

        GENERATOR_VERSION = generatorVersion;
        MAX_SUPPLY = total;
        SEED_POOL_HASH = keccak256(all);
        CARD_HOLD = cardHold_;
        MAX_PER_TX = maxPerTx_;
        _base = baseURI_;
        price = price_;
        emit PriceSet(price_);
    }

    // ------------------------------------------------------------------------------------------------------------
    // Spawning
    // ------------------------------------------------------------------------------------------------------------

    // Spawning takes two steps so nobody can know which digi they will get before they are committed to it.
    //   1. spawn / spawnHeld places an order. It is paid for here and cannot be cancelled or refunded.
    //   2. deliver draws the seeds and mints. The draw uses the hash of a block that did not exist yet when the
    //      order was placed. Anyone can call it, for any order, and orders are delivered strictly in the order
    //      they were placed, so when or by whom deliver is called cannot change what an order gets.

    /// @notice Step 1 for wallets. Orders `quantity` digis for the caller. Send exactly price * quantity.
    function spawn(uint256 quantity) external payable returns (uint256 orderId) {
        uint256 cost = price * quantity;
        if (msg.value != cost) revert WrongPayment(cost, msg.value);
        return _order(msg.sender, quantity, 0);
    }

    /// @notice Step 1 for the card path. The buyer paid by card, off chain, so no ether is sent. The card spawner
    ///         names who receives the digis and uses up its allowance. The digis cannot be transferred until the
    ///         hold ends. The hold is written here and never changes.
    function spawnHeld(address to, uint256 quantity) external returns (uint256 orderId) {
        if (msg.sender != cardSpawner) revert NotCardSpawner();
        if (to == address(0)) revert ZeroAddress();
        uint256 allowance = cardAllowance;
        if (quantity > allowance) revert CardAllowanceUsedUp();
        cardAllowance = allowance - quantity;
        return _order(to, quantity, uint40(block.timestamp + CARD_HOLD));
    }

    // Slither reads the block number and the stored hold time as "timestamp" comparisons, flags comparing a hash to
    // zero, and flags the history lookup inside the delivery loop. All three are how this is meant to work: the
    // history contract is a fixed system contract, read-only, and a failed lookup only postpones the order.
    // slither-disable-start timestamp,incorrect-equality,calls-loop
    function _order(address to, uint256 quantity, uint40 until) private returns (uint256 orderId) {
        if (!open) revert SpawnClosed();
        if (quantity == 0 || quantity > MAX_PER_TX) revert BadQuantity();
        if (totalSupply + pending + quantity > MAX_SUPPLY) revert SoldOut();
        pending += quantity;
        orderId = ++orderCount;
        uint48 readyBlock = uint48(block.number + 1);
        // casting quantity to uint8 is safe because MAX_PER_TX is at most 255
        // forge-lint: disable-next-line(unsafe-typecast)
        _orders[orderId] = Order({to: to, readyBlock: readyBlock, heldUntil: until, quantity: uint8(quantity)});
        emit Ordered(orderId, to, quantity, readyBlock, until);
    }

    /// @notice Step 2. Delivers up to `maxOrders` orders, oldest first: draws their seeds and mints their digis.
    ///         Anyone can call this. An order can be delivered from two blocks after it was placed.
    /// @return delivered How many orders were delivered by this call.
    function deliver(uint256 maxOrders) external returns (uint256 delivered) {
        uint256 id = lastDelivered;
        uint256 count = orderCount;
        while (delivered < maxOrders && id < count) {
            Order memory o = _orders[id + 1];
            if (block.number <= o.readyBlock) break;
            bytes32 h = _hashOf(o.readyBlock);
            if (h == bytes32(0)) {
                // Nobody delivered in time and the block hash is gone. Aim at the next block instead and stop.
                uint48 again = uint48(block.number + 1);
                _orders[id + 1].readyBlock = again;
                emit OrderRescheduled(id + 1, again);
                break;
            }
            ++id;
            delete _orders[id];
            uint256 supply = totalSupply;
            totalSupply = supply + o.quantity;
            pending -= o.quantity;
            for (uint256 i; i < o.quantity; ++i) {
                uint256 tokenId = supply + i + 1;
                uint32 seed = _drawSeed(uint256(keccak256(abi.encode(h, id, i))), MAX_SUPPLY - supply - i);
                _tokens[tokenId] = Token({seed: seed, heldUntil: o.heldUntil});
                // _mint, not _safeMint: no callback into the receiver, so nothing can re-enter mid delivery
                _mint(o.to, tokenId);
                emit Spawned(tokenId, o.to, seed, o.heldUntil);
            }
            ++delivered;
        }
        lastDelivered = id;
    }

    /// @dev The hash of a past block. The EVM itself remembers 256 blocks. Past that, the chain's block hash
    ///      history contract (EIP-2935) remembers about 8,000 more. Zero if neither has it.
    function _hashOf(uint256 blockNumber) private view returns (bytes32 h) {
        h = blockhash(blockNumber);
        if (h == bytes32(0)) {
            (bool ok, bytes memory out) = HISTORY.staticcall(abi.encode(blockNumber));
            if (ok && out.length == 32) h = abi.decode(out, (bytes32));
        }
    }

    // slither-disable-end timestamp,incorrect-equality,calls-loop

    /// @dev Seed assignment. Takes one seed out of the pool at a position chosen by `random`, and never hands the
    ///      same pool position out twice. `remaining` is how many seeds were left before this draw.
    // slither-disable-start weak-prng,timestamp
    function _drawSeed(uint256 random, uint256 remaining) private returns (uint32) {
        uint256 r = random % remaining;
        uint256 last = remaining - 1;
        uint256 picked = _at(r);
        if (r != last) _moved[r] = _at(last) + 1;
        if (_moved[last] != 0) delete _moved[last];
        return SeedStore.read(_chunks[picked / SeedStore.SEEDS_PER_CHUNK], picked % SeedStore.SEEDS_PER_CHUNK);
    }
    // slither-disable-end weak-prng,timestamp

    function _at(uint256 position) private view returns (uint256) {
        uint256 m = _moved[position];
        // slither-disable-next-line incorrect-equality,timestamp
        return m == 0 ? position : m - 1;
    }

    /// @notice An order that has not been delivered yet. `to` is zero if there is no such order.
    function orderOf(uint256 orderId)
        external
        view
        returns (address to, uint256 quantity, uint256 readyBlock, uint64 heldUntil_)
    {
        Order memory o = _orders[orderId];
        return (o.to, o.quantity, o.readyBlock, o.heldUntil);
    }

    // ------------------------------------------------------------------------------------------------------------
    // Reading a digi
    // ------------------------------------------------------------------------------------------------------------

    /// @notice The seed of a digi. Feed it to the generator at GENERATOR_VERSION to get the digi.
    function seedOf(uint256 tokenId) external view returns (uint32) {
        _requireOwned(tokenId);
        return _tokens[tokenId].seed;
    }

    /// @notice When the transfer hold on a digi ends (unix seconds). 0 if it never had one.
    function heldUntil(uint256 tokenId) external view returns (uint64) {
        _requireOwned(tokenId);
        return _tokens[tokenId].heldUntil;
    }

    /// @notice Everything the chain knows about a digi, in one call.
    function digi(uint256 tokenId)
        external
        view
        returns (address owner_, uint32 seed, uint16 generatorVersion, uint64 heldUntil_)
    {
        owner_ = _requireOwned(tokenId);
        Token memory t = _tokens[tokenId];
        return (owner_, t.seed, GENERATOR_VERSION, t.heldUntil);
    }

    /// @notice Where token media lives.
    function baseURI() external view returns (string memory) {
        return _base;
    }

    /// @notice The data contracts that hold the seed pool.
    function seedChunks() external view returns (address[] memory) {
        return _chunks;
    }

    /// @notice Token media. base + the seed as 8 lowercase hex digits + ".json", for example ".../00c0ffee.json".
    ///         The file holds the attributes, the still image and the interactive view of the digi alone.
    function tokenURI(uint256 tokenId) public view override returns (string memory) {
        _requireOwned(tokenId);
        return string.concat(_base, _hex8(_tokens[tokenId].seed), ".json");
    }

    function _hex8(uint32 v) private pure returns (string memory) {
        bytes memory out = new bytes(8);
        bytes16 digits = "0123456789abcdef";
        for (uint256 i = 8; i > 0; --i) {
            out[i - 1] = digits[v & 0xf];
            v >>= 4;
        }
        return string(out);
    }

    // ------------------------------------------------------------------------------------------------------------
    // The hold
    // ------------------------------------------------------------------------------------------------------------

    /// @dev Every transfer goes through here. A held digi cannot leave its owner until the hold ends.
    function _update(address to, uint256 tokenId, address auth) internal override returns (address from) {
        if (_ownerOf(tokenId) != address(0)) {
            uint64 until = _tokens[tokenId].heldUntil;
            // a validator can nudge the time by seconds, which does not matter for a hold measured in days
            // slither-disable-next-line timestamp
            if (block.timestamp < until) revert TokenHeld(tokenId, until);
        }
        return super._update(to, tokenId, auth);
    }

    // ------------------------------------------------------------------------------------------------------------
    // Running the spawn (owner)
    // ------------------------------------------------------------------------------------------------------------

    function setOpen(bool open_) external onlyOwner {
        open = open_;
        emit OpenSet(open_);
    }

    function setPrice(uint256 price_) external onlyOwner {
        price = price_;
        emit PriceSet(price_);
    }

    /// @notice Name the card spawner. The zero address turns the card path off.
    function setCardSpawner(address cardSpawner_) external onlyOwner {
        // slither-disable-next-line missing-zero-check
        cardSpawner = cardSpawner_;
        emit CardSpawnerSet(cardSpawner_);
    }

    /// @notice Set how many more digis the card spawner may deliver. Does not touch any digi that exists.
    function setCardAllowance(uint256 cardAllowance_) external onlyOwner {
        cardAllowance = cardAllowance_;
        emit CardAllowanceSet(cardAllowance_);
    }

    /// @notice Send all proceeds to `to`.
    function withdraw(address payable to) external onlyOwner {
        if (to == address(0)) revert ZeroAddress();
        uint256 amount = address(this).balance;
        emit Withdrawn(to, amount);
        (bool ok,) = to.call{value: amount}("");
        if (!ok) revert WithdrawFailed();
    }

    /// @notice Giving up ownership is allowed only once the spawn is closed and the proceeds are out, so nothing
    ///         can be stranded. After that the contract has no admin at all. Orders already placed can still be
    ///         delivered, since delivery needs no admin.
    function renounceOwnership() public override onlyOwner {
        if (open || address(this).balance != 0) revert CloseAndWithdrawFirst();
        super.renounceOwnership();
    }
}
