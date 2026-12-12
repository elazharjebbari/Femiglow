# Compte rendu — lot 0, voie B — Fichiers partagés du tunnel

Date : 2026-12-10. Arbre : `/Users/ahmedelazharjebbari/PycharmProjects/Femiglow-upsell` (arbre unique, partagé avec les voies A et C). Branche : `feat/upsell-duo`. Premier et dernier commit : `2018c884` → `aa734440`.

## 1. Résultat en trois lignes

Les quatre contrats partagés du tunnel sont posés : ligne `kind` et champ `upsell` de la commande, quatre événements internes `upsell_*` et trois clés facultatives sur `purchase`, store en version 4 avec la sélection rangée à part, section `upsell` du dictionnaire.
Rien n'est branché : aucun composant, aucune route, aucun appelant n'utilise encore ces contrats ; sans upsell, les objets analysés, l'événement `purchase` et le panier du store sont ceux d'aujourd'hui.
Deux points demandent une décision du chef d'orchestre : `upsell.viewSent` (cité par `evenements.csv`, absent du contrat de sélection) et les deux champs de réponse ajoutés à `order.ts` (§5).

## 2. Tâches

| Tâche | État | Commit | Critères vérifiés | Remarque |
|---|---|---|---|---|
| UPS-010 | fait (avant cette session, par un autre agent) | `2018c884` | non recomptés ici | Seul son test ciblé a été relancé : vert |
| UPS-007 | fait | `f61c1faa` | 3 sur 3 | |
| UPS-008 | fait | `94ce3501` | 3 sur 3 | |
| UPS-009 | fait | `aa734440` | 4 sur 4 | |

## 3. Commandes lancées

Toutes depuis `apps/web`, Node 22, après le dernier commit.

| Commande | Résultat | Extrait |
|---|---|---|
| `pnpm exec vitest run` des 4 chemins de UPS-007 | 32 réussis, 0 échoué | 4 fichiers ; `order.upsell.test.ts` : 12 tests |
| `pnpm exec vitest run` des 5 chemins de UPS-008 | 66 réussis, 0 échoué, 1 `todo` déjà présent | 5 fichiers ; `tracking-events.test.ts` 16, `schemas.test.ts` 19, `first-party-events.test.ts` 11 (7 avant + 4) |
| `pnpm exec vitest run` des 5 chemins de UPS-009 | 67 réussis, 0 échoué | 5 fichiers ; `wizard-store.upsell.test.ts` : 26 tests |
| `pnpm exec vitest run` des 2 chemins de UPS-010 | 38 réussis, 0 échoué | 2 fichiers |
| `pnpm exec vitest run src/lib/tracking/__tests__/checkout-events.test.ts src/lib/tracking/client.test.ts` (hors cible : tests existants de `checkout-events.ts` modifié, règle 9) | 36 réussis, 0 échoué | 2 fichiers |
| `pnpm typecheck` | vert | 0 erreur ; les 3 erreurs annoncées de la voie A ont disparu avec ses commits |
| `pnpm lint` | vert | 0 erreur, 30 avertissements, aucun dans un fichier de cette voie |
| `rg -n "toFixed\|/ 100" src/lib/upsell --glob '!**/*.test.*'` (contrôle I3) | sortie vide | |
| Contrôle I16 (lignes de test retirées depuis `b51660cb`) | sortie vide | |

La suite complète a-t-elle été lancée ? **non** (attendu).

Constats du lot qui relèvent de cette voie :

- « Un corps de commande d'aujourd'hui donne le même objet analysé qu'avant » : vrai (`order.upsell.test.ts`, égalité stricte, aucune clé `kind` ni `upsell`).
- « Un état v3 du store se lit en v4 avec `upsell: null` » : vrai, par `migrateWizardState` et par une vraie relecture du `localStorage` (`persist.rehydrate()`).
- « Rien n'est visible » : cette voie n'a touché aucun composant, aucune page, aucune route.

## 4. Ce qui n'a PAS été vérifié

- Rien n'a été regardé dans un navigateur ; aucun serveur n'a été lancé.
- « Même objet qu'avant » est prouvé contre un corps écrit à la main, pas en rejouant le schéma de `b51660cb` sur le même corps.
- Le non-relais est prouvé sur `dispatchToProviders` (serveur) et sur l'appartenance à la liste interne. Le chemin navigateur (`client.ts` ne pousse pas dans le `dataLayer`) n'a pas reçu de test propre aux `upsell_*` : `client.test.ts` n'est pas dans la liste de UPS-008, il a seulement été relancé.
- La route `/api/track` n'a pas été appelée avec un événement `upsell_*` réel.
- Retour arrière : la lecture d'un état de version 4 par l'ancien code (version 3) n'est pas testée, comme le dit déjà `compose-cart.md` §4.
- `e2e/checkout-step2-v2.spec.ts` écrit un état `version: 3` dans le `localStorage` : il passera désormais par la migration. Playwright n'a pas été lancé.
- Les critères de UPS-010 n'ont pas été recomptés.

## 5. Écarts avec le dossier

| Document | Ce qu'il dit | Ce que le code montre | Ce qui a été fait |
|---|---|---|---|
| `evenements.csv`, ligne `upsell_view` | L'envoi unique est gardé « dans le store (`upsell.viewSent`) » | `upsellSelectionSchema` de `contracts.ts` est strict et n'a pas ce champ | Rien ajouté. `exposed` est le seul marqueur persisté. À trancher : `exposed` suffit-il pour ne pas réémettre `upsell_view` ? |
| `compose-cart.md` §4 | Bonne forme = « quatre identifiants, deux booléens » | Le contrat porte trois booléens (`promoCodeApplied`, AR28) | Validation par `upsellSelectionSchema` : trois booléens exigés, toute autre clé refusée |
| `compose-cart.md` §4 | Migration seulement si `fromVersion < 4` | `migrate` ne tourne pas quand la version lue est la version courante | La forme est contrôlée à toute version, et aussi à la relecture (`onRehydrateStorage`) : une sélection v4 mal formée devient `null` |
| `compose-cart.md` §4 | `setUpsellAssignment(a)` pose bras et offre | Rien ne dit d'où vient `promoCodeApplied` à ce moment | Valeur passée par l'appelant, sinon déduite du store (`couponKind === 'promo'` et code présent) ; un crédit de fidélité donne `false` |
| `compose-cart.md` §4 | Tests à écrire dans `wizard-store.test.ts` | `taches.yaml` et `arborescence.txt` nomment `wizard-store.upsell.test.ts` | Tests dans `wizard-store.upsell.test.ts` |
| `schemas-evenements.md` §1 | `upsell_price: ctx.priceCents / 100` | Le contrôle I3 de `qualite-code.md` interdit `/ 100` dans `src/lib/upsell` | Division par une constante `CENTS_PER_MAD` ; I3 reste vide. Prix borné de 0 à 100000 |
| `schemas-evenements.md` §1 | `UPSELL_PLACEMENTS` et langues déclarés dans `tracking-events.ts` | `contracts.ts` les déclare déjà | Listes gardées dans `tracking-events.ts` (fichier chargé par le client de suivi de toutes les pages, sans zod) ; égalité avec les contrats vérifiée par test |
| `schemas-evenements.md` §4 | « `withWizardContext` retire-t-il les `undefined` ? Non vérifié » | Il les retire (`stripUndefined`) | Les trois clés sont absentes quand l'upsell est coupé ; un `upsell_arm` vide n'écrit pas de clé |
| `taches.yaml` UPS-007 | Champs d'entrée seulement (`kind`, `upsell`) | Aucune autre tâche ne liste `order.ts` ; le référentiel nomme `upsellCents` et `itemsCount` dans la réponse | Les deux ajoutés, facultatifs, à `createOrderResponseSchema` (utilisé comme type seulement). À retirer si une autre tâche devait le faire |

## 6. Fichiers touchés hors des listes

Aucun.

## 7. Noms ajoutés

| Nom | Nature | Pourquoi le référentiel ne suffisait pas |
|---|---|---|
| `sanitizeUpsellSelection` | fonction exportée de `wizard-store.ts` | Contrôle de forme partagé par la migration, la relecture et `setUpsellAssignment` |
| `UPSELL_EVENT_LIMITS` | constante de `tracking-events.ts` | Mêmes bornes pour les constructeurs et les schémas stricts |
| `UpsellCommonParams`, `UpsellViewParams`, `UpsellSelectParams`, `UpsellUnselectParams` | types de `tracking-events.ts` | Types de retour des constructeurs ; alias et non interfaces, pour rester assignables au `Record<string, unknown>` de l'émetteur |

## 8. Questions pour le propriétaire

Aucune. Les deux points à trancher (§1) sont pour le chef d'orchestre.
