// SPDX-License-Identifier: Apache-2.0
pragma solidity ^0.8.20;

import {XLayerShop} from "../src/XLayerShop.sol";
import {XLayerBountyBoard} from "../src/XLayerBountyBoard.sol";
import {XLayerCouncilDAO} from "../src/XLayerCouncilDAO.sol";

interface VmFlows {
    function prank(address) external;
    function warp(uint256) external;
    function deal(address, uint256) external;
    function expectRevert() external;
}

contract Sink {
    receive() external payable {}
}

contract XLayerFlowsTest {
    receive() external payable {}

    VmFlows private constant vm = VmFlows(address(uint160(uint256(keccak256("hevm cheat code")))));
    address private constant A = address(0xA1);
    address private constant B = address(0xB2);
    address private constant C = address(0xC3);
    address private constant BUYER = address(0xB0B);
    address private constant REPORTER = address(0xD1);
    address private constant AGENT = address(0xA6);
    address private constant BAD = address(0xBAD);
    XLayerCouncilDAO private dao;
    XLayerBountyBoard private board;
    XLayerShop private shop;
    Sink private vault;

    function setUp() public {
        dao = new XLayerCouncilDAO([A, B, C]);
        board = new XLayerBountyBoard(address(dao), AGENT, [A, B, C]);
        vault = new Sink();
        shop = new XLayerShop(address(this), AGENT, address(board), address(vault), 0.001 ether);
        vm.deal(BUYER, 1 ether);
        vm.deal(address(this), 1 ether);
        vm.deal(A, 1 ether);
    }

    function _daoCall(bytes memory data) private {
        vm.prank(A);
        uint256 id = dao.propose(address(board), 0, data);
        vm.prank(B);
        dao.vote(id);
        vm.warp(block.timestamp + 1 hours);
        dao.execute(id);
    }

    function testShopEscrowSplitRefundAndSweep() public {
        vm.prank(AGENT);
        uint256 id = shop.quote(BUYER, 0.01 ether, "0x1234");
        vm.prank(BUYER);
        shop.pay{value: 0.01 ether}(id);
        require(shop.heldPayments() == 0.01 ether, "held");
        vm.expectRevert();
        shop.withdrawExcess(address(this), 0.01 ether);
        vm.prank(AGENT);
        shop.deliver(id, keccak256("receipt"));
        require(address(board).balance == 0.002 ether, "community share");
        require(shop.refundReserve() == 0.001 ether, "refund share");
        vm.prank(AGENT);
        shop.refund(id, 0.0005 ether);
        require(shop.refundReserve() == 0.0005 ether, "refund debited");
        vm.warp(block.timestamp + 1 days + 1);
        shop.sweepRetained(id);
        require(address(vault).balance == 0.0005 ether, "vault funded");
    }

    function testBelowFloorCannotCreateOrderOrDrainRetainedShare() public {
        vm.prank(AGENT);
        uint256 refused = shop.quote(BUYER, 0.0001 ether, "0x1234");
        require(refused == 0 && shop.nextOrderId() == 1 && shop.openQuotes() == 0, "floor denial holds no slot");
        vm.prank(AGENT);
        uint256 id = shop.quote(BUYER, 0.01 ether, "0x1234");
        vm.prank(BUYER);
        shop.pay{value: 0.01 ether}(id);
        vm.prank(AGENT);
        shop.deliver(id, keccak256("receipt"));
        vm.expectRevert();
        vm.prank(AGENT);
        shop.refund(id, 0.002 ether);
        require(shop.refundReserve() == 0.001 ether, "retained share unchanged");
    }

    function testBuyerCanReclaimUndeliveredAndQuoteExpires() public {
        vm.prank(AGENT);
        uint256 id = shop.quote(BUYER, 0.01 ether, "0x1234");
        vm.prank(BUYER);
        shop.pay{value: 0.01 ether}(id);
        vm.warp(block.timestamp + 1 hours + 1);
        vm.prank(BUYER);
        shop.reclaimUndelivered(id);
        require(shop.heldPayments() == 0, "escrow released");
        vm.prank(AGENT);
        uint256 second = shop.quote(BUYER, 0.01 ether, "0x1234");
        vm.warp(block.timestamp + 15 minutes + 1);
        shop.expireQuote(second);
        require(shop.buyerOpenQuotes(BUYER) == 0, "slot released");
    }

    function testBountyCouncilAndRetraction() public {
        (bool funded,) = address(board).call{value: 0.02 ether}("");
        require(funded, "funded");
        vm.prank(A);
        uint256 id = board.postBounty("Report scam address", 0.002 ether);
        vm.prank(REPORTER);
        board.claim(id);
        vm.prank(REPORTER);
        board.submit(id, "scam:0xBAD transaction proof");
        vm.prank(AGENT);
        board.requestPayout(id, BAD, keccak256("evidence"), 0.002 ether);
        require(uint8(board.decisionFor(id)) == 2, "newcomer needs council");
        vm.expectRevert();
        vm.prank(A);
        board.approveCouncil(id);
        vm.prank(B);
        board.approveCouncil(id);
        require(board.points(REPORTER) == 1 && board.scamBounty(BAD) == id, "earned point and listed");
        _daoCall(abi.encodeCall(board.retract, (id)));
        require(board.points(REPORTER) == 0 && board.scamBounty(BAD) == 0, "retracted");
    }

    function testPartialBountyPaymentDoesNotEarnTrust() public {
        (bool funded,) = address(board).call{value: 0.01 ether}("");
        require(funded, "funded");
        vm.prank(A);
        uint256 id = board.postBounty("partial", 0.002 ether);
        vm.prank(REPORTER);
        board.claim(id);
        vm.prank(REPORTER);
        board.submit(id, "scam:0xBAD evidence");
        vm.prank(AGENT);
        board.requestPayout(id, BAD, keccak256("evidence"), 0.001 ether);
        vm.prank(B);
        board.approveCouncil(id);
        require(board.points(REPORTER) == 0 && !board.earnedPoint(id), "partial pays no point");
    }

    function testOneClaimFreezeAndDaoTier() public {
        (bool funded,) = address(board).call{value: 0.02 ether}("");
        require(funded, "funded");
        vm.prank(A);
        uint256 first = board.postBounty("one", 0.004 ether);
        vm.prank(A);
        uint256 second = board.postBounty("two", 0.002 ether);
        vm.prank(REPORTER);
        board.claim(first);
        vm.expectRevert();
        vm.prank(REPORTER);
        board.claim(second);
        vm.prank(C);
        board.freeze();
        vm.expectRevert();
        vm.prank(AGENT);
        board.requestPayout(first, BAD, keccak256("evidence"), 0.001 ether);
        _daoCall(abi.encodeCall(board.scheduleUnfreeze, ()));
        vm.expectRevert();
        board.unfreeze();
        vm.warp(block.timestamp + 1 days);
        board.unfreeze();
        vm.prank(REPORTER);
        board.submit(first, "scam:0xBAD transaction proof");
        vm.prank(AGENT);
        board.requestPayout(first, BAD, keccak256("evidence"), 0.004 ether);
        _daoCall(abi.encodeCall(board.approveDAO, (first)));
        require(board.points(REPORTER) == 1, "DAO payout");
    }
}
