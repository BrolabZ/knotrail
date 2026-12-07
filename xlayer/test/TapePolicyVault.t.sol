// SPDX-License-Identifier: Apache-2.0
pragma solidity ^0.8.20;

import {TapePolicyVault} from "../src/TapePolicyVault.sol";

interface Vm {
    function prank(address caller) external;
    function warp(uint256 timestamp) external;
    function deal(address account, uint256 amount) external;
    function expectRevert(bytes4 selector) external;
    function expectRevert() external;
}

contract MockTapeFactory {
    address public cpu;

    function setCPU(address value) external {
        cpu = value;
    }

    function isCPU(address value) external view returns (bool) {
        return value == cpu;
    }
}

contract MockTapeProcessor {
    bool public faultAllowAll;
    bool public wrongNetlist;

    function setFaultAllowAll(bool value) external {
        faultAllowAll = value;
    }

    function setWrongNetlist(bool value) external {
        wrongNetlist = value;
    }

    function circuitInfo(uint256) external pure returns (uint32, uint32, uint32, uint32) {
        return (6, 1, 0, 7);
    }

    function netlist(uint256) external view returns (bytes memory) {
        if (wrongNetlist) return hex"00";
        return hex"0000000200000400000003000005000000080000090000000a0000060000000b00000b0000000c0000070000000d00000d";
    }

    function eval(uint256, bytes calldata inputs) external view returns (bytes memory) {
        if (faultAllowAll) return hex"01";
        uint8 flags = uint8(inputs[0]);
        bool trusted = (flags & 1) != 0 && (flags & 4) != 0;
        bool reviewed = (flags & 2) != 0 && (flags & 8) != 0;
        if ((flags & 16) != 0 && (flags & 32) != 0 && (trusted || reviewed)) return hex"01";
        return hex"00";
    }
}

contract MockToken {
    mapping(address => uint256) public balanceOf;
    mapping(address => mapping(address => uint256)) public allowance;

    function mint(address to, uint256 amount) external {
        balanceOf[to] += amount;
    }

    function approve(address spender, uint256 amount) external returns (bool) {
        allowance[msg.sender][spender] = amount;
        return true;
    }

    function transfer(address to, uint256 amount) external returns (bool) {
        _transfer(msg.sender, to, amount);
        return true;
    }

    function transferFrom(address from, address to, uint256 amount) external returns (bool) {
        uint256 allowed = allowance[from][msg.sender];
        require(allowed >= amount, "allowance");
        allowance[from][msg.sender] = allowed - amount;
        _transfer(from, to, amount);
        return true;
    }

    function _transfer(address from, address to, uint256 amount) private {
        require(balanceOf[from] >= amount, "balance");
        balanceOf[from] -= amount;
        balanceOf[to] += amount;
    }
}

contract TapePolicyVaultTest {
    Vm private constant vm = Vm(address(uint160(uint256(keccak256("hevm cheat code")))));
    address private constant AGENT = address(0xA11CE);
    address private constant PAYEE = address(0xB0B);
    address private constant STRANGER = address(0xBAD);

    MockTapeFactory private factory;
    MockTapeProcessor private processor;
    MockToken private token;
    TapePolicyVault private vault;

    function setUp() public {
        factory = new MockTapeFactory();
        processor = new MockTapeProcessor();
        factory.setCPU(address(processor));
        token = new MockToken();
        vault = new TapePolicyVault(
            address(factory), address(processor), 1, address(token), AGENT, STRANGER, 1, 200, 50, 300
        );
        token.mint(address(this), 1_000);
        token.approve(address(vault), 1_000);
        vault.fund(1_000);
    }

    function _activatePayee(uint8 tier) private {
        vault.schedulePayee(PAYEE, tier);
        vm.warp(block.timestamp + 1 days);
        vault.activatePayee(PAYEE);
    }

    function testReviewedPayeeHasLowerCapAndAgentCanPay() public {
        _activatePayee(1);
        (uint8 flags, bool circuitAllows, bool mirrorAllows) = vault.preview(PAYEE, 40);
        require(flags == 62 && circuitAllows && mirrorAllows, "reviewed policy bits");
        vm.prank(AGENT);
        vault.spend(PAYEE, 40);
        require(token.balanceOf(PAYEE) == 40, "payee received tokens");
        require(vault.remainingBudget() == 260, "rolling budget reduced");
        vm.expectRevert();
        vm.prank(AGENT);
        vault.spend(PAYEE, 51);
    }

    function testTrustedPayeeAndRollingBudget() public {
        _activatePayee(2);
        vm.prank(AGENT);
        vault.spend(PAYEE, 180);
        vm.expectRevert();
        vm.prank(AGENT);
        vault.spend(PAYEE, 180);
        vm.prank(AGENT);
        vault.spend(PAYEE, 120);
        require(vault.remainingBudget() == 0, "budget exhausted");
        vm.warp(block.timestamp + 1 days);
        require(vault.remainingBudget() == 300, "window rolled");
        vm.prank(AGENT);
        vault.spend(PAYEE, 180);
    }

    function testProcessorUpgradeCannotBypassSoliditySafety() public {
        _activatePayee(1);
        processor.setFaultAllowAll(true);
        vm.expectRevert();
        vm.prank(AGENT);
        vault.spend(address(0xDAD), 10);
        vm.expectRevert();
        vm.prank(AGENT);
        vault.spend(PAYEE, 100);
        require(token.balanceOf(address(0xDAD)) == 0, "no bypass");
    }

    function testPayeeAndLimitLooseningWaits() public {
        vault.schedulePayee(PAYEE, 2);
        vm.expectRevert(TapePolicyVault.NotReady.selector);
        vault.activatePayee(PAYEE);
        vm.warp(block.timestamp + 1 days);
        vault.activatePayee(PAYEE);
        vm.prank(AGENT);
        vault.spend(PAYEE, 180);
        vault.tightenLimits(100, 20, 100);
        require(vault.remainingBudget() == 0, "old spend retained after tightening");
        vault.scheduleLimits(250, 80, 500);
        vm.expectRevert(TapePolicyVault.NotReady.selector);
        vault.activateLimits();
        vm.warp(block.timestamp + 1 days);
        vault.activateLimits();
        require(vault.remainingBudget() == 500, "new window starts at 24 hours");
    }

    function testPauseRevocationAndOwnerOnly() public {
        _activatePayee(2);
        vm.prank(STRANGER);
        vm.expectRevert(TapePolicyVault.Unauthorized.selector);
        vault.spend(PAYEE, 1);
        vault.pause();
        vm.expectRevert();
        vm.prank(AGENT);
        vault.spend(PAYEE, 1);
        vault.scheduleUnpause();
        vm.expectRevert(TapePolicyVault.NotReady.selector);
        vault.unpause();
        vm.warp(block.timestamp + 1 days);
        vault.unpause();
        vm.prank(AGENT);
        vault.spend(PAYEE, 1);
        vault.blockPayee(PAYEE);
        vm.expectRevert();
        vm.prank(AGENT);
        vault.spend(PAYEE, 1);
    }

    function testConstructorRejectsUnregisteredOrDifferentCircuit() public {
        factory.setCPU(address(0));
        vm.expectRevert(TapePolicyVault.InvalidCircuit.selector);
        new TapePolicyVault(address(factory), address(processor), 1, address(token), AGENT, STRANGER, 1, 200, 50, 300);
        factory.setCPU(address(processor));
        processor.setWrongNetlist(true);
        vm.expectRevert(TapePolicyVault.InvalidCircuit.selector);
        new TapePolicyVault(address(factory), address(processor), 1, address(token), AGENT, STRANGER, 1, 200, 50, 300);
    }

    function testNativeOkbVault() public {
        TapePolicyVault okbVault = new TapePolicyVault(
            address(factory), address(processor), 1, address(0), AGENT, PAYEE, 2, 2 ether, 0.5 ether, 3 ether
        );
        vm.deal(address(this), 5 ether);
        (bool funded,) = address(okbVault).call{value: 4 ether}("");
        require(funded, "funded");
        vm.prank(AGENT);
        okbVault.spend(PAYEE, 1 ether);
        require(PAYEE.balance == 1 ether, "initial payee can receive immediately");
    }
}
