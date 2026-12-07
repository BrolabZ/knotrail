// SPDX-License-Identifier: Apache-2.0
pragma solidity ^0.8.20;

/// @notice A small TAP-02-compatible policy evaluator for X Layer testnet.
/// @dev This is OUR reference adapter, not a TapeOut deployment or NFT.
///      Its constructor rejects every chain except X Layer testnet (1952).
contract TestnetTapeProcessor {
    error WrongChain();
    error UnknownCircuit();
    error InvalidInput();

    uint256 public constant CIRCUIT_ID = 1;
    bytes internal constant POLICY_NETLIST =
        hex"0000000200000400000003000005000000080000090000000a0000060000000b00000b0000000c0000070000000d00000d";

    constructor() {
        if (block.chainid != 1952) revert WrongChain();
    }

    function circuitInfo(uint256 id) external pure returns (uint32 nIn, uint32 nOut, uint32 nState, uint32 gateCount) {
        if (id != CIRCUIT_ID) revert UnknownCircuit();
        return (6, 1, 0, 7);
    }

    function netlist(uint256 id) external pure returns (bytes memory) {
        if (id != CIRCUIT_ID) revert UnknownCircuit();
        return POLICY_NETLIST;
    }

    /// @dev Interpret each seven-byte NAND record and TAP-02's LSB-first input.
    ///      Only this pinned, seven-record circuit is exposed by this adapter.
    function eval(uint256 id, bytes calldata inputs) external pure returns (bytes memory) {
        if (id != CIRCUIT_ID) revert UnknownCircuit();
        uint8 inputByte = inputs.length == 0 ? 0 : uint8(inputs[0]);
        bool[15] memory signal;
        signal[1] = true;
        for (uint256 bit = 0; bit < 6; ++bit) {
            signal[bit + 2] = (inputByte & (uint8(1) << uint8(bit))) != 0;
        }
        bytes memory list = POLICY_NETLIST;
        for (uint256 gate = 0; gate < 7; ++gate) {
            uint256 offset = gate * 7;
            uint256 a = (uint256(uint8(list[offset + 1])) << 16) | (uint256(uint8(list[offset + 2])) << 8)
                | uint8(list[offset + 3]);
            uint256 b = (uint256(uint8(list[offset + 4])) << 16) | (uint256(uint8(list[offset + 5])) << 8)
                | uint8(list[offset + 6]);
            if (list[offset] != 0 || a >= 8 + gate || b >= 8 + gate) revert InvalidInput();
            signal[8 + gate] = !(signal[a] && signal[b]);
        }
        return abi.encodePacked(signal[14] ? bytes1(0x01) : bytes1(0x00));
    }
}

/// @notice Registry compatible with TapePolicyVault.isCPU for the testnet demo.
/// @dev Deploy once on chain 1952. The constructor creates the processor.
contract TestnetTapeFactory {
    TestnetTapeProcessor public immutable processor;

    constructor() {
        processor = new TestnetTapeProcessor();
    }

    function isCPU(address candidate) external view returns (bool) {
        return candidate == address(processor);
    }
}
