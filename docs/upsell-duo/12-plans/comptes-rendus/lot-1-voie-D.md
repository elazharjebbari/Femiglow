# Compte rendu — lot 1, voie D — raccords et deux corrections du chef d'orchestre

Date : 2026-12-10. Arbre : `/Users/ahmedelazharjebbari/PycharmProjects/Femiglow-upsell` (partagé). Branche : `feat/upsell-duo`. Premier et dernier commit : `a2f21ccd` → `4b6ce833`.

## 1. Résultat en trois lignes

Les trois raccords sont en place et sans effet pour les appelants actuels ; `CHECKOUT_UPSELL` coupe pour `off`, `false`, `0`, `no` ; la garde `requireUpsell` lit ses noms dans `contracts.ts`.
`upsellArmId` n'est pas ajouté au type `WizardFormContext` : `wizard-store.ts` n'est pas dans la liste de la tâche.
À décider : qui ajoute ce champ au type, et s'il sert encore (§5, §8).

## 2. Tâches

| Tâche | État | Commit | Critères vérifiés | Remarque |
|---|---|---|---|---|
| UPS-027 | fait | `a2f21ccd` | 3 sur 3 | `formContextSchema` non touché |
| CO-03 | fait | `0812c65c` | — | 18 cas ajoutés ; `false` et `0` retirés de la liste « valeur inconnue » du test existant (sens inversé par la décision) |
| CO-07 | fait | `e2bf4ddb` (contrat) + `4b6ce833` (garde) | — | journal `upsell.admin.rbac_unreadable` gardé |

## 3. Commandes lancées (depuis `apps/web`, après le dernier commit)

| Commande | Résultat |
|---|---|
| `pnpm exec vitest run` des 6 fichiers de UPS-027 | 81 réussis, 0 échoué (6 fichiers) |
| `pnpm exec vitest run src/lib/upsell/config.test.ts` | 37 réussis, 0 échoué |
| `pnpm exec vitest run src/lib/upsell/admin/guard.test.ts` | 62 réussis, 0 échoué |
| `pnpm exec vitest run src/lib/upsell/contracts.test.ts` | 55 réussis, 0 échoué |
| `pnpm exec eslint <mes fichiers>` | 0 erreur, 0 avertissement |
| `tsc` restreint à mes fichiers et à leurs imports (configuration temporaire hors dépôt) | aucune erreur dans mes fichiers |
| `pnpm typecheck`, `pnpm lint` complets | non lancés (décision du chef d'orchestre) |

La suite complète a-t-elle été lancée ? **non**.

## 4. Ce qui n'a PAS été vérifié

- La purge n'a pas été jouée sur une base : seul le plan (`makePlan`) est testé. `TRUNCATE … CASCADE` videra aussi `upsell_assignment` quand une table qu'elle référence est vidée.
- Aucun appelant ne passe encore `creditBaseCents` ni n'appelle `shouldResetUpsellSelection` (lots 2 et 3).

## 5. Écarts avec le dossier

| Document | Ce qu'il dit | Ce que le code montre | Ce qui a été fait |
|---|---|---|---|
| `compose-cart.md` §5 | `WizardFormContext` gagne `upsellArmId` | le type est dans `wizard-store.ts`, hors liste | `shouldSyncFormContext` compare le champ par un type local, facultatif ; le type du store reste à compléter |
| `06-donnees/README.md` | six tables à purger | `upsell_settings` existe aussi | non purgée : sa ligne unique vient de la migration, aucun script ne la reposerait |
| `shipping-fee.ts` | « aucun changement » | panier vide avec crédit : `checkoutReferenceCents` rend un prix barré | comportement d'avant gardé sans le paramètre ; avec, une remise nulle ne barre rien |

## 6. Fichiers touchés hors des listes

| Fichier | Tâche | Pourquoi |
|---|---|---|
| `src/lib/upsell/contracts.ts` | CO-07 | un nom de journal ajouté en fin de fichier, commit séparé, comme le permet `decisions-chef-orchestre.md` |

## 7. Noms ajoutés

| Nom | Nature | Pourquoi le référentiel ne suffisait pas |
|---|---|---|
| `creditBaseCents` | paramètre | prévu par `compose-cart.md` |
| `UPSELL_ENV_OFF_VALUES` | constante (`config.ts`) | liste des quatre valeurs de CO-03, lue par le test |
| `UPSELL_ADMIN_GUARD_LOG.rbacUnreadable` | nom de journal (`contracts.ts`) | CO-07 garde ce journal ; il n'était pas dans `UPSELL_LOG` |

## 8. Questions pour le propriétaire

1. `upsellArmId` dans le contexte du formulaire : le bras vient du `PATCH …/upsell` (AR01) et le store porte déjà `upsell.armId`. Le champ sert-il encore ?
