// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

/// @title Marketplace – prekių pirkimas ir pristatymas su mokėjimo laikymu sutartyje
/// @notice Pardavėjas skelbia prekes, pirkėjas užsako ir sumoka į sutartį,
///         pardavėjas patvirtina ir paskiria kurjerį, kurjeris pažymi pristatymą,
///         pirkėjas patvirtina gavimą. Lėšos išmokamos "pull payment" būdu (withdraw).
contract Marketplace {
    // ---------------------------------------------------------------------
    // Tipai
    // ---------------------------------------------------------------------

    enum OrderState {
        Created, // pirkėjas sumokėjo, laukiama pardavėjo patvirtinimo
        Confirmed, // pardavėjas patvirtino ir paskyrė kurjerį
        Delivered, // kurjeris pažymėjo pristatymą
        Completed, // pirkėjas patvirtino gavimą (galutinė)
        Cancelled, // pirkėjas atšaukė iki patvirtinimo (galutinė)
        Rejected, // pardavėjas atmetė iki patvirtinimo (galutinė)
        Refunded // pirkėjas atgavo pinigus, nes kurjeris nepristatė laiku (galutinė)
    }

    struct Product {
        string name;
        uint256 price; // wei
        bool active;
    }

    // buyer + state + updatedAt telpa į vieną slot'ą (20 + 1 + 8 baitai)
    struct Order {
        address buyer;
        OrderState state;
        uint64 updatedAt; // paskutinio būsenos pokyčio laikas
        address courier;
        uint256 productId;
        uint256 amount; // užfiksuota kaina užsakymo metu, wei
    }

    // ---------------------------------------------------------------------
    // Būsena
    // ---------------------------------------------------------------------

    address public immutable seller;

    uint64 public constant DELIVERY_PERIOD = 7 days;
    uint64 public constant RECEIPT_PERIOD = 3 days;

    Product[] private _products;
    Order[] private _orders;

    /// @notice Kiekvienam adresui priskirta, bet dar neatsiimta suma (wei).
    mapping(address => uint256) public pendingWithdrawals;

    // ---------------------------------------------------------------------
    // Įvykiai
    // ---------------------------------------------------------------------

    event ProductListed(uint256 indexed productId, string name, uint256 price);
    event ProductActiveChanged(uint256 indexed productId, bool active);
    event OrderPlaced(uint256 indexed orderId, uint256 indexed productId, address indexed buyer, uint256 amount);
    event OrderConfirmed(uint256 indexed orderId, address indexed courier);
    event OrderDelivered(uint256 indexed orderId, address indexed courier);
    event OrderCompleted(uint256 indexed orderId, address indexed buyer, uint256 amount);
    event OrderCancelled(uint256 indexed orderId, address indexed buyer, uint256 amount);
    event OrderRejected(uint256 indexed orderId, address indexed buyer, uint256 amount);
    event OrderRefunded(uint256 indexed orderId, address indexed buyer, uint256 amount);
    event Withdrawal(address indexed account, uint256 amount);

    // ---------------------------------------------------------------------
    // Klaidos
    // ---------------------------------------------------------------------

    error NotSeller();
    error NotBuyer();
    error NotCourier();
    error SellerCannotBuy();
    error ProductNotFound(uint256 productId);
    error ProductInactive(uint256 productId);
    error OrderNotFound(uint256 orderId);
    error InvalidState(OrderState current, OrderState expected);
    error WrongPayment(uint256 sent, uint256 expected);
    error InvalidCourier();
    error EmptyName();
    error ZeroPrice();
    error NothingToWithdraw();
    error TransferFailed();
    error DeadlineNotReached(uint256 deadline);

    // ---------------------------------------------------------------------
    // Modifikatoriai
    // ---------------------------------------------------------------------

    modifier onlySeller() {
        if (msg.sender != seller) revert NotSeller();
        _;
    }

    modifier orderExists(uint256 orderId) {
        if (orderId >= _orders.length) revert OrderNotFound(orderId);
        _;
    }

    modifier inState(uint256 orderId, OrderState expected) {
        OrderState current = _orders[orderId].state;
        if (current != expected) revert InvalidState(current, expected);
        _;
    }

    constructor() {
        seller = msg.sender;
    }

    // ---------------------------------------------------------------------
    // Pardavėjo veiksmai
    // ---------------------------------------------------------------------

    /// @notice Paskelbti naują prekę.
    function listProduct(string calldata name, uint256 price) external onlySeller returns (uint256 productId) {
        if (bytes(name).length == 0) revert EmptyName();
        if (price == 0) revert ZeroPrice();

        productId = _products.length;
        _products.push(Product({name: name, price: price, active: true}));
        emit ProductListed(productId, name, price);
    }

    /// @notice Išjungti / vėl įjungti prekės pardavimą (jau sudarytų užsakymų nepaveikia).
    function setProductActive(uint256 productId, bool active) external onlySeller {
        if (productId >= _products.length) revert ProductNotFound(productId);
        _products[productId].active = active;
        emit ProductActiveChanged(productId, active);
    }

    /// @notice Patvirtinti užsakymą ir paskirti kurjerį.
    function confirmOrder(uint256 orderId, address courier)
        external
        onlySeller
        orderExists(orderId)
        inState(orderId, OrderState.Created)
    {
        Order storage o = _orders[orderId];
        if (courier == address(0) || courier == seller || courier == o.buyer) revert InvalidCourier();

        o.courier = courier;
        _setState(o, OrderState.Confirmed);
        emit OrderConfirmed(orderId, courier);
    }

    /// @notice Atmesti dar nepatvirtintą užsakymą; suma grąžinama pirkėjui.
    function rejectOrder(uint256 orderId)
        external
        onlySeller
        orderExists(orderId)
        inState(orderId, OrderState.Created)
    {
        Order storage o = _orders[orderId];
        _setState(o, OrderState.Rejected);
        pendingWithdrawals[o.buyer] += o.amount;
        emit OrderRejected(orderId, o.buyer, o.amount);
    }

    /// @notice Atsiimti mokėjimą, jei pirkėjas nepatvirtino gavimo per RECEIPT_PERIOD nuo pristatymo.
    function claimPayment(uint256 orderId)
        external
        onlySeller
        orderExists(orderId)
        inState(orderId, OrderState.Delivered)
    {
        Order storage o = _orders[orderId];
        _requireDeadlinePassed(o.updatedAt + RECEIPT_PERIOD);
        _complete(orderId, o);
    }

    // ---------------------------------------------------------------------
    // Pirkėjo veiksmai
    // ---------------------------------------------------------------------

    /// @notice Užsakyti prekę; reikia pervesti tiksliai prekės kainą.
    function placeOrder(uint256 productId) external payable returns (uint256 orderId) {
        if (msg.sender == seller) revert SellerCannotBuy();
        if (productId >= _products.length) revert ProductNotFound(productId);
        Product storage p = _products[productId];
        if (!p.active) revert ProductInactive(productId);
        if (msg.value != p.price) revert WrongPayment(msg.value, p.price);

        orderId = _orders.length;
        _orders.push(
            Order({
                buyer: msg.sender,
                state: OrderState.Created,
                updatedAt: uint64(block.timestamp),
                courier: address(0),
                productId: productId,
                amount: msg.value
            })
        );
        emit OrderPlaced(orderId, productId, msg.sender, msg.value);
    }

    /// @notice Atšaukti dar pardavėjo nepatvirtintą užsakymą; suma grąžinama pirkėjui.
    function cancelOrder(uint256 orderId) external orderExists(orderId) inState(orderId, OrderState.Created) {
        Order storage o = _orders[orderId];
        if (msg.sender != o.buyer) revert NotBuyer();

        _setState(o, OrderState.Cancelled);
        pendingWithdrawals[o.buyer] += o.amount;
        emit OrderCancelled(orderId, o.buyer, o.amount);
    }

    /// @notice Patvirtinti prekės gavimą; suma priskiriama pardavėjui.
    function confirmReceipt(uint256 orderId) external orderExists(orderId) inState(orderId, OrderState.Delivered) {
        Order storage o = _orders[orderId];
        if (msg.sender != o.buyer) revert NotBuyer();

        _complete(orderId, o);
    }

    /// @notice Susigrąžinti pinigus, jei kurjeris nepristatė per DELIVERY_PERIOD nuo patvirtinimo.
    function refundUndelivered(uint256 orderId)
        external
        orderExists(orderId)
        inState(orderId, OrderState.Confirmed)
    {
        Order storage o = _orders[orderId];
        if (msg.sender != o.buyer) revert NotBuyer();
        _requireDeadlinePassed(o.updatedAt + DELIVERY_PERIOD);

        _setState(o, OrderState.Refunded);
        pendingWithdrawals[o.buyer] += o.amount;
        emit OrderRefunded(orderId, o.buyer, o.amount);
    }

    // ---------------------------------------------------------------------
    // Kurjerio veiksmai
    // ---------------------------------------------------------------------

    /// @notice Pažymėti, kad prekė pristatyta (tik paskirtas kurjeris).
    function markDelivered(uint256 orderId) external orderExists(orderId) inState(orderId, OrderState.Confirmed) {
        Order storage o = _orders[orderId];
        if (msg.sender != o.courier) revert NotCourier();

        _setState(o, OrderState.Delivered);
        emit OrderDelivered(orderId, msg.sender);
    }

    // ---------------------------------------------------------------------
    // Lėšų atsiėmimas
    // ---------------------------------------------------------------------

    /// @notice Atsiimti visas kvietėjui priskirtas lėšas.
    function withdraw() external {
        uint256 amount = pendingWithdrawals[msg.sender];
        if (amount == 0) revert NothingToWithdraw();

        // checks-effects-interactions: pirmiausia nunuliname, tik tada siunčiame
        pendingWithdrawals[msg.sender] = 0;
        (bool ok, ) = payable(msg.sender).call{value: amount}("");
        if (!ok) revert TransferFailed();

        emit Withdrawal(msg.sender, amount);
    }

    // ---------------------------------------------------------------------
    // Skaitymas
    // ---------------------------------------------------------------------

    function productCount() external view returns (uint256) {
        return _products.length;
    }

    function orderCount() external view returns (uint256) {
        return _orders.length;
    }

    function getProduct(uint256 productId) external view returns (Product memory) {
        if (productId >= _products.length) revert ProductNotFound(productId);
        return _products[productId];
    }

    function getOrder(uint256 orderId) external view orderExists(orderId) returns (Order memory) {
        return _orders[orderId];
    }

    /// @notice Aktyvus užsakymo terminas: pristatymo (Confirmed) arba gavimo patvirtinimo (Delivered); kitaip 0.
    function deadlineOf(uint256 orderId) external view orderExists(orderId) returns (uint256) {
        Order storage o = _orders[orderId];
        if (o.state == OrderState.Confirmed) return o.updatedAt + DELIVERY_PERIOD;
        if (o.state == OrderState.Delivered) return o.updatedAt + RECEIPT_PERIOD;
        return 0;
    }

    // ---------------------------------------------------------------------
    // Vidinės
    // ---------------------------------------------------------------------

    function _setState(Order storage o, OrderState s) private {
        o.state = s;
        o.updatedAt = uint64(block.timestamp);
    }

    function _complete(uint256 orderId, Order storage o) private {
        _setState(o, OrderState.Completed);
        pendingWithdrawals[seller] += o.amount;
        emit OrderCompleted(orderId, o.buyer, o.amount);
    }

    function _requireDeadlinePassed(uint256 deadline) private view {
        if (block.timestamp < deadline) revert DeadlineNotReached(deadline);
    }
}
