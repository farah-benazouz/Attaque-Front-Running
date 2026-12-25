# Projet 3 : Attaque Front-Running

Projet universitaire d'audit de smart contracts. Tout tourne en local sur Hardhat, **jamais sur un réseau public**.

## Règles techniques

- Solidity 0.8.x, Hardhat 2 (pas Hardhat 3), ethers v6, JavaScript, OpenZeppelin.
- Commentaires et documentation en français.
- Code simple, que l'étudiant peut expliquer à l'oral.

## Règles de travail

- Travailler étape par étape et ne faire que l'étape demandée.
- Ne jamais inventer un résultat : exécuter les commandes et montrer la vraie sortie.
- À la fin de chaque étape, donner :
  1. les commandes à lancer ;
  2. les captures d'écran à prendre ;
  3. une explication courte de ce qui a été fait.

## Structure

- `contracts/vulnerable` : contrats vulnérables
- `contracts/secure` : contrats sécurisés
- `contracts/mocks` : contrats auxiliaires pour les tests
- `scripts` : scripts, dont l'attaque
- `test` : tests d'échec et de succès
- `audit` : documents d'audit
- `docs/captures` : captures d'écran
