# Comparaison des méthodes d'audit

Sources : `audit-manuel.md`, `slither.txt`, `mythril/*.txt`, `echidna/*.txt`. Les identifiants F-01 à F-12 viennent de l'audit manuel.

Les outils ont été relancés sur `MiniDEXSecure` après la correction de F-05. Les sorties obtenues avant la correction sont dans `avant-correction/`.

**Une absence d'alerte, un délai dépassé ou une analyse partielle ne prouve pas qu'un contrat est sûr.**

## Résumé

| Méthode | Failles de l'audit manuel retrouvées | Faux positifs | Front-running signalé ? |
|---|---|---|---|
| Audit manuel | 12 (référence) | non mesurable, voir « Limites » | Oui |
| Slither 0.11.6 | 0 | 3 sur 8 alertes | Non |
| Mythril 0.24.8 | 0 | 5 sur 5 alertes | Non |
| Echidna 2.4.0 | 1 (F-02), grâce à une propriété écrite à la main | 0 | Indirectement |

## Faille par faille

| ID | Faille | Manuel | Slither | Mythril | Echidna |
|---|---|---|---|---|---|
| F-01 | Solution du puzzle lisible dans le mempool | Oui | Non | Non | non testé |
| F-02 | Swaps sans `minAmountOut` | Oui | Non | Non | **Oui** |
| F-03 | Commit sans `msg.sender` | Oui | Non | Non | non testé |
| F-04 | Swaps sans `deadline` | Oui | Non | Non | non testé |
| F-05 | `addLiquidity` exposé au sandwich (corrigée dans MiniDEXSecure) | Oui | Non | Non | non testé |
| F-06 | Reveal retardé ou échoué | Oui | Non | Non | non testé |
| F-07 | Sandwich dans la tolérance | Oui | Non | Non | non testé |
| F-08 | Solution devinable | Oui | Non | Non | non testé |
| F-09 | Liquidité impossible à retirer | Oui | Non | Non | non testé |
| F-10 | Jetons à frais de transfert | Oui | Non | Non | non testé |
| F-11 | Récompense bloquée | Oui | Non | Non | non testé |
| F-12 | Pragma flottant | Oui | Non | Non | non testé |

« Non testé » : aucune propriété n'a été écrite pour ce cas. Echidna ne vérifie que ce qu'on lui demande.

## Slither : analyse statique

| Alerte | Nombre | Contrats | Verdict |
|---|---|---|---|
| `timestamp` (Low) | 3 | MiniDEXSecure | Faux positif : c'est la vérification de la `deadline` |
| `low-level-calls` (Informational) | 5 | les 5 contrats | Constat exact, sans faille : le retour de chaque `call` est vérifié |

- **Détecté** : aucune des 12 failles.
- **Manqué** : tout le front-running, y compris les cas critiques F-01, F-02 et F-03.
- **À noter** : `MiniDEXSecure` reçoit plus d'alertes que `MiniDEXVulnerable` (4 contre 1), à cause des protections ajoutées. La correction de F-05 a même créé une alerte de plus : Slither en donnait 7 quand la faille existait encore, et 8 une fois corrigée.

## Mythril : exécution symbolique

Analyse du bytecode déployé sur Hardhat, avec un stockage initial quelconque. Limites : 60 s d'exécution symbolique et 150 s au total par contrat ; pour `MiniDEXSecure`, 30 s d'exécution et 2 s par question au solveur.

| Contrat | Transactions | Couverture | Alertes |
|---|---|---|---|
| PuzzleVulnerable | 2 | 96,18 % | aucune |
| PuzzleWeakCommit | 2 | 82,94 % | 1 (SWC-120, `block.number`) |
| PuzzleSecure | 2 | 82,71 % | 1 (SWC-120, `block.number`) |
| MiniDEXVulnerable | 1 | 78,74 % | aucune |
| MiniDEXSecure | 1 | 70,56 % | 3 (SWC-116, `block.timestamp`) |

- **Détecté** : aucune des 12 failles.
- **Faux positifs** : les 5 alertes. `block.number` impose le délai entre commit et reveal, `block.timestamp` vérifie la `deadline`. Aucun ne sert de source de hasard.
- **Manqué** : tout le front-running. Mythril affiche même « No issues were detected » pour les deux contrats vulnérables.
- **Analyse partielle** : aucune couverture n'atteint 100 %. Avec deux transactions, l'analyse des deux DEX a été interrompue (code 137, probablement par manque de mémoire). Ils ont donc été analysés avec une seule transaction. Après la correction, `MiniDEXSecure` a encore échoué avec la limite de 60 s (code 137), d'où ses limites plus courtes.

### Pourquoi son détecteur d'ordre n'a rien vu

Mythril contient un détecteur `TransactionOrderDependence` (voir `mythril/detecteurs.txt`). Il cherche les envois d'ETH dont **le montant** dépend du stockage ou d'un solde. Explications probables, d'après la lecture de son code, mais non prouvées :

- **Puzzle** : la faille porte sur le **destinataire** du paiement et sur une solution visible. De plus, Mythril ne peut pas retrouver une solution à partir de son hash, donc il n'atteint sans doute pas le paiement par un chemin valide.
- **`swapEthForToken`** : la victime reçoit des jetons, pas de l'ETH. Le détecteur ne regarde que les montants en ETH.
- **`swapTokenForEth`** : le montant dépend de deux réserves, alors que le détecteur ne retient que les montants liés à une seule lecture du stockage.

## Echidna : fuzzing

50 000 appels par DEX, séquences de 20 appels, graine 2025. La limite de 200 s n'a pas été atteinte. Les puzzles n'ont pas été testés.

| Propriété | MiniDEXVulnerable | MiniDEXSecure |
|---|---|---|
| `x * y` ne diminue jamais lors d'un swap | respectée | respectée |
| Un swap réussi donne au moins `minAmountOut` | **violée** | respectée |

Contre-exemple trouvé sur la version vulnérable :

```
EchidnaVulnerable.signVictimSwap(false,0)
EchidnaVulnerable.swapKeepsK(false,0)
EchidnaVulnerable.executeVictimSwap()
```

La victime signe un swap de 1 ETH, un autre swap passe avant, puis le sien est exécuté. Elle reçoit 967,83 jetons. Son minimum, calculé à la main avec 1 % de tolérance, était de 977,29 jetons.

- **Détecté** : F-02, et sa conséquence concrète, un prix dégradé par une transaction placée avant.
- **Manqué** : les autres failles, faute de propriété. Avant la correction, toutes les propriétés passaient déjà sur `MiniDEXSecure` alors que F-05 était présente. F-07 y est toujours.
- **Faux positifs** : aucun.
- **Limite** : « passing » veut dire qu'aucun contre-exemple n'a été trouvé en 50 000 appels. Ce n'est pas une preuve mathématique.

## Pourquoi l'audit manuel est nécessaire

1. **Le front-running n'est pas une erreur de code isolée.** Chaque fonction fait ce qui est écrit. Le problème vient de l'ordre des transactions et du mempool public, que ces outils ne simulent pas.
2. **Les outils ne connaissent pas l'intention.** Ils ne savent pas que le gagnant doit être celui qui a trouvé la solution, ni quel prix la victime attend.
3. **Echidna a réussi parce qu'un humain a d'abord compris le risque**, puis écrit la propriété et le scénario « signer, puis exécuter plus tard ».
4. **Une alerte doit être interprétée.** Ici, plusieurs alertes visent les protections elles-mêmes.

Les outils restent utiles : ils sont rapides et répétables. Echidna confirme aussi que le calcul `x * y` n'a pas été mis en défaut.

## Limites de cette comparaison

- L'audit manuel sert de référence : la comparaison ne peut pas montrer ce qu'il a lui-même manqué, ni mesurer ses faux positifs.
- Les failles volontaires étaient connues avant l'audit. Dans un audit réel, elles seraient plus difficiles à trouver.
- F-04 et F-08 à F-12 viennent de la lecture du code, sans démonstration dédiée.
