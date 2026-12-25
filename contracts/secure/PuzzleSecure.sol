// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @title PuzzleSecure
/// @notice Puzzle protégé contre la copie de transaction par un commit-reveal.
/// @dev Limite : le reveal rend la solution publique. S'il reste en attente pendant
/// plusieurs blocs, un attaquant a le temps de faire son propre commit puis son reveal.
/// L'utilisateur doit donc payer assez de frais pour être inclus rapidement.
contract PuzzleSecure {
    bytes32 public immutable solutionHash;
    uint256 public reward;
    bool public solved;
    address public winner;

    mapping(address => bytes32) public commitments;
    mapping(address => uint256) public commitBlocks;

    event Committed(address indexed user, bytes32 commitment);
    event PuzzleSolved(address indexed winner, uint256 reward);

    /// @param _solutionHash keccak256 de la solution
    constructor(bytes32 _solutionHash) payable {
        require(msg.value > 0, "Recompense requise");
        solutionHash = _solutionHash;
        reward = msg.value;
    }

    /// @notice Étape 1 : enregistre keccak256(abi.encode(msg.sender, solution, salt)).
    /// @dev Le hash est calculé hors chaîne. Le salt doit être aléatoire et rester secret
    /// jusqu'au reveal.
    function commit(bytes32 commitment) external {
        require(!solved, "Puzzle deja resolu");
        commitments[msg.sender] = commitment;
        commitBlocks[msg.sender] = block.number;
        emit Committed(msg.sender, commitment);
    }

    /// @notice Étape 2 : révèle la solution, au moins un bloc après le commit.
    function reveal(string calldata solution, bytes32 salt) external {
        // Checks
        require(!solved, "Puzzle deja resolu");
        // CORRECTION : délai d'un bloc. Un attaquant qui découvre la solution dans le
        // reveal ne peut pas faire son commit et son reveal dans le même bloc.
        require(block.number > commitBlocks[msg.sender], "Reveal trop tot");
        // CORRECTION : msg.sender est dans le hash, un commit copié est donc inutilisable.
        require(
            commitments[msg.sender] == keccak256(abi.encode(msg.sender, solution, salt)),
            "Commit invalide"
        );
        require(keccak256(bytes(solution)) == solutionHash, "Mauvaise solution");

        // Effects
        uint256 amount = reward;
        reward = 0;
        solved = true;
        winner = msg.sender;
        emit PuzzleSolved(msg.sender, amount);

        // Interactions
        (bool success, ) = msg.sender.call{value: amount}("");
        require(success, "Envoi ETH echoue");
    }
}
