import { z } from 'zod';
import type { TrackingEventCategory } from '@/lib/db/types';
import { KIT_ANGLES } from '@/lib/kit/angle';
import {
  ADDRESS_STEP_FIELDS,
  ADDRESS_STEP_PHASES,
  STEP2_VARIANTS,
} from '@/lib/tracking/address-step-events';
import {
  HERO_MEDIA_LEVEL_MAX,
  HERO_MEDIA_LEVEL_MIN,
  HERO_MEDIA_VARIANT_MAX_LENGTH,
  HERO_MEDIA_VARIANT_PATTERN,
} from '@/lib/kit/hero-media';
import {
  UPSELL_EVENT_LIMITS,
  UPSELL_EVENT_LOCALES,
  UPSELL_ID_PATTERNS,
  UPSELL_PLACEMENTS,
} from '@/lib/upsell/tracking-events';

/**
 * Images du hero /kit par audience (cf. lib/kit/hero-media.ts) : valeurs de
 * `mediaVariantTrackingValue` (`angle-e.ar.v3`, `default.any.v1`,
 * `ab-<exp>-<bras>.fr.v1`, `legacy`, `product`) et niveau de repli 1–8.
 */
const heroMediaVariantSchema = z
  .string()
  .min(1)
  .max(HERO_MEDIA_VARIANT_MAX_LENGTH)
  .regex(HERO_MEDIA_VARIANT_PATTERN);
const heroMediaLevelSchema = z.number().int().min(HERO_MEDIA_LEVEL_MIN).max(HERO_MEDIA_LEVEL_MAX);

const step2VariantSchema = z.enum(STEP2_VARIANTS);
const addressStepFieldSchema = z.enum(ADDRESS_STEP_FIELDS);

const itemSchema = z
  .object({
    item_id: z.string().min(1),
    item_name: z.string().min(1),
    item_brand: z.string().optional(),
    item_category: z.string().optional(),
    item_variant: z.string().optional(),
    price: z.number().nonnegative().optional(),
    quantity: z.number().int().positive().optional(),
    currency: z.string().length(3).optional(),
  })
  .strict();

const ecommerceParams = z
  .object({
    currency: z.string().length(3).optional(),
    value: z.number().nonnegative().optional(),
    items: z.array(itemSchema).optional(),
  })
  .passthrough();

const purchaseParams = ecommerceParams.extend({
  transaction_id: z.string().min(1),
  tax: z.number().nonnegative().optional(),
  shipping: z.number().nonnegative().optional(),
  // jpid de parcours (présent si un lead a précédé) — dédup CAPI avec le lead.
  meta_purchase_eid: z.string().optional(),
  // Upsell « 2e kit » (docs/upsell-duo) : présents seulement si la fiche est
  // dans une expérience. Ils passeraient déjà grâce au `passthrough` ; les
  // déclarer sert à contrôler leur type. `upsell_value` est en MAD.
  upsell_selected: z.boolean().optional(),
  upsell_value: z.number().finite().nonnegative().max(UPSELL_EVENT_LIMITS.maxPriceMad).optional(),
  upsell_arm: z.string().regex(UPSELL_ID_PATTERNS.arm).optional(),
});

// Upsell « 2e kit » (docs/upsell-duo/08-suivi-analytique). Schémas stricts :
// identifiants et nombres seulement, aucun texte saisi, aucun texte de
// présentation. First-party uniquement (cf. first-party-events). `upsell_price`
// est en MAD, pas en centimes.
const upsellCommonShape = {
  upsell_experiment: z.string().regex(UPSELL_ID_PATTERNS.experiment),
  upsell_arm: z.string().regex(UPSELL_ID_PATTERNS.arm),
  upsell_offer: z.string().regex(UPSELL_ID_PATTERNS.offer),
  upsell_presentation: z.string().regex(UPSELL_ID_PATTERNS.presentation),
  upsell_placement: z.enum(UPSELL_PLACEMENTS),
  upsell_price: z.number().finite().nonnegative().max(UPSELL_EVENT_LIMITS.maxPriceMad),
  locale: z.enum(UPSELL_EVENT_LOCALES),
};
const upsellMs = z.number().int().nonnegative().max(UPSELL_EVENT_LIMITS.maxMs);
const upsellToggleCount = z
  .number()
  .int()
  .min(UPSELL_EVENT_LIMITS.minToggleCount)
  .max(UPSELL_EVENT_LIMITS.maxToggleCount);

const generateLeadParams = z
  .object({
    currency: z.string().length(3).optional(),
    value: z.number().nonnegative().optional(),
    lead_id: z.string().optional(),
    method: z.string().optional(),
    // eventID de parcours Meta Purchase (jpid) — porté pour dédup Pixel↔CAPI.
    meta_purchase_eid: z.string().optional(),
  })
  .strict();

export const eventSchemas: Record<string, z.ZodTypeAny> = {
  page_view: z
    .object({
      page_path: z.string().min(1),
      page_title: z.string().optional(),
      page_referrer: z.string().optional(),
    })
    .strict(),
  scroll_depth: z
    .object({ percent_scrolled: z.union([z.literal(25), z.literal(50), z.literal(75), z.literal(90)]) })
    .strict(),
  // AN-03 — événements CTA canoniques attendus par l'agrégation funnel/CTA.
  // `passthrough` : les CTA produit portent des payloads variés (label, destination,
  // cta_intent…) — on les accepte sans rejet. Les variantes héritées
  // `pack_cta_click`/`video_cta_click`/`composition_post_cta_click` sont normalisées
  // vers `cta_click` à l'ingestion (cf. normalizeEventName dans /api/track).
  cta_click: z
    .object({
      cta_intent: z.string().optional(),
      label: z.string().optional(),
      destination: z.string().optional(),
      component_id: z.string().optional(),
    })
    .passthrough(),
  cta_impression: z
    .object({ label: z.string().optional(), component_id: z.string().optional() })
    .passthrough(),
  click: z
    .object({
      link_text: z.string().optional(),
      link_url: z.string().optional(),
      outbound: z.boolean().optional(),
    })
    .strict(),
  select_content: z
    .object({ content_type: z.string().min(1), content_id: z.string().optional() })
    .strict(),
  share: z.object({ method: z.string().optional(), content_id: z.string().optional() }).strict(),
  search: z.object({ search_term: z.string().min(1) }).strict(),
  video_start: z
    .object({ video_title: z.string().optional(), video_duration: z.number().optional() })
    .strict(),
  video_progress: z
    .object({ video_percent: z.number(), video_title: z.string().optional() })
    .strict(),
  video_complete: z.object({ video_title: z.string().optional() }).strict(),
  // Stories vidéo shoppables (docs/stories-video-2026-08-21/). `passthrough` :
  // les params varient (entry, reason…) mais `story_id` est toujours présent.
  // `story_cta_click` est normalisé vers `cta_click` à l'ingestion (comme
  // `pack_cta_click`) pour alimenter le funnel CTA + Google Ads.
  story_open: z.object({ story_id: z.string().min(1) }).passthrough(),
  story_view: z.object({ story_id: z.string().min(1) }).passthrough(),
  story_complete: z.object({ story_id: z.string().min(1) }).passthrough(),
  story_next: z.object({ story_id: z.string().min(1) }).passthrough(),
  story_prev: z.object({ story_id: z.string().min(1) }).passthrough(),
  story_pause: z.object({ story_id: z.string().min(1) }).passthrough(),
  story_close: z.object({ story_id: z.string().min(1) }).passthrough(),
  file_download: z
    .object({ file_name: z.string().optional(), file_extension: z.string().optional() })
    .strict(),
  form_start: z
    .object({
      form_id: z.string().optional(),
      first_field: z.string().optional(),
      form_mode: z
        .enum(['wizard_embed', 'wizard_cart', 'legacy_cart'])
        .optional(),
    })
    .strict(),
  form_submit: z.object({ form_id: z.string().optional() }).strict(),
  view_item_list: ecommerceParams,
  select_item: ecommerceParams,
  view_item: ecommerceParams,
  add_to_cart: ecommerceParams,
  remove_from_cart: ecommerceParams,
  view_cart: ecommerceParams,
  begin_checkout: ecommerceParams,
  // Successeur de `begin_checkout` (émis dès la 1ère frappe du formulaire lead,
  // cf. use-checkout-intent.ts). Absent ici → l'ingest le rejetait en
  // `unknown_event` → Meta ne recevait jamais `InitiateCheckout`.
  checkout_intent: ecommerceParams,
  add_shipping_info: ecommerceParams,
  add_payment_info: ecommerceParams,
  purchase: purchaseParams,
  refund: ecommerceParams.extend({ transaction_id: z.string() }),
  view_promotion: z
    .object({
      promotion_id: z.string().optional(),
      promotion_name: z.string().optional(),
      creative_slot: z.string().optional(),
      creative_name: z.string().optional(),
    })
    .strict(),
  select_promotion: z
    .object({ promotion_id: z.string().optional(), promotion_name: z.string().optional() })
    .strict(),
  generate_lead: generateLeadParams,
  sign_up: z.object({ method: z.string().optional() }).strict(),
  login: z.object({ method: z.string().optional() }).strict(),
  fg_journal_read_75: z.object({ article_id: z.string().optional() }).strict(),
  fg_journal_read_100: z.object({ article_id: z.string().optional() }).strict(),
  fg_section_view: z.object({ section_id: z.string().optional() }).strict(),
  fg_faq_view: z.object({ faq_id: z.string().optional() }).strict(),
  fg_composition_open: z.object({ product_id: z.string().optional() }).strict(),
  fg_pixel_test: z.object({ provider: z.string().optional() }).passthrough(),
  fg_admin_action: z
    .object({ action: z.string().min(1), resource: z.string().optional() })
    .passthrough(),
  fg_consent_change: z
    .object({
      ad_storage: z.string().optional(),
      analytics_storage: z.string().optional(),
      source: z.string().optional(),
    })
    .passthrough(),

  // — Chat assistant — cf. docs/gtm/13-events-chat.md, docs/chat-assistant/02-data.md §2.8
  // Convention : `chat_*` (alignée avec event-catalog.ts existant), pas `fg_chat_*`.
  chat_widget_open: z
    .object({
      session_id: z.string().min(1).max(40),
      page_path: z.string().optional(),
      language: z.enum(['fr', 'ar', 'ar-MA']).optional(),
      trigger: z.enum(['user', 'auto', 'cta']).optional(),
    })
    .strict(),
  chat_widget_close: z
    .object({
      session_id: z.string().min(1).max(40),
      messages_count: z.number().int().nonnegative().optional(),
      duration_ms: z.number().int().nonnegative().optional(),
    })
    .strict(),
  chat_message_sent: z
    .object({
      session_id: z.string().min(1).max(40),
      message_index: z.number().int().nonnegative(),
      intent: z.string().optional(),
      chars: z.number().int().nonnegative().optional(),
    })
    .strict(),
  chat_message_received: z
    .object({
      session_id: z.string().min(1).max(40),
      message_id: z.string().min(1).max(40),
      first_token_ms: z.number().int().nonnegative(),
    })
    .strict(),
  chat_message_complete: z
    .object({
      session_id: z.string().min(1).max(40),
      message_id: z.string().min(1).max(40),
      latency_ms: z.number().int().nonnegative(),
      tokens_out: z.number().int().nonnegative().optional(),
    })
    .strict(),
  chat_lead_form_offered: z
    .object({
      session_id: z.string().min(1).max(40),
      form_variant: z.string().optional(),
      trigger_intent: z.string().optional(),
      // CHA-230 Phase 2 — décision orchestrateur propagée côté client pour QA & analyses.
      message_id: z.string().min(1).max(40).optional(),
      reason: z.string().max(120).optional(),
      copy_key: z.string().max(80).optional(),
    })
    .strict(),
  chat_lead_form_view: z
    .object({
      session_id: z.string().min(1).max(40),
      form_variant: z.string().optional(),
      // CHA-230 Phase 2 — raison d'apparition héritée du orchestrateur.
      reason: z.string().max(120).optional(),
    })
    .strict(),
  chat_lead_form_focus: z
    .object({
      session_id: z.string().min(1).max(40),
      field_name: z.string().min(1).max(60),
    })
    .strict(),
  chat_lead_form_dismiss: z
    .object({
      session_id: z.string().min(1).max(40),
      reason: z.enum(['user_close', 'timeout', 'navigation']).optional(),
    })
    .strict(),
  chat_lead_form_submit: z
    .object({
      session_id: z.string().min(1).max(40),
      lead_id: z.string().min(1).max(40),
      method: z.enum(['email', 'phone', 'whatsapp']).optional(),
      consent_marketing: z.boolean().optional(),
    })
    .strict(),
  chat_lead_webhook_sent: z
    .object({
      session_id: z.string().min(1).max(40),
      lead_id: z.string().min(1).max(40),
      target: z.string().min(1).max(120),
      latency_ms: z.number().int().nonnegative().optional(),
    })
    .strict(),
  chat_lead_webhook_failed: z
    .object({
      session_id: z.string().min(1).max(40),
      lead_id: z.string().min(1).max(40),
      target: z.string().min(1).max(120),
      error_code: z.string().min(1).max(80),
      attempts: z.number().int().nonnegative().optional(),
    })
    .strict(),

  // — Chat assistant complément (GTM-CHAT-001..003) — événements
  // déclaratifs UX qui n'étaient pas encore au catalogue.
  chat_suggestion_clicked: z
    .object({
      session_id: z.string().min(1).max(40),
      suggestion_label: z.string().max(120),
      suggestion_index: z.number().int().min(0).max(2),
    })
    .strict(),
  chat_feedback: z
    .object({
      session_id: z.string().min(1).max(40),
      message_id: z.string().min(1).max(40),
      value: z.union([z.literal(1), z.literal(-1)]),
      has_note: z.boolean().optional(),
    })
    .strict(),
  chat_language_switch: z
    .object({
      session_id: z.string().min(1).max(40),
      from_language: z.enum(['fr', 'ar', 'ar-MA']),
      to_language: z.enum(['fr', 'ar', 'ar-MA']),
      trigger: z.enum(['auto_detect', 'user_request']),
    })
    .strict(),
  chat_error: z
    .object({
      session_id: z.string().min(1).max(40),
      error_code: z.enum([
        'rate_limited',
        'moderation_blocked_input',
        'moderation_blocked_output',
        'provider_unavailable',
        'quota_exceeded',
        'timeout',
        'internal',
      ]),
      message_id: z.string().optional(),
    })
    .strict(),
  chat_rate_limit_hit: z
    .object({
      session_id: z.string().min(1).max(40),
      scope: z.enum(['ip', 'session', 'visitor']),
      retry_after_seconds: z.number().int().nonnegative(),
    })
    .strict(),
  // CHA-231 (gap 1) — Tracking d'une offre lead-form récupérée via le pull
  // /api/chat/lead-status (réconciliation post-SSE quand le stream est
  // tombé sans avoir livré l'event). Permet d'auditer l'efficacité du
  // filet anti-perte côté quality dashboard.
  chat_lead_form_recovered: z
    .object({
      session_id: z.string().min(1).max(40),
      message_id: z.string().min(1).max(40),
      reason: z.string().min(1).max(40),
    })
    .strict(),
  // CHA-231 (gap 4) — Tracking d'un event SSE invalide (Zod safeParse KO).
  // Permet de surveiller la stabilité du contrat SSE en prod.
  chat_sse_invalid_event: z
    .object({
      session_id: z.string().min(1).max(40),
      raw_event: z.string().max(40).optional(),
      issues: z.array(z.string()).max(20).optional(),
    })
    .strict(),
  chat_conversion_attributed: z
    .object({
      session_id: z.string().min(1).max(40),
      order_id: z.string().min(1),
      attribution_window_days: z.number().int().min(1).max(30),
      messages_in_session: z.number().int().nonnegative(),
      intent_dominant: z.string().optional(),
    })
    .strict(),

  // — Checkout wizard (CHA-230) — cf. docs/checkout-funnel/05-plan-action.md §2.
  // Les builders pures sont dans `lib/tracking/checkout-events.ts`. Ici on
  // valide la shape côté serveur pour rejeter les payloads malformés.
  // Les champs `form_id` / `form_mode` / `step_name` / `variant_key` sont
  // les attributs transverses normalisés ; `schema_version` permet de pivot
  // les dashboards si la taxonomie évolue (`v1` pour l'instant).
  lead_capture: z
    .object({
      form_id: z.string().min(1).max(60),
      form_mode: z.enum(['wizard_embed', 'wizard_cart', 'legacy_cart']),
      step_name: z.enum(['cart_review', 'lead', 'address', 'payment', 'thank_you']),
      variant_key: z.enum(['A', 'B', 'control']).nullable(),
      lead_id: z.string().min(1).max(40).optional(),
      schema_version: z.literal('v1'),
      method: z.enum(['wizard', 'chat', 'newsletter']),
      contact_channels: z.array(z.enum(['phone', 'email', 'sms'])).max(3),
      currency: z.string().length(3),
      value: z.number().nonnegative().optional(),
      // eventID de parcours Meta Purchase (jpid) — dédup Pixel↔CAPI.
      meta_purchase_eid: z.string().optional(),
    })
    .strict(),
  address_completed: z
    .object({
      form_id: z.string().min(1).max(60),
      form_mode: z.enum(['wizard_embed', 'wizard_cart', 'legacy_cart']),
      step_name: z.enum(['cart_review', 'lead', 'address', 'payment', 'thank_you']),
      variant_key: z.enum(['A', 'B', 'control']).nullable(),
      lead_id: z.string().min(1).max(40).optional(),
      schema_version: z.literal('v1'),
      shipping_tier: z.string().max(40).optional(),
      city_code: z.string().max(60).optional(),
      currency: z.string().length(3),
      items: z.array(itemSchema).max(50).optional(),
      value: z.number().nonnegative().optional(),
      step2_variant: step2VariantSchema.optional(),
    })
    .strict(),
  wizard_error: z
    .object({
      form_id: z.string().min(1).max(60),
      form_mode: z.enum(['wizard_embed', 'wizard_cart', 'legacy_cart']),
      step_name: z.enum(['cart_review', 'lead', 'address', 'payment', 'thank_you']),
      variant_key: z.enum(['A', 'B', 'control']).nullable(),
      lead_id: z.string().min(1).max(40).optional(),
      schema_version: z.literal('v1'),
      source: z.enum(['client_validation', 'api', 'network', 'stock']),
      error_code: z.string().min(1).max(80),
      field_name: z.string().max(60).optional(),
      http_status: z.number().int().min(100).max(599).optional(),
    })
    .strict(),
  wizard_abandoned: z
    .object({
      form_id: z.string().min(1).max(60),
      form_mode: z.enum(['wizard_embed', 'wizard_cart', 'legacy_cart']),
      step_name: z.enum(['cart_review', 'lead', 'address', 'payment', 'thank_you']),
      variant_key: z.enum(['A', 'B', 'control']).nullable(),
      lead_id: z.string().min(1).max(40).optional(),
      schema_version: z.literal('v1'),
      last_step_reached: z.enum([
        'cart_review',
        'lead',
        'address',
        'payment',
        'thank_you',
      ]),
      time_on_wizard_ms: z.number().int().nonnegative(),
      last_field: z.string().max(60).optional(),
    })
    .strict(),

  // — Wizard micro-events Kolenda §5 (Phase W0 du plan wizard-kit-optim) :
  // identifient précisément où la friction se trouve à l'intérieur d'un step.
  wizard_field_filled: z
    .object({
      field_name: z.enum([
        'firstName',
        'phone',
        'consent',
        'city',
        'addressLine1',
        'notes',
      ]),
      step_name: z.enum(['lead', 'address']),
      form_id: z.string().min(1).max(60),
      time_since_focus_ms: z.number().int().nonnegative(),
    })
    .strict(),

  wizard_field_corrected: z
    .object({
      field_name: z.enum([
        'firstName',
        'phone',
        'consent',
        'city',
        'addressLine1',
        'notes',
      ]),
      step_name: z.enum(['lead', 'address']),
      attempts: z.number().int().positive(),
    })
    .strict(),

  wizard_step_abandoned: z
    .object({
      step_name: z.enum(['lead', 'address']),
      fields_completed: z.number().int().nonnegative(),
      time_in_step_ms: z.number().int().nonnegative(),
    })
    .strict(),

  wizard_resume_shown: z
    .object({
      step_name: z.enum(['lead', 'address']),
      time_since_last_visit_ms: z.number().int().nonnegative(),
    })
    .strict(),

  wizard_resume_dismissed: z
    .object({
      step_name: z.enum(['lead', 'address']),
    })
    .strict(),

  // — Kit landing reorder (L0 du plan kit-landing-reorder-2026-05) :
  // mesure de l'arc Kolenda hero→preuve→décision et du temps avant
  // visibilité du wizard (cible : ≥45s en v2 vs ~12s en v1).
  kit_section_viewed: z
    .object({
      /** ID stable de la section (kebab-case). Liste ouverte pour
       *  permettre d'instrumenter v1 et v2 sans changement de schéma. */
      section_id: z.string().min(2).max(60),
      /** Position 1-indexed dans l'ordre actuel (varie entre v1/v2). */
      position: z.number().int().positive().max(20),
      /** % de la section visible au moment du fire (IntersectionObserver). */
      viewport_pct: z.number().min(0).max(100),
      /** Version du layout en cours pour segmenter dans Plausible. */
      layout_version: z.enum(['v1', 'v2']),
    })
    .strict(),

  kit_wizard_visible_first_time: z
    .object({
      /** Temps écoulé depuis le LCP jusqu'à la première visibilité du
       *  wizard (≥50% en viewport). Mesure la "fraîcheur" du commit. */
      time_from_page_load_ms: z.number().int().nonnegative(),
      /** Profondeur de scroll % au moment où le wizard devient visible. */
      scroll_depth_pct: z.number().min(0).max(100),
      layout_version: z.enum(['v1', 'v2']),
    })
    .strict(),
  // Kit CRO v2 §1 — Web Vitals réels (RUM), cf. components/tracking/WebVitalsReporter.
  // First-party uniquement (jamais relayé aux providers, cf. first-party-events).
  web_vitals: z
    .object({
      name: z.enum(['LCP', 'FCP', 'CLS', 'INP', 'TTFB']),
      value: z.number().finite().nonnegative(),
      rating: z.enum(['good', 'needs-improvement', 'poor']).optional(),
      navigation_type: z.string().max(40).optional(),
      page_route: z.string().min(1).max(300),
      metric_id: z.string().max(80).optional(),
      sample_rate: z.number().gt(0).max(1),
    })
    .strict(),
  // Kit CRO v2 §2 — exposition au test A/B « Commander » (défilement / panneau),
  // une fois par page vue, cf. components/sections/KitCommanderSection.
  // First-party uniquement (jamais relayé aux providers, cf. first-party-events).
  kit_checkout_exposure: z
    .object({
      assigned_mode: z.enum(['scroll', 'sheet']),
      mode_source: z.enum(['override', 'cms', 'ab']),
      cms_mode: z.enum(['scroll', 'sheet', 'ab']),
      share_pct: z.number().finite().min(0).max(100),
      kit_angle: z.union([z.enum(KIT_ANGLES), z.literal('none')]).optional(),
      hero_media_variant: heroMediaVariantSchema.optional(),
      hero_media_level: heroMediaLevelSchema.optional(),
    })
    .strict(),
  // Étape 2 du wizard, cf. lib/tracking/address-step-events.ts. Schémas stricts :
  // aucun texte saisi ne doit pouvoir passer. First-party uniquement.
  address_step_view: z
    .object({
      step2_variant: step2VariantSchema,
      // Accusé « C'est noté » affichable pour cette visiteuse (bras du test).
      step2_ack: z.boolean().optional(),
      viewport_h: z.number().int().nonnegative().max(10000),
      kit_angle: z.union([z.enum(KIT_ANGLES), z.literal('none')]).optional(),
    })
    .strict(),
  address_city_focus: z.object({ step2_variant: step2VariantSchema }).strict(),
  address_city_selected: z
    .object({
      step2_variant: step2VariantSchema,
      matched: z.boolean(),
      city_slug: z.string().regex(/^[a-z0-9-]{1,80}$/).optional(),
      delivery_price_mad: z.number().int().nonnegative().max(1000).optional(),
      eta: z.string().max(40).optional(),
    })
    .strict(),
  address_line_focus: z.object({ step2_variant: step2VariantSchema }).strict(),
  address_validation_error: z
    .object({
      step2_variant: step2VariantSchema,
      field: addressStepFieldSchema,
      code: z.string().min(1).max(40),
    })
    .strict(),
  address_cta_tap_incomplete: z
    .object({ step2_variant: step2VariantSchema, missing_field: addressStepFieldSchema })
    .strict(),
  address_cta_visible: z
    .object({
      step2_variant: step2VariantSchema,
      ms_since_view: z.number().int().nonnegative(),
    })
    .strict(),
  address_step_abandon: z
    .object({
      step2_variant: step2VariantSchema,
      step2_ack: z.boolean().optional(),
      phase: z.enum(ADDRESS_STEP_PHASES),
      has_city: z.boolean(),
      ms_on_step: z.number().int().nonnegative(),
    })
    .strict(),
  address_note_opened: z.object({ step2_variant: step2VariantSchema }).strict(),
  // Upsell « 2e kit » — événements internes de l'encadré (D12 : jamais relayés).
  upsell_view: z.object({ ...upsellCommonShape, ms_since_step_view: upsellMs.optional() }).strict(),
  upsell_select: z
    .object({ ...upsellCommonShape, toggle_count: upsellToggleCount, ms_since_view: upsellMs.optional() })
    .strict(),
  upsell_unselect: z
    .object({ ...upsellCommonShape, toggle_count: upsellToggleCount, ms_since_select: upsellMs.optional() })
    .strict(),
  upsell_details_open: z.object(upsellCommonShape).strict(),
};

export type KnownEventName = keyof typeof eventSchemas;

export function getEventSchema(name: string): z.ZodTypeAny | null {
  return eventSchemas[name] ?? null;
}

const eventCategoryByName: Record<string, TrackingEventCategory> = {
  page_view: 'page',
  scroll_depth: 'engagement',
  click: 'engagement',
  select_content: 'engagement',
  share: 'engagement',
  search: 'engagement',
  video_start: 'engagement',
  video_progress: 'engagement',
  video_complete: 'engagement',
  file_download: 'engagement',
  form_start: 'engagement',
  form_submit: 'engagement',
  view_item_list: 'ecommerce',
  select_item: 'ecommerce',
  view_item: 'ecommerce',
  add_to_cart: 'ecommerce',
  remove_from_cart: 'ecommerce',
  view_cart: 'ecommerce',
  begin_checkout: 'ecommerce',
  checkout_intent: 'ecommerce',
  add_shipping_info: 'ecommerce',
  add_payment_info: 'ecommerce',
  purchase: 'ecommerce',
  refund: 'ecommerce',
  view_promotion: 'ecommerce',
  select_promotion: 'ecommerce',
  generate_lead: 'lead',
  sign_up: 'lead',
  login: 'lead',
  fg_journal_read_75: 'custom',
  fg_journal_read_100: 'custom',
  fg_section_view: 'custom',
  fg_faq_view: 'custom',
  fg_composition_open: 'custom',
  fg_pixel_test: 'admin',
  fg_admin_action: 'admin',
  fg_consent_change: 'admin',
  chat_widget_open: 'engagement',
  chat_widget_close: 'engagement',
  chat_message_sent: 'engagement',
  chat_message_received: 'engagement',
  chat_message_complete: 'engagement',
  chat_lead_form_offered: 'lead',
  chat_lead_form_view: 'lead',
  chat_lead_form_focus: 'lead',
  chat_lead_form_dismiss: 'lead',
  chat_lead_form_submit: 'lead',
  chat_lead_form_recovered: 'lead', // CHA-231 gap 1
  chat_lead_webhook_sent: 'lead',
  chat_lead_webhook_failed: 'lead',
  chat_sse_invalid_event: 'engagement', // CHA-231 gap 4
  chat_suggestion_clicked: 'engagement',
  chat_feedback: 'engagement',
  chat_language_switch: 'engagement',
  chat_error: 'engagement',
  chat_rate_limit_hit: 'engagement',
  chat_conversion_attributed: 'custom',
  // — Checkout wizard
  lead_capture: 'lead',
  address_completed: 'ecommerce',
  wizard_error: 'engagement',
  wizard_abandoned: 'engagement',
  // Wizard micro-events (Kolenda §5 — wizard-kit-optim W0).
  wizard_field_filled: 'engagement',
  wizard_field_corrected: 'engagement',
  wizard_step_abandoned: 'engagement',
  wizard_resume_shown: 'engagement',
  wizard_resume_dismissed: 'engagement',
  // Kit landing reorder (kit-landing-reorder-2026-05 L0).
  kit_section_viewed: 'engagement',
  kit_wizard_visible_first_time: 'engagement',
  // Kit CRO v2 §1 — mesures de performance (RUM).
  web_vitals: 'custom',
  // Kit CRO v2 §2 — exposition A/B du formulaire « Commander ».
  kit_checkout_exposure: 'custom',
  // Étape 2 du wizard — micro-événements de friction.
  address_step_view: 'engagement',
  address_city_focus: 'engagement',
  address_city_selected: 'engagement',
  address_line_focus: 'engagement',
  address_validation_error: 'engagement',
  address_cta_tap_incomplete: 'engagement',
  address_cta_visible: 'engagement',
  address_step_abandon: 'engagement',
  address_note_opened: 'engagement',
  // Upsell « 2e kit » — événements internes de l'encadré.
  upsell_view: 'engagement',
  upsell_select: 'engagement',
  upsell_unselect: 'engagement',
  upsell_details_open: 'engagement',
};

export function getEventCategory(name: string): TrackingEventCategory {
  return eventCategoryByName[name] ?? 'custom';
}
