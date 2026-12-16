// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {Marketplace} from "../Marketplace.sol";

/// Tik testams: pirkėjas, kuris gaudamas ETH bando dar kartą iškviesti withdraw().
contract ReentrantBuyer {
    Marketplace public immutable market;
    bool public acceptEth = true;
    uint256 public reentryAttempts;
    bool public reentrySucceeded;

    constructor(Marketplace _market) {
        market = _market;
    }

    function buy(uint256 productId) external payable returns (uint256) {
        return market.placeOrder{value: msg.value}(productId);
    }

    function cancel(uint256 orderId) external {
        market.cancelOrder(orderId);
    }

    function withdraw() external {
        market.withdraw();
    }

    function setAcceptEth(bool v) external {
        acceptEth = v;
    }

    receive() external payable {
        require(acceptEth, "no eth");
        if (reentryAttempts == 0) {
            reentryAttempts++;
            try market.withdraw() {
                reentrySucceeded = true;
            } catch {}
        }
    }
}
