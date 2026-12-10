-- Requêtes de lecture de l'upsell. Aucune n'écrit, sauf R8 (rattrapage), qui est commentée.
-- Heure locale : Africa/Casablanca. Montants en centimes de MAD.
-- « Fiche » = ligne de upsell_assignment = fiche entrée à l'étape 2 pendant une expérience.
-- Les fiches forcées pour la recette (?upsell=<clé de bras>, colonne forced) sont
-- exclues de toutes les statistiques (AR21).
-- Remplacer 'duo-lancement' par la clé de l'expérience à lire.

-- ─────────────────────────────────────────────────────────────────────────────
-- R1. Statistiques par bras (K01 à K06).
--     fiches, exposées, cochées, décochées, commandes, commandes avec upsell,
--     taux de vue, taux de prise, taux de commande, revenu par fiche, panier moyen.
--     Le revenu est le total commandé HORS livraison (order_net_cents), D09.
-- ─────────────────────────────────────────────────────────────────────────────
SELECT
  ar.key                                                        AS bras,
  ar.is_control                                                 AS temoin,
  ar.weight_bp                                                  AS poids_bp,
  count(*)                                                      AS fiches,
  count(a.exposed_at)                                           AS exposees,
  count(a.selected_at)                                          AS cochees,
  count(*) FILTER (WHERE a.selected_at IS NOT NULL
                     AND NOT a.selected_final)                  AS decochees,
  count(a.order_id)                                             AS commandes,
  count(*) FILTER (WHERE a.order_id IS NOT NULL
                     AND a.upsell_cents > 0)                    AS commandes_avec_upsell,
  round(100.0 * count(a.exposed_at) / NULLIF(count(*), 0), 1)   AS taux_vue_pct,            -- K05
  round(100.0 * count(*) FILTER (WHERE a.order_id IS NOT NULL AND a.upsell_cents > 0)
        / NULLIF(count(a.order_id), 0), 1)                      AS taux_prise_pct,          -- K01
  round(100.0 * count(a.order_id) / NULLIF(count(*), 0), 1)     AS taux_commande_pct,       -- K04 (garde-fou)
  round(100.0 * count(*) FILTER (WHERE a.selected_at IS NOT NULL AND NOT a.selected_final)
        / NULLIF(count(a.selected_at), 0), 1)                   AS taux_decoche_pct,        -- K06
  round(coalesce(sum(a.order_net_cents), 0) / 100.0
        / NULLIF(count(*), 0), 2)                               AS revenu_par_fiche_mad,    -- K02 (indicateur principal)
  round(avg(a.order_net_cents) / 100.0, 2)                      AS panier_moyen_mad,        -- K03
  round(coalesce(sum(a.upsell_cents), 0) / 100.0, 2)            AS revenu_upsell_mad
FROM upsell_assignment a
JOIN upsell_arm ar        ON ar.id = a.arm_id
JOIN upsell_experiment ex ON ex.id = a.experiment_id
WHERE ex.key = 'duo-lancement'
  AND NOT a.forced
GROUP BY ar.id, ar.key, ar.is_control, ar.weight_bp
ORDER BY ar.is_control DESC, ar.key;

-- ─────────────────────────────────────────────────────────────────────────────
-- R2. Les mêmes chiffres, par jour (heure du Maroc), pour voir une dérive.
-- ─────────────────────────────────────────────────────────────────────────────
SELECT
  (a.assigned_at AT TIME ZONE 'Africa/Casablanca')::date        AS jour,
  ar.key                                                        AS bras,
  count(*)                                                      AS fiches,
  count(a.exposed_at)                                           AS exposees,
  count(a.selected_at)                                          AS cochees,
  count(a.order_id)                                             AS commandes,
  count(*) FILTER (WHERE a.upsell_cents > 0)                    AS commandes_avec_upsell,
  round(coalesce(sum(a.order_net_cents), 0) / 100.0
        / NULLIF(count(*), 0), 2)                               AS revenu_par_fiche_mad
FROM upsell_assignment a
JOIN upsell_arm ar        ON ar.id = a.arm_id
JOIN upsell_experiment ex ON ex.id = a.experiment_id
WHERE ex.key = 'duo-lancement'
  AND NOT a.forced
GROUP BY 1, ar.key
ORDER BY 1 DESC, ar.key;

-- ─────────────────────────────────────────────────────────────────────────────
-- R3. Contrôle de répartition (F5), stratégie « parts fixes » seulement :
--     part observée contre part voulue, et khi-deux.
--     Seuil d'alerte p < 0,0005 : khi2 > 12,12 (2 bras), 15,20 (3), 17,73 (4), 20,00 (5).
--     Avec le bandit ou après une bascule, les poids changent : comparer par
--     période entre deux lignes « weights » de upsell_decision_log.
-- ─────────────────────────────────────────────────────────────────────────────
WITH obs AS (
  SELECT ar.id, ar.key, ar.base_weight_bp, count(a.id) AS fiches
  FROM upsell_arm ar
  JOIN upsell_experiment ex    ON ex.id = ar.experiment_id
  LEFT JOIN upsell_assignment a ON a.arm_id = ar.id AND NOT a.forced
  WHERE ex.key = 'duo-lancement'
  GROUP BY ar.id, ar.key, ar.base_weight_bp
), tot AS (
  SELECT sum(fiches) AS n, sum(base_weight_bp) AS w FROM obs
)
SELECT
  obs.key                                                       AS bras,
  obs.fiches                                                    AS observe,
  round(tot.n * obs.base_weight_bp::numeric / NULLIF(tot.w, 0), 1)             AS attendu,
  round(100.0 * obs.fiches / NULLIF(tot.n, 0), 2)               AS part_observee_pct,
  round(100.0 * obs.base_weight_bp / NULLIF(tot.w, 0), 2)       AS part_voulue_pct,
  round(sum(
    power(obs.fiches - tot.n * obs.base_weight_bp::numeric / NULLIF(tot.w, 0), 2)
    / NULLIF(tot.n * obs.base_weight_bp::numeric / NULLIF(tot.w, 0), 0)
  ) OVER (), 2)                                                 AS khi2_total
FROM obs CROSS JOIN tot
ORDER BY obs.key;

-- ─────────────────────────────────────────────────────────────────────────────
-- R4. Commandes avec upsell, les plus récentes d'abord.
--     Le « hors livraison » se recalcule : total_cents - shipping_cents.
-- ─────────────────────────────────────────────────────────────────────────────
SELECT
  o.id                                                          AS commande,
  o.created_at AT TIME ZONE 'Africa/Casablanca'                 AS passee_le,
  l.first_name                                                  AS prenom,
  l.shipping_city                                               AS ville,
  o.total_cents / 100.0                                         AS total_mad,
  (o.total_cents - o.shipping_cents) / 100.0                    AS hors_livraison_mad,
  o.upsell_cents / 100.0                                        AS upsell_mad,
  o.coupon_code                                                 AS code,
  ar.key                                                        AS bras,
  uo.key                                                        AS offre,
  i.name                                                        AS ligne,
  i.quantity                                                    AS quantite,
  i.unit_price_cents / 100.0                                    AS prix_mad,
  i.compare_at_unit_price_cents / 100.0                         AS prix_reference_mad
FROM orders o
JOIN order_items i       ON i.order_id = o.id AND i.line_kind = 'upsell'
LEFT JOIN chat_lead l    ON l.id = o.chat_lead_id
LEFT JOIN upsell_arm ar  ON ar.id = o.upsell_arm_id
LEFT JOIN upsell_offer uo ON uo.id = i.upsell_offer_id
WHERE o.upsell_cents > 0
ORDER BY o.created_at DESC
LIMIT 200;

-- ─────────────────────────────────────────────────────────────────────────────
-- R5. Abandons avec 2e kit coché : fiches sans commande dont la case est restée cochée.
-- ─────────────────────────────────────────────────────────────────────────────
SELECT
  l.id                                                          AS fiche,
  l.created_at AT TIME ZONE 'Africa/Casablanca'                 AS creee_le,
  l.first_name                                                  AS prenom,
  l.shipping_city                                               AS ville,
  l.last_touched_step                                           AS derniere_etape,
  l.cart_total_cents / 100.0                                    AS panier_avant_remise_mad,
  (l.upsell_state ->> 'upsellCents')::int / 100.0               AS upsell_mad,
  l.upsell_state ->> 'armId'                                    AS bras,
  l.abandon_webhook_at IS NOT NULL                              AS abandon_envoye_au_crm
FROM chat_lead l
WHERE l.purchased_at IS NULL
  AND l.upsell_state IS NOT NULL
  AND (l.upsell_state ->> 'selected') = 'true'
ORDER BY l.created_at DESC
LIMIT 200;

-- ─────────────────────────────────────────────────────────────────────────────
-- R6. Question Q3 : trafic quotidien de l'étape 2 de /kit sur 14 jours.
--     Une fiche du formulaire /kit (source = 'wizard_kit') est créée quand
--     l'étape 1 est validée : elle entre donc à l'étape 2 à ce moment.
--     Se lance AVANT la mise en ligne : n'utilise aucune table upsell_*.
--     La moyenne sert à dimensionner le test (règle F3 : moins de 300 fiches
--     par jour = trois encadrés et un témoin au plus).
-- ─────────────────────────────────────────────────────────────────────────────
WITH jours AS (
  SELECT
    (l.lead_captured_at AT TIME ZONE 'Africa/Casablanca')::date AS jour,
    count(*)                                                    AS fiches_etape2,
    count(l.address_completed_at)                               AS adresses_validees,
    count(l.purchased_at)                                       AS commandes
  FROM chat_lead l
  WHERE l.source = 'wizard_kit'
    AND l.lead_captured_at >= (date_trunc('day', now() AT TIME ZONE 'Africa/Casablanca') - interval '14 days')
                              AT TIME ZONE 'Africa/Casablanca'
    AND l.lead_captured_at <  date_trunc('day', now() AT TIME ZONE 'Africa/Casablanca')
                              AT TIME ZONE 'Africa/Casablanca'
  GROUP BY 1
)
SELECT
  jour,
  fiches_etape2,
  adresses_validees,
  commandes,
  round(100.0 * commandes / NULLIF(fiches_etape2, 0), 1)        AS taux_commande_pct,
  round(avg(fiches_etape2) OVER (), 0)                          AS moyenne_fiches_par_jour
FROM jours
ORDER BY jour DESC;

-- ─────────────────────────────────────────────────────────────────────────────
-- R7. Contre-vérification de R1 par les commandes (D21) : les montants recopiés
--     sur upsell_assignment doivent égaler ceux de orders. Une ligne renvoyée
--     ici est un écart à expliquer (journal checkout.order.upsell_link_failed).
-- ─────────────────────────────────────────────────────────────────────────────
SELECT
  a.id                                                          AS affectation,
  a.chat_lead_id                                                AS fiche,
  a.order_id                                                    AS commande_notee,
  o.id                                                          AS commande_reelle,
  a.order_net_cents                                             AS net_note,
  o.total_cents - o.shipping_cents                              AS net_reel,
  a.upsell_cents                                                AS upsell_note,
  o.upsell_cents                                                AS upsell_reel
FROM upsell_assignment a
JOIN LATERAL (
  SELECT o.* FROM orders o
  WHERE o.chat_lead_id = a.chat_lead_id
  ORDER BY o.created_at ASC
  LIMIT 1
) o ON true
WHERE a.order_id IS DISTINCT FROM o.id
   OR a.order_net_cents IS DISTINCT FROM (o.total_cents - o.shipping_cents)
   OR a.upsell_cents IS DISTINCT FROM o.upsell_cents;

-- ─────────────────────────────────────────────────────────────────────────────
-- R8. Rattrapage des écarts de R7 (ÉCRITURE — laissée en commentaire, à lancer
--     à la main après lecture de R7).
-- ─────────────────────────────────────────────────────────────────────────────
-- UPDATE upsell_assignment a
-- SET order_id = o.id,
--     order_net_cents = o.total_cents - o.shipping_cents,
--     upsell_cents = o.upsell_cents,
--     selected_final = (o.upsell_cents > 0),
--     updated_at = now()
-- FROM orders o
-- WHERE o.chat_lead_id = a.chat_lead_id
--   AND a.order_id IS NULL;

-- ─────────────────────────────────────────────────────────────────────────────
-- R9. État du dispositif : interrupteur, expérience en cours, poids des bras.
-- ─────────────────────────────────────────────────────────────────────────────
SELECT
  s.enabled                                                     AS upsell_actif,
  ex.key                                                        AS experience,
  ex.status                                                     AS statut,
  ex.strategy                                                   AS strategie,
  ex.started_at AT TIME ZONE 'Africa/Casablanca'                AS lancee_le,
  ar.key                                                        AS bras,
  ar.status                                                     AS statut_bras,
  ar.weight_bp                                                  AS poids_bp,
  p.template                                                    AS gabarit,
  uo.key                                                        AS offre,
  uo.status                                                     AS statut_offre
FROM upsell_settings s
LEFT JOIN upsell_experiment ex   ON ex.status IN ('running', 'paused', 'completed')  -- completed : après bascule, encore servie tant qu'un bras garde un poids (AR05)
LEFT JOIN upsell_arm ar          ON ar.experiment_id = ex.id
LEFT JOIN upsell_presentation p  ON p.id = ar.presentation_id
LEFT JOIN upsell_offer uo        ON uo.id = p.offer_id
WHERE s.id = 'default'
ORDER BY ex.started_at DESC NULLS LAST, ar.is_control DESC, ar.key;

-- ─────────────────────────────────────────────────────────────────────────────
-- R10. Unités vendues par jour et par nature de ligne (suivi du stock).
-- ─────────────────────────────────────────────────────────────────────────────
SELECT
  (o.created_at AT TIME ZONE 'Africa/Casablanca')::date         AS jour,
  i.sku,
  sum(i.quantity) FILTER (WHERE i.line_kind = 'main')           AS unites_principales,
  sum(i.quantity) FILTER (WHERE i.line_kind = 'upsell')         AS unites_upsell,
  sum(i.quantity)                                               AS unites_total
FROM order_items i
JOIN orders o ON o.id = i.order_id
WHERE o.created_at >= now() - interval '14 days'
GROUP BY 1, i.sku
ORDER BY 1 DESC, i.sku;
