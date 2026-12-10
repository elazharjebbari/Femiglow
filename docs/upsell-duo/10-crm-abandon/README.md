# 10 — CRM et abandon

Noms et décisions : [referentiel.yaml](../00-cadrage/referentiel.yaml) (D13, D14). État du code : [cartographie](../01-recherche/cartographie-existant.md) §4, §5. Questions ouvertes concernées : Q5, Q7.

## Contenu

| Fichier | Ce qu'il fixe | Pour qui |
|---|---|---|
| [webhook-commande.md](webhook-commande.md) | Charge utile `order.created` avant et après ; nom de ligne « Kit duo » ; note ; pourquoi aucun champ n'est ajouté ; essai à faire côté Baiti | Développement |
| [abandon.md](abandon.md) | Réécriture de `cart_snapshot` à chaque coche ; webhook `cart.abandoned` ; correction de `quantity: 1` en dur de l'abandon de l'étape 1 | Développement |
| [exemples-webhook.json](exemples-webhook.json) | Charges utiles complètes, avant et après, pour les trois webhooks ; trois états du panier de la fiche | Tests |
| [confirmation-telephonique.md](confirmation-telephonique.md) | Ce que l'équipe voit sur la carte, la phrase à dire, l'étiquette « 2e kit retiré » | Équipe d'appel |
| [email-confirmation.md](email-confirmation.md) | L'e-mail de confirmation existe ; ce qui change (une ligne) | Développement |

## En bref

- **Une seule carte Trello, aucun champ nouveau.** Avec un 2e kit : `quantity: 2`, `product_name: "Pack FemiGlow + Kit duo"`, `total_price` à jour, note terminée par `upsell:duo-maman +59 MAD`.
- Trois de ces quatre valeurs sortent **déjà** du code actuel dès que la commande a deux lignes. Il reste à ajouter la mention dans la note.
- Le panier de la fiche est réécrit par le serveur à chaque coche et décoche : une cliente qui coche puis s'en va arrive dans Trello avec 2 kits et 158 MAD.
- L'équipe d'appel annonce « 2 kits, 158 dirhams plus la livraison » et pose l'étiquette « 2e kit retiré » quand la cliente n'en veut plus.

## Décisions prises ici

| N° | Décision | Va au-delà du référentiel ? |
|---|---|---|
| DC1 | `product_variant` reste celui de la ligne principale quand les autres lignes sont des lignes d'upsell (AR08). Aujourd'hui il n'est envoyé que pour une commande à une seule ligne : il disparaîtrait avec le 2e kit | Confirmé par AR08 (correction d'une régression) |
| DC2 | Note d'abandon : `upsell:coché +59 MAD` (sans la clé de l'offre), sur `cart.abandoned` et sur `lead.step1_abandoned` | Oui : D14 ne parle que du panier et de la quantité |
| DC3 | `product_sku` dédoublonné dans `cart.abandoned`, comme il l'est déjà dans `order.created` | Confirmé par AR08 (sinon `FEMI-KIT-100, FEMI-KIT-100`) |
| DC4 | L'éditeur d'offre refuse un `crm_label` égal au titre du produit principal : le dédoublonnage des noms ferait disparaître le 2e kit de la carte | Oui (règle d'éditeur, reprise dans `05-back-office/ecrans/offre-edition.md`) |
| DC5 | Un retour à l'étape 1 n'efface pas le choix : le **serveur** recompose le panier de la fiche avec `chat_lead.upsell_state` (lignes principales reçues + ligne d'upsell relue de l'offre) : le choix n'est pas effacé (AR09) | Confirmé par AR09 |
| DC6 | L'e-mail de confirmation n'est pas enrichi ; `itemsCount` est lu sur les lignes écrites en base | Non prévu par le référentiel |

## Contradictions relevées

| Sujet | Référentiel ou cartographie | Code | Retenu |
|---|---|---|---|
| `product_variant` | Cartographie §5 : « `variantKey` si une seule ligne » (exact), mais D13 dit « aucun champ nouveau » sans voir qu'un champ **disparaît** | `from-order.ts:144` | DC1 |
| `product_sku` à l'abandon | Non mentionné | `from-cart-abandon.ts:63-68` joint sans dédoublonner | DC3 |
| Moment de l'abandon | D14 laisse entendre que la carte d'abandon reflète la coche | Chaque webhook d'abandon part une seule fois, 5 et 15 minutes après le **début** : une coche tardive n'est pas renvoyée | Limite acceptée (AR09), écrite dans abandon.md §5 |
| Panier de la fiche | Cartographie §0.6 : « jamais mis à jour à l'étape 2 » | Exact ; en plus, le renvoi de l'étape 1 le **réécrit** (`lead-repo.ts:223-225`) | DC5 |
| E-mail de confirmation | Cartographie §10 : `itemsCount` compatible avec une quantité 2 | Exact ; mais lu sur les lignes reçues, pas sur les lignes écrites, et l'e-mail ne part que si la fiche a déjà une adresse | DC6 |
| Voix | D22 : vouvoiement, aucun emoji | L'e-mail existant tutoie et porte un pictogramme | Hors périmètre, signalé |

## Vérifié

- Chaque champ des exemples est produit par le code lu : ordre de la note, format du téléphone (`0612345678`), pays en toutes lettres, `source` et `source_channel` de `traffic-fields.ts`, absence de livraison dans le montant d'un abandon.
- `exemples-webhook.json` se charge. Aucune clé hors du schéma strict de `payload.ts` (contrôle par script).
- Les références `fichier:ligne` ont été relues dans l'arbre de travail.

## Non vérifié

- **Tout ce qui se passe après l'envoi** : Baiti et Trello sont hors dépôt. L'essai de la question Q5 ([webhook-commande.md](webhook-commande.md) §8) est un préalable à la mise en ligne.
- L'activation du webhook `lead.step1_abandoned` et son délai en production.
- L'existence de l'étiquette Trello « 2e kit retiré » (question Q7) : à créer.
- Le darija de la phrase d'appel : proposition, à faire relire par une personne native (question Q8).
- Le gabarit d'e-mail `cart-abandoned` : non lu.
