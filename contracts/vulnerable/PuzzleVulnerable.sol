// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @title PuzzleVulnerable
/// @notice Le premier qui envoie la bonne solution gagne la récompense en ETH.
/// @dev Contrat volontairement vulnérable au front-running. Usage local uniquement.
contract PuzzleVulnerable {
    bytes32 public immutable solutionHash;
    uint256 public reward;
    bool public solved;
    address public winner;

    event PuzzleSolved(address indexed winner, uint256 reward);

    /// @param _solutionHash keccak256 de la solution
    constructor(bytes32 _solutionHash) payable {
        require(msg.value > 0, "Recompense requise");
        solutionHash = _solutionHash;
        reward = msg.value;
    }

    /// @notice Propose une solution et gagne la récompense si elle est correcte.
    // VULNERABLE : la solution est envoyée en clair, donc lisible dans le mempool
    // avant que la transaction soit incluse dans un bloc.
    function solve(string calldata solution) external {
        // Checks : vérifications
        require(!solved, "Puzzle deja resolu");
        require(keccak256(bytes(solution)) == solutionHash, "Mauvaise solution");

        // Effects : mise à jour de l'état avant tout envoi d'ETH
        uint256 amount = reward;
        reward = 0;
        solved = true;
        // VULNERABLE : le gagnant est le premier exécuté, pas le premier à avoir trouvé.
        // Rien ne lie la solution à l'adresse de celui qui l'a trouvée.
        winner = msg.sender;
        emit PuzzleSolved(msg.sender, amount);

        // Interactions : appel externe en dernier
        (bool success, ) = msg.sender.call{value: amount}("");
        require(success, "Envoi ETH echoue");
    }
}
