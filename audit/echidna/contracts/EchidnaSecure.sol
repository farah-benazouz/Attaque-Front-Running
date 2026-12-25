// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {EchidnaBase} from "./EchidnaBase.sol";
import {MiniDEXSecure} from "../../../contracts/secure/MiniDEXSecure.sol";

/// @notice Test de MiniDEXSecure avec 100 ETH et 100 000 jetons de liquidité
contract EchidnaSecure is EchidnaBase {
    MiniDEXSecure internal dex;

    constructor() payable {
        dex = new MiniDEXSecure(address(token));
        token.mint(address(this), 1000000 ether);
        token.approve(address(dex), type(uint256).max);
        dex.addLiquidity{value: 100 ether}(100000 ether, 100000 ether, block.timestamp);
    }

    function _k() internal view override returns (uint256) {
        return dex.reserveEth() * dex.reserveToken();
    }

    function _quote(bool isSale, uint256 amount) internal view override returns (uint256) {
        (uint256 x, uint256 y) = (dex.reserveEth(), dex.reserveToken());
        return isSale ? dex.getAmountOut(amount, y, x) : dex.getAmountOut(amount, x, y);
    }

    function _swap(bool isSale, uint256 amount, uint256 minOut) internal override {
        if (isSale) dex.swapTokenForEth(amount, minOut, block.timestamp);
        else dex.swapEthForToken{value: amount}(minOut, block.timestamp);
    }
}
