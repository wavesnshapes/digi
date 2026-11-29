// SPDX-License-Identifier: Apache-2.0
pragma solidity 0.8.28;

import {Base} from "./Base.t.sol";
import {Vm} from "forge-std/Vm.sol";
import {Digi} from "../src/Digi.sol";
import {SeedStore} from "../src/SeedStore.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {IERC721Errors} from "@openzeppelin/contracts/interfaces/draft-IERC6093.sol";

contract RejectsEther {
    receive() external payable {
        revert("no");
    }
}

contract DigiTest is Base {
    event Spawned(uint256 indexed tokenId, address indexed to, uint32 seed, uint64 heldUntil);

    function setUp() public {
        digi = deploy(40);
    }

    // ---------------------------------------------------------------- deploy

    function test_deploy_fixedValues() public view {
        assertEq(digi.name(), "digi");
        assertEq(digi.symbol(), "DIGI");
        assertEq(digi.GENERATOR_VERSION(), GEN);
        assertEq(digi.MAX_SUPPLY(), 40);
        assertEq(digi.CARD_HOLD(), HOLD);
        assertEq(digi.MAX_PER_TX(), MAX_PER_TX);
        assertEq(digi.baseURI(), BASE);
        assertEq(digi.SEED_POOL_HASH(), keccak256(poolBytes));
        assertEq(digi.owner(), admin);
        assertEq(digi.price(), PRICE);
        assertEq(digi.totalSupply(), 0);
        assertEq(digi.seedChunks().length, 1);
    }

    function test_deploy_multiChunkPool() public {
        Digi d = deploy(SeedStore.SEEDS_PER_CHUNK + 7);
        assertEq(d.MAX_SUPPLY(), SeedStore.SEEDS_PER_CHUNK + 7);
        assertEq(d.SEED_POOL_HASH(), keccak256(poolBytes));
        assertEq(d.seedChunks().length, 2);
    }

    function test_deploy_revertsOnEmptyPool() public {
        vm.expectRevert(Digi.EmptySeedPool.selector);
        new Digi(admin, GEN, BASE, new address[](0), PRICE, HOLD, MAX_PER_TX);
    }

    function test_deploy_revertsOnPartialChunkBeforeLast() public {
        address[] memory chunks = new address[](2);
        chunks[0] = SeedStore.write(hex"0000000100000002");
        chunks[1] = SeedStore.write(hex"00000003");
        vm.expectRevert(abi.encodeWithSelector(Digi.BadSeedChunk.selector, 0));
        new Digi(admin, GEN, BASE, chunks, PRICE, HOLD, MAX_PER_TX);
    }

    function test_deploy_revertsOnChunkThatIsNotSeedData() public {
        address[] memory chunks = new address[](1);
        chunks[0] = address(this); // real code, not a data contract
        vm.expectRevert(SeedStore.SeedStoreBadLength.selector);
        new Digi(admin, GEN, BASE, chunks, PRICE, HOLD, MAX_PER_TX);
        chunks[0] = makeAddr("no code");
        vm.expectRevert(SeedStore.SeedStoreBadLength.selector);
        new Digi(admin, GEN, BASE, chunks, PRICE, HOLD, MAX_PER_TX);
    }

    function test_deploy_revertsOnHoldTooLong() public {
        address[] memory chunks = writePool(3);
        vm.expectRevert(Digi.HoldTooLong.selector);
        new Digi(admin, GEN, BASE, chunks, PRICE, 180 days + 1, MAX_PER_TX);
    }

    function test_deploy_revertsOnBadMaxPerTx() public {
        address[] memory chunks = writePool(3);
        vm.expectRevert(Digi.BadMaxPerTx.selector);
        new Digi(admin, GEN, BASE, chunks, PRICE, HOLD, 0);
        vm.expectRevert(Digi.BadMaxPerTx.selector);
        new Digi(admin, GEN, BASE, chunks, PRICE, HOLD, 256);
    }

    function test_seedStore_rejectsBadData() public {
        vm.expectRevert(SeedStore.SeedStoreBadLength.selector);
        this.writeExt(hex"");
        vm.expectRevert(SeedStore.SeedStoreBadLength.selector);
        this.writeExt(hex"010203");
        vm.expectRevert(SeedStore.SeedStoreBadLength.selector);
        this.writeExt(new bytes(SeedStore.SEEDS_PER_CHUNK * 4 + 4));
    }

    function writeExt(bytes memory b) external returns (address) {
        return SeedStore.write(b);
    }

    // ---------------------------------------------------------------- spawn

    function test_spawn_mintsAndRecordsSeed() public {
        vm.prank(alice);
        digi.spawn{value: PRICE}(1);
        settle(digi);
        assertEq(digi.ownerOf(1), alice);
        assertEq(digi.totalSupply(), 1);
        uint32 seed = digi.seedOf(1);
        assertTrue(inPool[seed]);
        assertEq(digi.heldUntil(1), 0);
        (address o, uint32 s, uint16 g, uint64 h) = digi.digi(1);
        assertEq(o, alice);
        assertEq(s, seed);
        assertEq(g, GEN);
        assertEq(h, 0);
        assertEq(address(digi).balance, PRICE);
    }

    function test_spawn_emitsSpawned() public {
        vm.recordLogs();
        vm.prank(card);
        digi.spawnHeld(bob, 1);
        settle(digi);
        Vm.Log[] memory logs = vm.getRecordedLogs();
        bool found;
        for (uint256 i; i < logs.length; ++i) {
            if (logs[i].topics[0] != Spawned.selector) continue;
            found = true;
            assertEq(uint256(logs[i].topics[1]), 1);
            assertEq(address(uint160(uint256(logs[i].topics[2]))), bob);
            (uint32 seed, uint64 until) = abi.decode(logs[i].data, (uint32, uint64));
            assertEq(seed, digi.seedOf(1));
            assertEq(until, digi.heldUntil(1));
        }
        assertTrue(found);
    }

    function test_spawn_revertsWhenClosed() public {
        vm.prank(admin);
        digi.setOpen(false);
        vm.prank(alice);
        vm.expectRevert(Digi.SpawnClosed.selector);
        digi.spawn{value: PRICE}(1);
        vm.prank(card);
        vm.expectRevert(Digi.SpawnClosed.selector);
        digi.spawnHeld(bob, 1);
    }

    function test_spawn_revertsOnWrongPayment() public {
        vm.startPrank(alice);
        vm.expectRevert(abi.encodeWithSelector(Digi.WrongPayment.selector, PRICE, PRICE - 1));
        digi.spawn{value: PRICE - 1}(1);
        vm.expectRevert(abi.encodeWithSelector(Digi.WrongPayment.selector, PRICE, PRICE + 1));
        digi.spawn{value: PRICE + 1}(1);
        vm.expectRevert(abi.encodeWithSelector(Digi.WrongPayment.selector, 2 * PRICE, PRICE));
        digi.spawn{value: PRICE}(2);
        vm.stopPrank();
    }

    function test_spawn_revertsOnBadQuantity() public {
        vm.startPrank(alice);
        vm.expectRevert(Digi.BadQuantity.selector);
        digi.spawn(0);
        vm.expectRevert(Digi.BadQuantity.selector);
        digi.spawn{value: PRICE * (MAX_PER_TX + 1)}(MAX_PER_TX + 1);
        vm.stopPrank();
    }

    function test_spawn_wholePoolExactlyOnce() public {
        for (uint256 i; i < 8; ++i) {
            vm.prank(alice);
            digi.spawn{value: PRICE * 5}(5);
            settleWith(digi, keccak256(abi.encode("r", i)));
        }
        assertEq(digi.totalSupply(), 40);
        // every pool seed was handed out exactly once
        bool[] memory seen = new bool[](40);
        for (uint256 id = 1; id <= 40; ++id) {
            uint32 s = digi.seedOf(id);
            bool found;
            for (uint256 i; i < 40; ++i) {
                if (poolSeed(i) == s) {
                    assertFalse(seen[i], "seed handed out twice");
                    seen[i] = true;
                    found = true;
                    break;
                }
            }
            assertTrue(found, "seed not from the pool");
        }
        vm.prank(alice);
        vm.expectRevert(Digi.SoldOut.selector);
        digi.spawn{value: PRICE}(1);
    }

    function test_spawn_cannotCrossTheCap() public {
        Digi d = deploy(3);
        vm.startPrank(alice);
        d.spawn{value: PRICE * 2}(2);
        settle(d);
        vm.expectRevert(Digi.SoldOut.selector);
        d.spawn{value: PRICE * 2}(2);
        d.spawn{value: PRICE}(1);
        settle(d);
        vm.stopPrank();
        assertEq(d.totalSupply(), 3);
    }

    function test_spawn_drawsAcrossChunks() public {
        Digi d = deploy(SeedStore.SEEDS_PER_CHUNK + 50);
        bool sawSecondChunk;
        for (uint256 i; i < 400 && !sawSecondChunk; ++i) {
            vm.prank(alice);
            d.spawn{value: PRICE}(1);
            settleWith(d, bytes32(i + 1));
            uint32 s = d.seedOf(i + 1);
            assertTrue(inPool[s]);
            for (uint256 j = SeedStore.SEEDS_PER_CHUNK; j < SeedStore.SEEDS_PER_CHUNK + 50; ++j) {
                if (poolSeed(j) == s) sawSecondChunk = true;
            }
        }
        assertTrue(sawSecondChunk, "never drew from the second chunk");
    }

    function test_spawn_toContractWithoutReceiverWorks() public {
        // _mint is used on purpose: no receiver callback
        RejectsEther r = new RejectsEther();
        vm.deal(address(r), 1 ether);
        vm.prank(address(r));
        digi.spawn{value: PRICE}(1);
        settle(digi);
        assertEq(digi.ownerOf(1), address(r));
    }

    function test_plainEtherIsRejected() public {
        vm.prank(alice);
        (bool ok,) = address(digi).call{value: 1 ether}("");
        assertFalse(ok);
    }

    // ---------------------------------------------------------------- the two steps

    address internal constant HISTORY = 0x0000F90827F1C53a10cb7A02335B175320002935;

    event OrderRescheduled(uint256 indexed orderId, uint256 readyBlock);

    function test_order_paysButMintsNothingYet() public {
        vm.prank(alice);
        uint256 id = digi.spawn{value: PRICE * 2}(2);
        assertEq(id, 1);
        assertEq(digi.orderCount(), 1);
        assertEq(digi.lastDelivered(), 0);
        assertEq(digi.pending(), 2);
        assertEq(digi.totalSupply(), 0);
        assertEq(digi.balanceOf(alice), 0);
        assertEq(address(digi).balance, PRICE * 2);
        (address to, uint256 quantity, uint256 readyBlock, uint64 until) = digi.orderOf(1);
        assertEq(to, alice);
        assertEq(quantity, 2);
        assertEq(readyBlock, block.number + 1);
        assertEq(until, 0);
    }

    function test_deliver_notBeforeTwoBlocksOn() public {
        vm.prank(alice);
        digi.spawn{value: PRICE}(1);
        assertEq(digi.deliver(10), 0); // same block
        vm.roll(block.number + 1);
        assertEq(digi.deliver(10), 0); // the block whose hash is needed is still being made
        assertEq(digi.totalSupply(), 0);
        vm.roll(block.number + 1);
        assertEq(digi.deliver(10), 1);
        assertEq(digi.ownerOf(1), alice);
        assertEq(digi.pending(), 0);
        assertEq(digi.lastDelivered(), 1);
        (address to,,,) = digi.orderOf(1);
        assertEq(to, address(0));
        // nothing left: a second call does nothing
        assertEq(digi.deliver(10), 0);
        assertEq(digi.totalSupply(), 1);
    }

    function test_deliver_anyoneCanAndItGoesToTheBuyer() public {
        vm.prank(alice);
        digi.spawn{value: PRICE}(1);
        vm.roll(block.number + 2);
        vm.prank(makeAddr("stranger"));
        digi.deliver(1);
        assertEq(digi.ownerOf(1), alice);
    }

    function test_deliver_oldestFirstInBatches() public {
        vm.prank(alice);
        digi.spawn{value: PRICE * 2}(2);
        vm.prank(bob);
        digi.spawn{value: PRICE}(1);
        vm.roll(block.number + 1);
        vm.prank(alice);
        digi.spawn{value: PRICE}(1); // placed a block later
        vm.roll(block.number + 1);
        assertEq(digi.deliver(0), 0);
        assertEq(digi.deliver(1), 1);
        assertEq(digi.ownerOf(1), alice);
        assertEq(digi.ownerOf(2), alice);
        assertEq(digi.totalSupply(), 2);
        // the third order is not ready yet, so only the second goes
        assertEq(digi.deliver(5), 1);
        assertEq(digi.ownerOf(3), bob);
        assertEq(digi.pending(), 1);
        vm.roll(block.number + 1);
        assertEq(digi.deliver(5), 1);
        assertEq(digi.ownerOf(4), alice);
    }

    /// When, by whom and in what batches delivery happens does not change what anyone gets.
    function testFuzz_deliver_timingCannotChangeTheOutcome(uint8 wait, uint8 batch, bytes32 h1, bytes32 h2) public {
        vm.assume(h1 != bytes32(0) && h2 != bytes32(0));
        uint256 b0 = block.number;
        vm.prank(alice);
        digi.spawn{value: PRICE * 3}(3);
        vm.roll(b0 + 1);
        vm.prank(bob);
        digi.spawn{value: PRICE * 2}(2);
        vm.prank(card);
        digi.spawnHeld(bob, 1);
        vm.roll(b0 + 3);
        vm.setBlockhash(b0 + 1, h1);
        vm.setBlockhash(b0 + 2, h2);

        uint256 snap = vm.snapshotState();
        digi.deliver(type(uint256).max);
        uint32[6] memory want;
        for (uint256 i; i < 6; ++i) {
            want[i] = digi.seedOf(i + 1);
        }
        vm.revertToState(snap);

        // later (inside the 256 block window), someone else, small batches
        vm.roll(b0 + 3 + bound(wait, 0, 250));
        vm.setBlockhash(b0 + 1, h1);
        vm.setBlockhash(b0 + 2, h2);
        uint256 step = bound(batch, 1, 3);
        vm.startPrank(bob);
        while (digi.lastDelivered() < 3) {
            digi.deliver(step);
        }
        vm.stopPrank();
        for (uint256 i; i < 6; ++i) {
            assertEq(digi.seedOf(i + 1), want[i]);
        }
        assertEq(digi.ownerOf(1), alice);
        assertEq(digi.ownerOf(4), bob);
        assertEq(digi.heldUntil(6), digi.heldUntil(6));
        assertGt(digi.heldUntil(6), 0);
        assertEq(digi.heldUntil(5), 0);
    }

    function test_deliver_drawFollowsTheBlockHash() public {
        // the same order under different block hashes gets different digis (40 seeds, 8 hashes)
        vm.prank(alice);
        digi.spawn{value: PRICE}(1);
        uint256 snap = vm.snapshotState();
        uint256 distinct;
        uint32 first;
        for (uint256 i; i < 8; ++i) {
            settleWith(digi, keccak256(abi.encode(i)));
            uint32 s = digi.seedOf(1);
            if (i == 0) first = s;
            else if (s != first) ++distinct;
            vm.revertToState(snap);
        }
        assertGt(distinct, 0);
    }

    function test_deliver_reschedulesWhenTheHashIsGone() public {
        vm.prank(alice);
        digi.spawn{value: PRICE}(1);
        vm.prank(bob);
        digi.spawn{value: PRICE}(1);
        vm.roll(block.number + 300); // past the 256 block window, and no history contract here
        vm.expectEmit(true, false, false, true, address(digi));
        emit OrderRescheduled(1, block.number + 1);
        assertEq(digi.deliver(10), 0);
        (,, uint256 readyBlock,) = digi.orderOf(1);
        assertEq(readyBlock, block.number + 1);
        assertEq(digi.totalSupply(), 0);
        assertEq(digi.pending(), 2);
        // the queue waits behind it, then both go, the second one after its own reschedule
        vm.roll(block.number + 2);
        assertEq(digi.deliver(10), 1);
        assertEq(digi.ownerOf(1), alice);
        vm.roll(block.number + 2);
        assertEq(digi.deliver(10), 1);
        assertEq(digi.ownerOf(2), bob);
    }

    function test_deliver_usesTheHistoryContractPastTheWindow() public {
        uint256 ready = block.number + 1;
        bytes32 h = keccak256("a block hash");
        vm.prank(alice);
        digi.spawn{value: PRICE}(1);
        uint256 snap = vm.snapshotState();
        settleWith(digi, h);
        uint32 want = digi.seedOf(1);
        vm.revertToState(snap);

        vm.roll(block.number + 5000);
        vm.mockCall(HISTORY, abi.encode(ready), abi.encode(h));
        assertEq(digi.deliver(10), 1);
        assertEq(digi.seedOf(1), want);
    }

    function test_deliver_ignoresABrokenHistoryContract() public {
        vm.prank(alice);
        digi.spawn{value: PRICE}(1);
        uint256 ready = block.number + 1;
        vm.roll(block.number + 5000);
        vm.mockCallRevert(HISTORY, abi.encode(ready), "no");
        assertEq(digi.deliver(10), 0);
        vm.clearMockedCalls();
        vm.mockCall(HISTORY, abi.encode(block.number + 1), hex"1234"); // wrong size answer
        vm.roll(block.number + 300);
        assertEq(digi.deliver(10), 0);
        vm.clearMockedCalls();
        vm.roll(block.number + 2);
        assertEq(digi.deliver(10), 1);
    }

    function test_order_pendingCountsAgainstTheCap() public {
        Digi d = deploy(3);
        vm.startPrank(alice);
        d.spawn{value: PRICE * 2}(2);
        vm.expectRevert(Digi.SoldOut.selector);
        d.spawn{value: PRICE * 2}(2);
        d.spawn{value: PRICE}(1);
        vm.expectRevert(Digi.SoldOut.selector);
        d.spawn{value: PRICE}(1);
        vm.stopPrank();
        settle(d);
        assertEq(d.totalSupply(), 3);
        assertEq(d.pending(), 0);
    }

    function test_deliver_worksAfterCloseAndWithNoAdmin() public {
        vm.prank(alice);
        digi.spawn{value: PRICE}(1);
        vm.startPrank(admin);
        digi.setOpen(false);
        digi.withdraw(payable(admin));
        digi.renounceOwnership();
        vm.stopPrank();
        settle(digi);
        assertEq(digi.ownerOf(1), alice);
    }

    function test_order_isEmitted() public {
        vm.expectEmit(true, true, false, true, address(digi));
        emit Ordered(1, bob, 2, block.number + 1, uint64(block.timestamp + HOLD));
        vm.prank(card);
        digi.spawnHeld(bob, 2);
    }

    event Ordered(uint256 indexed orderId, address indexed to, uint256 quantity, uint256 readyBlock, uint64 heldUntil);

    // ---------------------------------------------------------------- reading

    function test_tokenURI_isBasePlusSeedHex() public {
        vm.prank(alice);
        digi.spawn{value: PRICE}(1);
        settle(digi);
        uint32 seed = digi.seedOf(1);
        string memory hex8 = vm.toString(abi.encodePacked(seed)); // "0x" + 8 lowercase hex digits
        bytes memory b = bytes(hex8);
        bytes memory tail = new bytes(8);
        for (uint256 i; i < 8; ++i) {
            tail[i] = b[i + 2];
        }
        assertEq(digi.tokenURI(1), string.concat(BASE, string(tail), ".json"));
    }

    function test_reads_revertForMissingToken() public {
        vm.expectRevert(abi.encodeWithSelector(IERC721Errors.ERC721NonexistentToken.selector, 1));
        digi.seedOf(1);
        vm.expectRevert(abi.encodeWithSelector(IERC721Errors.ERC721NonexistentToken.selector, 1));
        digi.heldUntil(1);
        vm.expectRevert(abi.encodeWithSelector(IERC721Errors.ERC721NonexistentToken.selector, 1));
        digi.digi(1);
        vm.expectRevert(abi.encodeWithSelector(IERC721Errors.ERC721NonexistentToken.selector, 1));
        digi.tokenURI(1);
    }

    function test_supportsInterface() public view {
        assertTrue(digi.supportsInterface(0x80ac58cd)); // ERC-721
        assertTrue(digi.supportsInterface(0x5b5e139f)); // ERC-721 metadata
        assertTrue(digi.supportsInterface(0x01ffc9a7)); // ERC-165
    }

    // ---------------------------------------------------------------- fixed at spawn

    function test_tokenDataSurvivesEverything() public {
        vm.prank(alice);
        digi.spawn{value: PRICE}(1);
        settle(digi);
        vm.prank(card);
        digi.spawnHeld(bob, 1);
        settle(digi);
        uint32 s1 = digi.seedOf(1);
        uint32 s2 = digi.seedOf(2);
        uint64 h2 = digi.heldUntil(2);
        string memory u1 = digi.tokenURI(1);
        string memory u2 = digi.tokenURI(2);

        // every admin action there is
        vm.startPrank(admin);
        digi.setPrice(5 ether);
        digi.setOpen(false);
        digi.setCardSpawner(address(0xdead));
        digi.setCardAllowance(0);
        digi.withdraw(payable(admin));
        digi.transferOwnership(bob);
        vm.stopPrank();
        vm.prank(bob);
        digi.acceptOwnership();
        // transfers, time, more spawns
        vm.prank(alice);
        digi.transferFrom(alice, bob, 1);
        vm.warp(block.timestamp + 365 days);
        vm.prank(bob);
        digi.transferFrom(bob, alice, 2);
        vm.prank(bob);
        digi.renounceOwnership();

        assertEq(digi.seedOf(1), s1);
        assertEq(digi.seedOf(2), s2);
        assertEq(digi.heldUntil(2), h2);
        assertEq(digi.tokenURI(1), u1);
        assertEq(digi.tokenURI(2), u2);
        assertEq(digi.GENERATOR_VERSION(), GEN);
        assertEq(digi.baseURI(), BASE);
        assertEq(digi.SEED_POOL_HASH(), keccak256(poolBytes));
    }

    // ---------------------------------------------------------------- the hold

    function test_hold_setOnlyOnCardSpawns() public {
        vm.prank(card);
        digi.spawnHeld(bob, 2);
        settle(digi);
        assertEq(digi.ownerOf(1), bob);
        assertEq(digi.heldUntil(1), block.timestamp + HOLD);
        assertEq(digi.heldUntil(2), block.timestamp + HOLD);
        vm.prank(alice);
        digi.spawn{value: PRICE}(1);
        settle(digi);
        assertEq(digi.heldUntil(3), 0);
    }

    function test_hold_blocksEveryWayOut() public {
        vm.prank(card);
        digi.spawnHeld(bob, 1);
        settle(digi);
        uint64 until = digi.heldUntil(1);
        bytes memory err = abi.encodeWithSelector(Digi.TokenHeld.selector, 1, until);

        vm.startPrank(bob);
        vm.expectRevert(err);
        digi.transferFrom(bob, alice, 1);
        vm.expectRevert(err);
        digi.safeTransferFrom(bob, alice, 1);
        vm.expectRevert(err);
        digi.safeTransferFrom(bob, alice, 1, "");
        digi.approve(alice, 1);
        digi.setApprovalForAll(card, true);
        vm.stopPrank();
        vm.prank(alice);
        vm.expectRevert(err);
        digi.transferFrom(bob, alice, 1);
        vm.prank(card);
        vm.expectRevert(err);
        digi.transferFrom(bob, card, 1);
        // not the admin either
        vm.prank(admin);
        vm.expectRevert();
        digi.transferFrom(bob, admin, 1);

        vm.warp(until - 1);
        vm.prank(bob);
        vm.expectRevert(err);
        digi.transferFrom(bob, alice, 1);
        assertEq(digi.ownerOf(1), bob);
    }

    function test_hold_endsOnTime() public {
        vm.prank(card);
        digi.spawnHeld(bob, 1);
        settle(digi);
        vm.warp(digi.heldUntil(1));
        vm.prank(bob);
        digi.transferFrom(bob, alice, 1);
        assertEq(digi.ownerOf(1), alice);
        // and it stays free afterward
        vm.prank(alice);
        digi.transferFrom(alice, bob, 1);
    }

    function test_hold_onlyCardSpawner() public {
        vm.prank(alice);
        vm.expectRevert(Digi.NotCardSpawner.selector);
        digi.spawnHeld(alice, 1);
        vm.deal(admin, 1 ether);
        vm.prank(admin);
        vm.expectRevert(Digi.NotCardSpawner.selector);
        digi.spawnHeld(alice, 1);
        // removing the card spawner turns the path off
        vm.prank(admin);
        digi.setCardSpawner(address(0));
        vm.prank(card);
        vm.expectRevert(Digi.NotCardSpawner.selector);
        digi.spawnHeld(alice, 1);
    }

    function test_card_zeroAddressRefused() public {
        vm.prank(card);
        vm.expectRevert(Digi.ZeroAddress.selector);
        digi.spawnHeld(address(0), 1);
    }

    function test_card_sendsNoEther() public {
        vm.prank(card);
        (bool ok,) = address(digi).call{value: PRICE}(abi.encodeCall(Digi.spawnHeld, (bob, 1)));
        assertFalse(ok, "spawnHeld must not take ether");
        vm.prank(card);
        digi.spawnHeld(bob, 1);
        settle(digi);
        assertEq(address(digi).balance, 0);
    }

    function test_card_allowanceIsUsedUpAndCaps() public {
        vm.prank(admin);
        digi.setCardAllowance(3);
        vm.startPrank(card);
        digi.spawnHeld(bob, 2);
        settle(digi);
        assertEq(digi.cardAllowance(), 1);
        vm.expectRevert(Digi.CardAllowanceUsedUp.selector);
        digi.spawnHeld(bob, 2);
        digi.spawnHeld(bob, 1);
        settle(digi);
        assertEq(digi.cardAllowance(), 0);
        vm.expectRevert(Digi.CardAllowanceUsedUp.selector);
        digi.spawnHeld(bob, 1);
        vm.stopPrank();
        assertEq(digi.totalSupply(), 3);
        // a failed spawn does not eat allowance
        vm.startPrank(admin);
        digi.setCardAllowance(5);
        digi.setOpen(false);
        vm.stopPrank();
        vm.prank(card);
        vm.expectRevert(Digi.SpawnClosed.selector);
        digi.spawnHeld(bob, 1);
        assertEq(digi.cardAllowance(), 5);
    }

    function test_card_allowanceStartsAtZero() public {
        address[] memory chunks = writePool(3);
        Digi d = new Digi(admin, GEN, BASE, chunks, PRICE, HOLD, MAX_PER_TX);
        vm.startPrank(admin);
        d.setOpen(true);
        d.setCardSpawner(card);
        vm.stopPrank();
        vm.prank(card);
        vm.expectRevert(Digi.CardAllowanceUsedUp.selector);
        d.spawnHeld(bob, 1);
    }

    function test_card_cannotPassTheSupplyCap() public {
        Digi d = deploy(3);
        vm.startPrank(card);
        d.spawnHeld(bob, 2);
        settle(d);
        vm.expectRevert(Digi.SoldOut.selector);
        d.spawnHeld(bob, 2);
        vm.stopPrank();
    }

    function test_hold_zeroLengthHoldMeansNoHold() public {
        address[] memory chunks = writePool(3);
        Digi d = new Digi(admin, GEN, BASE, chunks, PRICE, 0, MAX_PER_TX);
        vm.startPrank(admin);
        d.setOpen(true);
        d.setCardSpawner(card);
        d.setCardAllowance(1);
        vm.stopPrank();
        vm.prank(card);
        d.spawnHeld(bob, 1);
        settle(d);
        vm.prank(bob);
        d.transferFrom(bob, alice, 1);
    }

    // ---------------------------------------------------------------- admin

    function test_admin_onlyOwner() public {
        bytes memory err = abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, alice);
        vm.startPrank(alice);
        vm.expectRevert(err);
        digi.setOpen(false);
        vm.expectRevert(err);
        digi.setPrice(0);
        vm.expectRevert(err);
        digi.setCardSpawner(alice);
        vm.expectRevert(err);
        digi.setCardAllowance(1);
        vm.expectRevert(err);
        digi.withdraw(payable(alice));
        vm.expectRevert(err);
        digi.renounceOwnership();
        vm.expectRevert(err);
        digi.transferOwnership(alice);
        vm.stopPrank();
    }

    function test_admin_priceChangeApplies() public {
        vm.prank(admin);
        digi.setPrice(1 ether);
        vm.startPrank(alice);
        vm.expectRevert(abi.encodeWithSelector(Digi.WrongPayment.selector, 1 ether, PRICE));
        digi.spawn{value: PRICE}(1);
        digi.spawn{value: 1 ether}(1);
        settle(digi);
        vm.stopPrank();
    }

    function test_admin_freeSpawnWhenPriceIsZero() public {
        vm.prank(admin);
        digi.setPrice(0);
        vm.prank(alice);
        digi.spawn(2);
        settle(digi);
        assertEq(digi.balanceOf(alice), 2);
    }

    function test_withdraw_sendsEverything() public {
        vm.prank(alice);
        digi.spawn{value: PRICE * 3}(3);
        settle(digi);
        address payable safe = payable(makeAddr("safe"));
        vm.prank(admin);
        digi.withdraw(safe);
        assertEq(safe.balance, PRICE * 3);
        assertEq(address(digi).balance, 0);
    }

    function test_withdraw_reverts() public {
        vm.prank(alice);
        digi.spawn{value: PRICE}(1);
        settle(digi);
        vm.startPrank(admin);
        vm.expectRevert(Digi.ZeroAddress.selector);
        digi.withdraw(payable(address(0)));
        RejectsEther r = new RejectsEther();
        vm.expectRevert(Digi.WithdrawFailed.selector);
        digi.withdraw(payable(address(r)));
        vm.stopPrank();
        assertEq(address(digi).balance, PRICE);
    }

    function test_ownership_twoStep() public {
        vm.prank(admin);
        digi.transferOwnership(bob);
        assertEq(digi.owner(), admin);
        vm.prank(bob);
        digi.acceptOwnership();
        assertEq(digi.owner(), bob);
    }

    function test_renounce_needsClosedAndEmpty() public {
        vm.prank(alice);
        digi.spawn{value: PRICE}(1);
        settle(digi);
        vm.startPrank(admin);
        vm.expectRevert(Digi.CloseAndWithdrawFirst.selector);
        digi.renounceOwnership();
        digi.setOpen(false);
        vm.expectRevert(Digi.CloseAndWithdrawFirst.selector);
        digi.renounceOwnership();
        digi.withdraw(payable(admin));
        digi.renounceOwnership();
        vm.stopPrank();
        assertEq(digi.owner(), address(0));
        // closed for good, tokens untouched and still transferable
        vm.prank(alice);
        vm.expectRevert(Digi.SpawnClosed.selector);
        digi.spawn{value: PRICE}(1);
        vm.prank(alice);
        digi.transferFrom(alice, bob, 1);
    }

    // ---------------------------------------------------------------- fuzz

    function testFuzz_spawn_payment(uint256 quantity, uint256 sent, uint256 price) public {
        quantity = bound(quantity, 1, MAX_PER_TX);
        price = bound(price, 0, 10 ether);
        sent = bound(sent, 0, 100 ether);
        vm.prank(admin);
        digi.setPrice(price);
        vm.prank(alice);
        if (sent != price * quantity) {
            vm.expectRevert(abi.encodeWithSelector(Digi.WrongPayment.selector, price * quantity, sent));
            digi.spawn{value: sent}(quantity);
            assertEq(digi.totalSupply(), 0);
        } else {
            digi.spawn{value: sent}(quantity);
            settle(digi);
            assertEq(digi.totalSupply(), quantity);
            assertEq(address(digi).balance, sent);
        }
    }

    function testFuzz_spawn_noRepeatsUnderAnyRandomness(uint256 salt, uint8 poolSize) public {
        uint256 size = bound(poolSize, 1, 60);
        Digi d = deploy(size);
        uint32[] memory got = new uint32[](size);
        for (uint256 i; i < size; ++i) {
            vm.prank(i % 2 == 0 ? alice : bob);
            d.spawn{value: PRICE}(1);
            settleWith(d, keccak256(abi.encode(salt, i)));
            got[i] = d.seedOf(i + 1);
            assertTrue(inPool[got[i]]);
            for (uint256 j; j < i; ++j) {
                assertTrue(got[j] != got[i], "repeat");
            }
        }
        vm.prank(alice);
        vm.expectRevert(Digi.SoldOut.selector);
        d.spawn{value: PRICE}(1);
    }

    function testFuzz_hold_expiry(uint64 hold, uint64 wait) public {
        hold = uint64(bound(hold, 1, 180 days));
        wait = uint64(bound(wait, 0, 400 days));
        address[] memory chunks = writePool(2);
        Digi d = new Digi(admin, GEN, BASE, chunks, PRICE, hold, MAX_PER_TX);
        vm.startPrank(admin);
        d.setOpen(true);
        d.setCardSpawner(card);
        d.setCardAllowance(1);
        vm.stopPrank();
        uint256 t0 = block.timestamp;
        vm.prank(card);
        d.spawnHeld(bob, 1);
        settle(d);
        assertEq(d.heldUntil(1), t0 + hold);
        vm.warp(t0 + wait);
        vm.prank(bob);
        if (wait < hold) {
            vm.expectRevert(abi.encodeWithSelector(Digi.TokenHeld.selector, 1, uint64(t0 + hold)));
            d.transferFrom(bob, alice, 1);
            assertEq(d.ownerOf(1), bob);
        } else {
            d.transferFrom(bob, alice, 1);
            assertEq(d.ownerOf(1), alice);
        }
    }

    function testFuzz_tokenURI_hex(uint32 seed) public {
        bytes memory raw = abi.encodePacked(seed);
        Digi d = new Digi(admin, GEN, "x/", _one(SeedStore.write(raw)), 0, 0, 1);
        vm.prank(admin);
        d.setOpen(true);
        d.spawn(1);
        settle(d);
        assertEq(d.seedOf(1), seed);
        bytes memory h = bytes(vm.toString(raw));
        bytes memory tail = new bytes(8);
        for (uint256 i; i < 8; ++i) {
            tail[i] = h[i + 2];
        }
        assertEq(d.tokenURI(1), string.concat("x/", string(tail), ".json"));
    }

    function _one(address a) private pure returns (address[] memory arr) {
        arr = new address[](1);
        arr[0] = a;
    }
}
