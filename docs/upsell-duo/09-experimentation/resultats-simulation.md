# 09 — Résultats de la simulation

**Relancée le 10/12/2026 après AR27 et AR28** : 2e kit à 59 MAD avec un code promo, 99 MAD sans (montants d'une fiche : 0, 99, 158, 199, 298). Les conclusions ne changent pas ; les chiffres bougent de quelques points.

**Ce sont des simulations sous hypothèses, pas des mesures.** Aucun chiffre de ce fichier ne vient du site. Le script tire des fiches fictives à partir d'un taux de commande, d'une part de paniers sans code et de taux de prise **supposés**. Il répond à une seule question : avec le trafic probable, les seuils du référentiel permettent-ils de décider, et à quel prix ?

Script : [simulation.py](simulation.py). Exécuté le 10/12/2026 avec `python3 simulation.py --reps 400 --jobs 6 --csv tailles-echantillon.csv` (Python 3.9.6, bibliothèque standard, graine 20261210, 57 secondes). Une seconde exécution du scénario `prise_10` sur un seul processus a redonné les mêmes lignes au chiffre près. La sortie brute est recopiée en annexe, sans retouche.

## 1. Ce que la simulation montre

### 1.1 La règle D11, telle qu'écrite, conclut rarement

Sur les trois scénarios où l'encadré rapporte (prise de 5, 10 et 20 %), en moyenne :

| Fiches par jour | Bascule faite avant 60 jours | Le vrai meilleur bras gagne | Un bras sain mis en pause à tort |
|---|---|---|---|
| 100 | 28 % | 16 % | 37 % |
| 200 | 36 % | 23 % | 38 % |
| 400 | 43 % | 28 % | 33 % |

Deux causes :

1. **« Probabilité d'être le meilleur ≥ 95 % » est un seuil trop haut quand les bras se ressemblent.** Trois encadrés proches se partagent la probabilité : aucun n'atteint 95 %, même quand tous battent le témoin. La règle attend une certitude dont on n'a pas besoin : savoir lequel de A ou de B est le meilleur à 0,9 MAD près ne vaut pas deux mois de test.
2. **Le garde-fou à 90 % se déclenche trop souvent par hasard.** Regardé chaque jour dès 100 fiches par bras (le référentiel ne fixe pas de minimum : 100 est l'hypothèse simulée), il met en pause au moins un bras sain dans un tiers des essais, y compris quand aucun encadré n'a le moindre effet (scénario `sans_effet` : 29 à 38 %).

### 1.2 Le seuil de 1,5 point n'est pas mesurable à ce trafic

| Baisse du taux de commande à voir | Fiches par bras nécessaires | Jours à 200 fiches par jour, 4 bras |
|---|---|---|
| 1,5 point | 13 522 | 271 |
| 3 points | 3 391 | 68 |
| 5 points | 1 224 | 25 |
| 8 points | 479 | 10 |

(Table complète : [tailles-echantillon.csv](tailles-echantillon.csv). Formule classique, risque 5 % unilatéral, puissance 80 %.)

Avec 400 fiches par bras, l'écart de taux de commande entre deux bras est connu à ± 7 points. Le garde-fou n'attrape donc que les casses franches. Dans la simulation :

| Règle | Bras à −2 points mis en pause | Bras à −8 points mis en pause | Bras sain mis en pause (sans effet) |
|---|---|---|---|
| Référentiel (90 %, dès 100 fiches) | 47 à 54 % | 99 % | 29 à 38 % |
| Proposée (97,5 %, dès 400 fiches) | 6 à 8 % | 66 à 78 % | 4 % |

Avec la règle proposée, le bras à −8 points qui n'est pas mis en pause n'est pas pour autant déclaré gagnant : l'essai s'est conclu avant, sur un autre bras. Le bras à −2 points, lui, passe : la colonne « Mauvaise » du scénario `bras_nocif_2pts` (ce bras déclaré gagnant, ou retour à tort au témoin) va de 15 à 32 % selon la stratégie. **Aucune règle ne le voit à ce trafic.** Dans ce scénario il rapporte quand même plus que le témoin (66,27 contre 64,98 MAD par fiche) : la prise compense la baisse.

Conséquence pratique : le garde-fou « 1,5 point » reste la bonne **intention**, mais c'est la **part témoin gardée après la bascule** (D08) qui le vérifie, sur des mois, pas l'essai.

### 1.3 Sept jours et 400 fiches par bras : gardés comme planchers

| Seuil du référentiel | Verdict | Raison |
|---|---|---|
| 7 jours | gardé | essai complémentaire, hors annexe (règle proposée, 400 essais, 7 contre 14 jours) : pertes sur 60 jours égales à 4 % près dans huit cas sur neuf ; à 400 fiches par jour et 20 % de prise, attendre 14 jours coûte 15 % de plus. 7 jours couvrent chaque jour de la semaine une fois |
| 400 fiches par bras | gardé comme plancher, pas comme cible | atteint en 16, 8 et 4 jours à 100, 200 et 400 fiches par jour avec 4 bras ; insuffisant à lui seul pour conclure, mais c'est le critère de perte qui décide |
| Probabilité d'être le meilleur ≥ 95 % | **à compléter** | seule, elle bloque la décision (§1.1) |
| Garde-fou : pause si la probabilité dépasse 90 % | **à corriger** | trop de fausses pauses (§1.2) |
| 1,5 point | gardé comme marge, mais non vérifiable pendant l'essai | §1.2 |

### 1.4 Règle proposée

| Paramètre | Référentiel | Proposé |
|---|---|---|
| Jours minimum | 7 | 7 |
| Fiches minimum par bras | 400 | 400 |
| Critère de bascule | probabilité d'être le meilleur ≥ 95 % | probabilité d'être le meilleur ≥ 95 % **ou** perte attendue du bras en tête ≤ 1 % du revenu par fiche du témoin |
| Durée maximum | aucune | 42 jours, puis alerte « sans conclusion » et décision à la main |
| Garde-fou, alerte | — | probabilité > 90 % que la baisse dépasse 1,5 point : alerte, aucune action |
| Garde-fou, pause | probabilité > 90 % | probabilité > 97,5 %, jugée à partir de 400 fiches dans le bras et dans le témoin |

« Perte attendue » : ce qu'on perdrait en moyenne, en MAD par fiche, si le bras en tête n'était finalement pas le meilleur. Quand elle passe sous 1 % du revenu par fiche, continuer le test coûte plus qu'il ne peut rapporter.

Effet simulé, moyenne des trois scénarios de prise :

| Fiches par jour | Règle | Bascule faite | Jour médian | Meilleur bras | Mauvaise décision | Fausse pause | Perte sur 60 jours |
|---|---|---|---|---|---|---|---|
| 100 | référentiel | 28 % | 26 | 16 % | 5 % | 37 % | 11 454 MAD |
| 100 | proposée | 79 % | 22 | 43 % | 3 % | 5 % | 8 713 MAD (−24 %) |
| 200 | référentiel | 36 % | 23 | 23 % | 3 % | 38 % | 21 219 MAD |
| 200 | proposée | 97 % | 14 | 53 % | 4 % | 4 % | 14 619 MAD (−31 %) |
| 400 | référentiel | 43 % | 19 | 28 % | 3 % | 33 % | 40 390 MAD |
| 400 | proposée | 100 % | 9 | 57 % | 4 % | 4 % | 26 190 MAD (−35 %) |

(Stratégie `fixed`. « Mauvaise décision » : retour au témoin alors qu'un encadré rapporte. Quand le meilleur bras ne gagne pas, c'est presque toujours un autre encadré, meilleur que le témoin, qui gagne : colonne « Correct » de l'annexe.)

La règle proposée ne trouve le vrai meilleur bras qu'une fois sur deux. Ce n'est pas un défaut : quand A et B diffèrent de moins de 1 MAD par fiche, se tromper entre eux ne coûte presque rien, et c'est ce que mesure la colonne « Perte ».

### 1.5 Les trois stratégies se valent à ce trafic

| Stratégie (règle proposée) | Perte sur 60 jours à 200 fiches par jour | Remarque |
|---|---|---|
| `fixed` | 14 619 MAD | la plus simple à lire |
| `thompson` | 14 910 MAD | aucun gain : trop peu de fiches pour que les parts aient le temps de bouger utilement ; à 100 fiches par jour il conclut un peu moins souvent (71 % contre 79 %) |
| `test_and_roll`, taille calculée (1 110 fiches par bras) | 16 451 MAD | conclut toujours, au jour 23 ; 5 % de mauvaises décisions |
| `test_and_roll`, 400 fiches par bras | 16 418 MAD | conclut au jour 9, mais 9 % de mauvaises décisions |

Les écarts entre stratégies sont plus petits que l'effet de la règle. Recommandation : `fixed` pour le premier test (Q9), `test_and_roll` ou `fixed` ensuite ; `thompson` seulement au-dessus de 400 fiches par jour ou avec plus de quatre bras. **Arbitré (AR04, AR23) : `test_and_roll` est la stratégie par défaut, sauf le premier test (`fixed`, décision à la main).**

### 1.6 Le prix du test

Servir d'emblée le bras A à 90 % coûterait, sur 60 jours à 200 fiches par jour, 2 223 à 8 892 MAD selon la prise (c'est le coût de la part témoin). Le test coûte 8 068 à 22 041 MAD dans les mêmes scénarios (stratégie `fixed`, règle proposée). L'écart est le prix de l'information : si un encadré cassait la commande de 8 points, le servir sans test coûterait 97 443 MAD sur la même période.

### 1.7 Contrôle de répartition

Au seuil de 0,0005, regardé chaque jour pendant 30 jours : moins de 1 % de fausses alertes, que les parts soient fixes ou variables (l'attendu est alors la somme, période par période, du nombre de fiches multiplié par les poids journalisés). Le seuil est confirmé. Sa limite : une panne qui fait perdre 10 % des affectations d'un bras n'est vue en 30 jours que dans un tiers des cas à 200 fiches par jour ; une panne de 30 % est vue en une à deux semaines.

## 2. Ce que la simulation ne dit pas

- **Le taux de prise réel.** Les scénarios couvrent 5 à 20 % parce que la littérature va de 2 à 38 % (principes, « ce que la recherche ne dit pas »).
- **Le trafic réel** (Q3) et le taux de commande réel : 57 % vient d'une mesure du 31/10 citée dans `docs/kit-etape2-accuse/README.md` (43 % de départs à l'étape 2), non relue.
- **La part de commandes sans code** (15 %) : pure hypothèse. Elle pèse sur la variance, pas sur les conclusions.
- **L'effet de nouveauté, les jours de la semaine, les changements de publicité** : le simulateur tire chaque jour dans la même loi.
- **La livraison** : tout est en revenu commandé.
- **Les regards horaires** : la règle est simulée une fois par jour. Avec 24 regards par jour, les fausses pauses de la règle du référentiel seraient plus nombreuses encore ; la règle proposée y est moins sensible (seuil plus haut, effectif minimum).
- **La méthode de calcul de production** (tirages de Dirichlet) est remplacée dans la boucle par une approximation normale, pour la vitesse. Le §2 de l'annexe compare les deux sur trois jeux de données : écarts de 0,005 au plus.
- 400 essais par cellule : les pourcentages sont connus à ± 3 à 5 points. Les écarts de moins de 5 points entre deux lignes ne signifient rien.

## 3. Refaire tourner avec les vraies valeurs

Après lecture du trafic (`trafic-etape2.sql`) : changer `P0`, `PART_SANS_CODE` et `TRAFICS` en tête du script, relancer, remplacer ce fichier. Si le taux de commande réel est très différent de 57 %, la table des tailles change peu (lignes à 45 et 70 % dans le CSV) ; si le trafic est sous 100 fiches par jour, réduire le test à deux bras.

---

# Annexe — sortie brute du script

## Sortie de simulation.py — 400 essais par cellule, graine 20261210

Simulation sous hypothèses. Aucune de ces valeurs n'est une mesure du site.

### 1. Hypothèses de la simulation

| Hypothèse | Valeur |
|---|---|
| Graine | 20261210 |
| Taux de commande de l'étape 2 (témoin) | 57 % |
| Part des commandes sans code (kit à 199) | 15 % |
| Prix : kit avec code, kit sans code | 99, 199 MAD |
| Prix du 2e kit : avec code, sans code | 59, 99 MAD |
| Revenu par fiche du témoin | 64.98 MAD (écart-type 62.5) |
| Bras | témoin + A, B, C à parts égales au départ |
| Scénarios de prise | A = taux annoncé, B = 75 % de ce taux, C = 50 % |
| Horizon | 60 jours ; après bascule : gagnant 90 %, témoin 10 % |
| Regards | un par jour (la tâche réelle : un par heure) |

Revenu vrai par fiche, par scénario (MAD) :

| Scénario | Témoin | A | B | C |
|---|---|---|---|---|
| sans_effet | 64.98 | 64.98 | 64.98 | 64.98 |
| prise_5 | 64.98 | 66.83 | 66.37 | 65.91 |
| prise_10 | 64.98 | 68.68 | 67.76 | 66.83 |
| prise_20 | 64.98 | 72.39 | 70.54 | 68.68 |
| bras_nocif_2pts | 64.98 | 66.27 | 67.76 | 66.83 |
| bras_casse_8pts | 64.98 | 59.04 | 67.76 | 66.83 |

Règles comparées :

| Paramètre | Référentiel (D11) | Proposée |
|---|---|---|
| Jours minimum | 7 | 7 |
| Fiches minimum par bras | 400 | 400 |
| Probabilité d'être le meilleur | 0.95 | 0.95 |
| ou perte attendue du bras en tête ≤ (MAD par fiche) | — | 0.65 |
| Durée maximum (jours) | — | 42 |
| Garde-fou : baisse tolérée du taux de commande | 0.015 | 0.015 |
| Garde-fou : probabilité qui déclenche la pause | 0.9 | 0.975 |
| Garde-fou : fiches minimum par bras avant de juger | 100 | 400 |

`test_and_roll / taille calculée` : fiches par bras = formule de Feit et Berman (2019) avec population = 90 jours de trafic, écart-type du revenu par fiche, écart-type a priori entre bras = 3 MAD : 715, 1110, 1679 fiches par bras pour 100, 200, 400 fiches par jour.

### 2. Contrôle des outils de calcul

Probabilité d'être le meilleur : méthode de production (Dirichlet sur les montants, 20 000 tirages) contre l'approximation normale utilisée pour simuler vite.

| Jeu de données | Bras | Dirichlet | Approx. normale |
|---|---|---|---|
| 400 fiches par bras, prise 10 % | témoin | 0.002 | 0.002 |
|  | A | 0.072 | 0.072 |
|  | B | 0.129 | 0.125 |
|  | C | 0.797 | 0.801 |
| 1 500 fiches par bras, prise 20 % | témoin | 0.000 | 0.000 |
|  | A | 0.895 | 0.894 |
|  | B | 0.096 | 0.096 |
|  | C | 0.009 | 0.010 |
| 120 fiches par bras, sans effet | témoin | 0.523 | 0.527 |
|  | A | 0.206 | 0.202 |
|  | B | 0.266 | 0.267 |
|  | C | 0.005 | 0.004 |

Khi-deux : observé 260/240/255/245 contre 250 attendus → statistique 1.000, 3 degrés de liberté, p = 0.8013 (valeur de table : 0,8013).

### 3. Résultats par scénario

Colonnes : **Décidé** = part des essais où une bascule automatique a eu lieu avant 60 jours ; **Jour** = jour médian de la bascule (et 9e décile) ; **Meilleur** = le vrai meilleur bras a gagné ; **Correct** = un encadré meilleur que le témoin, mais pas le meilleur ; **Mauvaise** = retour au témoin alors qu'un encadré rapporte, ou bras hors garde-fou déclaré gagnant ; **Fausse pause** = un bras sain mis en pause par le garde-fou ; **Perte essai** = revenu commandé perdu avant la décision, contre le meilleur bras servi à tous (MAD) ; **Perte 60 j** = même perte sur les 60 jours, bascule et part témoin comprises.

#### Scénario `sans_effet`

| Fiches/jour | Stratégie / règle | Décidé | Jour (méd. – p90) | Meilleur | Correct | Mauvaise | Fausse pause | Perte essai | Perte 60 j |
|---|---|---|---|---|---|---|---|---|---|
| 100 | fixed / référentiel | 10 % | 19 – 54 | (égaux) | (égaux) | (égaux) | 38 % | 0 | 0 |
| 100 | fixed / proposée | 74 % | 21 – 36 | (égaux) | (égaux) | (égaux) | 4 % | 0 | 0 |
| 100 | test_and_roll / 400 par bras | 100 % | 17 – 18 | (égaux) | (égaux) | (égaux) | 32 % | 0 | 0 |
| 100 | test_and_roll / taille calculée | 100 % | 30 – 31 | (égaux) | (égaux) | (égaux) | 5 % | 0 | 0 |
| 100 | thompson / référentiel | 10 % | 17 – 38 | (égaux) | (égaux) | (égaux) | 43 % | 0 | 0 |
| 100 | thompson / proposée | 61 % | 31 – 39 | (égaux) | (égaux) | (égaux) | 4 % | 0 | 0 |
| 200 | fixed / référentiel | 12 % | 16 – 49 | (égaux) | (égaux) | (égaux) | 36 % | 0 | 0 |
| 200 | fixed / proposée | 96 % | 15 – 32 | (égaux) | (égaux) | (égaux) | 4 % | 0 | 0 |
| 200 | test_and_roll / 400 par bras | 100 % | 9 – 9 | (égaux) | (égaux) | (égaux) | 24 % | 0 | 0 |
| 200 | test_and_roll / taille calculée | 100 % | 23 – 24 | (égaux) | (égaux) | (égaux) | 4 % | 0 | 0 |
| 200 | thompson / référentiel | 12 % | 17 – 46 | (égaux) | (égaux) | (égaux) | 40 % | 0 | 0 |
| 200 | thompson / proposée | 92 % | 18 – 32 | (égaux) | (égaux) | (égaux) | 3 % | 0 | 0 |
| 400 | fixed / référentiel | 13 % | 13 – 41 | (égaux) | (égaux) | (égaux) | 29 % | 0 | 0 |
| 400 | fixed / proposée | 100 % | 10 – 23 | (égaux) | (égaux) | (égaux) | 4 % | 0 | 0 |
| 400 | test_and_roll / 400 par bras | 100 % | 7 – 7 | (égaux) | (égaux) | (égaux) | 26 % | 0 | 0 |
| 400 | test_and_roll / taille calculée | 100 % | 18 – 18 | (égaux) | (égaux) | (égaux) | 4 % | 0 | 0 |
| 400 | thompson / référentiel | 14 % | 13 – 53 | (égaux) | (égaux) | (égaux) | 34 % | 0 | 0 |
| 400 | thompson / proposée | 100 % | 10 – 22 | (égaux) | (égaux) | (égaux) | 2 % | 0 | 0 |

#### Scénario `prise_5`

| Fiches/jour | Stratégie / règle | Décidé | Jour (méd. – p90) | Meilleur | Correct | Mauvaise | Fausse pause | Perte essai | Perte 60 j |
|---|---|---|---|---|---|---|---|---|---|
| 100 | fixed / référentiel | 16 % | 26 – 54 | 6 % | 6 % | 5 % | 40 % | 4717 | 5277 |
| 100 | fixed / proposée | 74 % | 23 – 36 | 31 % | 36 % | 7 % | 5 % | 2373 | 4417 |
| 100 | test_and_roll / 400 par bras | 100 % | 17 – 18 | 30 % | 54 % | 16 % | 31 % | 1345 | 4703 |
| 100 | test_and_roll / taille calculée | 100 % | 30 – 31 | 39 % | 47 % | 14 % | 7 % | 2446 | 4526 |
| 100 | thompson / référentiel | 13 % | 24 – 55 | 2 % | 3 % | 7 % | 42 % | 4413 | 5041 |
| 100 | thompson / proposée | 61 % | 32 – 40 | 24 % | 29 % | 8 % | 4 % | 2825 | 4589 |
| 200 | fixed / référentiel | 20 % | 25 – 48 | 10 % | 7 % | 2 % | 39 % | 9245 | 10205 |
| 200 | fixed / proposée | 94 % | 15 – 32 | 39 % | 48 % | 8 % | 5 % | 3122 | 8068 |
| 200 | test_and_roll / 400 par bras | 100 % | 9 – 9 | 35 % | 49 % | 16 % | 28 % | 1427 | 9101 |
| 200 | test_and_roll / taille calculée | 100 % | 23 – 24 | 42 % | 48 % | 10 % | 5 % | 3770 | 8491 |
| 200 | thompson / référentiel | 15 % | 20 – 54 | 5 % | 5 % | 5 % | 41 % | 8532 | 9720 |
| 200 | thompson / proposée | 95 % | 18 – 31 | 41 % | 45 % | 9 % | 4 % | 3319 | 8206 |
| 400 | fixed / référentiel | 25 % | 18 – 51 | 14 % | 7 % | 4 % | 30 % | 17094 | 19793 |
| 400 | fixed / proposée | 100 % | 10 – 20 | 42 % | 49 % | 8 % | 4 % | 3916 | 15598 |
| 400 | test_and_roll / 400 par bras | 100 % | 7 – 7 | 36 % | 53 % | 11 % | 24 % | 2283 | 16674 |
| 400 | test_and_roll / taille calculée | 100 % | 18 – 18 | 43 % | 49 % | 8 % | 5 % | 5761 | 16099 |
| 400 | thompson / référentiel | 21 % | 26 – 49 | 12 % | 6 % | 4 % | 37 % | 16620 | 18846 |
| 400 | thompson / proposée | 100 % | 10 – 19 | 43 % | 49 % | 8 % | 4 % | 3829 | 15419 |

#### Scénario `prise_10`

| Fiches/jour | Stratégie / règle | Décidé | Jour (méd. – p90) | Meilleur | Correct | Mauvaise | Fausse pause | Perte essai | Perte 60 j |
|---|---|---|---|---|---|---|---|---|---|
| 100 | fixed / référentiel | 27 % | 30 – 55 | 15 % | 8 % | 4 % | 38 % | 9072 | 10255 |
| 100 | fixed / proposée | 78 % | 22 – 37 | 41 % | 35 % | 2 % | 4 % | 4604 | 7900 |
| 100 | test_and_roll / 400 par bras | 100 % | 17 – 18 | 40 % | 53 % | 6 % | 24 % | 2720 | 8158 |
| 100 | test_and_roll / taille calculée | 100 % | 30 – 31 | 46 % | 50 % | 4 % | 5 % | 4882 | 8107 |
| 100 | thompson / référentiel | 17 % | 29 – 48 | 8 % | 3 % | 6 % | 40 % | 8481 | 9749 |
| 100 | thompson / proposée | 69 % | 31 – 39 | 40 % | 26 % | 3 % | 4 % | 5341 | 8020 |
| 200 | fixed / référentiel | 34 % | 23 – 55 | 21 % | 10 % | 3 % | 36 % | 16514 | 18948 |
| 200 | fixed / proposée | 96 % | 15 – 31 | 52 % | 41 % | 3 % | 4 % | 5860 | 13748 |
| 200 | test_and_roll / 400 par bras | 100 % | 9 – 9 | 45 % | 45 % | 10 % | 27 % | 2834 | 15565 |
| 200 | test_and_roll / taille calculée | 100 % | 23 – 24 | 49 % | 47 % | 4 % | 7 % | 7520 | 15315 |
| 200 | thompson / référentiel | 26 % | 24 – 53 | 14 % | 6 % | 6 % | 39 % | 15896 | 18686 |
| 200 | thompson / proposée | 98 % | 17 – 28 | 52 % | 45 % | 2 % | 3 % | 6075 | 13708 |
| 400 | fixed / référentiel | 38 % | 22 – 48 | 24 % | 12 % | 2 % | 33 % | 31325 | 37166 |
| 400 | fixed / proposée | 100 % | 9 – 19 | 56 % | 43 % | 2 % | 4 % | 7440 | 24759 |
| 400 | test_and_roll / 400 par bras | 100 % | 7 – 7 | 45 % | 49 % | 6 % | 23 % | 4576 | 28579 |
| 400 | test_and_roll / taille calculée | 100 % | 18 – 18 | 59 % | 40 % | 1 % | 5 % | 11510 | 25792 |
| 400 | thompson / référentiel | 42 % | 24 – 51 | 28 % | 11 % | 4 % | 40 % | 27453 | 33938 |
| 400 | thompson / proposée | 100 % | 10 – 19 | 63 % | 35 % | 2 % | 5 % | 7267 | 22366 |

#### Scénario `prise_20`

| Fiches/jour | Stratégie / règle | Décidé | Jour (méd. – p90) | Meilleur | Correct | Mauvaise | Fausse pause | Perte essai | Perte 60 j |
|---|---|---|---|---|---|---|---|---|---|
| 100 | fixed / référentiel | 42 % | 22 – 51 | 26 % | 11 % | 5 % | 34 % | 15475 | 18830 |
| 100 | fixed / proposée | 84 % | 20 – 34 | 57 % | 28 % | 0 % | 6 % | 8510 | 13821 |
| 100 | test_and_roll / 400 par bras | 100 % | 17 – 18 | 50 % | 46 % | 3 % | 35 % | 5375 | 14082 |
| 100 | test_and_roll / taille calculée | 100 % | 30 – 31 | 64 % | 35 % | 0 % | 4 % | 9789 | 14277 |
| 100 | thompson / référentiel | 34 % | 33 – 50 | 18 % | 10 % | 5 % | 43 % | 15197 | 18060 |
| 100 | thompson / proposée | 82 % | 31 – 39 | 62 % | 20 % | 1 % | 4 % | 10050 | 14139 |
| 200 | fixed / référentiel | 55 % | 20 – 52 | 38 % | 14 % | 4 % | 38 % | 26888 | 34504 |
| 200 | fixed / proposée | 99 % | 12 – 26 | 68 % | 31 % | 0 % | 4 % | 9898 | 22041 |
| 200 | test_and_roll / 400 par bras | 100 % | 9 – 9 | 53 % | 45 % | 2 % | 29 % | 5715 | 24590 |
| 200 | test_and_roll / taille calculée | 100 % | 23 – 24 | 67 % | 33 % | 0 % | 6 % | 15078 | 25549 |
| 200 | thompson / référentiel | 50 % | 22 – 48 | 32 % | 14 % | 4 % | 41 % | 25454 | 32588 |
| 200 | thompson / proposée | 100 % | 17 – 29 | 68 % | 31 % | 0 % | 6 % | 11457 | 22817 |
| 400 | fixed / référentiel | 66 % | 17 – 47 | 48 % | 15 % | 3 % | 34 % | 46635 | 64212 |
| 400 | fixed / proposée | 100 % | 8 – 16 | 72 % | 27 % | 1 % | 4 % | 12802 | 38212 |
| 400 | test_and_roll / 400 par bras | 100 % | 7 – 7 | 56 % | 42 % | 1 % | 26 % | 9354 | 44659 |
| 400 | test_and_roll / taille calculée | 100 % | 18 – 18 | 74 % | 26 % | 0 % | 6 % | 22998 | 43925 |
| 400 | thompson / référentiel | 70 % | 19 – 48 | 55 % | 12 % | 2 % | 36 % | 38504 | 54101 |
| 400 | thompson / proposée | 100 % | 9 – 16 | 69 % | 31 % | 0 % | 4 % | 12158 | 39033 |

#### Scénario `bras_nocif_2pts`

| Fiches/jour | Stratégie / règle | Décidé | Jour (méd. – p90) | Meilleur | Correct | Mauvaise | Fausse pause | Bras nocif en pause | Perte essai | Perte 60 j |
|---|---|---|---|---|---|---|---|---|---|---|
| 100 | fixed / référentiel | 28 % | 25 – 54 | 15 % | 6 % | 8 % | 30 % | 47 % | 6923 | 8014 |
| 100 | fixed / proposée | 69 % | 23 – 37 | 35 % | 18 % | 15 % | 3 % | 6 % | 3918 | 6696 |
| 100 | test_and_roll / 400 par bras | 100 % | 17 – 18 | 37 % | 31 % | 32 % | 22 % | 28 % | 2110 | 6934 |
| 100 | test_and_roll / taille calculée | 100 % | 30 – 31 | 43 % | 28 % | 29 % | 4 % | 8 % | 3883 | 6966 |
| 100 | thompson / référentiel | 21 % | 25 – 54 | 7 % | 2 % | 11 % | 37 % | 46 % | 6523 | 7849 |
| 100 | thompson / proposée | 70 % | 31 – 38 | 36 % | 18 % | 17 % | 2 % | 9 % | 4291 | 6815 |
| 200 | fixed / référentiel | 34 % | 20 – 50 | 20 % | 7 % | 7 % | 28 % | 50 % | 12735 | 15318 |
| 200 | fixed / proposée | 96 % | 14 – 28 | 48 % | 26 % | 23 % | 3 % | 8 % | 4590 | 12218 |
| 200 | test_and_roll / 400 par bras | 100 % | 9 – 9 | 41 % | 28 % | 31 % | 21 % | 24 % | 2245 | 13152 |
| 200 | test_and_roll / taille calculée | 100 % | 23 – 24 | 45 % | 28 % | 26 % | 3 % | 11 % | 5967 | 12836 |
| 200 | thompson / référentiel | 26 % | 22 – 49 | 13 % | 5 % | 8 % | 32 % | 56 % | 11931 | 14722 |
| 200 | thompson / proposée | 96 % | 17 – 31 | 51 % | 28 % | 18 % | 3 % | 8 % | 5169 | 11980 |
| 400 | fixed / référentiel | 46 % | 23 – 48 | 32 % | 8 % | 6 % | 25 % | 54 % | 23129 | 28518 |
| 400 | fixed / proposée | 100 % | 10 – 20 | 53 % | 23 % | 24 % | 4 % | 8 % | 6062 | 22372 |
| 400 | test_and_roll / 400 par bras | 100 % | 7 – 7 | 43 % | 27 % | 30 % | 21 % | 28 % | 3670 | 25073 |
| 400 | test_and_roll / taille calculée | 100 % | 18 – 18 | 58 % | 24 % | 18 % | 4 % | 12 % | 9072 | 21715 |
| 400 | thompson / référentiel | 36 % | 25 – 50 | 22 % | 6 % | 8 % | 31 % | 56 % | 21997 | 27791 |
| 400 | thompson / proposée | 100 % | 10 – 20 | 52 % | 26 % | 22 % | 4 % | 12 % | 6027 | 22398 |

#### Scénario `bras_casse_8pts`

| Fiches/jour | Stratégie / règle | Décidé | Jour (méd. – p90) | Meilleur | Correct | Mauvaise | Fausse pause | Bras nocif en pause | Perte essai | Perte 60 j |
|---|---|---|---|---|---|---|---|---|---|---|
| 100 | fixed / référentiel | 39 % | 25 – 50 | 21 % | 9 % | 8 % | 33 % | 99 % | 8025 | 9621 |
| 100 | fixed / proposée | 93 % | 20 – 34 | 55 % | 30 % | 9 % | 4 % | 66 % | 6591 | 9468 |
| 100 | test_and_roll / 400 par bras | 100 % | 15 – 17 | 46 % | 36 % | 18 % | 26 % | 84 % | 3462 | 8306 |
| 100 | test_and_roll / taille calculée | 100 % | 27 – 30 | 52 % | 38 % | 10 % | 3 % | 77 % | 7521 | 10202 |
| 100 | thompson / référentiel | 31 % | 28 – 51 | 15 % | 6 % | 10 % | 30 % | 99 % | 6868 | 8452 |
| 100 | thompson / proposée | 78 % | 34 – 39 | 49 % | 23 % | 6 % | 3 % | 66 % | 7166 | 9166 |
| 200 | fixed / référentiel | 50 % | 22 – 55 | 29 % | 16 % | 6 % | 30 % | 99 % | 13530 | 16771 |
| 200 | fixed / proposée | 100 % | 12 – 22 | 57 % | 34 % | 8 % | 2 % | 66 % | 7279 | 14547 |
| 200 | test_and_roll / 400 par bras | 100 % | 8 – 9 | 48 % | 33 % | 18 % | 22 % | 85 % | 3795 | 14429 |
| 200 | test_and_roll / taille calculée | 100 % | 20 – 23 | 58 % | 33 % | 9 % | 4 % | 92 % | 9592 | 15726 |
| 200 | thompson / référentiel | 45 % | 23 – 52 | 27 % | 8 % | 10 % | 33 % | 99 % | 10839 | 14707 |
| 200 | thompson / proposée | 99 % | 18 – 25 | 59 % | 32 % | 9 % | 5 % | 67 % | 7495 | 13799 |
| 400 | fixed / référentiel | 57 % | 19 – 48 | 40 % | 12 % | 4 % | 27 % | 99 % | 22953 | 28833 |
| 400 | fixed / proposée | 100 % | 8 – 14 | 62 % | 34 % | 4 % | 3 % | 78 % | 9156 | 22749 |
| 400 | test_and_roll / 400 par bras | 100 % | 7 – 7 | 51 % | 36 % | 13 % | 23 % | 94 % | 5847 | 25112 |
| 400 | test_and_roll / taille calculée | 100 % | 15 – 16 | 60 % | 34 % | 5 % | 2 % | 98 % | 12795 | 25361 |
| 400 | thompson / référentiel | 58 % | 18 – 47 | 37 % | 14 % | 6 % | 28 % | 99 % | 17775 | 25223 |
| 400 | thompson / proposée | 100 % | 9 – 13 | 62 % | 29 % | 10 % | 4 % | 67 % | 7783 | 23068 |

### 4. Synthèse par règle (moyenne des scénarios `prise_5`, `prise_10`, `prise_20`)

| Fiches/jour | Stratégie / règle | Décidé | Jour médian moyen | Meilleur | Mauvaise | Fausse pause | Perte 60 j (MAD) |
|---|---|---|---|---|---|---|---|
| 100 | fixed / référentiel | 28 % | 26 | 16 % | 5 % | 37 % | 11454 |
| 100 | fixed / proposée | 79 % | 22 | 43 % | 3 % | 5 % | 8713 |
| 100 | test_and_roll / 400 par bras | 100 % | 17 | 40 % | 9 % | 30 % | 8981 |
| 100 | test_and_roll / taille calculée | 100 % | 30 | 50 % | 6 % | 5 % | 8970 |
| 100 | thompson / référentiel | 21 % | 29 | 10 % | 6 % | 41 % | 10950 |
| 100 | thompson / proposée | 71 % | 31 | 42 % | 4 % | 4 % | 8916 |
| 200 | fixed / référentiel | 36 % | 23 | 23 % | 3 % | 38 % | 21219 |
| 200 | fixed / proposée | 97 % | 14 | 53 % | 4 % | 4 % | 14619 |
| 200 | test_and_roll / 400 par bras | 100 % | 9 | 44 % | 9 % | 28 % | 16418 |
| 200 | test_and_roll / taille calculée | 100 % | 23 | 52 % | 5 % | 6 % | 16451 |
| 200 | thompson / référentiel | 30 % | 22 | 17 % | 5 % | 40 % | 20331 |
| 200 | thompson / proposée | 98 % | 17 | 54 % | 4 % | 4 % | 14910 |
| 400 | fixed / référentiel | 43 % | 19 | 28 % | 3 % | 33 % | 40390 |
| 400 | fixed / proposée | 100 % | 9 | 57 % | 4 % | 4 % | 26190 |
| 400 | test_and_roll / 400 par bras | 100 % | 7 | 46 % | 6 % | 24 % | 29971 |
| 400 | test_and_roll / taille calculée | 100 % | 18 | 59 % | 3 % | 5 % | 28605 |
| 400 | thompson / référentiel | 44 % | 23 | 31 % | 3 % | 38 % | 35628 |
| 400 | thompson / proposée | 100 % | 10 | 58 % | 3 % | 4 % | 25606 |

### 5. Garde-fou seul

| Fiches/jour | Règle | Fausse pause (scénario `sans_effet`, stratégie fixed) | Bras à −2 points mis en pause | Bras à −8 points mis en pause |
|---|---|---|---|---|
| 100 | référentiel | 38 % | 47 % | 99 % |
| 100 | proposée | 4 % | 6 % | 66 % |
| 200 | référentiel | 36 % | 50 % | 99 % |
| 200 | proposée | 4 % | 8 % | 66 % |
| 400 | référentiel | 29 % | 54 % | 99 % |
| 400 | proposée | 4 % | 8 % | 78 % |

### 6. Repère : ce que coûterait de ne pas tester

Perte sur 60 jours si le bras A était servi à 90 % dès le premier jour, sans essai (seule la part témoin coûte, plus l'écart de A au meilleur bras). Calcul exact, sans tirage.

| Scénario | 100 fiches/jour | 200 fiches/jour | 400 fiches/jour |
|---|---|---|---|
| sans_effet | 0 | 0 | 0 |
| prise_5 | 1112 | 2223 | 4446 |
| prise_10 | 2223 | 4446 | 8892 |
| prise_20 | 4446 | 8892 | 17784 |
| bras_nocif_2pts | 9680 | 19359 | 38718 |
| bras_casse_8pts | 48721 | 97443 | 194886 |

### 7. Contrôle de répartition (khi-deux, seuil 0,0005)

Un contrôle par jour pendant 30 jours, 4 bras. « Fausse alerte » : au moins une alerte en 30 jours alors que le tirage est sain. « Panne » : un bras perd une part de ses affectations. L'attendu est la somme, jour par jour, du nombre de fiches multiplié par les poids journalisés.

| Fiches par jour | Parts | Fausse alerte | Panne 10 % vue à 14 j | Panne 10 % vue à 30 j | Panne 30 % vue à 7 j | Panne 30 % vue à 14 j |
|---|---|---|---|---|---|---|
| 100 | fixes | 0.8 % | 4 % | 10 % | 35 % | 92 % |
| 100 | variables (bandit) | 0.5 % | 2 % | 8 % | 36 % | 92 % |
| 200 | fixes | 0.8 % | 6 % | 34 % | 90 % | 100 % |
| 200 | variables (bandit) | 0.5 % | 6 % | 36 % | 88 % | 100 % |
| 400 | fixes | 0.2 % | 32 % | 83 % | 100 % | 100 % |
| 400 | variables (bandit) | 0.2 % | 32 % | 87 % | 100 % | 100 % |
