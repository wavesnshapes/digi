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
    uint256 public cardSpawned;
    uint256 public ordered;
    uint256 public allowanceGranted;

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

    function deliver(uint256 max, bytes32 h) external {
        // give the blocks behind us hashes, the way a real chain would
        if (h != bytes32(0)) {
            for (uint256 n = block.number > 3 ? block.number - 3 : 1; n < block.number; ++n) {
                vm.setBlockhash(n, keccak256(abi.encode(h, n)));
            }
        }
        uint256 before = digi.totalSupply();
        digi.deliver(bound(max, 0, 4));
        _record(before);
    }

    function _record(uint256 fromSupply) private {
        uint256 to = digi.totalSupply();
        for (uint256 id = fromSupply + 1; id <= to; ++id) {
            atSpawn[id] = Snap(digi.seedOf(id), digi.heldUntil(id), digi.tokenURI(id));
        }
    }

    function spawn(uint256 who, uint256 quantity) external {
        quantity = bound(quantity, 1, digi.MAX_PER_TX());
        uint256 cost = digi.price() * quantity;
        address p = _who(who);
        vm.deal(p, cost);
        vm.prank(p);
        try digi.spawn{value: cost}(quantity) {
            paidIn += cost;
            ordered += quantity;
        } catch {}
    }

    function spawnHeld(uint256 who, uint256 quantity) external {
        quantity = bound(quantity, 1, digi.MAX_PER_TX());
        vm.prank(card);
        try digi.spawnHeld(_who(who), quantity) {
            cardSpawned += quantity;
            ordered += quantity;
        } catch {}
    }

    function setCardAllowance(uint256 n) external {
        n = bound(n, 0, 10);
        allowanceGranted += n;
        // granting replaces whatever was left, so count what was left as taken back
        allowanceGranted -= digi.cardAllowance();
        vm.prank(admin);
        digi.setCardAllowance(n);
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
        vm.roll(block.number + bound(by, 1, 400));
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
        vm.prank(admin);
        digi.setCardAllowance(0);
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
        assertLe(digi.totalSupply() + digi.pending(), digi.MAX_SUPPLY());
    }

    /// Everything ordered is either delivered or still waiting. Nothing is lost and nothing appears from nowhere.
    function invariant_ordersAddUp() public view {
        assertEq(digi.totalSupply() + digi.pending(), handler.ordered());
        assertLe(digi.lastDelivered(), digi.orderCount());
    }

    /// Every wei paid in is either still in the contract or was withdrawn by the owner.
    function invariant_moneyAddsUp() public view {
        assertEq(address(digi).balance, handler.paidIn() - handler.withdrawn());
    }

    /// Card spawns never exceed what the owner allowed, and what is left is exactly allowed minus used.
    function invariant_cardSpawnsStayInsideTheAllowance() public view {
        assertEq(handler.cardSpawned() + digi.cardAllowance(), handler.allowanceGranted());
    }

    function invariant_heldTokensNeverMove() public view {
        assertEq(handler.heldTransfersThatWentThrough(), 0);
    }
}
