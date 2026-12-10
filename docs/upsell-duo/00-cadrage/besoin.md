# 00 — Le besoin

## 1. Le problème

Une commande FemiGlow vaut un kit : 99 MAD avec le code GLOW99, livraison en plus. Le coût d'acquisition se paie par commande, quel que soit son contenu. Chaque dirham ajouté à une commande déjà acquise ne coûte ni publicité, ni colis, ni appel de plus.

## 2. L'idée

Proposer un 2e kit à prix réduit au moment où la cliente donne son adresse. L'argument prolonge la meilleure publicité du compte, la scène mère-fille du film V6 : un kit pour soi, un pour une proche.

| | Un kit | Deux kits |
|---|---|---|
| Produits | 99 MAD | 158 MAD |
| Livraison | inchangée | inchangée |
| Colis, appel de confirmation | 1 | 1 |
| Revenu produit par commande | 99 MAD | +59 MAD, soit +60 % |

À 10 % de prise, le revenu produit moyen par commande passe de 99 à 104,90 MAD ; à 20 %, à 110,80 MAD (cas du code GLOW99 ; sans code, le 2e kit est à 99 MAD : 199 + 99 = 298). Ces taux sont des hypothèses : les chiffres publiés vont de 2 à 38 % et viennent de vendeurs d'outils ([bibliographie](../01-recherche/bibliographie.md), point K1).

## 3. Ce que le projet doit livrer

| N° | Besoin | Source dans votre demande |
|---|---|---|
| B1 | Un encadré d'upsell à l'étape 2 de `/kit`, convaincant, très simple, adapté à tous les appareils, en français et en arabe (registre du site : arabe standard adressé à une femme ; le darija du brief devient un bras de test) | « interface très convaincante… simplicité et clarté hors norme » |
| B2 | Case décochée par défaut ; formulaire inchangé si elle ne coche pas | Règles du brief |
| B3 | Total à jour en direct | Règles du brief |
| B4 | Prix du 2e kit : 59 MAD quand un code promo est appliqué au kit, 99 MAD sans code (AR27, AR28) ; cumulable avec le kit remisé | Règles du brief, décision du propriétaire sur Q1 et Q2 |
| B5 | Une seule commande, envoyée une fois au CRM, avec la quantité et le montant à jour | « et pas une seconde commande » |
| B6 | Valeur d'achat à jour pour Meta, Google et TikTok | Règles du brief |
| B7 | L'abandon garde le choix du duo | Règles du brief |
| B8 | Événements d'upsell visibles dans l'analytique et les entonnoirs | « événements liés à l'upsell » |
| B9 | Commandes avec upsell repérables dans les écrans de leads | « observer les commandes qui ont upsell » |
| B10 | Configuration dans l'admin : plusieurs types d'offres, sans développeur | « (1) 100 % configuration » |
| B11 | Tests à plusieurs bras en parallèle, avec plusieurs stratégies de répartition du trafic | « (2)… pas seulement 2 » |
| B12 | Bascule automatique sur le meilleur écran quand les données suffisent | « (3) data-driven » |
| B13 | Personnalisation fine du texte et du visuel de l'encadré | « diversité incroyable… pas un truc générique » |
| B14 | Statistiques de l'étape d'upsell pour l'améliorer | « stats et visibilité » |
| B15 | Code évolutif, maintenable, déboguable, modulaire, robuste ; tests ciblés pendant le développement, suite complète avant la fusion | Dernier paragraphe |

## 4. Ce que « réussi » veut dire

| Critère | Seuil |
|---|---|
| Le taux de commande de l'étape 2 ne baisse pas | Écart au témoin dans la marge de 1,5 point |
| Le revenu commandé par fiche augmente | Supérieur au témoin, avec 95 % de confiance |
| Les commandes à 2 kits sont livrées aussi bien que les autres | Relevé Trello à 14 jours |
| L'équipe n'a pas besoin d'un développeur pour changer un texte, un prix ou lancer un test | Constat à l'usage |
| Service coupé, rien ne change pour personne | Test de non-régression |

## 5. Ce que le projet ne fait pas

- Il ne précoche jamais la case et n'emploie ni fausse rareté ni preuve sociale non mesurée.
- Il ne crée pas de seconde commande.
- Il ne touche pas aux frais de livraison.
- Il ne mesure pas la livraison : le site ne reçoit pas ce statut. Ce relevé reste manuel en version 1.
- Il ne modifie pas l'ancienne étape 2 ni `/commander`.

## 6. Les trois risques à surveiller

| Risque | Ce qui le limite |
|---|---|
| L'encadré distrait et fait perdre des commandes d'un kit | Témoin permanent, garde-fou automatique, coupe-circuit |
| Les commandes à 2 kits sont plus souvent refusées à la livraison (somme plus lourde en espèces) : effet inconnu, sources contradictoires | Annonce claire du total à l'appel, étiquette Trello, bilan à 14 jours avant toute généralisation |
| La mesure est faussée (événements rejetés sans consentement, bras non enregistré) | Affectation et choix écrits en base sur la fiche |
