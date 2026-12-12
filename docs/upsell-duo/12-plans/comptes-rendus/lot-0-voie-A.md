# Compte rendu — lot 0, voie A — contrats, migration, coupe-circuit, données d'exemple

Date : 2026-12-10. Arbre : `/Users/ahmedelazharjebbari/PycharmProjects/Femiglow-upsell` (arbre unique, partagé). Branche : `feat/upsell-duo`. Premier et dernier commit : `03b8f64f` → `d55ba8b4`.

## 1. Résultat en trois lignes

Les contrats, la migration 0089 (rejouable sur PGlite), le schéma Drizzle, le coupe-circuit `CHECKOUT_UPSELL` et les jeux d'exemple sont en place ; rien n'est visible, service coupé par défaut en base.
La migration n'a été jouée que sur PGlite, pas sur un vrai PostgreSQL.
Deux points demandent un avis : la règle du prix de référence en `main_net`, et le sens de `CHECKOUT_UPSELL=false` (§8).

## 2. Tâches

| Tâche | État | Commit | Critères vérifiés | Remarque |
|---|---|---|---|---|
| UPS-002 | fait | (ce compte rendu) | 3 sur 3 | État de départ relevé sur l'arbre partagé, pas sur `b51660cb` nu : la voie C y avait déjà des fichiers modifiés |
| UPS-003 | fait | `03b8f64f` | 4 sur 4 | Un nom de journal ajouté ensuite dans `01d2564e` |
| UPS-004 | fait | `2074891a` | 5 sur 5 | Trois fichiers hors liste, avec accord |
| UPS-005 | fait | `01d2564e` | 3 sur 3 | |
| UPS-006 | fait | `d55ba8b4` | 3 sur 3 | |

## 3. Commandes lancées

| Commande | Résultat | Extrait |
|---|---|---|
| `pnpm typecheck` (départ) | vert | sortie 0, 3 min 49 |
| `pnpm lint` (départ) | vert | 0 erreur, 30 avertissements antérieurs |
| `pnpm exec vitest run src/lib/checkout/shipping-fee.test.ts` | 19 réussis, 0 échoué | test témoin, départ et fin |
| `pnpm exec vitest run src/lib/upsell/contracts.test.ts` | 55 réussis, 0 échoué | |
| `pnpm exec vitest run src/lib/upsell/db/migration.pglite.integration.test.ts` | 22 réussis, 0 échoué | trois passes de la migration |
| `pnpm exec vitest run src/lib/upsell/config.test.ts` | 19 réussis, 0 échoué | |
| `pnpm exec vitest run src/lib/upsell/__fixtures__/fixtures.test.ts` | 23 réussis, 0 échoué | 36 cas, 24 colonnes |
| `node scripts/_validate-migrations.mjs` | vert | 90 entrées, 90 fichiers |
| `order-duplicate` et `stock-repo` (PGlite existants) | 8 et 13 réussis | non-régression des colonnes ajoutées |
| `lead-dedup.test.ts`, `lead-step1-abandon-scanner.test.ts` | 13 et 6 réussis | fichiers retouchés |
| `pnpm typecheck` (fin) | vert | sortie 0 |
| `pnpm lint` (fin) | vert | 0 erreur, 30 avertissements, aucun dans mes fichiers |

La suite complète a-t-elle été lancée ? **non**.

Les quatre `test_cible` ont tourné sur le contenu final, juste avant les trois derniers commits, pas après.

## 4. Ce qui n'a PAS été vérifié

- La migration sur un vrai PostgreSQL (conteneur `femiglow-test-pg`) : non tentée. PGlite seulement.
- `SET LOCAL lock_timeout` et les verrous sur des tables remplies : sans objet sur PGlite.
- L'état de départ sur `b51660cb` strict : relevé sur l'arbre partagé.
- Les tests existants qui lisent `orders`, `order_items` ou `chat_lead` au-delà des quatre fichiers cités : non lancés (suite complète interdite). Le typecheck, lui, est vert.
- `config.ts` importé depuis un composant du navigateur : non essayé dans une compilation Next.
- Les constats de fin de lot « corps de commande d'aujourd'hui » et « état v3 du store » relèvent de la voie B.

## 5. Écarts avec le dossier

| Document | Ce qu'il dit | Ce que le code montre | Ce qui a été fait |
|---|---|---|---|
| `06-donnees/schema.md` §3.1 | `compareAtUnitPriceCents` nul ou strictement supérieur à `unitPriceCents` | `exemples.json` porte 9900 et 9900 en `main_net` | Règle appliquée en `fixed` seulement ; en `main_net` la valeur n'est pas comparée |
| `compose-cart.md` §4 | sélection persistée : « deux booléens » | AR28 en ajoute un (`promoCodeApplied`) | Schéma à trois booléens, tous requis |
| `arborescence.txt` (route) | actions `assign, expose, select, unselect` | `contrat-api.yaml` et AR26 : `assign`, `state` | `assign` et `state` |
| `contexte-de-travail.md` §3 | tables existantes « en colonnes seules » | les clés étrangères de la migration exigent une clé primaire | Banc : colonnes + clé primaire |
| UPS-004 | 3 fichiers modifiés | `upsellState` sur `chatLead` casse le typage de 3 objets de test | `upsellState: null` ajouté, avec accord |
| `qualite-code.md` §4 | journaux par `logger` | `logging/logger.ts` dépend de `node:async_hooks` | `config.ts` écrit sa ligne JSON par `console.warn`, sans importer `logger` |
| `composants.md` §8 | forme de ce que la page passe au formulaire : non décidée | — | Non défini dans `contracts.ts` : à ajouter par le chef d'orchestre au lot 1 |

## 6. Fichiers touchés hors des listes

| Fichier | Tâche | Pourquoi |
|---|---|---|
| `src/lib/chat/repos/lead-dedup.test.ts` | UPS-004 | `upsellState: null`, accord du chef d'orchestre |
| `src/lib/webhooks/outbound/lead-step1-abandon-scanner.test.ts` | UPS-004 | idem |
| `src/test/chat/simulate-conversation.ts` | UPS-004 | idem |
| `src/lib/upsell/contracts.ts` | UPS-005 | un nom de journal ajouté (fichier de la voie, autre tâche) |

## 7. Noms ajoutés

| Nom | Nature | Pourquoi le référentiel ne suffisait pas |
|---|---|---|
| `upsell.config.unknown_value` | journal | `arborescence.txt` demande un journal pour une valeur inconnue, sans le nommer |
| `UpsellVariables`, `UpsellPresentation`, `UpsellLeadState`, `UpsellOrderRef`, `UpsellQuote` | types | cités ou décrits par les volets 04, 06, 07, sans nom de schéma |
| `UPSELL_LOG`, `CHECKOUT_ORDER_UPSELL_LOG`, `UPSELL_ERROR_CODES`, listes `UPSELL_*` | constantes | noms de conteneurs ; les valeurs sont celles du dossier |
| `upsell.admin.presentation.{save,publish,duplicate,archive,delete}`, `upsell.admin.preview_mismatch`, `upsell.admin.stats_failed`, `upsell.admin.setup.step_failed` | journaux | présents dans `05-back-office/`, absents de `qualite-code.md` §4 |
| Délais de `config.ts` (`UPSELL_ASSIGN_TIMEOUT_MS`, etc.) | constantes | valeurs de AR01 et des volets 04 et 09 |

## 8. Questions pour le propriétaire

1. `CHECKOUT_UPSELL=false` ou `0` : aujourd'hui lus comme « on », avec journal (c'est ce que dit le dossier). Faut-il que ces valeurs coupent aussi ?
2. En `main_net`, `compareAtUnitPriceCents` peut-il être égal au prix sans code (9900 = 9900), comme dans l'exemple ?
