-- Question Q3 : combien de fiches arrivent à l'étape 2 de /kit par jour ?
-- Lecture seule. À lancer par une personne autorisée sur la base de production, avant le premier test.
-- Une « fiche entrée à l'étape 2 » = une ligne de chat_lead du formulaire /kit dont l'étape 1 est validée
-- (lead_captured_at non nul). C'est la population que le moteur affectera à un bras.
-- Jours en heure de Casablanca. 28 derniers jours pleins.

WITH fiches AS (
  SELECT
    (lead_captured_at AT TIME ZONE 'Africa/Casablanca')::date AS jour,
    purchased_at IS NOT NULL                                  AS commande,
    cart_total_cents
  FROM chat_lead
  WHERE form_id = 'wizard_kit'
    AND form_mode = 'wizard_embed'
    AND lead_captured_at IS NOT NULL
    AND lead_captured_at >= (date_trunc('day', now() AT TIME ZONE 'Africa/Casablanca') - interval '28 days')
                             AT TIME ZONE 'Africa/Casablanca'
    AND lead_captured_at <  date_trunc('day', now() AT TIME ZONE 'Africa/Casablanca')
                             AT TIME ZONE 'Africa/Casablanca'
)
SELECT
  jour,
  to_char(jour, 'Dy')                                         AS jour_semaine,
  count(*)                                                    AS fiches_etape2,
  count(*) FILTER (WHERE commande)                            AS commandes,
  round(100.0 * count(*) FILTER (WHERE commande) / count(*), 1) AS taux_commande_pct
FROM fiches
GROUP BY jour
ORDER BY jour;

-- Résumé à reporter dans premier-test.yaml (trafic) et en tête de simulation.py (P0, TRAFICS) :
--
-- SELECT round(avg(n))                                 AS fiches_par_jour_moyenne,
--        percentile_cont(0.1) WITHIN GROUP (ORDER BY n) AS fiches_par_jour_p10,
--        round(100.0 * sum(c) / sum(n), 1)             AS taux_commande_pct
-- FROM (SELECT (lead_captured_at AT TIME ZONE 'Africa/Casablanca')::date AS jour,
--              count(*) AS n, count(*) FILTER (WHERE purchased_at IS NOT NULL) AS c
--       FROM chat_lead
--       WHERE form_id = 'wizard_kit' AND form_mode = 'wizard_embed' AND lead_captured_at IS NOT NULL
--         AND lead_captured_at >= now() - interval '28 days'
--       GROUP BY 1) j;
--
-- Part des commandes sans code (hypothèse PART_SANS_CODE du script) :
--
-- SELECT round(100.0 * count(*) FILTER (WHERE coalesce(discount_cents, 0) = 0) / count(*), 1) AS sans_code_pct
-- FROM orders
-- WHERE form_id = 'wizard_kit' AND created_at >= now() - interval '28 days';
--
-- Non vérifié : les valeurs exactes de form_id et form_mode en production (lues dans
-- KitCommanderSection.tsx:145-146 : 'wizard_kit', 'wizard_embed'), et le nom de la colonne
-- (orders.created_at et orders.form_id constatés dans src/lib/db/schema.ts:103-108).
