// SPDX-License-Identifier: Apache-2.0
pragma solidity 0.8.28;

import {Test} from "forge-std/Test.sol";
import {Digi} from "../src/Digi.sol";
import {SeedStore} from "../src/SeedStore.sol";

/// @dev Shared setup: builds a seed pool of distinct seeds and deploys Digi on top of it.
abstract contract Base is Test {
    uint16 internal constant GEN = 1;
    uint256 internal constant PRICE = 0.01 ether;
    uint64 internal constant HOLD = 14 days;
    uint256 internal constant MAX_PER_TX = 5;
    string internal constant BASE = "ipfs://bafytest/";

    address internal admin = makeAddr("admin");
    address internal card = makeAddr("card");
    address internal alice = makeAddr("alice");
    address internal bob = makeAddr("bob");

    Digi internal digi;
    bytes internal poolBytes;
    mapping(uint32 seed => bool) internal inPool;

    /// @dev Seed i of the test pool. Distinct for distinct i (odd multiplier is a bijection on uint32).
    function poolSeed(uint256 i) internal pure returns (uint32) {
        unchecked {
            // forge-lint: disable-next-line(unsafe-typecast)
            return uint32(i) * 2654435761 + 0x00c0ffee;
        }
    }

    function writePool(uint256 size) internal returns (address[] memory chunks) {
        delete poolBytes;
        uint256 n = (size + SeedStore.SEEDS_PER_CHUNK - 1) / SeedStore.SEEDS_PER_CHUNK;
        chunks = new address[](n);
        uint256 done;
        for (uint256 c; c < n; ++c) {
            uint256 take = size - done > SeedStore.SEEDS_PER_CHUNK ? SeedStore.SEEDS_PER_CHUNK : size - done;
            bytes memory part = new bytes(take * 4);
            for (uint256 i; i < take; ++i) {
                uint32 s = poolSeed(done + i);
                inPool[s] = true;
                part[i * 4] = bytes1(uint8(s >> 24));
                part[i * 4 + 1] = bytes1(uint8(s >> 16));
                part[i * 4 + 2] = bytes1(uint8(s >> 8));
                part[i * 4 + 3] = bytes1(uint8(s));
            }
            chunks[c] = SeedStore.write(part);
            poolBytes = bytes.concat(poolBytes, part);
            done += take;
        }
    }

    /// @dev Step 2 of a spawn: move two blocks on and deliver everything that is waiting.
    function settle(Digi d) internal {
        vm.roll(block.number + 2);
        d.deliver(type(uint256).max);
    }

    /// @dev Same, with the block hash the draw will use chosen by the test.
    function settleWith(Digi d, bytes32 h) internal {
        uint256 ready = block.number + 1;
        vm.roll(block.number + 2);
        vm.setBlockhash(ready, h);
        d.deliver(type(uint256).max);
    }

    function deploy(uint256 size) internal returns (Digi d) {
        address[] memory chunks = writePool(size);
        d = new Digi(admin, GEN, BASE, chunks, PRICE, HOLD, MAX_PER_TX);
        vm.startPrank(admin);
        d.setOpen(true);
        d.setCardSpawner(card);
        d.setCardAllowance(type(uint256).max);
        vm.stopPrank();
        vm.deal(alice, 1000 ether);
        vm.deal(bob, 1000 ether);
        vm.deal(card, 1000 ether);
    }
}
