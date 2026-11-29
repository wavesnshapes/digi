// SPDX-License-Identifier: Apache-2.0
pragma solidity 0.8.28;

import {Test} from "forge-std/Test.sol";
import {Base} from "./Base.t.sol";
import {Digi} from "../src/Digi.sol";

/// @dev Drives the contract with random calls from random people, admin included, and remembers what every token
///      looked like the moment it was spawned.
contract Handler is Test {
    Digi public digi;
    address public admin;
    address public card;
    address[] public people;

    uint256 public paidIn;
    uint256 public withdrawn;
    uint256 public heldTransfersThatWentThrough;

    struct Snap {
        uint32 seed;
        uint64 heldUntil;
        string uri;
    }

    mapping(uint256 tokenId => Snap) public atSpawn;

    constructor(Digi digi_, address admin_, address card_) {
        digi = digi_;
        admin = admin_;
        card = card_;
        for (uint256 i; i < 5; ++i) {
            people.push(makeAddr(string.concat("person", vm.toString(i))));
        }
    }

    function _who(uint256 i) private view returns (address) {
        return people[i % people.length];
    }

    function _record(uint256 fromSupply) private {
        uint256 to = digi.totalSupply();
        for (uint256 id = fromSupply + 1; id <= to; ++id) {
            atSpawn[id] = Snap(digi.seedOf(id), digi.heldUntil(id), digi.tokenURI(id));
        }
    }

    function spawn(uint256 who, uint256 quantity, uint256 rand) external {
        quantity = bound(quantity, 1, digi.MAX_PER_TX());
        vm.prevrandao(bytes32(rand));
        uint256 cost = digi.price() * quantity;
        address p = _who(who);
        vm.deal(p, cost);
        uint256 before = digi.totalSupply();
        vm.prank(p);
        try digi.spawn{value: cost}(quantity) {
            paidIn += cost;
            _record(before);
        } catch {}
    }

    function spawnHeld(uint256 who, uint256 quantity, uint256 rand) external {
        quantity = bound(quantity, 1, digi.MAX_PER_TX());
        vm.prevrandao(bytes32(rand));
        uint256 cost = digi.price() * quantity;
        vm.deal(card, cost);
        uint256 before = digi.totalSupply();
        vm.prank(card);
        try digi.spawnHeld{value: cost}(_who(who), quantity) {
            paidIn += cost;
            _record(before);
        } catch {}
    }

    function transfer(uint256 tokenId, uint256 to) external {
        uint256 supply = digi.totalSupply();
        if (supply == 0) return;
        tokenId = bound(tokenId, 1, supply);
        address owner = digi.ownerOf(tokenId);
        bool held = block.timestamp < digi.heldUntil(tokenId);
        vm.prank(owner);
        try digi.transferFrom(owner, _who(to), tokenId) {
            if (held) heldTransfersThatWentThrough++;
        } catch {}
    }

    function warp(uint256 by) external {
        vm.warp(block.timestamp + bound(by, 1, 30 days));
        vm.roll(block.number + 1);
    }

    function setPrice(uint256 p) external {
        vm.prank(admin);
        digi.setPrice(bound(p, 0, 1 ether));
    }

    function setOpen(bool o) external {
        vm.prank(admin);
        digi.setOpen(o);
    }

    function setCardSpawner(bool on) external {
        vm.prank(admin);
        digi.setCardSpawner(on ? card : address(0));
    }

    function withdraw() external {
        uint256 bal = address(digi).balance;
        vm.prank(admin);
        digi.withdraw(payable(admin));
        withdrawn += bal;
    }
}

contract DigiInvariantTest is Base {
    Handler internal handler;

    function setUp() public {
        digi = deploy(120);
        handler = new Handler(digi, admin, card);
        targetContract(address(handler));
    }

    /// Rule 3: what a token was at spawn is what it is now, whatever anyone did since.
    function invariant_tokenDataNeverChanges() public view {
        uint256 supply = digi.totalSupply();
        for (uint256 id = 1; id <= supply; ++id) {
            (uint32 seed, uint64 heldUntil, string memory uri) = handler.atSpawn(id);
            assertEq(digi.seedOf(id), seed);
            assertEq(digi.heldUntil(id), heldUntil);
            assertEq(digi.tokenURI(id), uri);
        }
        assertEq(digi.GENERATOR_VERSION(), GEN);
        assertEq(digi.baseURI(), BASE);
        assertEq(digi.SEED_POOL_HASH(), keccak256(poolBytes));
        assertEq(digi.MAX_SUPPLY(), 120);
    }

    /// Every seed comes from the pool and no two tokens share one.
    function invariant_seedsAreFromThePoolAndDistinct() public view {
        uint256 supply = digi.totalSupply();
        uint32[] memory seeds = new uint32[](supply);
        for (uint256 id = 1; id <= supply; ++id) {
            seeds[id - 1] = digi.seedOf(id);
            assertTrue(inPool[seeds[id - 1]]);
            for (uint256 j; j + 1 < id; ++j) {
                assertTrue(seeds[j] != seeds[id - 1]);
            }
        }
    }

    function invariant_supplyNeverPassesTheCap() public view {
        assertLe(digi.totalSupply(), digi.MAX_SUPPLY());
    }

    /// Every wei paid in is either still in the contract or was withdrawn by the owner.
    function invariant_moneyAddsUp() public view {
        assertEq(address(digi).balance, handler.paidIn() - handler.withdrawn());
    }

    function invariant_heldTokensNeverMove() public view {
        assertEq(handler.heldTransfersThatWentThrough(), 0);
    }
}
