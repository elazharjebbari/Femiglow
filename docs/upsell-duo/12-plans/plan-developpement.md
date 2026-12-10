# Plan de développement

Cinq lots, 65 tâches fermées (`13-execution-agentique/taches.yaml` fait foi). Chaque lot livre quelque chose qui se constate. Jusqu'à la fin du lot 4, rien n'est visible par une cliente : le service est coupé par défaut (D16), et la migration insère `upsell_settings.enabled = false`.

## 1. Les lots

| Lot | Nom | Tâches | Ce qu'il livre de vérifiable |
|---|---|---|---|
| 0 | Contrats | UPS-001 à 011 | La migration passe deux fois sur PGlite. Un corps de commande d'aujourd'hui s'analyse à l'identique. Un état v3 du store se lit en v4. Les types du module compilent. Aucun écran, aucune route |
| 1 | Briques | UPS-012 à 027 | `composeCart` passe les cas 201 de `cas-de-prix.csv`. Le moteur rend les mêmes chiffres deux fois de suite (graine fixe). Les quatre gabarits passent `jest-axe` en LTR et RTL. Les dépôts tiennent les règles de la base sur PGlite |
| 2 | Assemblage | UPS-028 à 044 | Les 36 cas de prix passent sur le vrai SQL, avec le même total que `composeCart`. `PATCH …/upsell` répond toujours 200. La tâche planifiée bascule et journalise. Chaque route d'admin refuse sans droit. Webhooks et Meta : inchangés sans 2e kit |
| 3 | Écrans et branchement | UPS-045 à 053 | Sur un serveur local, avec une expérience de test : la carte s'ouvre à la ville, le total change partout, le remerciement dit « 2 kits ». L'atelier se parcourt en entier. Coupé : l'étape 2 est identique à aujourd'hui |
| 4 | Intégration, pré-fusion, mise en ligne | UPS-054 à 065 | Deux parcours Playwright (cliente mobile FR et AR, atelier). Revue écrite. Suite complète passée **une fois**. Puis, par le propriétaire : fusion, déploiement coupé, recette, premier test, décisions |

## 2. Ordre et dépendances

```
Lot 0 ──► Lot 1 ──► Lot 2 ──► Lot 3 ──► Lot 4 (agents) ──► Lot 4 (propriétaire)
contrats   briques   assemblage  écrans    bout en bout        fusion → déploiement coupé →
                                           revue, pré-fusion   interne → premier test → J+7 → J+14
```

Un lot ne dépend que des lots d'avant. Le détail tâche par tâche est dans `13-execution-agentique/graphe-dependances.puml`.

Chemin critique (calculé par `verifier-plan.py`) : UPS-002 → 003 → 006 → 012 → 028 → 029 → 030 → 054 → 055 → 058 → 059. Il passe par la commande. Conséquences :

- au lot 0, faire `contracts.ts` (UPS-003) en premier, et la migration (UPS-004) en même temps ;
- au lot 1, `composeCart` (UPS-012) avant tout le reste de la voie A ;
- au lot 2, la voie A (commande) reçoit son agent en premier et n'attend personne.

## 3. Ce qui peut se faire en parallèle

| Lot | Voies | Tâches | Agents utiles |
|---|---|---|---|
| 0 | A contrats de l'upsell | UPS-002, puis 003, 004, 005 ensemble, puis 006 | 3 après UPS-002 |
| | B fichiers partagés du tunnel | UPS-007, 008, 009 (après 003) ; 010 (après 002) | |
| | C droits | UPS-011 (après 002) | |
| 1 | A moteur pur | UPS-012 à 019 : 013, 014, 016, 017, 018 d'emblée ; 012, 015, 019 ensuite | 4 |
| | B données | UPS-020, 021, 022, 023 : toutes d'emblée | |
| | C gabarits | UPS-024, puis 025 et 026 | |
| | D raccords | UPS-027 | |
| 2 | A commande | UPS-028 → 029 → 030, un seul agent | 5 |
| | B service de l'upsell | UPS-031, 032, 034, 035 d'emblée ; 033 après 032 | |
| | C cliente | UPS-036 et 038 d'emblée ; 037 après 036 | |
| | D API d'admin | UPS-039, 040, 041, 042 : toutes d'emblée | |
| | E webhooks et Meta | UPS-043, 044 | |
| 3 | A étape 2 | UPS-045 et 046 d'emblée ; 047 après 045 | 3 |
| | B atelier | UPS-048, 049, 050, 051 d'emblée ; 052 après 049, 050, 051 | |
| | C écrans existants | UPS-053 | |
| 4 | A bout en bout | UPS-054 → 055 → 058 → 059 | 2 |
| | B hors serveur | UPS-056, 057 | |

La voie B du lot 2 et la voie B du lot 3 peuvent elles-mêmes se partager entre deux agents : leurs tâches « d'emblée » ne partagent aucun fichier (`matrice-parallelisme.csv`).

Trois tâches peuvent commencer plus tôt que leur lot, si un agent est libre : UPS-042 (textes de l'atelier, après UPS-003), UPS-056 (script de déploiement, après UPS-004), et la tâche du propriétaire UPS-001 (dès aujourd'hui).

## 4. Charge estimée

| Lot | En série | En parallèle |
|---|---|---|
| 0 | 7,0 j | 2,5 j |
| 1 | 16,5 j | 4,0 j |
| 2 | 20,5 j | 4,0 j |
| 3 | 11,0 j | 3,0 j |
| 4 (agents) | 6,5 j | 5,0 j |
| Total | 61,5 j | 18,5 j |

Unité : jour de travail d'un agent, relecture comprise (S = 0,5 ; M = 1 ; L = 2). **Estimation**, à corriger après le lot 0. S'y ajoutent le contrôle de chaque lot et, après la fusion, les délais qui ne se compressent pas : 7 jours pleins de test au moins, puis 14 jours pour le bilan de livraison.

## 5. Ce que le propriétaire fait, et quand

| Moment | Tâche | Quoi |
|---|---|---|
| Dès maintenant | UPS-001 | Questions ouvertes, requête de trafic (Q3), drapeaux du « lead compté comme achat » (Q4, Q14), étiquette Trello (Q7), relecture de l'arabe (Q8), image (Q11) |
| Entre les lots | — | Rien d'obligatoire. Le chef d'orchestre fait le contrôle de lot |
| Fin du lot 3 | — | Conseillé : regarder la carte et l'atelier sur un serveur local, avant la suite complète |
| Après UPS-059 | UPS-060 à 065 | Fusion, déploiement, paliers ([mise-en-ligne.md](mise-en-ligne.md), [runbook-deploiement.md](runbook-deploiement.md)) |

## 6. Règles qui tiennent tout le plan

| Règle | Où elle est tenue |
|---|---|
| Tests ciblés pendant le développement ; suite complète une fois (D20) | champ `test_cible` de chaque tâche ; UPS-059 seule |
| Coupé = rien ne change (D16) | tests `COUPE-01` à `08` de `11-qualite-tests/matrice-tests.csv` ; contrôle de chaque lot |
| L'échec de l'upsell ne bloque jamais la commande | critères de UPS-030, 033, 034, 036, 038 ; test `E2E-05` |
| Un fichier, une tâche à la fois | `matrice-parallelisme.csv`, vérifiée par script |
| Aucune action d'agent sur la production | `regles-agents.md` règles 4 à 6 ; UPS-056 écrit le script sans le lancer |
