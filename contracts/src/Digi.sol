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
///      spawner is) and withdraw proceeds. Nothing the owner can call touches a token that exists.
///
///      Three parts are kept apart so each can be replaced before deploy without touching the others:
///        1. seed assignment  -> _drawSeed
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

    /// @notice The most digis one call can spawn.
    uint256 public immutable MAX_PER_TX;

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

    /// @notice The one address allowed to call spawnHeld (the card checkout provider). Zero means nobody.
    address public cardSpawner;

    // ------------------------------------------------------------------------------------------------------------
    // Tokens
    // ------------------------------------------------------------------------------------------------------------

    struct Token {
        uint32 seed;
        uint64 heldUntil; // 0 for wallet spawns
    }

    /// @notice How many digis exist. Token ids run from 1 to totalSupply.
    uint256 public totalSupply;

    mapping(uint256 tokenId => Token) private _tokens;

    /// @dev Bookkeeping for drawing from the pool without repeats. Position -> pool index + 1, 0 means untouched.
    mapping(uint256 position => uint256 indexPlusOne) private _moved;

    // ------------------------------------------------------------------------------------------------------------
    // Events and errors
    // ------------------------------------------------------------------------------------------------------------

    event Spawned(uint256 indexed tokenId, address indexed to, uint32 seed, uint64 heldUntil);
    event PriceSet(uint256 price);
    event OpenSet(bool open);
    event CardSpawnerSet(address indexed cardSpawner);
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
        if (maxPerTx_ == 0) revert BadMaxPerTx();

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

    /// @notice Spawn `quantity` digis to the caller. Send exactly price * quantity.
    function spawn(uint256 quantity) external payable {
        _spawn(msg.sender, quantity, 0);
    }

    /// @notice The card path. The card spawner pays the same price as anyone and names who receives the digis.
    ///         They cannot be transferred until the hold ends. The hold is written here and never changes.
    function spawnHeld(address to, uint256 quantity) external payable {
        if (msg.sender != cardSpawner) revert NotCardSpawner();
        if (to == address(0)) revert ZeroAddress();
        _spawn(to, quantity, uint64(block.timestamp) + CARD_HOLD);
    }

    function _spawn(address to, uint256 quantity, uint64 until) private {
        if (!open) revert SpawnClosed();
        if (quantity == 0 || quantity > MAX_PER_TX) revert BadQuantity();
        uint256 supply = totalSupply;
        if (supply + quantity > MAX_SUPPLY) revert SoldOut();
        uint256 cost = price * quantity;
        if (msg.value != cost) revert WrongPayment(cost, msg.value);

        totalSupply = supply + quantity;
        for (uint256 i; i < quantity; ++i) {
            uint256 tokenId = supply + i + 1;
            uint32 seed = _drawSeed(to, MAX_SUPPLY - supply - i);
            _tokens[tokenId] = Token({seed: seed, heldUntil: until});
            // _mint, not _safeMint: no callback into the receiver, so nothing can re-enter in the middle of a spawn
            _mint(to, tokenId);
            emit Spawned(tokenId, to, seed, until);
        }
    }

    /// @dev Seed assignment. Takes one seed out of the pool, chosen with on-chain randomness, and never hands the
    ///      same pool position out twice. `remaining` is how many seeds were left before this draw.
    ///      Known tradeoff: block.prevrandao is known inside the block, so a contract or a block builder can try to
    ///      spawn only when the draw is a rare one. See AUDIT-BRIEF.md.
    // slither-disable-start weak-prng
    function _drawSeed(address to, uint256 remaining) private returns (uint32) {
        uint256 r =
            uint256(keccak256(abi.encode(block.prevrandao, blockhash(block.number - 1), to, remaining))) % remaining;
        uint256 last = remaining - 1;
        uint256 picked = _at(r);
        if (r != last) _moved[r] = _at(last) + 1;
        if (_moved[last] != 0) delete _moved[last];
        return SeedStore.read(_chunks[picked / SeedStore.SEEDS_PER_CHUNK], picked % SeedStore.SEEDS_PER_CHUNK);
    }
    // slither-disable-end weak-prng

    function _at(uint256 position) private view returns (uint256) {
        uint256 m = _moved[position];
        // slither-disable-next-line incorrect-equality
        return m == 0 ? position : m - 1;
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

    /// @notice Send all proceeds to `to`.
    function withdraw(address payable to) external onlyOwner {
        if (to == address(0)) revert ZeroAddress();
        uint256 amount = address(this).balance;
        emit Withdrawn(to, amount);
        (bool ok,) = to.call{value: amount}("");
        if (!ok) revert WithdrawFailed();
    }

    /// @notice Giving up ownership is allowed only once the spawn is closed and the proceeds are out, so nothing
    ///         can be stranded. After that the contract has no admin at all.
    function renounceOwnership() public override onlyOwner {
        if (open || address(this).balance != 0) revert CloseAndWithdrawFirst();
        super.renounceOwnership();
    }
}
