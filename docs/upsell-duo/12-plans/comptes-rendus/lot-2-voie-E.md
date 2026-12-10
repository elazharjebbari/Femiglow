# Compte rendu — lot 2, voie E — Webhooks et Meta

Date : 2026-12-10. Arbre : `/Users/ahmedelazharjebbari/PycharmProjects/Femiglow-upsell` (arbre unique, partagé). Branche : `feat/upsell-duo`. Premier et dernier commit : `778456d2` → `9902a93f`.

## 1. Résultat en trois lignes

Les trois webhooks (`order.created`, `cart.abandoned`, `lead.step1_abandoned`) et la charge Meta portent le 2e kit sans aucun champ nouveau ; sans 2e kit, chaque charge est identique octet pour octet à celle du code d'avant (chaînes relevées avant toute modification, puis figées dans les tests).
La mention `upsell:<clé> +59 MAD` de la commande ne partira que lorsque la route de commande et le gestionnaire de la file durable passeront `upsell` et `lineKind` au webhook : ces deux fichiers ne sont pas dans la voie E.
Une décision est demandée sur la portée de la liste blanche Meta (achat seulement, voir §5).

## 2. Tâches

| Tâche | État | Commit | Critères vérifiés | Remarque |
|---|---|---|---|---|
| UPS-043 | fait | `778456d2` | 3 sur 3 | Un exemple « après » porte un `source_channel` que le code ne produit pas (§5) |
| UPS-044 | fait | `9902a93f` | 3 sur 3 | Liste blanche appliquée à `purchase` et `purchase_server` seulement (§5) |

## 3. Commandes lancées

| Commande | Résultat | Extrait |
|---|---|---|
| `pnpm exec vitest run` des 9 fichiers de `test_cible` de UPS-043 | 82 réussis, 0 échoué | 9 fichiers ; dont 10 (commande), 9 (abandon de panier), 15 (étape 1, dont 8 nouveaux) |
| `pnpm exec vitest run src/lib/tracking/providers/meta.test.ts src/lib/tracking/event-mapper.test.ts` | 68 réussis, 0 échoué | 14 tests nouveaux dans `meta.test.ts` |
| `pnpm exec vitest run src/test/integration/outbound-webhook-order.test.ts` (test existant de `from-order.ts`) | 12 réussis, 0 échoué | |
| `pnpm exec vitest run src/test/integration/lead-as-purchase-dedup.test.ts` (test existant qui traverse `meta.ts`) | 11 réussis, 0 échoué | |
| `pnpm exec eslint <les 8 fichiers de la voie>` | vert | aucune sortie |
| `tsc` restreint aux 8 fichiers (configuration temporaire hors dépôt) | vert | aucune erreur |
| `pnpm typecheck`, `pnpm lint` complets | non lancés | décision du chef d'orchestre |

Avant toute modification, les tests « avant » ont été lancés sur le code d'origine : les exemples « avant » du dossier étaient produits à l'identique, et les tests « après » échouaient (10 dont 9 en échec pour la commande, 7 sur 9 pour l'abandon de panier, 6 nouveaux pour l'étape 1, 14 pour Meta, les échecs « avant » ne tenant qu'aux chaînes pas encore relevées).

La suite complète a-t-elle été lancée ? **non** (attendu).

## 4. Ce qui n'a PAS été vérifié

- Rien n'a été envoyé à Baiti, Trello ni Meta : tout passe par des simulations (MSW, `fetchWithRetry` simulé). L'essai de la question Q5 reste à faire.
- Le chemin complet route de commande → webhook avec un 2e kit : la route (`app/api/checkout/order/route.ts`, voie A) et `leads/outbox/handlers/order-webhook.ts` ne passent pas encore `upsell` ni `lineKind`. Tant que ce n'est pas fait, une commande à deux kits donne la bonne quantité, le bon nom et le bon total, mais ni la mention dans la note ni `product_variant`.
- Le panier de la fiche à deux lignes est écrit par la voie B (`patchUpsell`) : les tests d'abandon posent ce panier à la main.
- Le coupe-circuit n'est pas relu par les webhooks d'abandon : ils décrivent ce qui est écrit sur la fiche (`upsell_state`, panier). Service coupé après une coche, la mention part quand même.
- Le chemin Meta par lot (`LIVE_CAPI_BATCHING`) n'a pas de test propre ; il reçoit le même `custom_data`.
- Les octets « avant » couvrent les émetteurs lus dans le code (formulaire /kit, /commander, page de remerciement, Stripe). Un achat émis avec d'autres clés par un outil hors dépôt (GTM serveur, panneau de test de l'admin) perdrait ces clés.

## 5. Écarts avec le dossier

| Document | Ce qu'il dit | Ce que le code montre | Ce qui a été fait |
|---|---|---|---|
| `exemples-webhook.json`, `apres_deux_kits_sans_code` | `source_channel: "Direct"` | `traffic-fields.ts` (hors voie) écrit « Accès direct » pour une fiche sans provenance | Test sur l'exemple avec « Accès direct » ; les autres exemples sont produits à l'identique |
| `valeur-achat-pixels.md` §4 | `buildCustomData` ne recopie plus aucun paramètre hors liste, pour tous les événements | Les autres événements ont des schémas ouverts (`passthrough`) : aucune liste fermée ne peut garantir « identique à aujourd'hui » | Liste blanche sur `purchase` et `purchase_server` ; les autres événements gardent leurs paramètres (tests octet pour octet) |
| `valeur-achat-pixels.md` §4, extrait de code | Ligne sans prix : prix 0 | Aujourd'hui `item_price` est absent pour une ligne sans prix | Une ligne seule de son identifiant est rendue comme avant ; le prix moyen ne vaut que pour un regroupement |
| `valeur-achat-pixels.md` §3 (exemple) | Liste des clés de l'exemple | `lead_id`, `coupon`, `tax`, `shipping`, `meta_purchase_eid`, `payment_intent_id`, `stripe_event_type` partent aussi aujourd'hui | Ajoutées à la liste pour rester identique |
| `webhook-commande.md` §7 | Le contexte gagne `upsell` | `product_variant` (AR08) demande aussi de connaître la nature des lignes | `items[].lineKind` ajouté au contexte interne |
| Critère « sans upsell : identique » | — | `num_items` compte les unités : une ligne de quantité 2 passe de 1 à 2 (voulu, D12). `product_sku` de l'abandon est dédoublonné même sans upsell (AR08) : un panier à deux lignes du même SKU sans upsell changerait ; le formulaire n'en produit pas | Fait comme le référentiel le demande, signalé |

## 6. Fichiers touchés hors des listes

Aucun.

## 7. Noms ajoutés

| Nom | Nature | Pourquoi le référentiel ne suffisait pas |
|---|---|---|
| `OrderWebhookContext.upsell` (`{ offerKey, cents }`) | champ facultatif du contexte interne | Nommé par `webhook-commande.md` §7 |
| `OrderWebhookContext.items[].lineKind` (`'main' \| 'upsell'`) | champ facultatif du contexte interne | Reprend le nom de la colonne `order_items.line_kind` ; nécessaire à AR08 |
| `META_CUSTOM_DATA_KEYS` | constante exportée de `meta.ts` | Nommée par `valeur-achat-pixels.md` §4 |
| `upsellAbandonNote`, `buildContents`, `itemUnits` | fonctions locales | Aides internes, non exportées |

## 8. Questions pour le propriétaire

1. Voie A et file durable : `route.ts` et `order-webhook.ts` doivent passer `upsell: { offerKey, cents }` et `lineKind` par ligne à `dispatchOrderWebhook` (et `OrderWebhookEffectPayload` les porter). Qui s'en charge ?
2. Liste blanche Meta : la limiter à l'achat convient-il, ou faut-il une liste fermée pour tous les événements (il faudrait alors recenser les clés de chaque événement ouvert) ?
3. Une coche restée sur la fiche alors que le service est coupé : la mention `upsell:coché` doit-elle partir quand même dans les webhooks d'abandon ?
4. `exemples-webhook.json` : corriger « Direct » en « Accès direct » ?
