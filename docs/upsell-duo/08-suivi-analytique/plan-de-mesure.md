# 08 — Plan de mesure du premier test

Premier test : témoin + A, B, C à parts égales, décision à la main (question Q9). Configuration : `09-experimentation/premier-test.yaml`. Règle de lecture : `09-experimentation/regle-arret-bascule.md`.

Ce que le test peut dire, et en combien de temps, dépend du trafic (question Q3). Les durées ci-dessous supposent 200 fiches par jour à l'étape 2 ; `09-experimentation/tailles-echantillon.csv` donne les autres cas. Les ordres de grandeur viennent de simulations sous hypothèses, pas de mesures.

## 1. Ce qu'on peut savoir, et quand

| Question | Indicateur | Délai à 200 fiches par jour | Fiabilité |
|---|---|---|---|
| La mesure marche-t-elle ? | contrôles de santé | 2 jours | certaine |
| L'encadré est-il vu ? | K05 | 3 jours | bonne |
| Quel encadré est le plus coché ? | K01, taux de coche | 2 à 4 semaines si l'écart est du simple au double ; pas de réponse si les bras sont proches | moyenne |
| L'encadré casse-t-il la commande ? | K04 | 10 jours pour une baisse de 8 points ; 10 semaines pour 3 points | faible sous 5 points |
| L'encadré rapporte-t-il ? | K02 | 3 semaines si la prise atteint 20 % ; 3 mois à 10 % | faible |
| La coche est-elle regrettée ? | K07 | 2 à 3 semaines | dépend du relevé |
| Les colis à 2 kits sont-ils livrés ? | K08 | 4 à 6 semaines après la première commande | dépend du relevé |

À retenir : **K02 ne tranchera pas vite.** Le gain d'un 2e kit (quelques MAD par fiche) est petit devant le hasard des commandes (une fiche vaut 0 ou 99). Ce qui se lit tôt et sûrement, c'est le taux de prise et l'absence de casse franche. La décision du premier test s'appuie là-dessus.

## 2. Avant le lancement (jour J−1)

| Contrôle | Résultat attendu |
|---|---|
| Trafic lu en base (`09-experimentation/trafic-etape2.sql`) | noté dans `premier-test.yaml` ; durée prévue recalculée |
| Commande de test à 2 kits sur `/kit?upsell=a` | fiche admin : ligne « Kit duo » ; carte Trello : `quantity 2`, note `upsell:…` ; `purchase` avec `upsell_selected: true` |
| Outil de test des événements de Meta | `value` = total du remerciement ; `num_items: 2` |
| `/admin/upsell` | la commande de test n'apparaît **pas** (bras forcé, hors statistiques) |
| Question Q4 lue (lead compté comme achat) | réponse notée ; voie A décidée ou non |
| Étiquette Trello « 2e kit retiré » créée, équipe prévenue | Q7 |

## 3. Lecture semaine par semaine

### Jours 1 et 2 — la mesure

On ne regarde **aucun** résultat. On vérifie :

| Contrôle | Où | Si ça ne va pas |
|---|---|---|
| Les quatre bras reçoivent des fiches, parts proches de 25 % | `/admin/upsell`, part observée | déséquilibre visible à l'œil (un bras à 10 %) : mettre l'expérience en pause, lire les journaux `upsell.assignment.*` |
| K05 du témoin et des encadrés du même ordre | `/admin/upsell` | écart fort : l'observateur de visibilité ne se déclenche pas |
| Couverture des événements stable | « Santé de la mesure » | noter le niveau : il sert de repère pour la suite |
| Aucune erreur `upsell.*` répétée | journaux | couper par l'interrupteur de l'admin |
| Taux de commande global de l'étape 2 dans sa plage habituelle | `/admin/analytics/checkout` | chute nette tous bras confondus : couper (`CHECKOUT_UPSELL=off`) et chercher une régression |

### Fin de semaine 1 (jour 7)

| On regarde | On en tire |
|---|---|
| K05 par bras | l'encadré est-il vu par la plupart des fiches ? Sinon, revoir l'emplacement avant de juger le texte |
| K01 et taux de coche, sans conclure | premier ordre de grandeur de la prise ; il fixe la durée restante (table des tailles) |
| Garde-fou | une alerte à ce stade est fréquente par hasard : on note, on ne coupe que si l'écart dépasse 8 points |
| K06 | un taux de décoche élevé sur un bras signale un texte mal compris |
| Trello | premier relevé K07 |

On ne déclare pas de gagnant. On ne change aucun texte (F8).

### Fin de semaine 2 (jour 14)

| On regarde | Décision possible |
|---|---|
| Garde-fou : un bras en alerte deux semaines de suite, écart ≥ 5 points | mettre ce bras en pause à la main |
| K01 : un bras à moins de la moitié du meilleur, avec au moins 150 commandes chacun | l'arrêter : il ne rattrapera pas |
| K02 : probabilité d'être le meilleur et perte attendue, affichées dans l'admin | si la perte attendue du bras en tête est sous 1 % du revenu par fiche du témoin : on peut déclarer ce bras gagnant |
| K07 | si plus d'un 2e kit sur trois est retiré à l'appel : revoir le texte (la coche n'est pas comprise) avant de généraliser |

### Fin de semaine 3 et 4

Même grille. À la fin de la semaine 4, ou à 42 jours au plus, on décide avec ce qu'on a :

| Situation | Décision |
|---|---|
| Aucun bras en pause, perte attendue du bras en tête sous 1 % | déclarer ce bras gagnant ; part témoin à 10 % |
| Bras proches (aucun ne se détache), garde-fou vert | garder le bras au meilleur K01 ; lancer le test suivant (59 contre 60, prix par kit) |
| Garde-fou en alerte persistante sur tous les encadrés | arrêter : le témoin gagne. Revoir l'emplacement |
| Prise sous 3 % partout | arrêter ou changer d'approche (emplacement `after_confirm`) |

### Quatorze jours après la décision

Rappel dans l'admin (F7). On compare dans Trello la livraison des commandes à 2 kits et à 1 kit (K08) et on confirme, ou on annule la bascule.

## 4. Relevés à la main dans Trello

### K07 — retrait du 2e kit à l'appel

| Élément | Règle |
|---|---|
| Geste de l'équipe | à l'appel, annoncer « 2 kits, 158 MAD plus la livraison » (E2). Si la cliente retire le 2e kit : poser l'étiquette « 2e kit retiré » sur la carte |
| Population | cartes dont la note contient `upsell:` |
| Numérateur | cartes `upsell:` avec l'étiquette « 2e kit retiré » |
| Dénominateur | cartes `upsell:` dont l'appel a abouti (confirmées ou annulées, hors injoignables) |
| Rythme | chaque lundi, sur la semaine écoulée |
| Par bras | la note porte la clé de l'offre, pas le bras. Pour le détail par bras : croiser l'identifiant de commande de la carte avec `orders.upsell_arm_id` (fiche du lead) |
| Saisie | dans `/admin/upsell`, bloc « À relever dans Trello » : semaine, cartes appelées, 2e kits retirés |

Correction à connaître : quand le 2e kit est retiré à l'appel, la commande reste à 158 en base (298 sans code). Le revenu commandé (K02) surestime donc le revenu confirmé, d'autant plus que K07 est haut. Revenu par fiche corrigé = K02 − (K07 × K01 × K04 × prix moyen du 2e kit) ; le prix du 2e kit vaut 59 avec un code promo, 99 sans (lire `orders.upsell_cents`).

### K08 — livraison

| Élément | Règle |
|---|---|
| Groupes | cartes `quantity 2` avec `upsell:` contre cartes `quantity 1`, expédiées sur la même période |
| Numérateur | colis livrés (liste « Livré » ou équivalent du tableau) |
| Dénominateur | colis expédiés dont le sort est connu (livré, refusé, retourné) |
| Rythme | à J+14 après la bascule, puis chaque mois |
| Lecture | revenu livré par commande = taux de livraison × panier. Le duo reste gagnant sur le revenu tant que (taux à 2 kits ÷ taux à 1 kit) ≥ panier à 1 kit ÷ panier à 2 kits, soit 99 ÷ 158 = 62 % |
| Limite de cette lecture | un colis refusé coûte un aller-retour. Seuil réel : (taux à 2 kits × 158 − (1 − taux à 2 kits) × coût d'un retour) ≥ (taux à 1 kit × 99 − (1 − taux à 1 kit) × coût d'un retour). Le coût d'un retour n'est pas dans ce dossier : à fournir |
| Effectif utile | avec 50 commandes à 2 kits, le taux de livraison est connu à ± 14 points ; avec 200, à ± 7 ; avec 400, à ± 5 (intervalle à 95 %, taux proche de 50 à 75 %) |

### Ce qu'on ne relève pas

Le contenu des appels, le nom des clientes, les numéros : rien de cela n'entre dans l'admin. Seulement des comptes par semaine.

## 5. Journal de test

À tenir dans `/admin/upsell` (journal des décisions, entrée manuelle) ou, à défaut, dans un fichier du dossier : date de lancement, trafic prévu, changement de budget ou de publicité pendant le test (voir `09-experimentation/pieges.md` §3), incidents, décision et sa raison.

## Non vérifié

- Le trafic réel de l'étape 2 (Q3) : toutes les durées sont à recalculer.
- Les noms des listes du tableau Trello et ce que Baiti écrit sur la carte pour `quantity: 2` (Q5).
- La capacité de l'équipe à poser l'étiquette à chaque appel (Q7) : sans elle, K07 n'existe pas.
- Les seuils de la grille (8 points, 5 points, un tiers, 3 %) sont des règles de lecture proposées, pas des résultats.
