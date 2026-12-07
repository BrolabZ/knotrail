// SPDX-License-Identifier: Apache-2.0
pragma solidity ^0.8.20;

/// @notice An agent-run address-check shop, paid in native test OKB.
/// @dev The buyer's payment stays here until delivery or a buyer-claimed expiry.
///      70% of delivered sales goes to the owner, 20% to the community board,
///      and 10% stays reserved for refunds before it may move to the policy vault.
contract XLayerShop {
    error Unauthorized();
    error InvalidConfiguration();
    error InvalidOrder();
    error InvalidAmount();
    error TooEarly();
    error TransferFailed();
    error Reentered();

    uint256 public constant CHANGE_DELAY = 1 days;
    uint256 public constant QUOTE_TTL = 15 minutes;
    uint256 public constant DELIVERY_WINDOW = 1 hours;
    uint256 public constant REFUND_WINDOW = 1 days;
    uint32 public constant MAX_OPEN_QUOTES = 64;
    uint8 public constant MAX_BUYER_QUOTES = 2;

    enum Status {
        None,
        Quoted,
        Paid,
        Delivered,
        Refunded,
        Expired
    }

    struct Order {
        address buyer;
        address payer;
        uint256 price;
        uint64 quotedAt;
        uint64 expiresAt;
        uint64 deliverBy;
        uint64 deliveredAt;
        uint256 refunded;
        uint256 refundRemaining;
        bytes32 receiptHash;
        Status status;
        string target;
    }

    address public immutable owner;
    address public immutable community;
    address public immutable policyVault;
    address public agent;
    uint256 public floorPrice;
    uint256 public pendingFloor;
    uint64 public pendingFloorAt;
    uint64 public unfreezeAt;
    bool public frozen;
    uint256 public nextOrderId = 1;
    uint32 public openQuotes;
    uint256 public heldPayments;
    uint256 public refundReserve;
    uint256 private entered;
    mapping(uint256 => Order) public orders;
    mapping(address => uint8) public buyerOpenQuotes;

    event Quoted(uint256 indexed id, address indexed buyer, uint256 price, string target, uint64 expiresAt);
    event QuoteDenied(address indexed buyer, bytes32 indexed targetHash, uint256 price, uint8 reason);
    event Paid(uint256 indexed id, address indexed payer, uint256 price, uint64 deliverBy);
    event Delivered(
        uint256 indexed id, bytes32 indexed receiptHash, uint256 ownerShare, uint256 communityShare, uint256 kept
    );
    event Refunded(uint256 indexed id, address indexed payer, uint256 amount, bool afterDelivery);
    event QuoteExpired(uint256 indexed id);
    event RetainedSwept(uint256 indexed id, uint256 amount);
    event FloorScheduled(uint256 floor, uint64 executeAt);
    event FloorChanged(uint256 floor);
    event Frozen();
    event UnfreezeScheduled(uint64 executeAt);
    event Unfrozen();
    event AgentChanged(address indexed agent);

    modifier onlyOwner() {
        if (msg.sender != owner) revert Unauthorized();
        _;
    }

    modifier onlyAgent() {
        if (msg.sender != agent) revert Unauthorized();
        _;
    }

    modifier nonReentrant() {
        if (entered != 0) revert Reentered();
        entered = 1;
        _;
        entered = 0;
    }

    constructor(address owner_, address agent_, address community_, address policyVault_, uint256 floor_) {
        if (
            owner_ == address(0) || agent_ == address(0) || community_.code.length == 0 || policyVault_.code.length == 0
                || floor_ == 0
        ) revert InvalidConfiguration();
        owner = owner_;
        agent = agent_;
        community = community_;
        policyVault = policyVault_;
        floorPrice = floor_;
    }

    /// @return id Zero means the policy refused the quote; the reason is in QuoteDenied.
    function quote(address buyer, uint256 price, string calldata target) external onlyAgent returns (uint256 id) {
        uint8 reason;
        if (frozen) reason = 1;
        else if (buyer == address(0) || bytes(target).length == 0 || bytes(target).length > 128) reason = 2;
        else if (price < floorPrice) reason = 3;
        else if (openQuotes >= MAX_OPEN_QUOTES || buyerOpenQuotes[buyer] >= MAX_BUYER_QUOTES) reason = 4;
        if (reason != 0) {
            emit QuoteDenied(buyer, keccak256(bytes(target)), price, reason);
            return 0;
        }
        id = nextOrderId++;
        Order storage order = orders[id];
        order.buyer = buyer;
        order.price = price;
        order.quotedAt = uint64(block.timestamp);
        order.expiresAt = uint64(block.timestamp + QUOTE_TTL);
        order.status = Status.Quoted;
        order.target = target;
        ++openQuotes;
        ++buyerOpenQuotes[buyer];
        emit Quoted(id, buyer, price, target, order.expiresAt);
    }

    function pay(uint256 id) external payable nonReentrant {
        Order storage order = orders[id];
        if (frozen || order.status != Status.Quoted || block.timestamp > order.expiresAt || msg.sender != order.buyer) {
            revert InvalidOrder();
        }
        if (msg.value != order.price) revert InvalidAmount();
        order.payer = msg.sender;
        order.status = Status.Paid;
        order.deliverBy = uint64(block.timestamp + DELIVERY_WINDOW);
        --openQuotes;
        --buyerOpenQuotes[order.buyer];
        heldPayments += msg.value;
        emit Paid(id, msg.sender, msg.value, order.deliverBy);
    }

    function deliver(uint256 id, bytes32 receiptHash) external onlyAgent nonReentrant {
        Order storage order = orders[id];
        if (frozen || order.status != Status.Paid || block.timestamp > order.deliverBy || receiptHash == bytes32(0)) {
            revert InvalidOrder();
        }
        order.status = Status.Delivered;
        order.deliveredAt = uint64(block.timestamp);
        order.receiptHash = receiptHash;
        heldPayments -= order.price;
        uint256 ownerShare = order.price * 70 / 100;
        uint256 communityShare = order.price * 20 / 100;
        uint256 kept = order.price - ownerShare - communityShare;
        order.refundRemaining = kept;
        refundReserve += kept;
        _send(owner, ownerShare);
        _send(community, communityShare);
        emit Delivered(id, receiptHash, ownerShare, communityShare, kept);
    }

    function refund(uint256 id, uint256 amount) external onlyAgent nonReentrant {
        Order storage order = orders[id];
        if (frozen || amount == 0) revert InvalidAmount();
        bool afterDelivery = order.status == Status.Delivered;
        if (order.status == Status.Paid) {
            if (amount != order.price) revert InvalidAmount();
            heldPayments -= amount;
            order.status = Status.Refunded;
        } else if (afterDelivery) {
            if (
                block.timestamp > uint256(order.deliveredAt) + REFUND_WINDOW || amount > order.refundRemaining
                    || order.price - order.refunded - amount < floorPrice
            ) {
                revert InvalidAmount();
            }
            order.refundRemaining -= amount;
            refundReserve -= amount;
        } else {
            revert InvalidOrder();
        }
        order.refunded += amount;
        _send(order.payer, amount);
        emit Refunded(id, order.payer, amount, afterDelivery);
    }

    function reclaimUndelivered(uint256 id) external nonReentrant {
        Order storage order = orders[id];
        if (order.status != Status.Paid || msg.sender != order.payer || block.timestamp <= order.deliverBy) {
            revert InvalidOrder();
        }
        order.status = Status.Refunded;
        order.refunded = order.price;
        heldPayments -= order.price;
        _send(order.payer, order.price);
        emit Refunded(id, order.payer, order.price, false);
    }

    function expireQuote(uint256 id) external {
        Order storage order = orders[id];
        if (order.status != Status.Quoted || block.timestamp <= order.expiresAt) revert TooEarly();
        order.status = Status.Expired;
        --openQuotes;
        --buyerOpenQuotes[order.buyer];
        emit QuoteExpired(id);
    }

    /// @notice After the refund period, release retained revenue to the circuit policy vault.
    function sweepRetained(uint256 id) external nonReentrant {
        Order storage order = orders[id];
        if (order.status != Status.Delivered || block.timestamp <= uint256(order.deliveredAt) + REFUND_WINDOW) {
            revert TooEarly();
        }
        uint256 amount = order.refundRemaining;
        if (amount == 0) revert InvalidAmount();
        order.refundRemaining = 0;
        refundReserve -= amount;
        _send(policyVault, amount);
        emit RetainedSwept(id, amount);
    }

    function availableToWithdraw() public view returns (uint256) {
        uint256 reserved = heldPayments + refundReserve;
        return address(this).balance > reserved ? address(this).balance - reserved : 0;
    }

    function withdrawExcess(address to, uint256 amount) external onlyOwner nonReentrant {
        if (to == address(0) || amount == 0 || amount > availableToWithdraw()) revert InvalidAmount();
        _send(to, amount);
    }

    function setAgent(address newAgent) external onlyOwner {
        if (newAgent == address(0)) revert InvalidConfiguration();
        agent = newAgent;
        emit AgentChanged(newAgent);
    }

    function freeze() external onlyOwner {
        frozen = true;
        unfreezeAt = 0;
        emit Frozen();
    }

    function scheduleUnfreeze() external onlyOwner {
        if (!frozen) revert InvalidConfiguration();
        unfreezeAt = uint64(block.timestamp + CHANGE_DELAY);
        emit UnfreezeScheduled(unfreezeAt);
    }

    function unfreeze() external {
        if (!frozen || unfreezeAt == 0 || block.timestamp < unfreezeAt) revert TooEarly();
        frozen = false;
        unfreezeAt = 0;
        emit Unfrozen();
    }

    function raiseFloor(uint256 newFloor) external onlyOwner {
        if (newFloor < floorPrice) revert InvalidConfiguration();
        floorPrice = newFloor;
        pendingFloorAt = 0;
        emit FloorChanged(newFloor);
    }

    function scheduleFloor(uint256 newFloor) external onlyOwner {
        if (newFloor == 0 || newFloor >= floorPrice) revert InvalidConfiguration();
        pendingFloor = newFloor;
        pendingFloorAt = uint64(block.timestamp + CHANGE_DELAY);
        emit FloorScheduled(newFloor, pendingFloorAt);
    }

    function activateFloor() external {
        if (pendingFloorAt == 0 || block.timestamp < pendingFloorAt) revert TooEarly();
        floorPrice = pendingFloor;
        pendingFloorAt = 0;
        emit FloorChanged(floorPrice);
    }

    function _send(address to, uint256 amount) private {
        (bool ok,) = to.call{value: amount}("");
        if (!ok) revert TransferFailed();
    }
}
