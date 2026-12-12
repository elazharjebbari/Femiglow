# Écran — Détail d'une expérience

Route : `/admin/upsell/experiments/[id]` · Composant : `src/components/admin/upsell/ExperimentDetail.tsx` · Droits : `upsell:read` pour voir, `upsell:write` pour régler un brouillon, `upsell:publish` pour toute action sur une expérience lancée.

Lecture des résultats, boutons et confirmations : [experience-pilotage.md](../experience-pilotage.md). Cette fiche décrit l'écran dans son ensemble.

## But

En brouillon : régler les bras, la stratégie, la règle d'arrêt. Ensuite : lire les résultats sans se tromper, agir, garder la trace.

## Trois onglets

| Onglet | Brouillon | En cours, en pause, terminée |
|---|---|---|
| Résultats | masqué | ouvert par défaut |
| Réglage | ouvert par défaut, modifiable | lecture seule, sauf part témoin et bascule automatique |
| Journal | création seulement | toutes les décisions |

## Données affichées

| Zone | Donnée | Source |
|---|---|---|
| En-tête | nom, clé, état, emplacement, jour *n*, dernière mise à jour des poids | `upsell_experiment` (`status`, `placement`, `started_at`, `weights_updated_at`) |
| Bandeau de seuils | jours écoulés sur `min_days`, plus petit bras sur `min_per_arm` | `upsell_experiment` + stats |
| Tableau par bras | voir [experience-pilotage.md](../experience-pilotage.md) §2 | `GET /api/admin/upsell/stats?experiment=…` |
| Découpes | période, langue, appareil | paramètres de la route de stats |
| Réglage — bras | libellé, témoin ou présentation · v*N*, part de base, part actuelle, état | `upsell_arm` (`label`, `is_control`, `presentation_id`, `base_weight_bp`, `weight_bp`, `status`) |
| Réglage — stratégie | choix parmi trois, avec ses paramètres | `strategy`, `strategy_config` |
| Réglage — règle d'arrêt | jours minimum, fiches minimum par bras, bascule automatique, part témoin gardée | `min_days`, `min_per_arm`, `auto_switch`, `holdout_pct` |
| Durée estimée | « environ 9 jours pour 400 fiches par bras » | fiches à l'étape 2 des 14 derniers jours (`chat_lead`) ÷ parts |
| Journal | date, type, acteur, détail | `upsell_decision_log` |

## Réglage d'un brouillon

| Champ | Règle | Défaut |
|---|---|---|
| Nom, clé | clé unique, figée au lancement | — |
| Bras témoin | créé d'office, non supprimable, sans présentation (`F2-temoin`) | part = part égale |
| Bras | 1 à 5 ; chacun vise une présentation **publiée** (`F8-fige`) ; au-delà de 3 encadrés, avertissement `F3` avec la durée estimée | — |
| Parts | en %, somme = 100 ; bouton « Parts égales » ; part du témoin ≥ `holdout_pct` | égales |
| Stratégie | `fixed` · `test_and_roll` (durée en jours ou nombre de fiches) · `thompson` (plancher par bras, 10 % au moins) | `test_and_roll` (AR04) ; `fixed` et décision à la main pour le premier test, posés par l'assistant (AR23) |
| Jours minimum | 7 au moins : le champ refuse moins | 7 |
| Fiches minimum par bras | 400 au moins (fiches mûres, AR02) | 400 |
| Bascule automatique | oui / non | non pour la première expérience (Q9) |
| Part témoin gardée après bascule | 5 à 50 % | `upsell_settings.holdout_default_pct` (10) |

Enregistrement : `PATCH /api/admin/upsell/experiments/[id]` avec `arms[]`.

## Actions

Voir [experience-pilotage.md](../experience-pilotage.md) §6 : lancer, mettre en pause, reprendre, arrêter, déclarer gagnant, revenir en arrière. Plus : enregistrer le brouillon (write), dupliquer (write), mettre un bras en pause ou le reprendre (publish, `PATCH` avec `arms[].status`).

## États vides

| Cas | Affichage |
|---|---|
| Brouillon sans bras d'encadré | « Ajoutez au moins un bras : une présentation publiée à comparer au témoin. » |
| Aucune présentation publiée à choisir | « Aucune présentation publiée. » + lien vers les présentations |
| Lancée, aucune fiche | tableau avec des zéros et « Aucune fiche pour l'instant. Les premières arrivent dès qu'une visiteuse atteint l'étape 2. » ; après 2 h sans fiche : alerte A-UPS-04 |
| Journal vide | « Aucune décision pour l'instant. » |

## États d'erreur

| Code | Message |
|---|---|
| 409 `upsell_experiment_conflict` au lancement | « Une autre expérience est déjà en cours sur l'étape 2 : *nom*. Arrêtez-la ou mettez-la en pause. » |
| 422 `upsell_experiment_invalid` | liste des règles en échec (`F2-temoin`, `F8-fige`, somme des parts, présentation archivée, offre non active) à côté du champ fautif |
| 409 `upsell_bad_transition` | « Cette action n'est plus possible : l'expérience est *état*. » + rechargement |
| stats indisponibles | tableau remplacé par « Chiffres indisponibles » + « Réessayer » ; boutons d'action désactivés sauf « Mettre en pause » |
| upsell coupé | bandeau : « L'upsell est coupé dans les réglages. L'expérience est en cours mais aucun encadré n'est servi. » |

## Mise en page

```
Upsell › Expériences › Premier test duo            ● En cours · jour 5 · Étape 2
[Mettre en pause] [Arrêter] [Déclarer un gagnant]            poids mis à jour 14:00
┌ Trop tôt pour conclure ──────────────────────────────────────────────────────────┐
│ Jours 5 / 7  ████████░░░     Plus petit bras 298 / 400  ████████░░               │
└───────────────────────────────────────────────────────────────────────────────────┘
[Résultats]  Réglage  Journal        Période [Depuis le début ▾] Langue [▾] Appareil [▾]
┌ tableau par bras (voir experience-pilotage.md) ───────────────────────────────────┐
└───────────────────────────────────────────────────────────────────────────────────┘
┌ Stratégie de trafic ───────────────────┐ ┌ Journal (3 dernières) ────────────────┐
│ (•) Parts fixes ( ) Essai puis bascule │ │ 09/12 12:02 alerte B · garde-fou      │
│ ( ) Bandit                             │ │ 05/12 09:10 lancée · vous             │
└────────────────────────────────────────┘ └───────────────────────────────────────┘
```
