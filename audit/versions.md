# Versions des outils d'audit

| Outil | Version | Source | État |
|---|---|---|---|
| Python | 3.13.3 | déjà installé | utilisé par Slither |
| Slither | 0.11.6 | PyPI, `slither-analyzer`, dans `.venv-audit` | exécuté |
| crytic-compile | 0.4.2 | PyPI, dépendance de Slither | exécuté |
| Hardhat | 2.30.0 | npm | compilation pour Slither |
| Solidity | 0.8.28, EVM `cancun` | Hardhat | compilation |
| Docker | 29.6.1 | déjà installé | utilisé pour Mythril et Echidna |
| Mythril | 0.24.8 | `mythril/myth:0.24.8` | exécuté |
| Echidna | 2.4.0 | `ghcr.io/crytic/echidna/echidna:v2.4.0` | exécuté |

Empreintes des images téléchargées :

- `mythril/myth:0.24.8` : `sha256:49e11758e359d0b410f648df5bbcba28a52e091a78e4772b5c02b9043666b4ff`
- `ghcr.io/crytic/echidna/echidna:v2.4.0` : `sha256:ed876724eff8fd10c3d5c53d331768e8259f85612a5f07d38307c40e606bbadc`

## Problèmes rencontrés

- **Docker** ne démarrait pas (`Virtual Machine Platform not enabled`). Résolu en activant deux fonctions de Windows, puis en redémarrant.
- **Mythril** n'a pas pu télécharger solc (`Failed to resolve 'solc-bin.ethereum.org'`, voir `mythril/erreur-telechargement-solc.txt`). Il analyse donc le bytecode compilé par Hardhat.
- **Couverture** : `npx hardhat coverage` laisse du code modifié dans `artifacts/`. Il faut lancer `npx hardhat compile` avant Slither ou `mythril/bytecode.js`.
- **Echidna** refuse une graine fixe avec son option `timeout` (voir `echidna/erreur-seed-timeout.txt`). La limite de temps est appliquée par la commande `timeout 200`.
