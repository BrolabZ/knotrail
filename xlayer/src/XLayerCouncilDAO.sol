// SPDX-License-Identifier: Apache-2.0
pragma solidity ^0.8.20;

/// @notice Small, fixed-membership testnet DAO. Two of three members must approve a call.
contract XLayerCouncilDAO {
    error Unauthorized();
    error InvalidProposal();
    error CallFailed();

    uint256 public constant VOTE_DELAY = 1 hours;
    address[3] public members;
    uint256 public nextProposalId = 1;

    struct Proposal {
        address target;
        uint256 value;
        bytes data;
        uint64 executeAfter;
        uint8 votes;
        bool executed;
    }

    mapping(uint256 => Proposal) public proposals;
    mapping(uint256 => mapping(address => bool)) public voted;

    event Proposed(uint256 indexed id, address indexed target, uint256 value, bytes data, uint64 executeAfter);
    event Voted(uint256 indexed id, address indexed member, uint8 votes);
    event Executed(uint256 indexed id);

    modifier onlyMember() {
        if (!isMember(msg.sender)) revert Unauthorized();
        _;
    }

    constructor(address[3] memory members_) {
        for (uint256 i; i < 3; ++i) {
            if (members_[i] == address(0)) revert InvalidProposal();
            for (uint256 j; j < i; ++j) {
                if (members_[i] == members_[j]) revert InvalidProposal();
            }
        }
        members = members_;
    }

    receive() external payable {}

    function isMember(address account) public view returns (bool) {
        return account == members[0] || account == members[1] || account == members[2];
    }

    function propose(address target, uint256 value, bytes calldata data) external onlyMember returns (uint256 id) {
        if (target == address(0) || (data.length == 0 && value == 0)) revert InvalidProposal();
        id = nextProposalId++;
        Proposal storage p = proposals[id];
        p.target = target;
        p.value = value;
        p.data = data;
        p.executeAfter = uint64(block.timestamp + VOTE_DELAY);
        p.votes = 1;
        voted[id][msg.sender] = true;
        emit Proposed(id, target, value, data, p.executeAfter);
        emit Voted(id, msg.sender, 1);
    }

    function vote(uint256 id) external onlyMember {
        Proposal storage p = proposals[id];
        if (p.executeAfter == 0 || p.executed || voted[id][msg.sender]) revert InvalidProposal();
        voted[id][msg.sender] = true;
        ++p.votes;
        emit Voted(id, msg.sender, p.votes);
    }

    function execute(uint256 id) external returns (bytes memory result) {
        Proposal storage p = proposals[id];
        if (p.executeAfter == 0 || p.executed || p.votes < 2 || block.timestamp < p.executeAfter) {
            revert InvalidProposal();
        }
        p.executed = true;
        (bool ok, bytes memory output) = p.target.call{value: p.value}(p.data);
        if (!ok) revert CallFailed();
        emit Executed(id);
        return output;
    }
}
