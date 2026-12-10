/**
 * CHA-231 — Server Component wrapper qui construit le snapshot panier du
 * rituel FemiGlow et le passe au `KitCommanderSection` client.
 *
 * Source unique :
 *  - Lit le produit DB via `getKitProductCached` (`unstable_cache` + tags).
 *  - Fallback `mockKit` si la base est vide ou le produit non publié.
 *  - SKU primaire + prix DB → `CartSnapshot`. Si le SKU manque (mock pur
 *    sans variantes), on tombe sur les constantes mock (SKU/price connu).
 *
 * Pourquoi un wrapper ?
 *  - Le composant `KitPage` (Server) ne doit pas accumuler la logique de
 *    construction du cart snapshot ; on centralise ici pour réutilisation
 *    éventuelle (page promo, landing, etc.).
 */
import { getTranslations } from 'next-intl/server';

import { mockKit } from '@/data/mock';
import { DEFAULT_LOCALE, type Locale } from '@/i18n.config';
import {
  KIT_PRODUCT_SLUG,
  getKitProductCached,
} from '@/lib/products/public';
import type { CartSnapshot } from '@/lib/checkout/schemas/common';
import { resolveKitDisplayPricing } from '@/lib/products/kit-display-pricing.server';
import { projectCartSnapshotFromVariant } from '@/lib/checkout/helpers/cart-snapshot-builder';
import { getKitHeroGalleryImages } from '@/lib/products/kit-hero-gallery';
import { getKitCheckoutConfig } from '@/lib/checkout/kit-checkout-config.server';
import type { UpsellServed } from '@/lib/upsell/contracts';

// Fallback fixe utilisé UNIQUEMENT si la DB est vide ou le produit non publié
// (env. local sans seed, snapshot mock). On garde la valeur stable pour ne pas
// casser les tests d'intégration qui ciblent ce variantId.
const FALLBACK_KIT_VARIANT_ID = 'pvar_0c01jxc1yn4kjp3b';
const FALLBACK_KIT_SKU = 'FEMI-KIT-100';

import {
  KitCommanderSection,
  type KitCommanderSectionProps,
} from './KitCommanderSection';

interface KitCommanderSectionBoundProps
  extends Omit<KitCommanderSectionProps, 'initialCart' | 'upsell'> {
  /**
   * Override optionnel — utile pour les pages de test ou les promos où
   * on veut forcer un snapshot custom. Sinon, on construit automatiquement
   * à partir du DB Product + variantes.
   */
  initialCartOverride?: CartSnapshot;
  /**
   * Phase 7E — locale active. Résout kicker/titre/sous-titre depuis
   * `marketing.kit.commander` (FR/AR/EN). Un override explicite via props
   * (`kicker`/`title`/`subtitle`) reste prioritaire.
   */
  locale?: Locale;
  /**
   * Upsell « 2e kit », recette (AR21) — valeur brute de `?upsell=` (clé de
   * bras, ou `off`), passée par la page qui lit ses `searchParams`. Ignorée
   * quand le service est coupé. Sans elle, une expérience servie est chargée
   * normalement ; seul le brouillon de recette (décision ML-1) en a besoin.
   */
  upsellQuery?: string | null;
  /**
   * Recette (revue I3) — valeur brute de `?k=` : jeton du lien de recette.
   * Sans lui, une clé de bras dans `?upsell=` ne force rien.
   */
  upsellToken?: string | null;
}

/** Seul emplacement de la version 1 (referentiel > emplacements). */
const UPSELL_PLACEMENT = 'step2_inline';

/**
 * Upsell « 2e kit » (UPS-047) — ce que la page sert au formulaire, ou `null`.
 * Ne lève jamais et ne retarde pas la page au-delà du délai de
 * `loadServedUpsell` : service coupé, rien à servir, base lente, module en
 * erreur → `null`, la page se rend comme aujourd'hui (R1). Le coupe-circuit
 * (`CHECKOUT_UPSELL`, puis `upsell_settings.enabled`) est lu là-bas, en
 * premier. Les prix viennent de l'offre en base, jamais d'ici.
 */
async function loadKitUpsell(cart: CartSnapshot, upsellQuery: string | null, upsellToken: string | null, locale: Locale): Promise<UpsellServed | null> {
  try {
    const { loadServedUpsell } = await import('@/lib/upsell/serve');
    return await loadServedUpsell(UPSELL_PLACEMENT, {
      forcedArmKey: upsellQuery,
      forcedArmToken: upsellToken,
      // CO-35 — langue de la page : le texte alternatif de l'image suit la langue servie.
      locale,
      cartItems: cart.items.map((item) => ({ sku: item.sku, quantity: item.quantity })),
      currency: cart.currency,
    });
  } catch (error) {
    try {
      const [{ logger }, { UPSELL_SERVE_LOG }] = await Promise.all([
        import('@/lib/logging/logger'),
        import('@/lib/upsell/contracts'),
      ]);
      logger.error(UPSELL_SERVE_LOG.failed, {
        placement: UPSELL_PLACEMENT,
        step: 'page',
        error: error instanceof Error ? error.message : String(error),
      });
    } catch {
      // Le journal lui-même est indisponible : la page se rend quand même.
    }
    return null;
  }
}

function buildCartSnapshotFromMock(): CartSnapshot {
  // Délégation au helper pur (testé exhaustivement dans
  // `cart-snapshot-builder.test.ts`). Le mock fallback agit comme une
  // "variant DB" synthétique pour réutiliser la même logique compareAt
  // que la branche DB → zéro divergence entre les deux chemins.
  return projectCartSnapshotFromVariant(
    {
      sku: FALLBACK_KIT_SKU,
      priceCents: mockKit.priceCents,
      promoPriceCents: mockKit.promoPriceCents ?? null,
      currency: mockKit.currency,
      variantId: FALLBACK_KIT_VARIANT_ID,
    },
    { productName: mockKit.name },
  );
}

export async function KitCommanderSectionBound({
  initialCartOverride,
  locale,
  upsellQuery,
  upsellToken,
  ...rest
}: KitCommanderSectionBoundProps) {
  const { kicker, title, subtitle, checkoutConfig: checkoutConfigOverride, ...restProps } = rest;
  // Kit CRO v2 §2 — réglage CMS `kit-checkout` (défilement / panneau / A/B),
  // résolu en parallèle des libellés. Tolérant (repli `scroll`).
  const [t, resolvedCheckoutConfig] = await Promise.all([
    getTranslations({
      locale: locale ?? DEFAULT_LOCALE,
      namespace: 'marketing.kit.commander',
    }),
    checkoutConfigOverride ? Promise.resolve(checkoutConfigOverride) : getKitCheckoutConfig(),
  ]);
  let initialCart: CartSnapshot;

  if (initialCartOverride) {
    initialCart = initialCartOverride;
  } else {
    const data = await getKitProductCached();
    const primary = data?.variants[0];
    if (!data || data.product.status !== 'published' || !primary) {
      initialCart = buildCartSnapshotFromMock();
    } else {
      // Délégation au helper pur — même contrat compareAt que le mock
      // fallback. Cf. `cart-snapshot-builder.test.ts` pour les 13 cas
      // testés (promo active, no-promo, EUR, multi-qty, etc.).
      // Prix = celui du hero (moteur de coupons, contexte de la requête), et
      // devis signé que la commande facturera tel quel : plus de 422 quand un
      // coupon automatique est actif (audit /kit du 10/11/2026).
      const display = await resolveKitDisplayPricing();
      const sameSku = display.product.primaryVariantSku === primary.sku;
      const cart = projectCartSnapshotFromVariant(
        {
          sku: primary.sku,
          priceCents: primary.priceCents,
          promoPriceCents: sameSku ? display.product.promoPriceCents : primary.promoPriceCents,
          currency: primary.currency,
          variantId: primary.id,
        },
        { productName: data.product.title || mockKit.name },
      );
      initialCart =
        sameSku && display.priceQuote
          ? {
              ...cart,
              items: cart.items.map((it) =>
                it.sku === primary.sku ? { ...it, priceQuote: display.priceQuote! } : it,
              ),
            }
          : cart;
    }
  }

  // Upsell « 2e kit » : lancé ici, attendu plus bas — il tourne pendant les
  // lectures qui suivent. `loadKitUpsell` ne rejette jamais.
  const upsellPromise = loadKitUpsell(initialCart, upsellQuery ?? null, upsellToken ?? null, locale ?? DEFAULT_LOCALE);

  // Le slug est utile au debug — on ne l'expose pas dans le client pour ne
  // pas grossir le payload, mais on garde la trace serveur via le tag de
  // cache `productTag(KIT_PRODUCT_SLUG)` (déjà géré par `getKitProductCached`).
  void KIT_PRODUCT_SLUG;

  // Résoud l'image PRIMARY du hero (Component-Media slot
  // `kit-hero-produit/primary`) pour la passer au wizard thumb. Garantit
  // que la vignette mobile et le récap panier affichent la MÊME photo
  // que le hero (cohérence visuelle top-to-bottom du tunnel). Si le slot
  // n'a pas de binding actif, on fallback sur l'image produit du mock.
  // `includeReviews=false, maxTotal=1` rend la requête bon marché
  // (pas de scan `product_review_photos`).
  const gallery = await getKitHeroGalleryImages({
    productId: 'kit-femiglow',
    includeReviews: false,
    maxTotal: 1,
    productFallback: mockKit.images[0]
      ? {
          src: mockKit.images[0].src,
          alt: mockKit.images[0].alt,
          width: mockKit.images[0].width,
          height: mockKit.images[0].height,
        }
      : undefined,
  });
  // Alt resilient : la galerie hero peut retourner alt="" (image marquée
  // décorative). Pour le thumb wizard, on a besoin d'un alt sémantique
  // (lecteur d'écran annonce le produit dans le tunnel commande).
  const primaryHeroImage = gallery[0]
    ? {
        src: gallery[0].src,
        alt:
          gallery[0].alt && gallery[0].alt.trim().length > 0
            ? gallery[0].alt
            : 'Pack FemiGlow',
      }
    : undefined;

  // Coupon d'accueil — même source que /kit (resolveCoupon), pour rappeler le
  // « geste d'accueil » dans le récap du wizard. On résout aussi la valeur du
  // crédit fidélité (template post_purchase actif) pour le clin d'œil forward.
  // Tolérant : erreur → inactif / 0.
  let welcomeActive = false;
  let postPurchaseCreditCents = 0;
  try {
    const { resolveCoupon } = await import('@/lib/coupons/engine');
    const coupon = await resolveCoupon({});
    welcomeActive = coupon?.type === 'welcome_auto';
    const { listCoupons } = await import('@/lib/db/queries/coupon-repo');
    const loyalty = (await listCoupons({ type: 'post_purchase', status: 'active' }))[0];
    postPurchaseCreditCents = loyalty?.valueAmount ?? 0;
  } catch {
    welcomeActive = false;
    postPurchaseCreditCents = 0;
  }

  const upsell = await upsellPromise;

  return (
    <KitCommanderSection
      initialCart={initialCart}
      // Upsell : `null` (service coupé, rien à servir, erreur) = formulaire d'aujourd'hui.
      upsell={upsell}
      welcomeCoupon={{ active: welcomeActive, postPurchaseCreditCents }}
      packImage={primaryHeroImage}
      kicker={kicker ?? t('kicker_default')}
      title={title ?? t('title_default')}
      subtitle={subtitle ?? t('subtitle_default')}
      // Phase 8 (7E-13) — langue d'affichage du wizard checkout (fr/ar/en).
      // La persistance reste fr|ar : `en` est ramené à `fr` côté serveur (CHA-232).
      wizardLanguage={locale}
      checkoutConfig={resolvedCheckoutConfig}
      sheetStrings={{
        title: t('sheet.title'),
        close: t('sheet.close'),
        placeholderTitle: t('sheet.placeholder_title'),
        placeholderBody: t('sheet.placeholder_body'),
        reopen: t('sheet.reopen'),
      }}
      {...restProps}
    />
  );
}
