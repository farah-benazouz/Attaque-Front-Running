// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @title PuzzleWeakCommit
/// @notice Commit-reveal volontairement INCORRECT : ne pas utiliser comme correction.
/// @dev Le hash ne contient pas l'adresse de l'auteur, donc n'importe qui peut le copier.
contract PuzzleWeakCommit {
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

    /// @notice Étape 1 : enregistre keccak256(abi.encode(solution, salt)).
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
        require(block.number > commitBlocks[msg.sender], "Reveal trop tot");
        // VULNERABLE : msg.sender est absent du hash. Un attaquant qui a copié le commit
        // peut aussi copier la solution et le salt : la vérification passe pour lui.
        require(
            commitments[msg.sender] == keccak256(abi.encode(solution, salt)),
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
