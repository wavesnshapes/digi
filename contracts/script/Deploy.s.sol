// SPDX-License-Identifier: Apache-2.0
pragma solidity 0.8.28;

import {Script, console2} from "forge-std/Script.sol";
import {Digi} from "../src/Digi.sol";
import {SeedStore} from "../src/SeedStore.sol";
import {SeedChunkWriter} from "./SeedChunkWriter.sol";

/// @notice Deploys the seed pool and the digi contract. Everything comes from the environment, nothing is
///         hard-coded, and the spawn starts closed.
///
///   DIGI_OWNER              who runs the spawn and withdraws (a multisig on mainnet)
///   DIGI_BASE_URI           where token media lives, for example ipfs://<cid>/   (fixed forever)
///   DIGI_SEEDS_FILE         file under ./seeds with the pool as hex, 8 digits per seed (see make-seeds.mjs)
///   DIGI_GENERATOR_VERSION  the frozen generator version the seeds are for
///   DIGI_PRICE_WEI          starting price of one digi
///   DIGI_CARD_HOLD_SECONDS  hold on card spawns, at most 180 days     (fixed forever)
///   DIGI_MAX_PER_TX         most digis per spawn call                 (fixed forever)
///
///   forge script script/Deploy.s.sol --rpc-url $RPC_URL --broadcast --verify
contract Deploy is Script {
    function run() external returns (Digi digi) {
        address owner = vm.envAddress("DIGI_OWNER");
        string memory baseURI = vm.envString("DIGI_BASE_URI");
        bytes memory pool =
            vm.parseBytes(vm.trim(vm.readFile(string.concat("seeds/", vm.envString("DIGI_SEEDS_FILE")))));
        uint256 generatorVersion = vm.envUint("DIGI_GENERATOR_VERSION");
        uint256 price = vm.envUint("DIGI_PRICE_WEI");
        uint256 cardHold = vm.envUint("DIGI_CARD_HOLD_SECONDS");
        uint256 maxPerTx = vm.envUint("DIGI_MAX_PER_TX");

        require(pool.length != 0 && pool.length % 4 == 0, "seed pool: need 4 bytes per seed");
        require(generatorVersion != 0 && generatorVersion <= type(uint16).max, "bad generator version");
        require(cardHold <= type(uint64).max, "bad hold");
        _requireDistinct(pool);

        uint256 perChunk = SeedStore.SEEDS_PER_CHUNK * 4;
        uint256 n = (pool.length + perChunk - 1) / perChunk;
        address[] memory chunks = new address[](n);

        vm.startBroadcast();
        for (uint256 i; i < n; ++i) {
            uint256 start = i * perChunk;
            uint256 len = pool.length - start > perChunk ? perChunk : pool.length - start;
            bytes memory part = new bytes(len);
            for (uint256 j; j < len; ++j) {
                part[j] = pool[start + j];
            }
            chunks[i] = new SeedChunkWriter(part).chunk();
        }
        // forge-lint: disable-next-line(unsafe-typecast)
        digi = new Digi(owner, uint16(generatorVersion), baseURI, chunks, price, uint64(cardHold), maxPerTx);
        vm.stopBroadcast();

        require(digi.SEED_POOL_HASH() == keccak256(pool), "pool on chain does not match the file");
        require(digi.MAX_SUPPLY() == pool.length / 4, "supply does not match the file");

        console2.log("digi contract   ", address(digi));
        console2.log("chain id        ", block.chainid);
        console2.log("owner           ", digi.owner());
        console2.log("max supply      ", digi.MAX_SUPPLY());
        console2.log("seed pool hash  ", vm.toString(digi.SEED_POOL_HASH()));
        console2.log("price (wei)     ", digi.price());
        console2.log("card hold (s)   ", digi.CARD_HOLD());
        console2.log("spawn open      ", digi.open());
    }

    /// @dev Refuses a pool with the same seed twice. Only the script can afford this check, not the contract.
    function _requireDistinct(bytes memory pool) private pure {
        uint256 count = pool.length / 4;
        uint256 size = 1;
        while (size < count * 2) size <<= 1;
        uint256[] memory table = new uint256[](size); // seed + 1, open addressing
        for (uint256 i; i < count; ++i) {
            uint256 seed = (uint256(uint8(pool[i * 4])) << 24) | (uint256(uint8(pool[i * 4 + 1])) << 16)
                | (uint256(uint8(pool[i * 4 + 2])) << 8) | uint256(uint8(pool[i * 4 + 3]));
            uint256 slot = (seed * 2654435761) & (size - 1);
            while (table[slot] != 0) {
                require(table[slot] != seed + 1, "seed pool: the same seed appears twice");
                slot = (slot + 1) & (size - 1);
            }
            table[slot] = seed + 1;
        }
    }
}
