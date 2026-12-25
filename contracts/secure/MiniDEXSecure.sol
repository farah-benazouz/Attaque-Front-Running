// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

/// @title MiniDEXSecure
/// @notice Petit AMM ETH/token : x * y = k, avec 0,3 % de frais.
/// @dev Chaque swap exige un minAmountOut et une deadline. addLiquidity encadre aussi le prix.
/// Limite : minAmountOut borne la perte, mais ne supprime pas le front-running. Si le prix
/// bouge trop, le swap est annulé et l'utilisateur paie quand même le gas.
/// Simplification : pas de parts de liquidité ni de retrait. Seul le propriétaire
/// ajoute donc de la liquidité, pour qu'un utilisateur ne perde pas ses fonds.
contract MiniDEXSecure is Ownable, ReentrancyGuard {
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
    /// @param minTokenAmount quantité minimale, calculée HORS CHAÎNE avant l'envoi
    /// @param deadline date limite d'exécution (timestamp Unix)
    /// @return tokenAmount quantité de jetons réellement déposée
    function addLiquidity(uint256 maxTokenAmount, uint256 minTokenAmount, uint256 deadline)
        external
        payable
        onlyOwner
        nonReentrant
        returns (uint256 tokenAmount)
    {
        require(block.timestamp <= deadline, "Deadline depassee");
        require(msg.value > 0 && maxTokenAmount > 0, "Montant nul");
        require(minTokenAmount > 0, "minTokenAmount requis");

        tokenAmount = maxTokenAmount;
        if (reserveEth > 0) {
            // Dépôts suivants : on garde la même proportion, donc le même prix
            tokenAmount = (msg.value * reserveToken) / reserveEth;
            require(tokenAmount <= maxTokenAmount, "Pas assez de tokens");
        }
        // CORRECTION : dépôt annulé si un bot a fait baisser le nombre de jetons demandés
        require(tokenAmount >= minTokenAmount, "Prix modifie");

        reserveEth += msg.value;
        reserveToken += tokenAmount;
        emit LiquidityAdded(msg.value, tokenAmount);

        token.safeTransferFrom(msg.sender, address(this), tokenAmount);
    }

    /// @notice Échange l'ETH envoyé contre des jetons.
    /// @param minAmountOut minimum accepté, calculé HORS CHAÎNE avant l'envoi. Le calculer
    /// dans la même transaction ne protège pas : il suivrait le prix déjà manipulé.
    /// @param deadline date limite d'exécution (timestamp Unix)
    function swapEthForToken(uint256 minAmountOut, uint256 deadline)
        external
        payable
        nonReentrant
        returns (uint256 amountOut)
    {
        // CORRECTION : une transaction restée trop longtemps en attente est refusée
        require(block.timestamp <= deadline, "Deadline depassee");
        require(minAmountOut > 0, "minAmountOut requis");

        amountOut = getAmountOut(msg.value, reserveEth, reserveToken);
        // CORRECTION : le swap est annulé si le prix est devenu trop mauvais
        require(amountOut >= minAmountOut, "Slippage trop eleve");

        // Effects
        reserveEth += msg.value;
        reserveToken -= amountOut;
        emit SwapEthForToken(msg.sender, msg.value, amountOut);

        // Interactions
        token.safeTransfer(msg.sender, amountOut);
    }

    /// @notice Échange des jetons contre de l'ETH. Demande un approve préalable.
    /// @param minAmountOut minimum accepté, calculé HORS CHAÎNE avant l'envoi. Le calculer
    /// dans la même transaction ne protège pas : il suivrait le prix déjà manipulé.
    /// @param deadline date limite d'exécution (timestamp Unix)
    function swapTokenForEth(uint256 tokenIn, uint256 minAmountOut, uint256 deadline)
        external
        nonReentrant
        returns (uint256 amountOut)
    {
        // CORRECTION : une transaction restée trop longtemps en attente est refusée
        require(block.timestamp <= deadline, "Deadline depassee");
        require(minAmountOut > 0, "minAmountOut requis");

        amountOut = getAmountOut(tokenIn, reserveToken, reserveEth);
        // CORRECTION : le swap est annulé si le prix est devenu trop mauvais
        require(amountOut >= minAmountOut, "Slippage trop eleve");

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
