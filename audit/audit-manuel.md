# Audit manuel

Périmètre : `PuzzleVulnerable`, `MiniDEXVulnerable`, `PuzzleWeakCommit`, `PuzzleSecure`, `MiniDEXSecure`. `MockToken` est exclu : son `mint` ouvert est voulu, car il ne sert qu'aux tests.

Méthode : lecture ligne par ligne, avant tout outil automatique. Les failles marquées « prouvée » ont été reproduites en local.

Mise à jour : F-05 a été corrigée dans `MiniDEXSecure` après l'audit. Elle reste présente dans `MiniDEXVulnerable`.

## Échelle de sévérité

| Impact \ Probabilité | Faible | Moyenne | Élevée |
|---|---|---|---|
| **Élevé** (perte de fonds importante) | Moyenne | Élevée | Critique |
| **Moyen** (perte limitée) | Faible | Moyenne | Élevée |
| **Faible** (gêne, bonne pratique) | Info | Faible | Faible |

## Résultats

| ID | Contrat | Faille | Impact | Probabilité | Sévérité | Preuve |
|---|---|---|---|---|---|---|
| F-01 | PuzzleVulnerable | Solution lisible dans le mempool | Élevé | Élevée | **Critique** | prouvée |
| F-02 | MiniDEXVulnerable | Swaps sans `minAmountOut` | Élevé | Élevée | **Critique** | prouvée |
| F-03 | PuzzleWeakCommit | `msg.sender` absent du hash | Élevé | Élevée | **Critique** | prouvée |
| F-04 | MiniDEXVulnerable | Swaps sans `deadline` | Moyen | Moyenne | **Moyenne** | lecture |
| F-05 | Les deux DEX, **corrigée dans MiniDEXSecure** | `addLiquidity` exposé au sandwich | Élevé | Faible | **Moyenne** | prouvée |
| F-06 | PuzzleSecure | Solution volable si le reveal tarde ou échoue | Élevé | Faible | **Moyenne** | prouvée |
| F-07 | MiniDEXSecure | Sandwich encore possible dans la tolérance | Moyen | Moyenne | **Moyenne** | prouvée |
| F-08 | Les trois puzzles | Solution simple devinable à partir du hash public | Élevé | Faible | **Moyenne** | lecture |
| F-09 | Les deux DEX | Liquidité impossible à retirer | Moyen | Faible | **Faible** | lecture |
| F-10 | Les deux DEX | Jetons à frais de transfert non gérés | Moyen | Faible | **Faible** | lecture |
| F-11 | Les trois puzzles | Récompense bloquée si personne ne trouve | Moyen | Faible | **Faible** | lecture |
| F-12 | Tous | Pragma flottant `^0.8.24` | Faible | Faible | **Info** | lecture |

## Détail

### F-01 : solution lisible dans le mempool
- **Où** : `PuzzleVulnerable.sol`, `solve`, ligne 25.
- **Problème** : la solution est en clair dans le calldata et n'est liée à aucune adresse.
- **Preuve** : `scripts/attack-puzzle.js`, `test/PuzzleAttack.test.js`.
- **Correction** : commit-reveal lié à `msg.sender` (`PuzzleSecure`).

### F-02 : swaps sans `minAmountOut`
- **Où** : `MiniDEXVulnerable.sol`, lignes 62 et 80.
- **Problème** : l'utilisateur accepte n'importe quel prix.
- **Preuve** : `scripts/attack-sandwich.js`. La victime perd 29,45 % avec les montants choisis.
- **Correction** : `minAmountOut` calculé hors chaîne.

### F-03 : commit copiable
- **Où** : `PuzzleWeakCommit.sol`, `reveal`, ligne 41.
- **Problème** : le même hash est valable pour n'importe quelle adresse.
- **Preuve** : `scripts/attack-weak-commit.js`.
- **Correction** : ajouter `msg.sender` au hash.

### F-04 : swaps sans `deadline`
- **Où** : `MiniDEXVulnerable.sol`, lignes 62 et 80.
- **Problème** : une transaction oubliée dans le mempool peut être exécutée bien plus tard, à un prix différent.
- **Correction** : paramètre `deadline`.

### F-05 : `addLiquidity` exposé au sandwich
- **Où** : `MiniDEXVulnerable.sol` ligne 35, et `MiniDEXSecure.sol` avant correction.
- **Problème** : `maxTokenAmount` limite les jetons déposés, mais rien ne garantit un minimum. Un bot peut donc modifier le prix juste avant le dépôt, puis revendre après. Il n'y a pas non plus de `deadline`.
- **Preuve avant correction** : `audit/avant-correction/preuve-addLiquidity.txt`. Pour un dépôt de 50 ETH, le propriétaire dépose 34 739,59 jetons au lieu de 50 000 et le bot gagne environ 0,92 ETH, **y compris sur `MiniDEXSecure`**.
- **Probabilité faible** : seul le propriétaire appelle cette fonction, et rarement.
- **Correction appliquée** : `MiniDEXSecure.addLiquidity` (ligne 39) exige `minTokenAmount` et `deadline`.
- **Preuve après correction** : `audit/preuve-addLiquidity.txt`. Avec une tolérance de 1 %, le dépôt attaqué est annulé (« Prix modifie ») et le bot perd environ 0,10 ETH. Six tests couvrent `addLiquidity` dans `test/MiniDEXAttack.test.js`.
- **Limite restante** : comme pour les swaps, un bot peut encore agir dans la tolérance choisie, et le propriétaire paie le gas d'un dépôt annulé.

### F-06 : reveal retardé ou échoué
- **Où** : `PuzzleSecure.sol`, `reveal`, ligne 39.
- **Problème** : dès l'envoi du reveal, la solution est publique. S'il attend plusieurs blocs, ou s'il est annulé (« Reveal trop tot »), un attaquant peut faire son propre commit, puis son reveal.
- **Preuve** : test « LIMITE » de `test/PuzzleAttack.test.js`, pour le cas du reveal retardé.
- **Réduction du risque** : frais suffisants, reveal envoyé seulement après l'inclusion du commit, mempool privé.

### F-07 : sandwich dans la tolérance
- **Où** : `MiniDEXSecure.sol`, lignes 70 et 97.
- **Problème** : `minAmountOut` borne la perte sans supprimer l'attaque. Un utilisateur peut aussi passer 1 wei et se retrouver sans protection.
- **Preuve** : `audit/tableau-slippage.txt`.
- **Réduction du risque** : tolérance basse, mempool privé.

### F-08 : solution devinable
- **Où** : `solutionHash`, public dans les trois puzzles.
- **Problème** : le hash n'a pas de salt. Un attaquant peut tester un dictionnaire hors chaîne, sans attendre la victime.
- **Réduction du risque** : solution longue et imprévisible.

### F-09 à F-12
- **F-09** : aucune fonction de retrait. C'est une simplification du projet, à ne pas reproduire en production.
- **F-10** : si le jeton prélève des frais, le DEX reçoit moins que `tokenIn` alors que `reserveToken` augmente de `tokenIn`.
- **F-11** : aucune fonction ne permet de récupérer la récompense.
- **F-12** : la configuration Hardhat fixe la version 0.8.28, le risque est donc très limité ici.

## Fonctions sensibles à l'ordre des transactions

| Fonction | Contrat | Sensible ? | Pourquoi |
|---|---|---|---|
| `solve` | PuzzleVulnerable | Oui | Le premier exécuté gagne |
| `commit` | PuzzleWeakCommit | Oui | Le hash copié est réutilisable |
| `commit` | PuzzleSecure | Non | Le hash copié est inutilisable |
| `reveal` | PuzzleWeakCommit | Oui | Reveal copiable après un commit copié |
| `reveal` | PuzzleSecure | En partie | Seulement si le reveal tarde ou échoue (F-06) |
| `swapEthForToken`, `swapTokenForEth` | MiniDEXVulnerable | Oui | Prix lié aux réserves, aucune limite |
| `swapEthForToken`, `swapTokenForEth` | MiniDEXSecure | En partie | Perte bornée par `minAmountOut` (F-07) |
| `addLiquidity` | MiniDEXVulnerable | Oui | Proportion lue au moment de l'exécution (F-05) |
| `addLiquidity` | MiniDEXSecure | En partie | Écart borné par `minTokenAmount` depuis la correction |
| `getAmountOut` | Les deux DEX | Non | Calcul pur ; le résultat reste une estimation |

## Checklist

| Point vérifié | PuzzleVulnerable | PuzzleWeakCommit | PuzzleSecure | MiniDEXVulnerable | MiniDEXSecure |
|---|---|---|---|---|---|
| Résiste à la copie de transaction | Non | Non | Oui, sauf F-06 | sans objet | sans objet |
| Limite de prix sur les swaps | sans objet | sans objet | sans objet | Non | Oui |
| Deadline sur les swaps | sans objet | sans objet | sans objet | Non | Oui |
| Limite de prix et deadline sur `addLiquidity` | sans objet | sans objet | sans objet | Non | Oui, depuis la correction |
| État modifié avant les appels externes | Oui | Oui | Oui | Oui | Oui |
| Protection contre la réentrance | Par `solved` | Par `solved` | Par `solved` | `nonReentrant` | `nonReentrant` |
| Retour des appels externes vérifié | Oui | Oui | Oui | Oui | Oui |
| Débordements arithmétiques | Solidity 0.8 | Solidity 0.8 | Solidity 0.8 | Solidity 0.8 | Solidity 0.8 |
| Contrôle d'accès | sans objet | sans objet | sans objet | `onlyOwner` sur `addLiquidity` | `onlyOwner` sur `addLiquidity` |
| Événements émis | Oui | Oui | Oui | Oui | Oui |
| Fonds toujours récupérables | Non (F-11) | Non (F-11) | Non (F-11) | Non (F-09) | Non (F-09) |

La protection contre la réentrance a été vérifiée par lecture seulement : aucun test ne l'attaque.
