// SPDX-License-Identifier: Apache-2.0
pragma solidity 0.8.28;

/// @title SeedStore
/// @notice Writes a list of 4-byte seeds into the code of a small data contract, and reads them back.
/// @dev The data contract's code is one zero byte (STOP) followed by the seeds. It has no functions and cannot be
///      called into doing anything, so what it holds cannot change. Used by the deploy script and the tests to
///      write, and by Digi to read.
library SeedStore {
    /// @dev Seeds per data contract. 6000 seeds are 24,000 bytes, under the 24,576 byte contract size limit.
    uint256 internal constant SEEDS_PER_CHUNK = 6000;

    error SeedStoreBadLength();
    error SeedStoreWriteFailed();

    /// @notice Deploys one data contract holding `seeds` (4 bytes each, big endian, back to back).
    function write(bytes memory seeds) internal returns (address chunk) {
        uint256 len = seeds.length;
        if (len == 0 || len % 4 != 0 || len > SEEDS_PER_CHUNK * 4) revert SeedStoreBadLength();
        // init code: copy everything after these 12 bytes into memory and return it as the contract's code
        // casting to uint16 is safe because len is at most 24,000
        // forge-lint: disable-next-line(unsafe-typecast)
        bytes memory init = abi.encodePacked(hex"61", uint16(len + 1), hex"80600c6000396000f3", hex"00", seeds);
        assembly ("memory-safe") {
            chunk := create(0, add(init, 0x20), mload(init))
        }
        if (chunk == address(0)) revert SeedStoreWriteFailed();
    }

    /// @notice How many seeds a data contract holds. Reverts if the code is not shaped like one.
    function count(address chunk) internal view returns (uint256) {
        uint256 size = chunk.code.length;
        if (size < 5 || (size - 1) % 4 != 0) revert SeedStoreBadLength();
        bytes1 first;
        assembly ("memory-safe") {
            let p := mload(0x40)
            mstore(p, 0)
            extcodecopy(chunk, p, 0, 1)
            first := mload(p)
        }
        if (first != 0x00) revert SeedStoreBadLength();
        return (size - 1) / 4;
    }

    /// @notice All the seed bytes of a data contract, without the leading zero byte.
    function readAll(address chunk) internal view returns (bytes memory data) {
        uint256 len = chunk.code.length - 1;
        data = new bytes(len);
        assembly ("memory-safe") {
            extcodecopy(chunk, add(data, 0x20), 1, len)
        }
    }

    /// @notice The seed at position `i` of a data contract.
    function read(address chunk, uint256 i) internal view returns (uint32 seed) {
        assembly ("memory-safe") {
            mstore(0x00, 0)
            // write the 4 bytes to the low end of the word at 0x00
            extcodecopy(chunk, 0x1c, add(1, mul(i, 4)), 4)
            seed := mload(0x00)
        }
    }
}
