// SPDX-License-Identifier: Apache-2.0
pragma solidity ^0.8.20;

/// @notice Community funded scam-report bounties with earned trust and DAO oversight.
/// @dev The agent supplies a reviewed report, but cannot bypass tier approval or move funds elsewhere.
contract XLayerBountyBoard {
    error Unauthorized();
    error InvalidState();
    error InvalidConfiguration();
    error InvalidAmount();
    error TooEarly();
    error TransferFailed();
    error Reentered();

    uint256 public constant CHANGE_DELAY = 1 days;

    enum Status {
        None,
        Open,
        Claimed,
        Submitted,
        Paying,
        Paid,
        Closed,
        Retracted
    }
    enum Decision {
        Denied,
        Auto,
        Council,
        DAO
    }

    struct Bounty {
        string title;
        uint256 reward;
        address poster;
        address claimant;
        string work;
        address reportedAddress;
        bytes32 evidenceHash;
        uint256 requestedAmount;
        Status status;
    }

    struct Tier {
        uint256 autoCap;
        uint256 councilCap;
    }

    struct PendingTier {
        Tier tier;
        uint64 executeAt;
    }

    address public immutable owner;
    address public agent;
    bool public frozen;
    uint64 public unfreezeAt;
    uint256 public nextBountyId = 1;
    uint256 public allocated;
    uint256 private entered;
    mapping(address => bool) public council;
    mapping(address => uint64) public pendingCouncil;
    mapping(uint8 => Tier) public tiers;
    mapping(uint8 => PendingTier) public pendingTier;
    mapping(uint256 => Bounty) public bounties;
    mapping(address => uint256) public openClaim;
    mapping(address => uint32) public points;
    mapping(uint256 => bool) public earnedPoint;
    mapping(address => uint256) public scamBounty;

    event Funded(address indexed from, uint256 amount);
    event BountyChanged(uint256 indexed id, Status status, address indexed actor);
    event PayoutRequested(uint256 indexed id, address indexed claimant, uint256 amount, Decision decision);
    event BountyPaid(uint256 indexed id, address indexed claimant, uint256 amount, uint32 points);
    event BountyRetracted(uint256 indexed id, address indexed reportedAddress);
    event Frozen(address indexed by);
    event UnfreezeScheduled(uint64 executeAt);
    event Unfrozen();
    event CouncilScheduled(address indexed member, uint64 executeAt);
    event CouncilChanged(address indexed member, bool allowed);
    event TierScheduled(uint8 indexed tier, uint256 autoCap, uint256 councilCap, uint64 executeAt);
    event TierChanged(uint8 indexed tier, uint256 autoCap, uint256 councilCap);
    event AgentChanged(address indexed agent);

    modifier onlyOwner() {
        if (msg.sender != owner) revert Unauthorized();
        _;
    }

    modifier onlyAgent() {
        if (msg.sender != agent) revert Unauthorized();
        _;
    }

    modifier onlyAdmin() {
        if (msg.sender != owner && !council[msg.sender]) revert Unauthorized();
        _;
    }

    modifier active() {
        if (frozen) revert InvalidState();
        _;
    }

    modifier nonReentrant() {
        if (entered != 0) revert Reentered();
        entered = 1;
        _;
        entered = 0;
    }

    constructor(address owner_, address agent_, address[3] memory council_) {
        if (owner_ == address(0) || agent_ == address(0)) revert InvalidConfiguration();
        owner = owner_;
        agent = agent_;
        for (uint256 i; i < 3; ++i) {
            if (council_[i] == address(0) || council[council_[i]]) revert InvalidConfiguration();
            council[council_[i]] = true;
        }
        tiers[0] = Tier(0, 0.003 ether);
        tiers[1] = Tier(0.001 ether, 0.005 ether);
        tiers[2] = Tier(0.003 ether, 0.01 ether);
    }

    receive() external payable {
        emit Funded(msg.sender, msg.value);
    }

    function availableBalance() public view returns (uint256) {
        return address(this).balance > allocated ? address(this).balance - allocated : 0;
    }

    function tierOf(address claimant) public view returns (uint8) {
        uint32 p = points[claimant];
        return p >= 3 ? 2 : p >= 1 ? 1 : 0;
    }

    function decisionFor(uint256 id) public view returns (Decision) {
        Bounty storage b = bounties[id];
        if (b.status != Status.Paying) return Decision.Denied;
        Tier memory t = tiers[tierOf(b.claimant)];
        if (b.requestedAmount <= t.autoCap) return Decision.Auto;
        if (b.requestedAmount <= t.councilCap) return Decision.Council;
        return Decision.DAO;
    }

    function postBounty(string calldata title, uint256 reward) external onlyAdmin active returns (uint256 id) {
        if (bytes(title).length == 0 || bytes(title).length > 256 || reward == 0 || reward > availableBalance()) {
            revert InvalidAmount();
        }
        id = nextBountyId++;
        Bounty storage b = bounties[id];
        b.title = title;
        b.reward = reward;
        b.poster = msg.sender;
        b.status = Status.Open;
        allocated += reward;
        emit BountyChanged(id, Status.Open, msg.sender);
    }

    function claim(uint256 id) external active {
        Bounty storage b = bounties[id];
        if (b.status != Status.Open || openClaim[msg.sender] != 0 || msg.sender == address(this)) revert InvalidState();
        b.claimant = msg.sender;
        b.status = Status.Claimed;
        openClaim[msg.sender] = id;
        emit BountyChanged(id, Status.Claimed, msg.sender);
    }

    function submit(uint256 id, string calldata work) external active {
        Bounty storage b = bounties[id];
        if (
            b.claimant != msg.sender || (b.status != Status.Claimed && b.status != Status.Submitted)
                || bytes(work).length == 0 || bytes(work).length > 256
        ) revert InvalidState();
        b.work = work;
        b.status = Status.Submitted;
        emit BountyChanged(id, Status.Submitted, msg.sender);
    }

    function reopen(uint256 id) external {
        Bounty storage b = bounties[id];
        if (b.status != Status.Claimed && b.status != Status.Submitted) revert InvalidState();
        if (msg.sender != b.claimant && msg.sender != owner && !council[msg.sender]) revert Unauthorized();
        openClaim[b.claimant] = 0;
        b.claimant = address(0);
        b.work = "";
        b.status = Status.Open;
        emit BountyChanged(id, Status.Open, msg.sender);
    }

    function close(uint256 id) external onlyAdmin {
        Bounty storage b = bounties[id];
        if (b.status != Status.Open && b.status != Status.Claimed && b.status != Status.Submitted) {
            revert InvalidState();
        }
        if (b.claimant != address(0)) openClaim[b.claimant] = 0;
        allocated -= b.reward;
        b.status = Status.Closed;
        emit BountyChanged(id, Status.Closed, msg.sender);
    }

    function requestPayout(uint256 id, address reportedAddress, bytes32 evidenceHash, uint256 amount)
        external
        onlyAgent
        active
        nonReentrant
        returns (Decision decision)
    {
        Bounty storage b = bounties[id];
        if (
            b.status != Status.Submitted || reportedAddress == address(0) || evidenceHash == bytes32(0) || amount == 0
                || amount > b.reward || scamBounty[reportedAddress] != 0
        ) revert InvalidState();
        b.reportedAddress = reportedAddress;
        b.evidenceHash = evidenceHash;
        b.requestedAmount = amount;
        b.status = Status.Paying;
        decision = decisionFor(id);
        emit PayoutRequested(id, b.claimant, amount, decision);
        if (decision == Decision.Auto) _pay(id);
    }

    function approveCouncil(uint256 id) external active nonReentrant {
        Bounty storage b = bounties[id];
        if (
            !council[msg.sender] || b.status != Status.Paying || decisionFor(id) != Decision.Council
                || msg.sender == b.claimant || msg.sender == b.poster
        ) revert Unauthorized();
        _pay(id);
    }

    function approveDAO(uint256 id) external onlyOwner active nonReentrant {
        if (decisionFor(id) != Decision.DAO) revert InvalidState();
        _pay(id);
    }

    function rejectPayout(uint256 id) external onlyAdmin {
        Bounty storage b = bounties[id];
        if (b.status != Status.Paying) revert InvalidState();
        b.status = Status.Submitted;
        b.reportedAddress = address(0);
        b.evidenceHash = bytes32(0);
        b.requestedAmount = 0;
        emit BountyChanged(id, Status.Submitted, msg.sender);
    }

    function retract(uint256 id) external onlyOwner {
        Bounty storage b = bounties[id];
        if (b.status != Status.Paid) revert InvalidState();
        b.status = Status.Retracted;
        if (scamBounty[b.reportedAddress] == id) scamBounty[b.reportedAddress] = 0;
        if (earnedPoint[id]) {
            earnedPoint[id] = false;
            --points[b.claimant];
        }
        emit BountyRetracted(id, b.reportedAddress);
    }

    function _pay(uint256 id) private {
        Bounty storage b = bounties[id];
        if (b.status != Status.Paying || address(this).balance < allocated || scamBounty[b.reportedAddress] != 0) {
            revert InvalidState();
        }
        b.status = Status.Paid;
        allocated -= b.reward;
        openClaim[b.claimant] = 0;
        scamBounty[b.reportedAddress] = id;
        if (b.requestedAmount == b.reward) {
            earnedPoint[id] = true;
            ++points[b.claimant];
        }
        (bool ok,) = b.claimant.call{value: b.requestedAmount}("");
        if (!ok) revert TransferFailed();
        emit BountyPaid(id, b.claimant, b.requestedAmount, points[b.claimant]);
        emit BountyChanged(id, Status.Paid, msg.sender);
    }

    function freeze() external onlyAdmin {
        frozen = true;
        unfreezeAt = 0;
        emit Frozen(msg.sender);
    }

    function scheduleUnfreeze() external onlyOwner {
        if (!frozen) revert InvalidState();
        unfreezeAt = uint64(block.timestamp + CHANGE_DELAY);
        emit UnfreezeScheduled(unfreezeAt);
    }

    function unfreeze() external {
        if (!frozen || unfreezeAt == 0 || block.timestamp < unfreezeAt) revert TooEarly();
        frozen = false;
        unfreezeAt = 0;
        emit Unfrozen();
    }

    function removeCouncil(address member) external onlyOwner {
        council[member] = false;
        pendingCouncil[member] = 0;
        emit CouncilChanged(member, false);
    }

    function scheduleCouncil(address member) external onlyOwner {
        if (member == address(0) || council[member]) revert InvalidConfiguration();
        pendingCouncil[member] = uint64(block.timestamp + CHANGE_DELAY);
        emit CouncilScheduled(member, pendingCouncil[member]);
    }

    function activateCouncil(address member) external {
        uint64 at = pendingCouncil[member];
        if (at == 0 || block.timestamp < at) revert TooEarly();
        pendingCouncil[member] = 0;
        council[member] = true;
        emit CouncilChanged(member, true);
    }

    function tightenTier(uint8 index, uint256 autoCap, uint256 councilCap) external onlyOwner {
        if (index > 2 || autoCap > councilCap || autoCap > tiers[index].autoCap || councilCap > tiers[index].councilCap)
        {
            revert InvalidConfiguration();
        }
        tiers[index] = Tier(autoCap, councilCap);
        delete pendingTier[index];
        emit TierChanged(index, autoCap, councilCap);
    }

    function scheduleTier(uint8 index, uint256 autoCap, uint256 councilCap) external onlyOwner {
        if (index > 2 || autoCap > councilCap) revert InvalidConfiguration();
        pendingTier[index] = PendingTier(Tier(autoCap, councilCap), uint64(block.timestamp + CHANGE_DELAY));
        emit TierScheduled(index, autoCap, councilCap, pendingTier[index].executeAt);
    }

    function activateTier(uint8 index) external {
        PendingTier memory p = pendingTier[index];
        if (p.executeAt == 0 || block.timestamp < p.executeAt) revert TooEarly();
        tiers[index] = p.tier;
        delete pendingTier[index];
        emit TierChanged(index, p.tier.autoCap, p.tier.councilCap);
    }

    function setAgent(address newAgent) external onlyOwner {
        if (newAgent == address(0)) revert InvalidConfiguration();
        agent = newAgent;
        emit AgentChanged(newAgent);
    }

    function withdrawExcess(address to, uint256 amount) external onlyOwner nonReentrant {
        if (to == address(0) || amount == 0 || amount > availableBalance()) revert InvalidAmount();
        (bool ok,) = to.call{value: amount}("");
        if (!ok) revert TransferFailed();
    }
}
