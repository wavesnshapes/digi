// SPDX-License-Identifier: Apache-2.0
pragma solidity 0.8.28;

import {SeedStore} from "../src/SeedStore.sol";

/// @dev One transaction that writes one chunk of the pool. It exists only so the write is an ordinary contract
///      creation a deploy tool can broadcast. It holds nothing and can do nothing afterward.
contract SeedChunkWriter {
    address public immutable chunk;

    constructor(bytes memory seeds) {
        chunk = SeedStore.write(seeds);
    }
}
