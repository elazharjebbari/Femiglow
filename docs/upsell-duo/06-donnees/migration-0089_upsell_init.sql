-- 0089_upsell_init — upsell « 2e kit » : tables upsell_* et colonnes facultatives.
--
-- À copier tel quel dans apps/web/drizzle/migrations/0089_upsell_init.sql
-- (ou 0090_upsell_init.sql si la branche vocale a fusionné avant : voir
-- docs/upsell-duo/06-donnees/retour-arriere.md §4).
--
-- Règles tenues par ce fichier :
--  - rejouable : IF NOT EXISTS partout, contraintes ajoutées sous garde ;
--  - AUCUNE clé étrangère entre une table existante et une table upsell_*,
--    dans aucun sens (revue indépendante, constat I1) : orders.upsell_arm_id,
--    order_items.upsell_offer_id, upsell_presentation.media_id,
--    upsell_assignment.chat_lead_id et .order_id, les colonnes created_by et
--    updated_by sont de simples colonnes, l'intégrité est contrôlée par le
--    code. Un TRUNCATE … CASCADE (outil de réinitialisation) sur une table de
--    l'upsell ne peut donc pas vider orders par ricochet, ni l'inverse. Les
--    clés étrangères qui restent relient les tables upsell_* entre elles ;
--  - aucune colonne existante modifiée ni supprimée ;
--  - colonnes ajoutées à orders, order_items, chat_lead : nulles ou avec
--    défaut constant (ajout sans réécriture de table), ignorées par l'ancien code ;
--  - upsell_settings.enabled = false : la migration seule ne change rien au site ;
--  - noms de tables non préfixés par un schéma (style 0088), pour suivre le
--    search_path ;
--  - échec rapide plutôt qu'attente derrière un verrou (style 0087).
SET LOCAL lock_timeout = '3s';
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "upsell_settings" (
  "id" text PRIMARY KEY DEFAULT 'default',
  "enabled" boolean NOT NULL DEFAULT false,
  "holdout_default_pct" integer NOT NULL DEFAULT 10,
  "guardrail_drop_bp" integer NOT NULL DEFAULT 150,
  "updated_at" timestamptz NOT NULL DEFAULT now(),
  "updated_by" text,
  CONSTRAINT "upsell_settings_singleton_check" CHECK ("id" = 'default'),
  CONSTRAINT "upsell_settings_holdout_check" CHECK ("holdout_default_pct" BETWEEN 5 AND 50),
  CONSTRAINT "upsell_settings_guardrail_check" CHECK ("guardrail_drop_bp" BETWEEN 0 AND 10000)
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "upsell_offer" (
  "id" text PRIMARY KEY,
  "key" text NOT NULL,
  "name" text NOT NULL,
  "type" text NOT NULL,
  "status" text NOT NULL DEFAULT 'draft',
  "lines" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "eligibility" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "crm_label" text NOT NULL,
  "max_per_order" integer NOT NULL DEFAULT 1,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now(),
  "created_by" text,
  CONSTRAINT "upsell_offer_type_check" CHECK ("type" IN ('extra_unit', 'other_product')),
  CONSTRAINT "upsell_offer_status_check" CHECK ("status" IN ('draft', 'active', 'archived')),
  CONSTRAINT "upsell_offer_key_check" CHECK ("key" ~ '^[a-z0-9][a-z0-9-]{1,39}$'),
  CONSTRAINT "upsell_offer_lines_check" CHECK (jsonb_typeof("lines") = 'array'),
  CONSTRAINT "upsell_offer_eligibility_check" CHECK (jsonb_typeof("eligibility") = 'object'),
  CONSTRAINT "upsell_offer_crm_label_check" CHECK (char_length(btrim("crm_label")) BETWEEN 1 AND 60),
  CONSTRAINT "upsell_offer_max_per_order_check" CHECK ("max_per_order" BETWEEN 1 AND 5)
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "upsell_offer_key_uniq" ON "upsell_offer" ("key");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "upsell_offer_status_idx" ON "upsell_offer" ("status", "updated_at" DESC);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "upsell_presentation" (
  "id" text PRIMARY KEY,
  "offer_id" text NOT NULL,
  "name" text NOT NULL,
  "template" text NOT NULL,
  "placement" text NOT NULL DEFAULT 'step2_inline',
  "content" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "style" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "media_id" text,
  "status" text NOT NULL DEFAULT 'draft',
  "version" integer NOT NULL DEFAULT 1,
  "source_presentation_id" text,
  "published_at" timestamptz,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now(),
  "created_by" text,
  CONSTRAINT "upsell_presentation_template_check"
    CHECK ("template" IN ('carte_case', 'carte_photo', 'bascule_duo', 'ligne_discrete')),
  CONSTRAINT "upsell_presentation_placement_check"
    CHECK ("placement" IN ('step2_inline', 'after_confirm', 'thank_you')),
  CONSTRAINT "upsell_presentation_status_check" CHECK ("status" IN ('draft', 'published', 'archived')),
  CONSTRAINT "upsell_presentation_version_check" CHECK ("version" >= 1),
  CONSTRAINT "upsell_presentation_content_check" CHECK (jsonb_typeof("content") = 'object'),
  CONSTRAINT "upsell_presentation_style_check" CHECK (jsonb_typeof("style") = 'object'),
  CONSTRAINT "upsell_presentation_offer_fk"
    FOREIGN KEY ("offer_id") REFERENCES "upsell_offer"("id") ON DELETE RESTRICT,
  CONSTRAINT "upsell_presentation_source_fk"
    FOREIGN KEY ("source_presentation_id") REFERENCES "upsell_presentation"("id") ON DELETE SET NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "upsell_presentation_offer_idx" ON "upsell_presentation" ("offer_id", "status");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "upsell_presentation_media_idx" ON "upsell_presentation" ("media_id")
  WHERE "media_id" IS NOT NULL;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "upsell_experiment" (
  "id" text PRIMARY KEY,
  "key" text NOT NULL,
  "name" text NOT NULL,
  "status" text NOT NULL DEFAULT 'draft',
  "placement" text NOT NULL DEFAULT 'step2_inline',
  "strategy" text NOT NULL DEFAULT 'fixed',
  "strategy_config" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "holdout_pct" integer NOT NULL DEFAULT 10,
  "auto_switch" boolean NOT NULL DEFAULT false,
  "min_days" integer NOT NULL DEFAULT 7,
  "min_per_arm" integer NOT NULL DEFAULT 400,
  "started_at" timestamptz,
  "ended_at" timestamptz,
  "winner_arm_id" text,
  "weights_updated_at" timestamptz,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now(),
  "created_by" text,
  CONSTRAINT "upsell_experiment_status_check"
    CHECK ("status" IN ('draft', 'running', 'paused', 'completed')),
  CONSTRAINT "upsell_experiment_placement_check"
    CHECK ("placement" IN ('step2_inline', 'after_confirm', 'thank_you')),
  CONSTRAINT "upsell_experiment_strategy_check"
    CHECK ("strategy" IN ('fixed', 'test_and_roll', 'thompson')),
  CONSTRAINT "upsell_experiment_key_check" CHECK ("key" ~ '^[a-z0-9][a-z0-9-]{1,39}$'),
  CONSTRAINT "upsell_experiment_strategy_config_check" CHECK (jsonb_typeof("strategy_config") = 'object'),
  CONSTRAINT "upsell_experiment_holdout_check" CHECK ("holdout_pct" BETWEEN 5 AND 50),
  CONSTRAINT "upsell_experiment_min_days_check" CHECK ("min_days" >= 1),
  CONSTRAINT "upsell_experiment_min_per_arm_check" CHECK ("min_per_arm" >= 1),
  CONSTRAINT "upsell_experiment_dates_check"
    CHECK ("ended_at" IS NULL OR "started_at" IS NULL OR "ended_at" >= "started_at")
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "upsell_experiment_key_uniq" ON "upsell_experiment" ("key");
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "upsell_experiment_running_uniq" ON "upsell_experiment" ("placement")
  WHERE "status" = 'running';
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "upsell_experiment_status_idx" ON "upsell_experiment" ("status", "started_at" DESC);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "upsell_arm" (
  "id" text PRIMARY KEY,
  "experiment_id" text NOT NULL,
  "key" text NOT NULL,
  "label" text NOT NULL,
  "is_control" boolean NOT NULL DEFAULT false,
  "presentation_id" text,
  "base_weight_bp" integer NOT NULL,
  "weight_bp" integer NOT NULL,
  "status" text NOT NULL DEFAULT 'active',
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "upsell_arm_status_check" CHECK ("status" IN ('active', 'paused', 'winner', 'stopped')),
  CONSTRAINT "upsell_arm_key_check" CHECK ("key" ~ '^[a-z0-9][a-z0-9-]{0,39}$'),
  CONSTRAINT "upsell_arm_base_weight_check" CHECK ("base_weight_bp" BETWEEN 0 AND 10000),
  CONSTRAINT "upsell_arm_weight_check" CHECK ("weight_bp" BETWEEN 0 AND 10000),
  CONSTRAINT "upsell_arm_control_check" CHECK (
    ("is_control" AND "presentation_id" IS NULL)
    OR (NOT "is_control" AND "presentation_id" IS NOT NULL)
  ),
  CONSTRAINT "upsell_arm_experiment_fk"
    FOREIGN KEY ("experiment_id") REFERENCES "upsell_experiment"("id") ON DELETE CASCADE,
  CONSTRAINT "upsell_arm_presentation_fk"
    FOREIGN KEY ("presentation_id") REFERENCES "upsell_presentation"("id") ON DELETE RESTRICT
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "upsell_arm_experiment_key_uniq" ON "upsell_arm" ("experiment_id", "key");
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "upsell_arm_control_uniq" ON "upsell_arm" ("experiment_id")
  WHERE "is_control";
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "upsell_arm_presentation_idx" ON "upsell_arm" ("presentation_id")
  WHERE "presentation_id" IS NOT NULL;
--> statement-breakpoint
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'upsell_experiment_winner_arm_fk'
      AND conrelid = to_regclass('upsell_experiment')
  ) THEN
    ALTER TABLE "upsell_experiment"
      ADD CONSTRAINT "upsell_experiment_winner_arm_fk"
      FOREIGN KEY ("winner_arm_id") REFERENCES "upsell_arm"("id") ON DELETE SET NULL;
  END IF;
END $$;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "upsell_assignment" (
  "id" text PRIMARY KEY,
  "experiment_id" text NOT NULL,
  "arm_id" text NOT NULL,
  "chat_lead_id" text NOT NULL,
  "anonymous_id" text,
  "locale" text NOT NULL,
  "device" text,
  "assigned_at" timestamptz NOT NULL DEFAULT now(),
  "exposed_at" timestamptz,
  "selected_at" timestamptz,
  "unselected_at" timestamptz,
  "selected_final" boolean NOT NULL DEFAULT false,
  "order_id" text,
  "order_net_cents" integer,
  "upsell_cents" integer NOT NULL DEFAULT 0,
  "forced" boolean NOT NULL DEFAULT false,
  "updated_at" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "upsell_assignment_locale_check" CHECK ("locale" IN ('fr', 'ar', 'en')),
  CONSTRAINT "upsell_assignment_device_check"
    CHECK ("device" IS NULL OR "device" IN ('mobile', 'tablet', 'desktop')),
  CONSTRAINT "upsell_assignment_upsell_cents_check" CHECK ("upsell_cents" >= 0),
  CONSTRAINT "upsell_assignment_order_net_check"
    CHECK ("order_net_cents" IS NULL OR "order_net_cents" >= 0),
  CONSTRAINT "upsell_assignment_order_pair_check"
    CHECK (("order_id" IS NULL) = ("order_net_cents" IS NULL)),
  CONSTRAINT "upsell_assignment_experiment_fk"
    FOREIGN KEY ("experiment_id") REFERENCES "upsell_experiment"("id") ON DELETE RESTRICT,
  CONSTRAINT "upsell_assignment_arm_fk"
    FOREIGN KEY ("arm_id") REFERENCES "upsell_arm"("id") ON DELETE RESTRICT
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "upsell_assignment_lead_experiment_uniq"
  ON "upsell_assignment" ("chat_lead_id", "experiment_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "upsell_assignment_experiment_arm_idx"
  ON "upsell_assignment" ("experiment_id", "arm_id", "assigned_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "upsell_assignment_assigned_at_idx" ON "upsell_assignment" ("assigned_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "upsell_assignment_order_idx" ON "upsell_assignment" ("order_id")
  WHERE "order_id" IS NOT NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "upsell_assignment_anonymous_idx" ON "upsell_assignment" ("anonymous_id")
  WHERE "anonymous_id" IS NOT NULL;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "upsell_decision_log" (
  "id" text PRIMARY KEY,
  "experiment_id" text NOT NULL,
  "at" timestamptz NOT NULL DEFAULT now(),
  "kind" text NOT NULL,
  "detail" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "actor" text NOT NULL DEFAULT 'system',
  CONSTRAINT "upsell_decision_log_kind_check"
    CHECK ("kind" IN ('weights', 'pause_arm', 'winner', 'manual', 'rollback', 'alert')),
  CONSTRAINT "upsell_decision_log_detail_check" CHECK (jsonb_typeof("detail") = 'object'),
  CONSTRAINT "upsell_decision_log_experiment_fk"
    FOREIGN KEY ("experiment_id") REFERENCES "upsell_experiment"("id") ON DELETE CASCADE
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "upsell_decision_log_experiment_idx"
  ON "upsell_decision_log" ("experiment_id", "at" DESC);
--> statement-breakpoint
ALTER TABLE "order_items" ADD COLUMN IF NOT EXISTS "line_kind" text NOT NULL DEFAULT 'main';
--> statement-breakpoint
ALTER TABLE "order_items" ADD COLUMN IF NOT EXISTS "upsell_offer_id" text;
--> statement-breakpoint
ALTER TABLE "order_items" ADD COLUMN IF NOT EXISTS "compare_at_unit_price_cents" integer;
--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN IF NOT EXISTS "upsell_cents" integer NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN IF NOT EXISTS "upsell_arm_id" text;
--> statement-breakpoint
ALTER TABLE "chat_lead" ADD COLUMN IF NOT EXISTS "upsell_state" jsonb;
--> statement-breakpoint
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'order_items_line_kind_check' AND conrelid = to_regclass('order_items')
  ) THEN
    ALTER TABLE "order_items"
      ADD CONSTRAINT "order_items_line_kind_check" CHECK ("line_kind" IN ('main', 'upsell'));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'order_items_compare_at_check' AND conrelid = to_regclass('order_items')
  ) THEN
    ALTER TABLE "order_items"
      ADD CONSTRAINT "order_items_compare_at_check"
      CHECK ("compare_at_unit_price_cents" IS NULL OR "compare_at_unit_price_cents" > 0);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'orders_upsell_cents_check' AND conrelid = to_regclass('orders')
  ) THEN
    ALTER TABLE "orders"
      ADD CONSTRAINT "orders_upsell_cents_check" CHECK ("upsell_cents" >= 0);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'chat_lead_upsell_state_check' AND conrelid = to_regclass('chat_lead')
  ) THEN
    ALTER TABLE "chat_lead"
      ADD CONSTRAINT "chat_lead_upsell_state_check"
      CHECK ("upsell_state" IS NULL OR jsonb_typeof("upsell_state") = 'object');
  END IF;
END $$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "order_items_upsell_idx" ON "order_items" ("order_id")
  WHERE "line_kind" = 'upsell';
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "orders_upsell_idx" ON "orders" ("created_at" DESC)
  WHERE "upsell_cents" > 0;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "orders_upsell_arm_idx" ON "orders" ("upsell_arm_id", "created_at")
  WHERE "upsell_arm_id" IS NOT NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "chat_lead_upsell_selected_idx" ON "chat_lead" ("created_at" DESC)
  WHERE "upsell_state" IS NOT NULL AND ("upsell_state" ->> 'selected') = 'true';
--> statement-breakpoint
INSERT INTO "upsell_settings" ("id", "enabled", "holdout_default_pct", "guardrail_drop_bp")
VALUES ('default', false, 10, 150)
ON CONFLICT ("id") DO NOTHING;
--> statement-breakpoint
-- Revue I1 — bases de test où une forme antérieure de ce fichier a déjà été
-- jouée : les clés étrangères entre tables existantes et tables upsell_* sont
-- retirées. Sans effet ailleurs (la production ne les a jamais eues).
ALTER TABLE "orders" DROP CONSTRAINT IF EXISTS "orders_upsell_arm_fk";
--> statement-breakpoint
ALTER TABLE "order_items" DROP CONSTRAINT IF EXISTS "order_items_upsell_offer_fk";
--> statement-breakpoint
ALTER TABLE "upsell_presentation" DROP CONSTRAINT IF EXISTS "upsell_presentation_media_fk";
--> statement-breakpoint
ALTER TABLE "upsell_presentation" DROP CONSTRAINT IF EXISTS "upsell_presentation_created_by_fk";
--> statement-breakpoint
ALTER TABLE "upsell_assignment" DROP CONSTRAINT IF EXISTS "upsell_assignment_chat_lead_fk";
--> statement-breakpoint
ALTER TABLE "upsell_assignment" DROP CONSTRAINT IF EXISTS "upsell_assignment_order_fk";
--> statement-breakpoint
ALTER TABLE "upsell_settings" DROP CONSTRAINT IF EXISTS "upsell_settings_updated_by_fk";
--> statement-breakpoint
ALTER TABLE "upsell_offer" DROP CONSTRAINT IF EXISTS "upsell_offer_created_by_fk";
--> statement-breakpoint
ALTER TABLE "upsell_experiment" DROP CONSTRAINT IF EXISTS "upsell_experiment_created_by_fk";
