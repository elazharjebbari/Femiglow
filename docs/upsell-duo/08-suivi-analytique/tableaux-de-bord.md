# 08 — Tableaux de bord

Deux écrans. `/admin/analytics/checkout` (existant) reçoit un bloc de diagnostic. `/admin/upsell` (nouveau) porte les chiffres qui décident. La maquette et les composants de `/admin/upsell` relèvent de `05-back-office/` ; ce fichier fixe **ce que chaque chiffre veut dire**.

## 1. `/admin/analytics/checkout` : ce qui change

Constaté dans le code :

- L'entonnoir compte des **sessions** par marche, chaque marche indépendamment des autres (`CHECKOUT_STAGES`, `src/lib/analytics/queries/checkout.ts:27-34`, calcul `:165-215`).
- `progressionFromPrevious` et `dropoffToNext` comparent chaque marche à sa voisine.
- Seules les sessions qui consentent à l'analyse sont lues.
- Filtres : période, appareil, source de trafic. Fuseau des périodes : `Africa/Casablanca` (`src/lib/analytics/filters.ts:201`).

Décision : **ne pas insérer** « encadré vu » et « encadré coché » dans `CHECKOUT_STAGES`. Le témoin ne voit pas d'encadré, et une cliente peut commander sans l'avoir vu : placées dans la suite, ces marches feraient croire à une fuite entre « begin checkout » et « add shipping », et fausseraient les deux ratios voisins. Elles s'affichent comme une branche latérale, entre ces deux marches, avec leurs propres ratios.

| Élément | Changement | Fichier |
|---|---|---|
| Données | `CheckoutData` reçoit un champ facultatif `upsell` | `src/lib/analytics/queries/checkout.ts` |
| Entonnoir | deux marches latérales « Encadré vu » et « Encadré coché », affichées seulement si `upsell` est présent et `step2Views > 0` | `CheckoutFunnelStepper.tsx` |
| Cartes | deux cartes de plus : « Panier moyen hors livraison » et « Unités par commande » | `CheckoutKpiGrid.tsx` |
| Reste | `CHECKOUT_STAGES`, erreurs, champs abandonnés, délai de commande : inchangés | — |

Forme du champ ajouté :

```ts
export interface CheckoutUpsellBlock {
  /** Sessions avec address_step_view (référence des deux marches). */
  step2Views: number;
  /** Sessions avec upsell_view. */
  viewed: number;
  /** Sessions avec au moins un upsell_select. */
  selected: number;
  /** Sessions avec purchase et upsell_selected = true. */
  purchasesWithUpsell: number;
  /** Lu en base (orders, order_items) sur la même période. Nul si la base ne répond pas. */
  avgBasketNetCents: number | null;
  unitsPerOrder: number | null;
  ordersInDb: number | null;
}
```

Définitions exactes, écran `/admin/analytics/checkout` :

| Chiffre | Numérateur | Dénominateur | Source | Filtres appliqués |
|---|---|---|---|---|
| Encadré vu | sessions avec `upsell_view` | sessions avec `address_step_view` | événements | période, appareil, trafic |
| Encadré coché | sessions avec `upsell_select` | sessions avec `upsell_view` | événements | période, appareil, trafic |
| Panier moyen hors livraison | somme de `orders.total_cents − orders.shipping_cents` | nombre de commandes | **base** | période seulement |
| Unités par commande | somme de `order_items.quantity` | nombre de commandes | **base** | période seulement |

Mentions à afficher sous ces chiffres, telles quelles :

- sous les deux marches : « Sessions qui acceptent les cookies, tous bras confondus, témoin compris au dénominateur. Pour comparer les bras : Upsell. »
- sous les deux cartes : « Toutes les commandes de la période, lues en base. Les filtres appareil et trafic ne s'appliquent pas. »

Le dénominateur de « Encadré vu » contient les sessions du témoin : avec un témoin à 25 %, le plafond est 75 %. C'est voulu : cet écran montre le formulaire tel que l'ensemble des visiteuses le vit. La comparaison par bras se fait ailleurs.

Quand l'upsell est coupé ou qu'aucun `upsell_view` n'existe sur la période : pas de marche latérale, et les deux cartes restent (elles sont utiles sans upsell).

Mémoire cache : la clé `checkout:<filtres>` existante couvre le nouveau champ. Rien à ajouter.

## 2. `/admin/upsell` : ce que montre la vue d'ensemble

Source unique : la base. Route : `GET /api/admin/upsell/stats`.

### Paramètres de la route

| Paramètre | Valeurs | Défaut |
|---|---|---|
| `experiment` | identifiant `uex_…` | expérience en cours de l'emplacement `step2_inline` |
| `from`, `to` | dates `AAAA-MM-JJ`, jour entier, fuseau `Africa/Casablanca` | du début de l'expérience à maintenant |
| `locale` | `fr`, `ar`, `all` | `all` |
| `device` | `mobile`, `tablet`, `desktop`, `all` | `all` |
| `mature` | `1` ou `0` | `1` : fiches affectées depuis plus de 60 minutes seulement |

### Par bras

| Colonne | Définition | Indicateur |
|---|---|---|
| Fiches | lignes de `upsell_assignment` du bras, dans la fenêtre | dénominateur |
| Part observée / part voulue | fiches du bras / fiches de l'expérience, à côté de la part attendue d'après les poids journalisés | contrôle de répartition |
| Vues | fiches avec `exposed_at` / fiches | K05 |
| Coches | fiches avec `selected_at` / fiches exposées | taux de coche |
| Décoches | fiches cochées puis finalement décochées / fiches cochées | K06 |
| Commandes | fiches avec `order_id` / fiches | K04 |
| Écart au témoin | K04 du bras − K04 du témoin, en points, avec la probabilité que la baisse dépasse le seuil | garde-fou |
| Prise | commandes avec `upsell_cents > 0` / commandes | K01 |
| Panier moyen | somme de `order_net_cents` / commandes | K03 |
| Revenu par fiche | somme de `order_net_cents` / fiches | K02 |
| Écart au témoin | K02 du bras − K02 du témoin, en MAD et en % | — |
| Probabilité d'être le meilleur | calcul du moteur (`09-experimentation/strategies.md` §5), au dernier passage de la tâche | — |
| Perte attendue | idem, en MAD par fiche | — |

### En tête d'écran

| Bloc | Contenu |
|---|---|
| État | nom de l'expérience, stratégie, jour N, fiches par bras, prochaine condition manquante pour une bascule (« il manque 3 jours », « il manque 120 fiches au bras C ») |
| Revenu par fiche contre le témoin | le bras en tête et son écart, avec l'intervalle à 90 % |
| Gain cumulé | somme de `upsell_cents` depuis le début, en MAD |
| Garde-fou | pour chaque bras : vert, alerte, en pause |
| Alertes | répartition déséquilibrée, bras en pause, bascule faite, sans conclusion, rappel à 14 jours |
| Santé de la mesure | les quatre contrôles de [entonnoir.md](entonnoir.md) §4 |
| À relever dans Trello | K07 et K08, saisis à la main, datés (voir [plan-de-mesure.md](plan-de-mesure.md) §4) |

### Règles de calcul communes

| Sujet | Règle |
|---|---|
| Unité | la fiche (`chat_lead`). Une fiche = une ligne par expérience. |
| Date d'une fiche | `assigned_at`. Une commande passée le lendemain compte au jour de l'affectation. |
| Fuseau | `Africa/Casablanca` pour les bornes de jour, comme le reste de l'analytique. Stockage en UTC. |
| Fiches mûres | par défaut, on écarte les fiches affectées depuis moins de 60 minutes : elles n'ont pas eu le temps de commander. Même durée que la fenêtre d'abandon de l'analytique (`ABANDON_WINDOW_MS`). |
| Revenu | `order_net_cents` = total de la commande moins la livraison. Revenu **commandé**, pas livré. |
| Fiches sans commande | comptent pour 0 dans K02. |
| Doublons | une personne compte une fois, dans le bras de sa première affectation ; une commande n'est comptée qu'une fois, sur cette première fiche (voir `09-experimentation/pieges.md` §5). Le nombre de fiches écartées est affiché. |
| Bras forcé par l'URL (recette) | ligne d'affectation marquée `forced` : exclue de toutes les statistiques (AR21). |
| Arrondis | taux à 0,1 point ; MAD à 0,01 ; probabilités à 1 %. |
| Petits effectifs | sous 100 fiches dans un bras : les taux s'affichent en gris, sans probabilité. |
| Intervalle à 90 % | 5e et 95e centiles des tirages a posteriori du moteur. |

### Découpages

Par semaine d'affectation : K01, K04 et K02 de chaque bras, semaine par semaine, à côté du cumul. Sert à voir un effet de nouveauté qui retombe, ou un ordre des bras qui s'inverse (`09-experimentation/pieges.md` §2 et §7).

Par langue et par appareil : lecture seule, jamais utilisés pour décider. Sous 400 fiches par bras dans une tranche, l'écran affiche « effectif trop faible pour comparer ». Raison : à ce trafic, une tranche qui « gagne » est presque toujours du bruit (voir `09-experimentation/tailles-echantillon.csv`).

## 3. Ce que ces écrans ne montrent pas

- Le revenu livré : il n'existe pas dans le site (hors périmètre de la version 1).
- Le coût publicitaire : il n'entre pas dans le calcul. L'upsell ne change pas la dépense.
- La marge : le coût de revient du kit n'est pas en base.

## Non vérifié

- Les valeurs possibles de `upsell_assignment.device` : supposées alignées sur `tracking_events_log.device`.
- La présence d'un index sur `orders(created_at)` pour les deux cartes ajoutées : à contrôler dans `06-donnees/`.
- Le rendu de `CheckoutFunnelStepper` n'a pas été lu en détail : la forme exacte de la branche latérale est à dessiner avec `05-back-office/`.
