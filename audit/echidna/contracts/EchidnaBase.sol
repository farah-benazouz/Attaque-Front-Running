// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {MockToken} from "../../../contracts/mocks/MockToken.sol";

/// @title EchidnaBase
/// @notice Propriétés testées par Echidna sur les deux DEX. Un assert faux = propriété violée.
/// @dev Echidna appelle les fonctions publiques avec des valeurs et un ordre aléatoires.
/// Ce contrat joue tous les rôles : propriétaire, victime et autres utilisateurs.
abstract contract EchidnaBase {
    MockToken internal token = new MockToken();

    // Swap signé par la victime, mais pas encore exécuté (comme dans le mempool)
    bool internal pendingIsSale;
    uint256 internal pendingAmount;
    uint256 internal minAmountOut;

    constructor() payable {}

    receive() external payable {}

    // Fonctions propres à chaque DEX
    function _k() internal view virtual returns (uint256);
    function _quote(bool isSale, uint256 amount) internal view virtual returns (uint256);
    function _swap(bool isSale, uint256 amount, uint256 minOut) internal virtual;

    /// Propriété 1 : le produit x * y ne diminue jamais lors d'un swap
    function swapKeepsK(bool isSale, uint256 amount) public {
        amount = _bound(isSale, amount);
        uint256 kBefore = _k();
        _swap(isSale, amount, 1);
        assert(_k() >= kBefore);
    }

    /// La victime calcule son minimum hors chaîne (tolérance de 1 %), puis signe
    function signVictimSwap(bool isSale, uint256 amount) public {
        pendingIsSale = isSale;
        pendingAmount = _bound(isSale, amount);
        minAmountOut = (_quote(isSale, pendingAmount) * 99) / 100;
    }

    /// Propriété 2 : un swap réussi donne toujours au moins minAmountOut.
    /// D'autres swaps ont pu passer entre la signature et l'exécution.
    function executeVictimSwap() public {
        require(pendingAmount > 0);
        uint256 amount = pendingAmount;
        pendingAmount = 0;

        uint256 balanceBefore = _balanceOut(pendingIsSale);
        _swap(pendingIsSale, amount, minAmountOut);
        assert(_balanceOut(pendingIsSale) - balanceBefore >= minAmountOut);
    }

    // Entre 1 et 21 ETH, ou entre 1 et 20 001 jetons
    function _bound(bool isSale, uint256 amount) internal pure returns (uint256) {
        return 1 ether + (amount % (isSale ? 20000 ether : 20 ether));
    }

    // Solde réel de la monnaie reçue
    function _balanceOut(bool isSale) internal view returns (uint256) {
        return isSale ? address(this).balance : token.balanceOf(address(this));
    }
}
