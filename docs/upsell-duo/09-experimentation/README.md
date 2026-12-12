# 09 — Expérimentation

Comment un bras est tiré, comment les parts évoluent, quand le système bascule seul, et ce qu'on peut attendre d'un test au trafic du site. Noms et décisions : [referentiel.yaml](../00-cadrage/referentiel.yaml) (D06, D08 à D10, arbitrages AR01 à AR05 et AR21 ; AR02 remplace D11). Principes F1 à F8, G3.

## En bref

- **Le serveur tire le bras** à l'arrivée à l'étape 2 et l'écrit sur la fiche. Tirage collant : hachage de la clé d'expérience et de `fg_aid`, poids entiers, témoin toujours dans les mêmes cases.
- **On compte toutes les fiches affectées**, qu'elles aient vu l'encadré ou non.
- **Le revenu par fiche est modélisé par une loi de Dirichlet sur les montants observés** : pas d'hypothèse sur les prix, calcul reproductible avec une graine.
- **La simulation a fait changer deux seuils (arbitrages AR02 et AR03).** Avec « probabilité d'être le meilleur ≥ 95 % » seule (D11 d'origine), la bascule n'a lieu que dans 28 à 43 % des essais en 60 jours. Avec le garde-fou à 90 %, un bras sain est mis en pause dans un tiers des essais. Retenu : un critère de perte attendue (1 %) en plus, et la pause à 97,5 % seulement (90 % devient une alerte).
- **Le seuil de 1,5 point n'est pas mesurable pendant un essai** : il faudrait 13 500 fiches par bras. Le garde-fou n'attrape que les casses de 5 points et plus ; la part témoin gardée après la bascule fait le reste, sur des mois.
- **Sept jours et 400 fiches par bras sont confirmés** comme planchers.
- **Les trois stratégies se valent à ce trafic.** Le bandit n'apporte rien sous 400 fiches par jour. Stratégie par défaut : `test_and_roll` (AR04, AR22), sauf le premier test : parts fixes et décision à la main (AR23).

## Fichiers

| Fichier | Contenu |
|---|---|
| [moteur.md](moteur.md) | Tirage, affectation côté serveur, changement de poids, exposition contre affectation, signatures, hasard injecté, tests |
| [strategies.md](strategies.md) | `fixed`, `test_and_roll`, `thompson` : paramètres, algorithme, exemple chiffré ; modèle du revenu par fiche ; pseudo-code |
| [regle-arret-bascule.md](regle-arret-bascule.md) | Règle de bascule (AR02, ex-D11), garde-fou (AR03), contrôle de répartition, part témoin, annulation, rappel à 14 jours, cas limites, journal |
| [simulation.py](simulation.py) | Script autonome (bibliothèque standard, graine fixe) |
| [resultats-simulation.md](resultats-simulation.md) | Ce que la simulation montre, ses limites, la sortie brute |
| [tailles-echantillon.csv](tailles-echantillon.csv) | Fiches et jours par bras selon l'effet et le trafic (écrit par le script) |
| [configuration.yaml](configuration.yaml) | Schéma commenté de `strategy_config`, valeurs par défaut (= AR02, AR03, AR04), profil « D11 d'origine » gardé pour relire la simulation |
| [premier-test.yaml](premier-test.yaml) | Configuration exacte du premier test : témoin + A, B, C, parts fixes, décision à la main (exception d'AR23 ; le défaut ensuite est `test_and_roll`) |
| [tache-planifiee.md](tache-planifiee.md) | `runUpsellTick()` : fréquence, réservation, bornes, journaux, base lente |
| [pieges.md](pieges.md) | Regard répété, nouveauté, mix publicitaire, récompense différée, doublons, robots, et quatre autres |
| [trafic-etape2.sql](trafic-etape2.sql) | Requête de lecture pour la question Q3 |

## Table des tailles : la formule

`tailles-echantillon.csv`, colonne `fiches_par_bras` :

```
n = (1,6449 + 0,8416)² × (variance du bras A + variance du bras B) ÷ écart²
```

Risque de 5 % d'un seul côté, puissance de 80 %, deux bras comparés, sans correction pour comparaisons multiples. `jours_a_parts_egales` = n × nombre de bras ÷ fiches par jour. Pour K01, n est d'abord compté en commandes puis divisé par le taux de commande. Variances calculées sur la loi des montants (0, 99, 158, 199, 298) avec 15 % de commandes sans code.

## Seuils : D11 d'origine, verdict de la simulation, valeur retenue

La colonne « Retenu » est celle des arbitrages AR02 et AR03 : ce sont les valeurs par défaut de [configuration.yaml](configuration.yaml).

| Seuil | D11 et D09 d'origine | Verdict de la simulation | Retenu |
|---|---|---|---|
| Jours minimum | 7 | confirmé (14 n'apporte rien de mesurable) | 7 |
| Fiches par bras | 400 | confirmé comme plancher ; ne suffit pas à conclure seul | 400 |
| Probabilité d'être le meilleur | ≥ 95 % | **bloque la décision** quand les bras sont proches | ≥ 95 % **ou** perte attendue ≤ 1 % du revenu par fiche du témoin |
| Garde-fou : pause | probabilité > 90 % | **un tiers de fausses pauses** | alerte à 90 %, pause à 97,5 %, à partir de 400 fiches par bras |
| Garde-fou : marge | 1,5 point | non mesurable pendant l'essai (13 500 fiches par bras) | gardée ; vérifiée par la part témoin après bascule |
| Contrôle de répartition | p < 0,0005 | confirmé (moins de 1 % de fausses alertes) | inchangé |
| Part témoin après bascule | 10 % | non simulée ; calcul : voit une baisse de 5 points en un mois à 200 fiches par jour | 10 % ; 20 % le premier mois si l'on veut confirmer vite |
| Durée maximum | aucune | sans elle, un test sans conclusion dure indéfiniment | 42 jours, puis alerte et décision à la main |
| Bras (F3) | 3 encadrés + témoin sous 300 fiches par jour | cohérent ; sous 100 fiches par jour, descendre à 2 bras | inchangé, plus la règle « moins de 100 » |

## Décisions prises ici, au-delà du référentiel

| N° | Décision |
|---|---|
| 1 | Le serveur tire le bras (action d'affectation de la route `PATCH …/upsell`), pas le navigateur |
| 2 | Hachage FNV-1a suivi d'un tour de mélange ; cases entières de 0 à 9 999 ; témoin en premier |
| 3 | Reprise du bras pour une même graine sur une nouvelle fiche |
| 4 | Éligibilité jugée à l'affectation sur langue, appareil et code seulement ; une fiche non éligible n'entre pas dans l'expérience |
| 5 | Exposition fictive du témoin par une sentinelle invisible, pour comparer K05 ; jamais utilisée pour décider |
| 6 | Fiches mûres : 60 minutes |
| 7 | Modèle : Dirichlet sur les montants, a priori commun de 2 fiches |
| 8 | Critère de perte attendue, alerte et pause séparées (entérinés par AR02 et AR03) ; durée maximum, garde-fou global en alerte (ajouts de ce volet) |
| 9 | Après bascule, l'expérience passe à `completed` et **reste servie** (gagnant + témoin) jusqu'à la suivante (AR05) |
| 10 | L'annulation met `auto_switch` à faux (AR05) |
| 11 | Bras forcé par l'URL (`?upsell=<clé de bras>`, `?upsell=off`), ignoré quand le service est coupé : ligne d'affectation marquée `forced`, exclue des statistiques (AR21) |
| 12 | La tâche réserve son passage par une mise à jour atomique de `weights_updated_at` ; l'admin recalcule les probabilités avec la même fonction au lieu de les lire dans le journal |

## Noms ajoutés

| Nom | Nature |
|---|---|
| `alert` | valeur de `upsell_decision_log.kind` (référentiel > `noms_ajoutes` ; présente dans la migration) |
| `guardrail_warning`, `srm`, `arm_starved`, `no_conclusion`, `winner_guardrail`, `delivery_check_due`, `all_arms_paused` | codes d'alerte |
| clés de `strategy_config` | `decision.*`, `guardrail.*`, `srm.*`, `posterior.*`, `maturity_minutes`, `starved_hours`, `delivery_reminder_days`, `test_size_per_arm`, `auto_size.*`, `floor_bp`, `control_weight_bp`, `update_minutes`, `warmup_per_arm`, `min_change_bp` |
| `?upsell=<clé de bras>` | paramètre d'URL de recette |
| `upsell.assignment.*`, `upsell.tick.*`, `upsell.alert.*` | noms de journaux |
| `invalid_strategy_config`, `experiment_superseded` | raisons (`details.reason`) portées par les codes de `05-back-office/roles.md` : 422 `upsell_experiment_invalid` et 409 `upsell_experiment_conflict` |
| clés de présentation et d'offre de `premier-test.yaml` (`duo-maman`, `carte-case-maman`, `carte-photo-maman`, `carte-case-ouverte`, `duo-premier-test`) | clés d'exemple ; les blocs de contenu portent les noms du référentiel (`titre`, `prix`, `prix_reference`, `assurance`, `titre_coche`, `detail_coche`) |

## Écarts relevés avec le référentiel ou le code

| Sujet | Constat |
|---|---|
| D11 | deux seuils remis en cause (tableau ci-dessus) : tranché par AR02 et AR03 |
| Référentiel, fichiers de `experiment/` | il n'y a pas de fichier pour le générateur à graine ni pour le contrôle de répartition : ils sont logés dans `thompson.ts` et `guardrail.ts` |
| `upsell_assignment` | aucune colonne ne dit qu'une fiche a repris le bras d'une visite précédente ; le contrôle de répartition le déduit par requête (première ligne de la graine). Non ajoutée : la seule colonne booléenne ajoutée est `forced` (AR21) |
| `ab-engine.ts` | FNV-1a seul répartit mal des graines qui se suivent (jusqu'à 3,6 points d'écart calculés). Sans effet sur les tests actuels (graine aléatoire) ; non repris pour l'upsell |
| Proposition finale §4.1 | « Bandit : chaque heure […] 10 % au moins par bras » : le témoin est exclu du partage, sa part reste fixe |
| Statut `completed` | tranché par AR05 : l'expérience terminée par une bascule continue d'être servie |

## Non vérifié

- Le trafic et le taux de commande réels de l'étape 2 (Q3) : toute la simulation repose sur 100 à 400 fiches par jour et 57 %.
- Le pseudo-code TypeScript n'a pas été compilé ni exécuté ; la logique a été exécutée en Python.
- Les diagrammes ne sont pas rendus ici.
- `simulation.py` : exécuté deux fois, mêmes chiffres ; `configuration.yaml` et `premier-test.yaml` : chargés par un analyseur YAML ; `tailles-echantillon.csv` : 9 colonnes sur 289 lignes.
