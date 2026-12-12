# Compte rendu — lot 3, voie B3 — atelier : expériences, résultats, pilotage, journal

Date : 2026-12-10. Arbre : `/Users/ahmedelazharjebbari/PycharmProjects/Femiglow-upsell` (partagé). Branche : `feat/upsell-duo`. Commit : `f920b0cf`.

## 1. Résultat en trois lignes

`/admin/upsell/experiments` liste les expériences ; `/admin/upsell/experiments/[id]` montre le tableau par bras, les bandeaux de seuils et de répartition anormale, les boutons de pilotage avec leurs confirmations, la stratégie, le journal et le rappel livraison à 14 jours. Les chiffres du moteur viennent de `decide`, appelé par la page côté serveur avec la graine de l'heure ; le composant ne calcule rien.
Rien n'a été regardé dans un navigateur ; la lecture des chiffres par la page n'a pas tourné sur une base.
Six éléments des fiches d'écran ne sont pas faits (§4) ; trois points demandent une décision (§8).

## 2. Tâches

| Tâche | État | Commit | Critères vérifiés | Remarque |
|---|---|---|---|---|
| UPS-051 | fait | `f920b0cf` | 4 sur 4 | les 72 libellés ajoutés sont entrés dans le commit `13e64679` (UPS-052), voir §6 |

## 3. Commandes lancées (depuis `apps/web`, après le commit)

| Commande | Résultat |
|---|---|
| `pnpm exec vitest run src/components/admin/upsell/ExperimentDetail.test.tsx` | 45 réussis, 0 échoué |
| `pnpm exec vitest run src/components/admin/upsell/texts.test.ts` | 21 réussis, 0 échoué |
| `pnpm exec eslint <mes 5 fichiers> texts.ts` | 0 erreur, 0 avertissement |
| `tsc` restreint à mes fichiers (configuration temporaire hors dépôt) | aucune erreur |
| `pnpm typecheck`, `pnpm lint` complets | non lancés (décision du chef d'orchestre) |

La suite complète a-t-elle été lancée ? **non**.

## 4. Ce qui n'a PAS été vérifié, ou pas fait

Non vérifié :

- Aucun navigateur, aucun serveur. Le rendu réel (largeur du tableau à 12 colonnes, barres, onglets) n'a pas été vu.
- La page serveur est testée avec des lectures simulées (dépôts et requêtes de statistiques) et le vrai `decide` : ni PGlite, ni PostgreSQL. Le coût du calcul à chaque affichage (10 000 tirages, rejoués une fois pour l'écart) n'est pas mesuré.
- L'écart au témoin rejoue les tirages de revenu de `decide` (même graine, mêmes bras, même ordre). L'égalité avec les tirages internes de `decide` repose sur l'ordre des appels au générateur décrit dans `decide.ts` ; aucun test ne compare les deux tirage par tirage.
- Le lien « voir les commandes » d'un bras et « Voir ces commandes » du rappel pointent vers `/admin/leads?arm=…` : l'enchaînement des deux écrans n'a pas été joué.
- Après une action, les chiffres du moteur sont relus par `router.refresh()` : simulé dans les tests.

Pas fait :

- Liste : après les seuils, « Seuils atteints. » sans le bras en tête ni sa probabilité (ils ne sont montrés que dans le détail) ; pas de pastille d'alerte par expérience.
- Détail : pas de découpe par période (langue et appareil seulement) ; pas de courbe des parts sous `thompson` ; pas de durée estimée dans le réglage ; mises à jour horaires des parts non regroupées par jour dans le journal ; pas de lien « Causes fréquentes » sur la répartition anormale.
- Reprise d'un bras mis en pause par le garde-fou : motif facultatif, compteurs non remis à zéro (la route ne distingue pas la cause de la pause).

## 5. Écarts avec le dossier

| Document | Ce qu'il dit | Ce que le code montre | Ce qui a été fait |
|---|---|---|---|
| `experience-pilotage.md` §2 | écart au témoin « calcul de `stats/queries.ts` », intervalle à 95 % | la route de statistiques ne rend ni écart ni probabilité ; `decide` rend l'intervalle à 90 % du revenu de chaque bras, pas celui de l'écart | la page appelle `decide`, puis rejoue ses tirages pour lire l'écart et son intervalle à 90 % (`tableaux-de-bord.md`, `strategies.md`) |
| `moteur.md` §6 | « c'est `decide` que l'admin appelle » | aucune route ne l'expose ; la lecture de `tick.ts` (`readExperiment`) est privée | lecture refaite à l'identique dans la page serveur, avec `tickSeed` et `expectedDrawnByArm` de `tick.ts` |
| `experience-pilotage.md` §3 | « Seuils atteints le 12/12. » | la date où les seuils sont atteints n'est rangée nulle part | « Seuils atteints. » sans date |
| `experience-pilotage.md` §9 | une expérience avec gagnant reste « En cours » | AR05 et le dépôt : elle passe à `completed`, encore servie | « Terminée · gagnant : A depuis le … » ; « Revenir en arrière » offert tant qu'elle est servie |
| `experience-detail.md` | en cours : part témoin et bascule automatique modifiables | CO-29 : la bascule seulement | bascule modifiable avec confirmation ; part témoin affichée « figée » |
| `experience-pilotage.md` §6 | déclarer un gagnant malgré une répartition anormale : `superadmin` | la route demande le droit `delete` | la page passe `canOverrideSrm` d'après ce droit |
| `decide.ts` | statut `running` ou `completed` | une expérience en pause n'a pas de statut pour `decide` | calculée comme `running` : rien n'est appliqué, seul l'affichage en dépend |
| `experiences-liste.md` | nouvelle expérience : brouillon avec un témoin | — | clé `experience-<date et heure>`, modifiable dans le réglage tant que c'est un brouillon |

## 6. Fichiers touchés hors des listes

| Fichier | Tâche | Pourquoi |
|---|---|---|
| `src/components/admin/upsell/texts.ts` | UPS-051 | 72 libellés `upsell.plus.experience.*` et `upsell.plus.experiences.*`, ajoutés en fin de `UPSELL_ADMIN_EXTRA_TEXTS`, rien de renommé. L'agent de UPS-052 a commité le fichier pendant que mes lignes y étaient : elles sont dans son commit `13e64679`, pas dans le mien |

`api.ts` n'a pas été modifié : aucun appel ne manquait.

## 7. Noms ajoutés

| Nom | Nature | Pourquoi le référentiel ne suffisait pas |
|---|---|---|
| `ExperimentEngineView`, `ExperimentEngineArm`, `ExperimentGuardrailState` | types de ce que la page passe au composant | forme non décrite |
| `UPSELL_DEFAULT_STRATEGY` | constante (`test_and_roll`) | AR04, lue par la liste à la création |
| `canOverrideSrm` | propriété du composant | droit `delete` de la route |
| `upsell.plus.experience.*`, `upsell.plus.experiences.*` (72 clés) | libellés hors `textes-interface.csv` | absents du CSV |

Les pannes du calcul écrivent `upsell.admin.stats_failed` (`screen: 'experiment_detail'`) : aucun nom de journal inventé.

## 8. Questions pour le propriétaire

1. La lecture des chiffres pour `decide` existe maintenant deux fois (`tick.ts` et la page). Faut-il l'extraire dans un module commun, avec une route ou une fonction qui rende aussi l'intervalle de l'écart ?
2. Intervalle de l'écart au témoin : 90 % (moteur, tableaux de bord) ou 95 % (`experience-pilotage.md` §2) ?
3. Les six éléments non faits du §4 sont-ils attendus avant le premier test, ou peuvent-ils attendre ?
