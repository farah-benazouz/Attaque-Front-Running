// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

/// @title MiniDEXVulnerable
/// @notice Petit AMM ETH/token : x * y = k, avec 0,3 % de frais.
/// @dev Contrat volontairement vulnérable au front-running. Usage local uniquement.
/// Simplification : pas de parts de liquidité ni de retrait. Seul le propriétaire
/// ajoute donc de la liquidité, pour qu'un utilisateur ne perde pas ses fonds.
contract MiniDEXVulnerable is Ownable, ReentrancyGuard {
    using SafeERC20 for IERC20;

    IERC20 public immutable token;

    // Réserves suivies par le contrat : un envoi direct de jetons ne change pas le prix
    uint256 public reserveEth;
    uint256 public reserveToken;

    event LiquidityAdded(uint256 ethAmount, uint256 tokenAmount);
    event SwapEthForToken(address indexed user, uint256 ethIn, uint256 tokenOut);
    event SwapTokenForEth(address indexed user, uint256 tokenIn, uint256 ethOut);

    constructor(address _token) Ownable(msg.sender) {
        require(_token != address(0), "Token invalide");
        token = IERC20(_token);
    }

    /// @notice Ajoute de la liquidité. Le premier dépôt fixe le prix.
    /// @param maxTokenAmount quantité maximale de jetons à déposer
    /// @return tokenAmount quantité de jetons réellement déposée
    function addLiquidity(uint256 maxTokenAmount)
        external
        payable
        onlyOwner
        nonReentrant
        returns (uint256 tokenAmount)
    {
        require(msg.value > 0 && maxTokenAmount > 0, "Montant nul");

        tokenAmount = maxTokenAmount;
        if (reserveEth > 0) {
            // Dépôts suivants : on garde la même proportion, donc le même prix
            tokenAmount = (msg.value * reserveToken) / reserveEth;
            require(tokenAmount > 0, "Montant trop faible");
            require(tokenAmount <= maxTokenAmount, "Pas assez de tokens");
        }

        reserveEth += msg.value;
        reserveToken += tokenAmount;
        emit LiquidityAdded(msg.value, tokenAmount);

        token.safeTransferFrom(msg.sender, address(this), tokenAmount);
    }

    /// @notice Échange l'ETH envoyé contre des jetons.
    // VULNERABLE : aucun paramètre minAmountOut (pas de protection contre le slippage)
    // VULNERABLE : aucun paramètre deadline (la transaction peut être exécutée très tard)
    function swapEthForToken() external payable nonReentrant returns (uint256 amountOut) {
        // VULNERABLE : le prix dépend des réserves au moment de l'exécution.
        // Un attaquant qui passe avant change ce prix.
        amountOut = getAmountOut(msg.value, reserveEth, reserveToken);
        require(amountOut > 0, "Montant trop faible");

        // Effects
        reserveEth += msg.value;
        reserveToken -= amountOut;
        emit SwapEthForToken(msg.sender, msg.value, amountOut);

        // Interactions
        token.safeTransfer(msg.sender, amountOut);
    }

    /// @notice Échange des jetons contre de l'ETH. Demande un approve préalable.
    // VULNERABLE : aucun paramètre minAmountOut (pas de protection contre le slippage)
    // VULNERABLE : aucun paramètre deadline (la transaction peut être exécutée très tard)
    function swapTokenForEth(uint256 tokenIn) external nonReentrant returns (uint256 amountOut) {
        // VULNERABLE : le prix dépend des réserves au moment de l'exécution.
        amountOut = getAmountOut(tokenIn, reserveToken, reserveEth);
        require(amountOut > 0, "Montant trop faible");

        // Effects
        reserveToken += tokenIn;
        reserveEth -= amountOut;
        emit SwapTokenForEth(msg.sender, tokenIn, amountOut);

        // Interactions : on reçoit les jetons, puis on envoie l'ETH
        token.safeTransferFrom(msg.sender, address(this), tokenIn);
        (bool success, ) = msg.sender.call{value: amountOut}("");
        require(success, "Envoi ETH echoue");
    }

    /// @notice Calcule le montant reçu, après 0,3 % de frais.
    /// @dev Vient de (x + dx * 0,997) * (y - dy) = x * y
    function getAmountOut(uint256 amountIn, uint256 reserveIn, uint256 reserveOut)
        public
        pure
        returns (uint256)
    {
        require(amountIn > 0, "Montant nul");
        require(reserveIn > 0 && reserveOut > 0, "Pas de liquidite");

        uint256 amountInWithFee = amountIn * 997; // 1000 - 3 = 0,3 % de frais
        return (amountInWithFee * reserveOut) / (reserveIn * 1000 + amountInWithFee);
    }
}
