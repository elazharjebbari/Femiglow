# 07 — Prix et commande

Noms et décisions : [referentiel.yaml](../00-cadrage/referentiel.yaml) (D02, D04, D05, D15 ; AR27 et AR28 remplacent D03). État du code : [cartographie](../01-recherche/cartographie-existant.md) §1.2, §3. Données : [06-donnees](../06-donnees/README.md).

## Contenu

| Fichier | Ce qu'il fixe |
|---|---|
| [regles-de-prix.md](regles-de-prix.md) | La formule, huit règles, 36 cas chiffrés au centime, l'ordre des contrôles du serveur, ce qui se passe quand le 2e kit ne peut pas être vendu |
| [cas-de-prix.csv](cas-de-prix.csv) | Les mêmes 36 cas (dont code saisi ou retiré à l'étape 2, crédit de fidélité seul, code + crédit), entrées et total attendu, à reprendre tels quels en tests |
| [compose-cart.md](compose-cart.md) | Contrat de la fonction pure `composeCart`, ses appelants, le store en version 4, `form-context-sync` |
| [devis-offre.md](devis-offre.md) | Devis signé de la ligne d'upsell : champs, durée, secret, absence de secret |
| [contrat-api.yaml](contrat-api.yaml) | OpenAPI 3.1 : `PATCH /api/checkout/lead/{leadId}/upsell` et les changements de `POST /api/checkout/order` |
| [erreurs.csv](erreurs.csv) | Code, HTTP, cause, ce que voit la cliente, journal, action du navigateur |
| [sequence-commande.puml](sequence-commande.puml) | Du rendu de la page à l'écriture de la commande et au webhook |
| [idempotence-doublons.md](idempotence-doublons.md) | Coche entre deux essais, clé d'idempotence, règle D15, fiche déjà convertie |
| [stock.md](stock.md) | Deux unités du même SKU, rupture, `sell_when_out` |

## Le cas du brief, en une ligne

`19900` (kit) `− 10000` (GLOW99) `+ 5900` (2e kit avec code) `= 15800` hors livraison. Avec 35 MAD de livraison (exemple) : `orders.total_cents = 19300`, `discount_cents = 10000`, `upsell_cents = 5900`.

Sans code promo : `19900 + 9900 = 29800` hors livraison, `total_cents = 33300`, `upsell_cents = 9900` (AR28).

## Décisions prises ici

| N° | Décision | Va au-delà du référentiel ? |
|---|---|---|
| DP1 | La remise d'un code est plafonnée au total des **lignes principales**, sur le serveur et dans le navigateur. Aujourd'hui elle est plafonnée au total de toutes les lignes | Applique AR06 ; change deux endroits du code existant |
| DP2 | Un 2e kit invendable donne 409 `upsell_unavailable` ; le navigateur le retire et **renvoie une fois** la commande sans lui. Même relance sur 422 quand la demande portait un 2e kit | Confirmé par AR10 pour le 409 ; l'extension au 422 est une décision de ce volet |
| DP3 | **Remplacée le 11/12/2026 (revue indépendante I6, retour à D04)** : un devis signé encore valide (6 h) de l'offre du bras fixe le prix de la ligne d'upsell, même si l'offre a été modifiée entre-temps. Offre désactivée ou archivée : ligne retirée (`upsell_unavailable`). Devis absent, expiré ou d'une autre offre : prix de l'offre en base | Précise D04 |
| DP4 | Le bras est tiré par le serveur (`PATCH …/upsell`, action `assign`) ; le bras enregistré sur la fiche fait autorité à la commande ; une fiche du témoin ne peut pas commander de 2e kit | Confirmé par AR01 |
| DP5 | Prix de référence « au lieu de » : celui du kit que la cliente paie (`compareAtSource: main_net`) | Réponse par défaut à Q2 (AR19), nouveau champ |
| DP6 | `composeCart` garde trois arguments et ne connaît pas la remise ; elle expose `mainSubtotalCents` pour que les appelants plafonnent correctement | Précise D05 |
| DP7 | Réservation du stock : lignes principales d'abord. Un manque sur la seule ligne d'upsell ne donne jamais `stock_insufficient` | Oui |
| DP8 | La route de la coche répond toujours 200 (`applied: true/false`), sans clé d'idempotence, sur le modèle de `…/address/draft` | Précise la route du référentiel |
| DP10 | Deux prix par ligne d'offre : `unitPriceCents` (sans code, 9900) et `unitPriceWithCodeCents` (avec code promo, 5900 ; nul = même prix). Le devis signé porte les deux (`unit`, `unitc`). Le serveur choisit d'après le code réellement validé ; un crédit de fidélité ne compte pas. `UpsellSelection.promoCodeApplied` dit à `composeCart` quel prix afficher ; `PATCH …/upsell` reçoit `couponCode` pour réécrire le panier de la fiche au bon prix | AR27, AR28 ; noms ajoutés : `unitc`, `promoCodeApplied`, `setUpsellPromoCodeApplied`, `couponCode` du `PATCH` |
| DP9 | La réponse de la commande gagne `upsellCents` et `itemsCount`, pour que le remerciement dise ce qui est réellement commandé (doublon, relance) | Oui |

## Noms ajoutés

`upsell_unavailable` (code d'erreur) ; `kind` (ligne de panier) ; `UpsellSelection`, `UpsellOfferPublic`, `UpsellOfferLine`, `ComposedCart`, `resolveUpsellReference`, `shouldResetUpsellSelection` ; `upsellArmId` dans `WizardFormContext` ; `creditBaseCents` (paramètre de `checkoutTotalCents`) ; `signUpsellQuote`, `verifyUpsellQuote` ; portée `upsell_state` du limiteur de débit ; journaux `upsell.state.saved`, `upsell.state.skipped`, `upsell.state.failed`, `checkout.order.upsell_applied`, `checkout.order.upsell_unavailable`, `checkout.order.upsell_invalid`, `checkout.order.upsell_quote_stale`, `checkout.order.upsell_link_failed`.

## Contradictions relevées

| Sujet | Référentiel ou cartographie | Code | Retenu |
|---|---|---|---|
| Plafond de la remise | AR06 : « le code ne s'applique qu'aux lignes principales » | `order-repo.ts:397-405` et `use-wizard-mutations.ts:560-561` plafonnent au total de toutes les lignes | DP1 |
| Doublon | D15 | L'empreinte compte toutes les lignes avec leur quantité (`order-repo.ts:254-259`) : deux lignes du même SKU ne sont pas reconnues | Empreinte sur les lignes principales (AR07) |
| Stock | Proposition §3 : « deux unités sorties par la mécanique existante » | Vrai quand `sell_when_out` est vrai. Faux sinon : la 2e réservation ferait échouer toute la commande | DP7 |
| Panier de la fiche | D14 : réécrit à chaque coche | Un renvoi de l'étape 1 réécrit `cart_snapshot` avec le panier du navigateur (`lead-repo.ts:223-225`) | Le serveur recompose le panier de la fiche avec `upsell_state` au renvoi de l'étape 1 (AR09) ; l'étape 1 envoie aussi le panier composé |
| `kit_avec_GLOW99_centimes: 9900` | Lu comme un prix | C'est un net de commande : la ligne reste à 19900, la remise est sur `orders` | Précisé dans regles-de-prix.md §7 |

## Vérifié

- Les 36 cas de `cas-de-prix.csv` sont produits par un calcul, pas saisis à la main (régénérés après AR27 et AR28) ; le tableau de `regles-de-prix.md` est écrit par le même script. 24 colonnes sur chaque ligne.
- `contrat-api.yaml` se charge comme YAML ; `erreurs.csv` a 7 colonnes sur chaque ligne.
- Chaque référence `fichier:ligne` de ce dossier a été relue dans l'arbre de travail, sauf celles marquées « d'après la cartographie ».

## Non vérifié

- `contrat-api.yaml` n'a pas été passé dans un validateur OpenAPI ; `sequence-commande.puml` n'a pas été rendu.
- Prix du kit, valeur de GLOW99, tarifs de livraison, `sell_when_out`, présence de `PRICE_QUOTE_SECRET` : valeurs de production non lues.
- `client/idempotency-key.ts` et `state/lead-sync-queue.ts` n'ont pas été relus : la portée exacte de la clé et l'usage de la file pour la route de la coche sont à confirmer au développement.
- Le comportement de Zustand quand la version persistée (4) dépasse la version du code (3) après un retour arrière.
- Le texte destiné à la cliente cité ici (« 1 kit. Le 2e n'était plus disponible. », AR10) et ses versions arabe et anglaise sont dans `04-experience-cliente/textes.csv` (`merci.indisponible`).
