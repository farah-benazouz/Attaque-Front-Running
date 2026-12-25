// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";

/// @title MockToken
/// @notice Jeton ERC20 de test, à utiliser uniquement en local.
contract MockToken is ERC20 {
    constructor() ERC20("Mock Token", "MTK") {}

    /// @notice Crée des jetons. Ouvert à tous, car c'est un jeton de test.
    function mint(address to, uint256 amount) external {
        _mint(to, amount);
    }
}
