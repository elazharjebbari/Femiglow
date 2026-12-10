# 08 — Entonnoir et indicateurs

Schéma : [entonnoir.puml](entonnoir.puml). Définitions à l'unité près : [tableaux-de-bord.md](tableaux-de-bord.md).

## 1. Deux sources, une seule fait foi

| | Base : `upsell_assignment` (+ `orders`) | Événements : `tracking_events_log` |
|---|---|---|
| Écrite par | le serveur, sur appel `PATCH /api/checkout/lead/[leadId]/upsell` et à la commande | `/api/track`, sur envoi du navigateur |
| Couvre | **toutes** les fiches affectées | les sessions qui ont accepté les cookies d'analyse ou de publicité |
| Unité | la fiche | la session |
| Connaît le bras | oui, toujours | oui, par `upsell_arm`, sauf pour le témoin (aucun `upsell_*` émis) |
| Connaît le témoin | oui | non, sauf sur `purchase` (`upsell_arm`) |
| Connaît le montant commandé | oui (`order_net_cents`, `upsell_cents`) | oui, livraison comprise (`value`) |
| Sert à | décider : K01 à K06, bascule, garde-fou | diagnostiquer : délais, coches répétées, entonnoir du formulaire |

**La base fait foi** (D06, R6). Tout chiffre qui entre dans une décision vient d'elle.

Pourquoi les deux diffèrent, constaté dans le code :

1. Sans consentement, le navigateur n'envoie pas l'événement (`client.ts:205-207`) et le serveur le rejetterait (`track/route.ts:231-237`).
2. Le tableau de bord du formulaire ne lit que les lignes dont `consent_snapshot.analytics_storage = 'granted'` (`analytics/queries/checkout.ts`, `fetchEvents`).
3. Un événement peut se perdre (onglet fermé avant l'envoi du lot, bloqueur de publicité, retour arrière du serveur). L'appel `PATCH` aussi, mais la commande, elle, porte toujours ses lignes : `selected_final`, `order_net_cents` et `upsell_cents` sont réécrits depuis la commande au moment où elle est créée.
4. Une session n'est pas une fiche : une cliente qui revient le lendemain a deux sessions et une fiche.

L'écart attendu va donc toujours dans le même sens : les événements comptent **moins** que la base. L'écart sert de contrôle de santé (§4).

## 2. Les marches

| N° | Marche | En base | Par événements | Nouveau |
|---|---|---|---|---|
| 1 | Étape 1 commencée | — | `checkout_intent` | non |
| 2 | Fiche créée | `chat_lead.lead_captured_at` | `lead_capture` | non |
| 3 | Entrée à l'étape 2 = **fiche affectée** | `upsell_assignment.assigned_at` | `address_step_view` | la ligne en base |
| 4 | **Encadré vu** | `exposed_at` non nul | `upsell_view` | oui |
| 5 | **Encadré coché** | `selected_at` non nul | `upsell_select` | oui |
| 5 bis | Décoché ensuite | `selected_at` non nul et `selected_final` faux | `upsell_unselect` | oui |
| 6 | Adresse validée | `chat_lead.address_completed_at` | `address_completed` | non |
| 7 | Commande | `order_id` non nul | `purchase` | non |
| 7 bis | Commande avec 2e kit | `upsell_cents > 0` | `purchase` avec `upsell_selected = true` | oui |

Les marches 4 et 5 n'existent que pour les bras qui montrent un encadré. Le témoin passe de 3 à 6.

Elles ne sont pas des passages obligés : une cliente peut commander sans avoir vu l'encadré une seconde entière. C'est pourquoi elles s'affichent à côté de l'entonnoir, pas dedans (voir [tableaux-de-bord.md](tableaux-de-bord.md) §1).

## 3. Les indicateurs K01 à K08

Le dénominateur de K02, K04 et K05 est la **fiche affectée**, vue ou non (analyse « en intention de traiter », voir `09-experimentation/moteur.md` §5).

| N° | Indicateur | Numérateur | Dénominateur | Source qui fait foi | Double par événements |
|---|---|---|---|---|---|
| K01 | Taux de prise | commandes du bras avec `upsell_cents > 0` | commandes du bras | base | `purchase` avec `upsell_selected` vrai / `purchase` du bras |
| K02 | Revenu par fiche (principal) | somme de `order_net_cents` du bras | fiches affectées au bras | base | aucun (les fiches sans commande n'émettent rien de chiffré) |
| K03 | Panier moyen hors livraison | somme de `order_net_cents` | commandes du bras | base | moyenne de `value` de `purchase` : livraison comprise, donc non comparable |
| K04 | Taux de commande de l'étape 2 (garde-fou) | fiches du bras avec `order_id` | fiches affectées au bras | base | sessions avec `purchase` / sessions avec `address_step_view` |
| K05 | Taux de vue | fiches avec `exposed_at` | fiches affectées au bras | base | sessions avec `upsell_view` / sessions avec `address_step_view` (bras non témoin) |
| K06 | Taux de décoche | fiches cochées au moins une fois et finalement décochées | fiches cochées au moins une fois | base | sessions avec `upsell_unselect` en dernier / sessions avec `upsell_select` |
| K07 | Retrait du 2e kit à l'appel | commandes à 2 kits dont le 2e est retiré à la confirmation | commandes à 2 kits appelées | Trello, à la main | — |
| K08 | Livraison à 2 kits contre 1 kit | colis livrés | colis expédiés, par groupe (1 kit, 2 kits) | Trello, à la main | — |

`order_net_cents` = `orders.total_cents − orders.shipping_cents` : remise déduite, 2e kit compris, livraison exclue.

Deux lectures complémentaires, sans numéro, affichées sous K05 :

- **Taux de coche** = fiches cochées au moins une fois / fiches exposées.
- **Coche confirmée** = commandes avec 2e kit / fiches cochées au moins une fois.

## 4. Contrôle de santé entre les deux sources

Une fois par jour, dans `/admin/upsell`, pour chaque bras non témoin :

| Contrôle | Calcul | Signal |
|---|---|---|
| Couverture des vues | sessions avec `upsell_view` / fiches avec `exposed_at` | attendu : proche de la part de visiteuses qui consentent. Une chute brutale d'un jour sur l'autre : schéma d'événement cassé (voir `tracking.ingest.invalid_params` dans les journaux) |
| Couverture des coches | sessions avec `upsell_select` / fiches avec `selected_at` | idem |
| Événements sans base | sessions avec `upsell_view` dont aucune fiche n'a `exposed_at` | attendu : zéro ou presque. Sinon l'appel `PATCH` échoue : regarder les journaux `upsell.assignment.*` |
| Achats | `purchase` avec `upsell_selected` vrai / commandes avec `upsell_cents > 0` | attendu : même couverture que les vues |

La part de visiteuses qui consentent n'a pas été lue en production : aucun seuil chiffré n'est fixé ici. La première semaine sert à relever le niveau normal (voir [plan-de-mesure.md](plan-de-mesure.md)).

## 5. Requêtes de référence

Par bras, en base (ce que sert `GET /api/admin/upsell/stats`) :

```sql
SELECT a.arm_id,
       count(*)                                                         AS fiches,
       count(*) FILTER (WHERE a.exposed_at IS NOT NULL)                 AS exposees,
       count(*) FILTER (WHERE a.selected_at IS NOT NULL)                AS cochees,
       count(*) FILTER (WHERE a.selected_at IS NOT NULL
                          AND a.selected_final IS NOT TRUE)             AS decochees,
       count(*) FILTER (WHERE a.order_id IS NOT NULL)                   AS commandes,
       count(*) FILTER (WHERE a.upsell_cents > 0)                       AS commandes_upsell,
       coalesce(sum(a.order_net_cents), 0)                              AS revenu_net_cents,
       coalesce(sum(a.upsell_cents), 0)                                 AS upsell_cents
FROM upsell_assignment a
JOIN upsell_arm ar ON ar.id = a.arm_id
WHERE ar.experiment_id = $1
  AND a.assigned_at >= $2 AND a.assigned_at < $3      -- bornes en Africa/Casablanca, converties en UTC
  AND a.assigned_at < now() - interval '60 minutes'   -- fiches mûres seulement
GROUP BY a.arm_id;
```

Par événements, sessions par marche (diagnostic) :

```sql
SELECT payload ->> 'upsell_arm'                                   AS bras,
       count(DISTINCT session_id) FILTER (WHERE event_name = 'upsell_view')     AS vues,
       count(DISTINCT session_id) FILTER (WHERE event_name = 'upsell_select')   AS coches,
       count(DISTINCT session_id) FILTER (WHERE event_name = 'upsell_unselect') AS decoches
FROM tracking_events_log
WHERE event_name IN ('upsell_view', 'upsell_select', 'upsell_unselect')
  AND received_at >= $1 AND received_at < $2
  AND consent_snapshot ->> 'analytics_storage' = 'granted'
GROUP BY 1;
```

## Non vérifié

- La part de sessions qui consentent, donc l'écart normal entre les deux sources.
- Le nom exact des colonnes de `upsell_assignment` vient du référentiel ; le fichier SQL de `06-donnees/` fait foi s'il diffère.
- `tracking_events_log` possède des colonnes `experiment_id` et `experiment_variant` jamais écrites (cartographie §6.4). Elles ne sont pas utilisées ici : le bras se lit dans `payload`. Les remplir demanderait de toucher `/api/track`, hors de la liste des fichiers du référentiel.
