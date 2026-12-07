// SPDX-License-Identifier: Apache-2.0
pragma solidity ^0.8.20;

import {TestnetTapeFactory, TestnetTapeProcessor} from "../src/TestnetTapeAdapter.sol";
import {TapePolicyVault} from "../src/TapePolicyVault.sol";

interface VmAdapter {
    function chainId(uint256 chainId) external;
    function deal(address account, uint256 amount) external;
    function prank(address caller) external;
}

contract TestnetTapeAdapterTest {
    VmAdapter private constant vm = VmAdapter(address(uint160(uint256(keccak256("hevm cheat code")))));

    function testAllVectorsAndRealVaultPayment() public {
        vm.chainId(1952);
        TestnetTapeFactory factory = new TestnetTapeFactory();
        TestnetTapeProcessor processor = factory.processor();
        require(factory.isCPU(address(processor)), "registered");
        for (uint256 bits = 0; bits < 64; ++bits) {
            bool trusted = bits & 1 != 0;
            bool reviewed = bits & 2 != 0;
            bool trustedCap = bits & 4 != 0;
            bool reviewedCap = bits & 8 != 0;
            bool budget = bits & 16 != 0;
            bool active = bits & 32 != 0;
            bool expected = active && budget && ((trusted && trustedCap) || (reviewed && reviewedCap));
            bytes memory output = processor.eval(1, abi.encodePacked(bytes1(uint8(bits))));
            require(output.length == 1 && (output[0] == bytes1(0x01)) == expected, "netlist vector");
        }
        require(processor.eval(1, hex"")[0] == bytes1(0x00), "missing input reads zero");
        require(processor.eval(1, hex"3fff")[0] == bytes1(0x01), "extra input ignored");

        address agent = address(0xA11CE);
        address payee = address(0xB0B);
        TapePolicyVault vault = new TapePolicyVault(
            address(factory), address(processor), 1, address(0), agent, payee, 2, 0.02 ether, 0.005 ether, 0.05 ether
        );
        vm.deal(address(this), 0.04 ether);
        (bool funded,) = address(vault).call{value: 0.04 ether}("");
        require(funded, "funded");
        (uint8 flags, bool circuitAllows, bool mirrorAllows) = vault.preview(payee, 0.01 ether);
        require(flags == 53 && circuitAllows && mirrorAllows, "allowed by both");
        vm.prank(agent);
        vault.spend(payee, 0.01 ether);
        require(payee.balance == 0.01 ether, "paid on testnet-compatible circuit");
        (, circuitAllows, mirrorAllows) = vault.preview(payee, 0.03 ether);
        require(!circuitAllows && !mirrorAllows, "cap denied");
    }
}
