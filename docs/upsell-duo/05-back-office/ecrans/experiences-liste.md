# Écran — Liste des expériences

Route : `/admin/upsell/experiments` · Composant : `src/components/admin/upsell/ExperimentsList.tsx` · Droit : `upsell:read`.

## But

Voir ce qui tourne, ce qui a tourné, ce qui attend. Une seule expérience peut être en cours par emplacement (`UNE-SEULE`) : la liste la met en tête.

## Données affichées

Source : `GET /api/admin/upsell/experiments` (table `upsell_experiment`, bras joints).

| Colonne | Donnée | Colonne de la base |
|---|---|---|
| Expérience | nom, clé | `name`, `key` |
| État | Brouillon / En cours / En pause / Terminée | `status` |
| Stratégie | Parts fixes / Essai puis bascule / Bandit | `strategy` |
| Bras | « témoin + 3 » ; pastille par bras (actif, en pause, gagnant, arrêté) | `upsell_arm.status`, `is_control` |
| Depuis | date de lancement, « jour *n* » | `started_at` |
| Fiches | total affecté ; plus petit bras sur 400 | compte de `upsell_assignment` ; `min_per_arm` |
| Résultat | avant les seuils : « trop tôt pour conclure » ; après : bras en tête et probabilité ; terminée : gagnant ou « sans gagnant » | stats ; `winner_arm_id` |
| Bascule auto | Oui / Non | `auto_switch` |
| Alerte | pastille ambre si une alerte `A-UPS-*` vise l'expérience | calculée |

## Actions

| Action | Route | Droit |
|---|---|---|
| Nouvelle expérience | `POST /api/admin/upsell/experiments` (brouillon avec un témoin déjà créé), puis détail | write |
| Ouvrir | `/admin/upsell/experiments/[id]` | read |
| Dupliquer en brouillon (mêmes bras, mêmes réglages) | `POST` avec copie | write |
| Filtrer par état | `?status=` | read |

Lancer, mettre en pause, arrêter : seulement depuis l'écran de l'expérience, où les chiffres sont sous les yeux.

## États vides

| Cas | Affichage |
|---|---|
| Aucune expérience, pas de présentation publiée | « Une expérience met en concurrence des présentations publiées. Publiez-en une d'abord. » + lien |
| Aucune expérience | « Aucune expérience. Sans expérience en cours, aucun encadré n'est affiché sur le site. » + « Nouvelle expérience » et « Mise en place guidée » |

## États d'erreur

| Cas | Message |
|---|---|
| chargement échoué | « La liste n'a pas pu être chargée. » + « Réessayer » |
| chiffres indisponibles | les colonnes Fiches et Résultat affichent « — » avec une info-bulle ; la liste reste utilisable |

## Confirmations

Aucune sur cet écran.

## Mise en page

```
Upsell › Expériences
Vue d'ensemble Offres Présentations [Expériences] Réglages
État [Tous ▾]                                                          [Nouvelle expérience]
┌───────────────────┬───────────┬──────────────┬──────────────┬─────────┬───────────────┬──────────────────────┐
│ Expérience        │ État      │ Stratégie    │ Bras         │ Depuis  │ Fiches        │ Résultat             │
├───────────────────┼───────────┼──────────────┼──────────────┼─────────┼───────────────┼──────────────────────┤
│ Premier test duo  │ ● En cours│ Parts fixes  │ témoin + 3   │ 05/12   │ 1 225         │ trop tôt pour        │
│ premier-test-duo  │           │              │ ● ● ◐ ●      │ jour 5  │ min 298 / 400 │ conclure             │
│ Test 59 contre 60 │ Brouillon │ Essai puis   │ témoin + 2   │ —       │ —             │ —                    │
│                   │           │ bascule      │              │         │               │                      │
└───────────────────┴───────────┴──────────────┴──────────────┴─────────┴───────────────┴──────────────────────┘
(chiffres d'exemple)
```
