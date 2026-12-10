# Compte rendu — lot 1, voie B — données sur PGlite : dépôts et statistiques

Date : 2026-12-10. Arbre : `/Users/ahmedelazharjebbari/PycharmProjects/Femiglow-upsell` (arbre unique, partagé). Branche : `feat/upsell-duo`. Premier et dernier commit : `2ef9a8a1` → `4ce0cb96`.

## 1. Résultat en trois lignes

Les six dépôts (`settings`, `offers`, `presentations`, `experiments`, `decision-log`, `assignments`) et `stats/queries.ts` sont écrits et testés sur PGlite ; les refus métier sortent en résultat (`{ ok: false, code }`), jamais en exception.
Rien n'a tourné sur un vrai PostgreSQL ; `pnpm typecheck` et `pnpm lint` complets non lancés (décision du chef d'orchestre).
Trois points demandent un avis (§8).

## 2. Tâches

| Tâche | État | Commit | Critères vérifiés | Remarque |
|---|---|---|---|---|
| UPS-020 | fait | `2ef9a8a1` | 4 sur 4 | CO-04 : en `main_net`, le dépôt range `compareAtUnitPriceCents = null` |
| UPS-021 | fait | `83bc4cb4` | 4 sur 4 | Plus : `applyArmChanges`, `reserveTick`, `listTickable` pour le lot 2 |
| UPS-022 | fait | `5f66def4` | 4 sur 4 | |
| UPS-023 | fait | `4ce0cb96` | 4 sur 4 | |

## 3. Commandes lancées (un fichier à la fois, relancées après le dernier commit de code)

| Commande | Résultat |
|---|---|
| `pnpm exec vitest run src/lib/upsell/db/repos/config.pglite.integration.test.ts` | 28 réussis, 0 échoué |
| `pnpm exec vitest run src/lib/upsell/db/repos/experiments.pglite.integration.test.ts` | 35 réussis, 0 échoué |
| `pnpm exec vitest run src/lib/upsell/db/repos/assignments.pglite.integration.test.ts` | 23 réussis, 0 échoué |
| `pnpm exec vitest run src/lib/upsell/stats/queries.pglite.integration.test.ts` | 15 réussis, 0 échoué |
| `pnpm exec eslint src/lib/upsell/db/repos/ src/lib/upsell/stats/` | 0 erreur, 0 avertissement |
| `tsc` sur mes 4 fichiers de test et leurs imports (tsconfig temporaire hors dépôt) | 0 erreur |
| Recherches I3 et I5 (`toFixed`, `/ 100`, `Date.now()`, `new Date()`, `Math.random`) sur mes fichiers | vides |

La suite complète a-t-elle été lancée ? **non**.

## 4. Ce qui n'a PAS été vérifié

- Un vrai PostgreSQL, et la vraie simultanéité : PGlite n'a qu'une connexion. L'unicité repose sur l'index et `ON CONFLICT`.
- Le pilote `neon-http` : il n'a pas de transaction ; les dépôts en ouvrent (comme `chat/repos/instruction.ts`).
- `pnpm typecheck` et `pnpm lint` complets.
- La règle « une personne compte une fois » (tableaux-de-bord.md, doublons) : non écrite.

## 5. Écarts avec le dossier

| Document | Ce qu'il dit | Ce que le code montre | Ce qui a été fait |
|---|---|---|---|
| `experience-pilotage.md` §9 | après un gagnant, l'expérience reste « en cours » | AR05 et `regle-arret-bascule.md` §2 : `completed`, encore servie | `completed` |
| `schema.md` §2.3 | `version` incrémentée à la publication | référentiel : version + 1 à la modification d'une publiée | référentiel suivi |
| `exemples.json` | `compareAtUnitPriceCents: 9900` en `main_net` | CO-04 : non stocké | le dépôt range `null` ; le jeu n'est pas touché (voie A) |
| `experience-pilotage.md` §2 | écart au témoin et probabilité calculés par `stats/queries.ts` | ce sont des tirages (`decide`, voie A) | `queries.ts` rend comptes et K01 à K06 ; `getUpsellArmAmounts` nourrit `decide` |
| `moteur.md` §6 | `drawn` : fiches tirées hors reprises | aucune colonne ne marque une reprise | non fourni |
| `exemples.json` | identifiants à 20 caractères après le préfixe | `createId` en donne 16 | `createId` gardé |

## 6. Fichiers touchés hors des listes

Aucun.

## 7. Noms ajoutés

| Nom | Nature | Pourquoi le référentiel ne suffisait pas |
|---|---|---|
| `weights_sum`, `offer_inactive`, `arm_key_duplicate` | valeurs de `details.rules` (422 `upsell_experiment_invalid`), à côté de `F2-temoin`, `F8-fige`, `invalid_strategy_config` | `experience-detail.md` cite « somme des parts » et « offre non active » sans identifiant |
| `UPSELL_TICK_ACTOR` (`system:tick`), `UPSELL_MATURITY_MINUTES` (60) | constantes | valeurs du dossier, sans nom |
| `UpsellRepoResult`, `UpsellExecutor`, `UpsellDbUnavailableError`, `upsell…Repo`, `getUpsell…` | types et fonctions des dépôts | non nommés par le dossier |

`contracts.ts` n'a pas été modifié.

## 8. Questions pour le propriétaire

1. Clé d'offre ou d'expérience déjà prise : aucun code `upsell_*` n'existe. Aujourd'hui l'erreur d'index unique remonte (`isUniqueViolation` la reconnaît). Quel code pour la route ?
2. Contrôle de répartition : faut-il une colonne qui marque les fiches « reprises » (même visiteuse, nouvelle fiche) pour compter les seules fiches tirées ?
3. Lancement refusé si le témoin pèse moins que la part témoin (`F2-temoin`) : est-ce voulu dès le premier test ?
