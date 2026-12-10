# Idempotence et doublons

Décision D15, question Q6. Code lu : `api/idempotency-middleware.ts`, `client/wizard-client.ts:112-130`, `app/api/checkout/order/route.ts:48`, `:92-119`, `:163-175`, `repos/order-repo.ts:254-301`.

## 1. Trois protections, dans cet ordre

| N° | Protection | Où | Ce qu'elle compare | Réponse |
|---|---|---|---|---|
| 1 | Doublon métier | `route.ts:92-119`, **avant** l'idempotence | Téléphone de la fiche + empreinte du panier, sur les commandes de moins de 30 minutes | 200, commande existante |
| 2 | Clé d'idempotence | `withIdempotency`, portée `order_create` | Clé (en-tête) + empreinte du corps | Rejeu de la réponse, ou 409 `idempotency_conflict` |
| 3 | Fiche déjà convertie | `route.ts:163-175`, dans `execute` | `chat_lead.purchased_at` | 409 `lead_already_purchased` |

Seules les réponses réussies sont mémorisées ; un 409 ou un 422 ne l'est jamais (`isReplayableStatus`, `idempotency-middleware.ts:80-82`).

## 2. Ce qui change : l'empreinte du doublon (D15)

**Aujourd'hui [lu].** `basketKey` = `sku:quantité` de **toutes** les lignes, triées (`order-repo.ts:254-259`). Une commande à deux lignes du même SKU (`FEMI-KIT-100:1|FEMI-KIT-100:1`) n'a pas la même empreinte qu'une commande à une ligne (`FEMI-KIT-100:1`) : cocher le 2e kit après une première commande créerait une **seconde commande**, donc un second colis.

**Règle retenue.** L'empreinte se calcule sur les lignes principales seulement, des deux côtés :

| Côté | Aujourd'hui | Après |
|---|---|---|
| Demande | `input.items` | `input.items` dont `kind` n'est pas `upsell` |
| Commandes récentes | toutes les lignes de `order_items` | lignes dont `line_kind = 'main'` |

Les lignes d'avant la migration valent toutes `main` (défaut) : aucun effet sur l'historique.

| Première commande | Nouvelle demande (moins de 30 min, même téléphone) | Résultat |
|---|---|---|
| 1 kit | 1 kit | Doublon : commande existante (inchangé) |
| 1 kit | 1 kit + 2e kit | **Doublon** : commande existante à 1 kit ; le 2e kit n'est pas ajouté (Q6) |
| 1 kit + 2e kit | 1 kit | **Doublon** : commande existante à 2 kits |
| 1 kit + 2e kit | 1 kit + 2e kit | Doublon |
| 1 kit | 2 kits en quantité principale (hors /kit) | Pas un doublon : nouvelle commande (inchangé) |
| 1 kit, il y a plus de 30 min | 1 kit + 2e kit | Nouvelle commande (inchangé) |

**La réponse dit la vérité.** La réponse d'un doublon porte `totalCents`, `upsellCents` et `itemsCount` de la commande **existante**. Le remerciement s'appuie dessus : une cliente qui a coché le 2e kit mais retombe sur sa commande à 1 kit ne lit pas la ligne « 2 kits · … » (elle n'existe que si la commande renvoyée porte un 2e kit, AR16).

Journal existant `checkout.order.duplicate_ignored`, complété par `upsellRequested` (booléen) et `upsellInOrder` (centimes). C'est la seule trace d'un 2e kit demandé et non ajouté : l'équipe peut le proposer à l'appel de confirmation.

Version 1.1 : ajout du 2e kit à une commande existante depuis le remerciement (emplacement `thank_you`).

Une panne de la recherche de doublon ne bloque pas la commande (`route.ts:98-101`) : inchangé.

## 3. Cocher ou décocher entre deux essais

La clé d'idempotence vit dans `sessionStorage`, par portée et par fiche **[lu dans la cartographie §3.6 ; fichier `client/idempotency-key.ts` non relu]**. Cocher ou décocher change le corps de la demande, pas la clé.

| Premier essai | Changement | Second essai | Ce qui se passe |
|---|---|---|---|
| Échoue (réseau coupé avant le serveur, 409, 422, 5xx) | Coche ou décoche | Même clé, corps différent | Rien n'a été mémorisé : exécution normale avec le nouveau corps |
| **Réussit**, mais la réponse se perd (réseau) | Coche ou décoche | Même clé, corps différent | La protection n° 1 passe d'abord : même téléphone, mêmes lignes principales → **200, commande existante**. Pas de seconde commande |
| Réussit, réponse perdue, et la recherche de doublon est en panne | Coche ou décoche | Même clé, corps différent | 409 `idempotency_conflict` → le navigateur jette la clé et renvoie une fois (`wizard-client.ts:112-130`) → protection n° 3 : 409 `lead_already_purchased` → retour à l'étape 1 (comportement actuel) |
| Réussit, réponse perdue | Aucun | Même clé, même corps | La protection n° 1 répond 200 avec la commande existante (la n° 2 l'aurait rejouée à l'identique) |
| 409 `upsell_unavailable` | Le navigateur retire la ligne | Même clé, corps différent | Le refus n'a pas été mémorisé : exécution normale, commande d'un kit |

Conséquence pour le code : la relance automatique « sans 2e kit » garde la même clé. Elle ne passe par le chemin `idempotency_conflict` que si une réponse réussie existe déjà pour cette clé, et dans ce cas la protection n° 1 a déjà répondu.

Sans la règle D15, la 2e ligne du tableau donnerait : pas de doublon reconnu → conflit de clé → clé neuve → `lead_already_purchased`. La cliente verrait une erreur alors que sa commande existe. La règle D15 corrige aussi ce cas.

## 4. Fiche déjà convertie

| Situation | Comportement |
|---|---|
| `PATCH …/upsell` sur une fiche convertie | 200 `applied: false`, `lead_frozen`. Le panier de la fiche ne se réécrit plus (`WHERE purchased_at IS NULL`), comme l'adresse (`lead-repo.ts:282`, `:309`) |
| Commande sur une fiche convertie, moins de 30 min après | Protection n° 1 : commande existante |
| Commande sur une fiche convertie, plus de 30 min après | 409 `lead_already_purchased` ; le navigateur repart d'une fiche neuve (`restartAfterPurchase`), sélection d'upsell remise à zéro |
| Nouvelle fiche de la même cliente (même visiteur) | Même bras (le tirage dépend du visiteur), nouvelle ligne `upsell_assignment` |

## 5. La route de la coche n'a pas de clé

`PATCH …/upsell` décrit un état, pas un événement. La rejouer donne le même résultat :

- affectation : `ON CONFLICT (chat_lead_id, experiment_id) DO NOTHING` ;
- `exposed_at`, `selected_at` : écrits seulement s'ils sont nuls ;
- `cart_snapshot` : recalculé en entier à partir des lignes principales et de l'offre.

Ordre des appels : le navigateur n'en garde qu'un en vol et n'envoie ensuite que le dernier état. Si deux états se croisaient malgré tout, seul le panier d'une fiche abandonnée pourrait être faux d'une coche ; la commande, elle, porte ses propres lignes et corrige `selected_final`.

## 6. Tests

Dans `repos/order-duplicate.pglite.integration.test.ts` (existant) : les six lignes du tableau du §2. Dans les tests de route : les cinq lignes du §3, et la réponse d'un doublon qui porte `upsellCents`.
