# 09 — Règle d'arrêt et bascule automatique

Décisions D08, D09 (précisée par AR03), AR02 (remplace D11), AR05. Principes F2, F4, F5, F6, F7. Calculs : [strategies.md](strategies.md) §2 et §3. Preuves chiffrées : [resultats-simulation.md](resultats-simulation.md).

> **Arbitré le 10/12/2026 (AR02, AR03).** La simulation remettait en cause deux seuils de D11 et D09 (§2 et §3). Les valeurs de la colonne « Retenu » sont la règle ; ce sont les valeurs par défaut de [configuration.yaml](configuration.yaml). La colonne « D11 d'origine » n'est gardée que pour mémoire.

## 1. Vue d'ensemble

À chaque passage de la tâche planifiée, dans cet ordre :

| Ordre | Contrôle | Effet possible |
|---|---|---|
| 1 | Contrôle de répartition (§4) | alerte ; **bloque toute bascule** tant qu'il échoue |
| 2 | Garde-fou de chaque encadré (§3) | alerte, ou pause du bras |
| 3 | Plus aucun encadré actif (§8) | expérience mise en pause, alerte |
| 4 | Poids (stratégie `thompson` seulement) | nouveaux poids |
| 5 | Règle de bascule (§2), si `auto_switch` | gagnant déclaré |
| 6 | Durée maximum (§2) | alerte « sans conclusion » |
| 7 | Après une bascule : garde-fou du gagnant (§5), rappel à 14 jours (§7) | alerte, retour au témoin |

Une seule action lourde par passage : si un bras est mis en pause, la bascule attend le passage suivant, pour être calculée sur l'état nouveau.

## 2. La règle de bascule (AR02, remplace D11)

Portée (AR22) : les conditions C4a et C4b ci-dessous valent pour les stratégies `fixed` et `thompson`. En `test_and_roll`, à la fin de la phase d'essai fixée à l'avance, le bras au meilleur revenu par fiche attendu est retenu sans seuil de probabilité ; C1, C2, C3, C5 et C6 s'appliquent.

Le système déclare un gagnant quand **toutes** les conditions sont vraies :

| N° | Condition | Calcul exact | D11 d'origine | Retenu (AR02) |
|---|---|---|---|---|
| C1 | Durée | `maintenant − started_at ≥ min_days × 24 h` | 7 | 7 |
| C2 | Effectif | chaque bras actif, témoin compris, a `min_per_arm` fiches **mûres** | 400 | 400 |
| C3 | Répartition saine | pas d'alerte de répartition en cours | — | exigé |
| C4 | Certitude | le bras en tête vérifie C4a **ou** C4b | C4a seul | C4a ou C4b |
| C4a | | probabilité d'être le meilleur ≥ `prob_best_min` | 95 % | 95 % |
| C4b | | perte attendue ≤ `max_expected_loss_pct` × revenu par fiche du témoin | absent | 1 % |
| C5 | Garde-fou | le bras en tête n'est ni en pause ni en alerte de garde-fou | « respecté » | probabilité de baisse ≤ 90 % |
| C6 | Pas de décision récente | aucune pause de bras ni annulation dans les dernières 24 h | — | exigé |

Définitions :

- **Bras en tête** : celui dont la probabilité d'être le meilleur est la plus haute parmi les bras actifs, **témoin compris**.
- **Revenu par fiche** : K02, sur les fiches mûres, depuis le début de l'expérience.
- **Perte attendue** : moyenne sur les tirages de (meilleur revenu du tirage − revenu du bras). En MAD par fiche.
- **Jours pleins** : 168 heures d'horloge depuis `started_at`, pauses comprises. Sept jours couvrent chaque jour de la semaine une fois.

### Pourquoi ajouter C4b

Constat de la simulation : avec C4a seul, la bascule n'a lieu avant 60 jours que dans 28 à 43 % des essais où l'encadré rapporte. Trois encadrés proches se partagent la probabilité ; aucun n'atteint 95 %. C4b dit : « si je me trompe en choisissant ce bras, je perds moins de 1 % ; chercher plus longtemps coûte davantage ». Avec C4a ou C4b : 79 à 100 % de bascules, au jour médian 22, 14 et 9 pour 100, 200 et 400 fiches par jour, 3 à 4 % de retours à tort au témoin, et une perte sur 60 jours réduite de 24 à 35 %.

Pour reproduire D11 d'origine (relecture de la simulation seulement) : `max_expected_loss_pct: null`.

### Durée maximum

`max_days` (42 par défaut) : si aucune bascule n'a eu lieu, alerte `no_conclusion`, une fois. L'expérience continue avec ses parts ; la décision se prend à la main, grille de `08-suivi-analytique/plan-de-mesure.md` §3. Ni le référentiel ni les arbitrages ne prévoient de durée maximum : ajout de ce volet.

### Ce qui se passe à la bascule

Dans une seule transaction :

| Objet | Écriture |
|---|---|
| Bras gagnant | `status = 'winner'`, `weight_bp = 10 000 − holdout_pct × 100` |
| Témoin | `status = 'active'`, `weight_bp = holdout_pct × 100` |
| Autres bras | `status = 'stopped'`, `weight_bp = 0` |
| Expérience | `status = 'completed'`, `winner_arm_id`, `ended_at`, `weights_updated_at` |
| Journal | une ligne `winner` (§9) |
| Alerte | « Bascule faite sur le bras A » avec les chiffres et le lien d'annulation |

L'expérience `completed` **continue d'être servie** : le gagnant à 90 %, le témoin à 10 %, et les affectations continuent de s'écrire. Elle cesse de l'être quand une nouvelle expérience démarre sur le même emplacement, ou quand on l'arrête (`POST …/stop` : tous les poids à 0).

### Si le bras en tête est le témoin

Les conditions sont les mêmes. Le témoin est déclaré gagnant : `winner_arm_id` = le témoin, tous les encadrés `stopped`, témoin à 10 000. Plus aucun encadré n'est affiché. Alerte : « Aucun encadré ne fait mieux que rien. »

## 3. Le garde-fou

Indicateur : K04, taux de commande de l'étape 2 (D09). Marge : `upsell_settings.guardrail_drop_bp` = 150 (1,5 point).

Calcul, pour chaque encadré actif : probabilité que son taux de commande soit inférieur à celui du témoin de plus de 1,5 point. Lois Bêta(1 + commandes, 1 + fiches − commandes), 10 000 tirages.

| Seuil | D09 d'origine | Retenu (AR03) | Effet |
|---|---|---|---|
| Effectif minimum avant de juger | non précisé | 400 fiches mûres dans le bras **et** dans le témoin | avant : aucun jugement |
| Alerte | — | probabilité > 90 % | alerte `guardrail_warning`, une fois par bras et par jour ; aucune action |
| Pause | probabilité > 90 % | probabilité > 97,5 % | `status = 'paused'`, `weight_bp = 0`, sa part répartie sur les autres encadrés actifs au prorata de `base_weight_bp` ; ligne de journal `pause_arm` ; alerte |

Un bras en pause l'est **quel que soit son revenu** (F6).

### Pourquoi déplacer le seuil de pause

Constat de la simulation, scénario où aucun encadré n'a d'effet :

| Règle | Essais où un bras sain est mis en pause |
|---|---|
| 90 %, dès 100 fiches | 29 à 38 % |
| 97,5 %, dès 400 fiches | 4 % |

Regarder chaque jour un seuil à 90 % revient à lancer un dé de nombreuses fois : il finit par tomber. Le prix du seuil plus haut : un bras qui casse la commande de 8 points est mis en pause dans 66 à 78 % des essais au lieu de 99 % ; dans les autres cas l'essai se conclut avant, et ce bras n'est pas choisi (son revenu est le plus bas).

Pour reproduire la règle d'origine (relecture de la simulation seulement) : `guardrail.pause_prob: 0.90`, `guardrail.min_per_arm: 100`.

Limite connue (AR03) : un écart de 1,5 point n'est pas mesurable avec certitude à notre trafic (13 500 fiches par bras) ; le garde-fou protège des fortes baisses, pas des petites.

### Ce que le garde-fou ne peut pas faire

Voir une baisse de 1,5 point demande environ 13 500 fiches par bras ([tailles-echantillon.csv](tailles-echantillon.csv)). Pendant un essai, le garde-fou n'attrape que les casses de 5 points et plus. Les petites baisses se voient après la bascule, sur la durée (§5). C'est la raison d'être de la part témoin.

### Garde-fou global

En plus du calcul par bras : si le taux de commande de **l'ensemble** des encadrés est sous celui du témoin avec une probabilité > 97,5 % (même marge, mêmes lois, fiches des encadrés actifs cumulées), alerte `guardrail_warning` sans bras. Trois encadrés cumulés donnent trois fois plus de fiches que chacun : c'est le contrôle le plus sensible dont on dispose pendant l'essai. Il ne déclenche aucune action automatique.

## 4. Le contrôle de répartition (F5)

But : vérifier que les fiches se répartissent comme les poids le voulaient. Un déséquilibre signale une panne (encadré qui fait échouer l'affectation, cache, bras jamais servi sur un appareil) et rend tous les chiffres douteux.

| Élément | Règle |
|---|---|
| Observé | par bras, le nombre de fiches **tirées** : on exclut les fiches qui ont repris le bras d'une visite précédente (étape 8 de [moteur.md](moteur.md) §3), car elles ne suivent pas les poids du moment |
| Attendu | pour chaque période entre deux lignes `weights` du journal : nombre de fiches tirées dans la période × poids du bras dans la période. On somme sur les périodes |
| Test | khi-deux d'ajustement, degrés de liberté = nombre de bras à attendu non nul − 1 |
| Seuil | p < 0,0005 |
| Effectif minimum | 200 fiches tirées au total, et attendu ≥ 5 dans chaque bras compté |
| Fréquence | à chaque passage ; alerte `srm` une fois par jour au plus |
| Effet | alerte ; C3 bloque la bascule ; aucune pause automatique |

Exemples (calculés) :

| Observé | Attendu | Khi-deux | p | Alerte |
|---|---|---|---|---|
| 700 / 700 / 700 / 700 | 700 × 4 | 0 | 1 | non |
| 742 / 705 / 611 / 742 | 700 × 4 | 16,39 | 0,00094 | non (de peu) |
| 750 / 710 / 590 / 750 | 700 × 4 | 24,57 | 0,000019 | oui |

Simulation : moins de 1 % de fausses alertes sur 30 jours de contrôle quotidien, parts fixes ou variables. Le seuil du référentiel est confirmé. Limite : à 200 fiches par jour, un bras qui perd 10 % de ses fiches n'est vu en 30 jours qu'une fois sur trois ; à 30 % de perte, il est vu en une semaine neuf fois sur dix.

Que faire d'une alerte : ne pas lire les résultats ; chercher la panne dans les journaux `upsell.assignment.*` ; comparer K05 entre bras ; si la panne est trouvée et corrigée, les fiches de la période fautive restent dans les comptes (on ne retire rien à la main) et l'on prolonge.

Contrôle voisin, `arm_starved` : un bras actif de poids non nul sans aucune fiche depuis 48 h alors que l'expérience en a reçu plus de 100 : alerte.

## 5. Après la bascule : la part témoin (D08)

| Réglage | Valeur |
|---|---|
| `holdout_pct` | 10 par défaut (`upsell_settings.holdout_default_pct`), de 5 à 50 |

Ce que la part témoin permet de voir, en jours, à 200 fiches par jour (taux de commande 57 %, risque 5 %, puissance 80 % ; même formule que la table des tailles, effectifs inégaux) :

| Part témoin | Baisse de 3 points | Baisse de 5 points | Coût par jour si l'encadré rapporte 3,42 MAD par fiche (prise de 10 %, exemple) |
|---|---|---|---|
| 5 % | 178 jours | 64 jours | 34 MAD |
| 10 % | 94 jours | 34 jours | 68 MAD |
| 20 % | 53 jours | 19 jours | 137 MAD |
| 50 % | 34 jours | 13 jours | 342 MAD |

Lecture : à 10 %, une baisse de 5 points se voit en un mois, une baisse de 3 points en un trimestre. Pour confirmer vite après un premier test, 20 % pendant le premier mois puis 10 % est un bon compromis (réglable sans code).

Pendant ce régime, à chaque passage :

| Contrôle | Seuil | Effet |
|---|---|---|
| Garde-fou du gagnant contre le témoin | même calcul qu'au §3, sur les fiches **depuis la bascule** | > 90 % : alerte `winner_guardrail` |
| | | > 97,5 % et `auto_switch` vrai : le gagnant est mis en pause, le témoin passe à 10 000 (plus d'encadré), alerte. Sans `auto_switch` : alerte seule |
| Répartition | §4 | alerte |
| Revenu par fiche du gagnant contre le témoin | affiché, intervalle à 90 % | aucun effet automatique |

## 6. L'annulation

`POST /api/admin/upsell/experiments/[id]/rollback`, bouton « Annuler la bascule », droit `upsell:publish`.

| Effet | Détail |
|---|---|
| Poids | ceux d'avant la bascule, relus dans la ligne `winner` du journal (`previous_weights_bp`) |
| Statuts | gagnant et bras arrêtés par la bascule : `active` ; les bras qui étaient en pause avant restent en pause |
| Expérience | `status = 'running'`, `winner_arm_id` nul, `ended_at` nul |
| `auto_switch` | **mis à faux**. Sinon la tâche rebasculerait au passage suivant sur les mêmes chiffres. Il se réactive à la main |
| Journal | ligne `rollback` avec l'auteur et la raison saisie |
| Fiches | aucune n'est modifiée. Celles affectées pendant le régime gagnant restent dans leur bras |
| Refus | si une autre expérience a démarré depuis sur le même emplacement : 409 `upsell_experiment_conflict` (raison `experiment_superseded`) |

L'annulation est possible tant que l'expérience n'a pas été remplacée ; il n'y a pas de délai.

## 7. Le rappel à 14 jours (F7)

La bascule se fait sur le revenu **commandé**. Le site ne sait pas ce qui est livré.

| Élément | Règle |
|---|---|
| Quand | premier passage de la tâche après `ended_at + delivery_reminder_days` (14) |
| Quoi | alerte `delivery_check_due`, une seule fois (une ligne de journal `alert` sert de témoin d'envoi) |
| Texte | « Bascule du JJ/MM sur le bras A : comparez dans Trello la livraison des commandes à 2 kits et à 1 kit, puis confirmez ou annulez. » |
| Dans l'admin | bandeau sur la vue d'ensemble tant que personne n'a saisi le relevé K08 ou cliqué « Vu » |
| Saisie attendue | K07 et K08, voir `08-suivi-analytique/plan-de-mesure.md` §4 |

## 8. Cas limites

| Cas | Comportement |
|---|---|
| Un bras actif sans trafic | C2 n'est jamais remplie : pas de bascule. Alerte `arm_starved` à 48 h ; alerte `srm` dès 200 fiches. Le bras n'est pas retiré automatiquement |
| Un bras sous l'effectif minimum du garde-fou | pas de jugement de garde-fou pour lui ; il compte dans les tirages de revenu avec son incertitude (large) |
| Égalité de probabilité entre deux bras | départage par la moyenne a posteriori la plus haute, puis par la clé de bras dans l'ordre alphabétique. Déterministe |
| Deux bras indiscernables | C4a ne sera jamais vraie ; C4b le devient quand la perte passe sous 1 % : on bascule sur l'un des deux, sans dommage |
| Tous les encadrés en pause | expérience `paused`, alerte `all_arms_paused`, **aucun gagnant déclaré**. Expérience en pause = aucune affectation, formulaire sans encadré. Une personne décide : arrêter, ou relancer avec d'autres présentations |
| Témoin seul dès le départ | refusé au lancement : une expérience a exactement un témoin et au moins un encadré (F2) |
| Un seul encadré et le témoin | règle inchangée ; C4a et C4b portent sur deux bras |
| Le témoin en tête | §2, « si le bras en tête est le témoin » |
| Le bras en tête est en alerte de garde-fou | pas de bascule (C5). Si cela dure jusqu'à `max_days` : alerte `no_conclusion` |
| Bras mis en pause à la main | traité comme une pause : part redistribuée, C6 retarde la bascule de 24 h |
| Bras remis en service à la main | `weight_bp` repart de `base_weight_bp`, les autres encadrés sont ramenés au prorata ; ses fiches passées comptent toujours |
| Part témoin modifiée en cours d'essai | autorisé, journalisé (`manual`). Les visiteuses dont la case passe d'un côté à l'autre de la frontière changent de bras à leur **prochaine fiche** seulement. À éviter : cela complique la lecture |
| Présentation modifiée en cours d'essai | interdit : nouveau bras (F8) |
| Expérience mise en pause puis reprise | les jours d'horloge continuent de compter ; les fiches d'avant comptent |
| Aucune commande dans un bras | l'a priori commun évite la division par zéro ; le bras a une moyenne proche de 0 et une probabilité d'être le meilleur proche de 0 |
| Aucune fiche mûre du tout | `decide` ne renvoie aucune action |
| Passage de la tâche manqué pendant des heures | le passage suivant calcule sur l'état courant ; rien à rattraper |
| `auto_switch` faux | les étapes 1, 2, 3, 6 et 7 du §1 tournent ; l'étape 5 est remplacée par l'affichage. Pour `thompson`, les poids bougent quand même |
| `CHECKOUT_UPSELL=off` | la tâche ne fait rien du tout, et ne journalise rien |
| Interrupteur de l'admin coupé | idem ; à la remise en service, les expériences `running` reprennent où elles en étaient |
| Deux passages en même temps | un seul obtient la réservation ([tache-planifiee.md](tache-planifiee.md) §3) |
| Annulation puis mêmes chiffres | pas de nouvelle bascule : `auto_switch` a été mis à faux (§6) |

## 9. Ce qui s'écrit dans `upsell_decision_log`

`kind` : `weights`, `pause_arm`, `winner`, `manual`, `rollback`, et `alert` (référentiel > `noms_ajoutes`, présent dans la migration), pour garder la trace des alertes envoyées et ne pas les renvoyer.

Exemple d'une ligne `winner` (champ `detail`) :

```json
{
  "criterion": "expected_loss",
  "arm": "uar_b7n4x0s2k9d1f6h3j5lq",
  "arm_key": "A",
  "is_control": false,
  "days_elapsed": 14.2,
  "thresholds": { "min_days": 7, "min_per_arm": 400, "prob_best_min": 0.95, "max_expected_loss_pct": 1.0, "guardrail_drop_bp": 150 },
  "stats": {
    "temoin": { "n": 700, "orders": 399, "revenue_net_cents": 4550100, "mean_mad": 65.0 },
    "A": { "n": 700, "orders": 405, "revenue_net_cents": 4861500, "mean_mad": 69.45 },
    "B": { "n": 700, "orders": 392, "revenue_net_cents": 4672800, "mean_mad": 66.75 },
    "C": { "n": 700, "orders": 362, "revenue_net_cents": 4301800, "mean_mad": 61.45 }
  },
  "prob_best": { "temoin": 0.062, "A": 0.737, "B": 0.196, "C": 0.004 },
  "expected_loss_mad": { "temoin": 5.02, "A": 0.53, "B": 3.28, "C": 8.56 },
  "order_rate_drop_prob": { "A": 0.184, "B": 0.423, "C": 0.924 },
  "srm": { "chi2": 0, "df": 3, "p_value": 1 },
  "previous_weights_bp": { "temoin": 2500, "A": 2500, "B": 2500, "C": 2500 },
  "weights_bp": { "temoin": 1000, "A": 9000, "B": 0, "C": 0 },
  "previous_statuses": { "temoin": "active", "A": "active", "B": "active", "C": "active" },
  "holdout_pct": 10,
  "seed": 2771400931,
  "draws": 10000
}
```

`actor` : `system:tick` pour la tâche, l'identifiant de l'admin sinon.

| `kind` | Quand | `detail` minimal |
|---|---|---|
| `weights` | lancement ; chaque changement de poids | `previous_weights_bp`, `weights_bp`, `reason`, et pour le bandit `prob_best`, `seed`, `draws` |
| `pause_arm` | pause par le garde-fou ou à la main | `arm`, `order_rate_drop_prob`, `n`, `orders` du bras et du témoin, `threshold` |
| `winner` | bascule automatique ou « déclarer gagnant » | exemple ci-dessus |
| `rollback` | annulation | `restored_weights_bp`, `reason` |
| `manual` | lancement, pause, reprise, arrêt, changement de réglage | `action`, `before`, `after` |
| `alert` (ajout) | alerte envoyée | `code`, `arm`, `value`, `day` |

## Non vérifié

- Le canal des alertes (e-mail, autre) : il appartient à `05-back-office/`. Ici une alerte est au minimum une ligne `alert` du journal et un bandeau dans l'admin.
- Que `status = 'completed'` puisse rester servi : tranché par AR05 (aucune contrainte de la migration ne s'y oppose ; l'index « une seule expérience en cours par emplacement » ne porte que sur `running`). L'alternative (garder `running` après la bascule) empêcherait de lancer le test suivant sans arrêter le gagnant.
- Les durées du §5 sont calculées, pas simulées.
