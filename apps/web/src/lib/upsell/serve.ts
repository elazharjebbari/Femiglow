/**
 * Ce que la page sert (UPS-031) — `loadServedUpsell(placement, contexte)` :
 * l'expérience servie sur l'emplacement, ses bras, les présentations publiées
 * et les offres publiques, chaque ligne d'offre avec son devis signé.
 *
 * Règles :
 *   - coupe-circuit d'abord (D16) : `CHECKOUT_UPSELL` puis
 *     `upsell_settings.enabled`. Coupé : `null`, sans aucune autre lecture ;
 *   - toute erreur, ou une base trop lente : `null` et un journal. La page se
 *     rend comme aujourd'hui (R1) ;
 *   - le prix vient toujours de l'offre en base ; rien d'autre que ce que
 *     `upsellServedSchema` (strict) décrit ne part vers le navigateur : ni
 *     poids, ni statut, ni secret ;
 *   - rupture connue (stock épuisé et `sell_when_out` faux, stock.md §4) : la
 *     présentation n'est pas servie, journal `upsell.hidden_stock` ;
 *   - recette (AR21, décision ML-1 de mise-en-ligne.md) : service en marche et
 *     aucune expérience servie, `?upsell=<clé de bras>` désigne un bras du
 *     brouillon le plus récent de l'emplacement. Sans le paramètre : `null`.
 *
 * Le bras d'une fiche n'est pas décidé ici : il est tiré par `assignment.ts`
 * à l'entrée de l'étape 2 (AR01).
 */
import { inArray } from 'drizzle-orm';

import { stockRepo } from '@/lib/checkout/repos/stock-repo';
import { media, mediaVariants } from '@/lib/db/schema';
import { logger } from '@/lib/logging/logger';

import { isUpsellEnvOn, UPSELL_FORCE_OFF_VALUE } from './config';
import {
  UPSELL_LOG,
  UPSELL_SERVE_LOG,
  upsellArmKeySchema,
  upsellEligibilitySchema,
  upsellOfferLinesSchema,
  upsellPresentationSchema,
  upsellServedSchema,
  type UpsellOfferLine,
  type UpsellOfferPublic,
  type UpsellPlacement,
  type UpsellPresentation,
  type UpsellServed,
} from './contracts';
import { upsellExperimentsRepo, type UpsellExperimentWithArms } from './db/repos/experiments';
import { upsellOffersRepo } from './db/repos/offers';
import { upsellPresentationsRepo } from './db/repos/presentations';
import { requireUpsellDb, upsellSettingsRepo } from './db/repos/settings';
import type { UpsellArmRow, UpsellOfferRow, UpsellPresentationRow } from './db/schema';
import { checkUpsellEligibility, type UpsellStockState } from './eligibility';
import { verifyUpsellForceToken } from './force-token';
import { signUpsellQuote } from './offer-quote';

/** Devise du tunnel : toutes les offres sont en dirhams (référentiel > prix). */
export const UPSELL_DEFAULT_CURRENCY = 'MAD';

/** Au-delà, la page n'attend plus : rien n'est servi. */
export const UPSELL_SERVE_TIMEOUT_MS = 1500;

export type UpsellServiceState = 'on' | 'env_off' | 'settings_off';

/**
 * Les deux interrupteurs, dans l'ordre (D16) : la variable d'abord, sans
 * requête ; la base ensuite. Une panne de la base remonte à l'appelant.
 */
export async function readUpsellServiceState(): Promise<UpsellServiceState> {
  if (!isUpsellEnvOn()) return 'env_off';
  return (await upsellSettingsRepo.isEnabled()) ? 'on' : 'settings_off';
}

/**
 * Valeur de `?upsell=` : `off`, une clé de bras, ou rien. Une valeur qui n'a
 * pas la forme d'une clé de bras est ignorée.
 */
export function readForcedArmKey(raw: unknown): { off: boolean; key: string | null } {
  if (typeof raw !== 'string') return { off: false, key: null };
  const value = raw.trim().toLowerCase();
  if (value === '') return { off: false, key: null };
  if (value === UPSELL_FORCE_OFF_VALUE) return { off: true, key: null };
  return { off: false, key: upsellArmKeySchema.safeParse(value).success ? value : null };
}

export interface ResolvedUpsellExperiment {
  found: UpsellExperimentWithArms;
  /** Vrai : brouillon de recette (ML-1), jamais servi sans `?upsell=<clé de bras>`. */
  draft: boolean;
}

/**
 * Le bras que force un lien de recette SIGNÉ (revue I3) : la clé désigne un
 * bras de l'expérience ET le jeton est le HMAC de cette clé dans cette
 * expérience. `?upsell=<clé>` sans jeton, ou avec un jeton faux : `null`, rien
 * n'est forcé.
 */
export function resolveSignedForcedArm(
  found: UpsellExperimentWithArms,
  forcedArmKey: string | null,
  forcedArmToken: string | null | undefined,
): UpsellArmRow | null {
  if (forcedArmKey === null) return null;
  const arm = found.arms.find((candidate) => candidate.key === forcedArmKey);
  if (!arm) return null;
  return verifyUpsellForceToken({ experimentId: found.experiment.id, armKey: arm.key }, forcedArmToken) ? arm : null;
}

/**
 * L'expérience de l'emplacement : celle qui est servie (AR05) ; à défaut, et
 * seulement avec un lien de recette signé (clé de bras + jeton, revue I3), le
 * brouillon le plus récent s'il porte ce bras (ML-1). Sans jeton valide, un
 * brouillon n'est jamais rendu.
 */
export async function resolveUpsellExperiment(
  placement: UpsellPlacement,
  forcedArmKey: string | null,
  forcedArmToken: string | null = null,
): Promise<ResolvedUpsellExperiment | null> {
  const served = await upsellExperimentsRepo.getServed(placement);
  if (served) return { found: served, draft: false };
  // Sans jeton, aucune lecture des brouillons : `?upsell=<clé>` seul ne coûte rien et ne montre rien.
  if (forcedArmKey === null || !forcedArmToken) return null;
  const [latestDraft] = await upsellExperimentsRepo.list({ status: 'draft', placement });
  if (!latestDraft) return null;
  const draft = await upsellExperimentsRepo.getById(latestDraft.id);
  if (!draft || !resolveSignedForcedArm(draft, forcedArmKey, forcedArmToken)) return null;
  return { found: draft, draft: true };
}

/** Ce qu'un bras montre : sa présentation et son offre, et si elles peuvent être servies. */
export interface UpsellArmMaterial {
  arm: UpsellArmRow;
  presentation: UpsellPresentationRow | null;
  offer: UpsellOfferRow | null;
  /** Lignes de l'offre, validées ; vide si l'offre est illisible. */
  lines: UpsellOfferLine[];
  /** Présentation publiée, offre active et lisible, bras non arrêté. Toujours faux pour le témoin. */
  servable: boolean;
}

/** Présentation et offre de chaque bras, lues en base (le témoin n'en a pas). */
export async function loadArmMaterials(arms: readonly UpsellArmRow[]): Promise<UpsellArmMaterial[]> {
  const presentations = new Map<string, UpsellPresentationRow | null>();
  const offers = new Map<string, UpsellOfferRow | null>();
  const materials: UpsellArmMaterial[] = [];
  for (const arm of arms) {
    let presentation: UpsellPresentationRow | null = null;
    let offer: UpsellOfferRow | null = null;
    if (arm.presentationId !== null) {
      if (!presentations.has(arm.presentationId)) {
        presentations.set(arm.presentationId, await upsellPresentationsRepo.getById(arm.presentationId));
      }
      presentation = presentations.get(arm.presentationId) ?? null;
    }
    if (presentation) {
      if (!offers.has(presentation.offerId)) offers.set(presentation.offerId, await upsellOffersRepo.getById(presentation.offerId));
      offer = offers.get(presentation.offerId) ?? null;
    }
    const parsedLines = offer ? upsellOfferLinesSchema.safeParse(offer.lines) : null;
    const lines = parsedLines?.success ? parsedLines.data : [];
    materials.push({
      arm,
      presentation,
      offer,
      lines,
      servable:
        !arm.isControl &&
        arm.status !== 'stopped' &&
        presentation?.status === 'published' &&
        offer?.status === 'active' &&
        lines.length > 0,
    });
  }
  return materials;
}

/** État du stock par SKU, avec la même lecture que l'indicateur de stock. SKU sans compteur : nul. */
export async function readUpsellStock(skus: readonly string[]): Promise<Record<string, UpsellStockState | null>> {
  const out: Record<string, UpsellStockState | null> = {};
  for (const sku of new Set(skus)) {
    const snapshot = await stockRepo.getBySku(sku);
    out[sku] = snapshot ? { available: snapshot.available, reserved: snapshot.reserved, sellWhenOut: snapshot.sellWhenOut } : null;
  }
  return out;
}

/** Offre telle que le navigateur la reçoit : prix de la base, devis signé par ligne. */
export function toPublicOffer(offer: UpsellOfferRow, lines: readonly UpsellOfferLine[], currency: string, nowMs: number): UpsellOfferPublic {
  const eligibility = upsellEligibilitySchema.safeParse(offer.eligibility ?? {});
  return {
    offerId: offer.id,
    key: offer.key,
    type: offer.type,
    crmLabel: offer.crmLabel,
    currency,
    maxPerOrder: offer.maxPerOrder,
    mainSkus: eligibility.success ? eligibility.data.mainSkus : [],
    lines: lines.map((line) => {
      const quote = signUpsellQuote(
        {
          off: offer.id,
          sku: line.sku,
          unit: line.unitPriceCents,
          unitc: line.unitPriceWithCodeCents,
          qty: line.quantity,
          cmp: line.compareAtSource === 'fixed' ? line.compareAtUnitPriceCents : null,
          cur: currency,
        },
        nowMs,
      );
      const { priceQuote: _stored, ...rest } = line;
      return quote === null ? rest : { ...rest, priceQuote: quote };
    }),
  };
}

export interface LoadServedUpsellContext {
  /** Horloge de la page (expiration des devis). Défaut : maintenant. */
  now?: Date;
  /** Valeur brute de `?upsell=` (clé de bras, ou `off`). Ignorée quand le service est coupé. Une clé de bras ne force rien sans `forcedArmToken` valide (revue I3). */
  forcedArmKey?: string | null;
  /** Valeur brute de `?k=` : jeton du lien de recette. */
  forcedArmToken?: string | null;
  /** Lignes principales du panier que la page sert, pour le contrôle de stock. Défaut : une unité du SKU de l'offre. */
  cartItems?: ReadonlyArray<{ sku: string; quantity: number }>;
  /** Devise du panier. Défaut : MAD. */
  currency?: string;
  /**
   * Langue de la page servie, pour le texte alternatif de l'image (CO-35).
   * Absente : le bloc `image_alt` français, puis l'arabe.
   */
  locale?: string | null;
}

export interface LoadServedUpsellOptions {
  /** Défaut : `UPSELL_SERVE_TIMEOUT_MS`. */
  timeoutMs?: number;
}

/**
 * Images de la médiathèque que la page peut servir : ni supprimées, ni en
 * cours de traitement, avec une adresse. Une image absente de la carte rendue
 * n'est pas servie (`media: null`). Lue aussi par la route `publish`, qui
 * refuse une `carte_photo` dont l'image ne serait pas servie (CO-35).
 */
export async function readUpsellMedia(ids: readonly string[]): Promise<Map<string, { src: string; alt: string }>> {
  const out = new Map<string, { src: string; alt: string }>();
  if (ids.length === 0) return out;
  const unique = [...new Set(ids)];
  const db = requireUpsellDb();
  const rows = await db
    .select({ id: media.id, src: media.originalUrl, alt: media.alt, status: media.status, deletedAt: media.deletedAt })
    .from(media)
    .where(inArray(media.id, unique));
  const usable = rows.filter((row) => row.deletedAt === null && row.status === 'ready');
  if (usable.length === 0) return out;
  // Les images de la médiathèque n'ont souvent pas d'adresse d'origine (`original_url` nul) :
  // seules leurs variantes optimisées sont servies. On prend la plus légère qui reste nette
  // pour la vignette de la carte (56 px affichés, ×3 pour les écrans denses).
  const variants = await db
    .select({ mediaId: mediaVariants.mediaId, url: mediaVariants.url, format: mediaVariants.format, width: mediaVariants.width })
    .from(mediaVariants)
    .where(inArray(mediaVariants.mediaId, usable.map((row) => row.id)));
  for (const row of usable) {
    const src = pickUpsellThumbnailUrl(variants.filter((v) => v.mediaId === row.id)) ?? (typeof row.src === 'string' && row.src !== '' ? row.src : null);
    if (src !== null) out.set(row.id, { src, alt: row.alt ?? '' });
  }
  return out;
}

/** Largeur minimale d'une variante pour la vignette (56 px × 3). */
export const UPSELL_THUMBNAIL_MIN_WIDTH = 168;
const THUMBNAIL_FORMATS: readonly string[] = ['webp', 'avif', 'jpeg', 'png'];

/**
 * Variante d'image pour la vignette de la carte : format d'image (webp d'abord), la plus petite
 * largeur qui atteint 168 px ; à défaut la plus large disponible. `null` sans variante d'image.
 */
export function pickUpsellThumbnailUrl(
  variants: ReadonlyArray<{ url: string; format: string; width: number | null }>,
): string | null {
  const images = variants.filter((v) => THUMBNAIL_FORMATS.includes(v.format) && v.url !== '');
  if (images.length === 0) return null;
  const rank = (format: string) => THUMBNAIL_FORMATS.indexOf(format);
  const sorted = [...images].sort((a, b) => rank(a.format) - rank(b.format));
  const bestFormat = sorted[0]!.format;
  const sameFormat = sorted.filter((v) => v.format === bestFormat);
  const wide = sameFormat
    .filter((v) => (v.width ?? 0) >= UPSELL_THUMBNAIL_MIN_WIDTH)
    .sort((a, b) => (a.width ?? 0) - (b.width ?? 0));
  if (wide.length > 0) return wide[0]!.url;
  return [...sameFormat].sort((a, b) => (b.width ?? 0) - (a.width ?? 0))[0]!.url;
}

/** Bloc `image_alt` d'une langue, s'il est utilisable tel quel : non vide, sans variable à remplacer. */
function imageAltBlock(content: unknown, locale: 'fr' | 'ar'): string | null {
  if (content === null || typeof content !== 'object') return null;
  const blocks = (content as Record<string, unknown>)[locale];
  if (blocks === null || typeof blocks !== 'object') return null;
  const raw = (blocks as Record<string, unknown>).image_alt;
  if (typeof raw !== 'string') return null;
  const text = raw.trim();
  // Le texte alternatif part tel quel dans la page : un bloc qui porte une variable n'est pas servi.
  return text === '' || text.includes('{{') ? null : text;
}

/**
 * Texte alternatif de l'image servie (décision CO-35) : le bloc `image_alt` de
 * la présentation l'emporte sur le texte de la médiathèque.
 *
 * Ordre : le bloc de la langue de la page (`en` vaut `fr`, CO-14), puis celui
 * de l'autre langue, puis la médiathèque. Sans langue connue : français, puis
 * arabe. Un bloc vide, ou qui porte une variable, ne compte pas.
 */
export function resolveUpsellImageAlt(content: unknown, libraryAlt: string, locale?: string | null): string {
  const order: ReadonlyArray<'fr' | 'ar'> = locale === 'ar' ? ['ar', 'fr'] : ['fr', 'ar'];
  for (const candidate of order) {
    const block = imageAltBlock(content, candidate);
    if (block !== null) return block;
  }
  return libraryAlt;
}

async function load(placement: UpsellPlacement, context: LoadServedUpsellContext): Promise<UpsellServed | null> {
  if ((await readUpsellServiceState()) !== 'on') return null;

  const forced = readForcedArmKey(context.forcedArmKey);
  if (forced.off) return null;

  const forcedToken = typeof context.forcedArmToken === 'string' && context.forcedArmToken.trim() !== '' ? context.forcedArmToken.trim() : null;
  const resolved = await resolveUpsellExperiment(placement, forced.key, forcedToken);
  if (!resolved) return null;
  const { experiment, arms } = resolved.found;
  // Une clé qui ne désigne aucun bras de l'expérience, ou sans jeton valide, n'est pas une recette (revue I3).
  const forcedArm = resolveSignedForcedArm(resolved.found, forced.key, forcedToken);

  const materials = await loadArmMaterials(arms);
  const currency = context.currency ?? UPSELL_DEFAULT_CURRENCY;
  const nowMs = (context.now ?? new Date()).getTime();

  // Rupture connue : l'offre n'est pas servie (stock.md §4).
  const offerRows = new Map<string, { offer: UpsellOfferRow; lines: UpsellOfferLine[] }>();
  for (const material of materials) {
    if (material.servable && material.offer) offerRows.set(material.offer.id, { offer: material.offer, lines: material.lines });
  }
  const stock = await readUpsellStock([...offerRows.values()].flatMap(({ lines }) => lines.map((line) => line.sku)));
  const hiddenByStock = new Set<string>();
  for (const { offer, lines } of offerRows.values()) {
    const cartItems =
      context.cartItems ?? lines.map((line) => ({ sku: line.sku, quantity: offer.type === 'extra_unit' ? 1 : 0 }));
    // Seul le stock est jugé ici : langue, appareil, code et ville le sont à l'affectation et à l'affichage.
    const verdict = checkUpsellEligibility(
      { type: offer.type, lines, eligibility: {} },
      { locale: 'fr', device: null, promoCodeApplied: false, cartItems, stock },
    );
    if (!verdict.eligible && verdict.reason === 'stock') {
      hiddenByStock.add(offer.id);
      logger.info(UPSELL_LOG.hiddenStock, { experimentId: experiment.id, offerId: offer.id, placement });
    }
  }

  const mediaIds = materials.flatMap((m) => (m.servable && m.presentation?.mediaId ? [m.presentation.mediaId] : []));
  const mediaById = await readUpsellMedia(mediaIds);

  const presentations = new Map<string, UpsellPresentation>();
  const offers = new Map<string, UpsellOfferPublic>();
  for (const material of materials) {
    const { arm, presentation, offer } = material;
    if (arm.isControl || !presentation || presentations.has(presentation.id)) continue;
    if (!material.servable || !offer) {
      logger.info(UPSELL_SERVE_LOG.presentationSkipped, {
        experimentId: experiment.id,
        armId: arm.id,
        presentationId: presentation.id,
        reason: arm.status === 'stopped' ? 'arm_stopped' : presentation.status !== 'published' ? 'not_published' : 'offer_unavailable',
      });
      continue;
    }
    if (hiddenByStock.has(offer.id)) continue;
    const library = presentation.mediaId ? (mediaById.get(presentation.mediaId) ?? null) : null;
    const parsed = upsellPresentationSchema.safeParse({
      presentationId: presentation.id,
      offerId: offer.id,
      template: presentation.template,
      placement: presentation.placement,
      content: presentation.content,
      style: presentation.style,
      // CO-35 : le bloc `image_alt` de la présentation l'emporte sur le texte de la médiathèque.
      media: library ? { src: library.src, alt: resolveUpsellImageAlt(presentation.content, library.alt, context.locale) } : null,
    });
    if (!parsed.success) {
      logger.warn(UPSELL_SERVE_LOG.presentationSkipped, {
        experimentId: experiment.id,
        armId: arm.id,
        presentationId: presentation.id,
        reason: 'invalid_shape',
      });
      continue;
    }
    presentations.set(presentation.id, parsed.data);
    if (!offers.has(offer.id)) offers.set(offer.id, toPublicOffer(offer, material.lines, currency, nowMs));
  }

  // Recette sur un brouillon : le bras demandé doit pouvoir être montré (ML-1).
  if (resolved.draft && forcedArm && !forcedArm.isControl && !(forcedArm.presentationId && presentations.has(forcedArm.presentationId))) {
    return null;
  }
  // Plus rien à montrer : le formulaire d'aujourd'hui.
  if (presentations.size === 0) return null;

  const served = upsellServedSchema.safeParse({
    experimentId: experiment.id,
    experimentKey: experiment.key,
    placement,
    forcedArmKey: forcedArm ? forcedArm.key : null,
    // Le jeton vérifié repart avec la page : le formulaire le renvoie au tirage, qui le revérifie.
    ...(forcedArm && forcedToken ? { forcedArmToken: forcedToken } : {}),
    arms: arms.map((arm) => ({
      armId: arm.id,
      key: arm.key,
      isControl: arm.isControl,
      presentationId: arm.presentationId !== null && presentations.has(arm.presentationId) ? arm.presentationId : null,
    })),
    presentations: [...presentations.values()],
    offers: [...offers.values()],
  });
  if (!served.success) {
    logger.error(UPSELL_SERVE_LOG.failed, { placement, experimentId: experiment.id, step: 'shape', issues: served.error.issues.length });
    return null;
  }
  return served.data;
}

/**
 * Ce que la page passe au formulaire, ou `null` (coupé, rien à servir, erreur,
 * base trop lente). Ne lève jamais.
 */
export async function loadServedUpsell(
  placement: UpsellPlacement,
  context: LoadServedUpsellContext = {},
  options: LoadServedUpsellOptions = {},
): Promise<UpsellServed | null> {
  const timeoutMs = options.timeoutMs ?? UPSELL_SERVE_TIMEOUT_MS;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const timedOut = Symbol('timeout');
    const work = load(placement, context);
    // Si le délai gagne, la lecture en cours ne doit pas devenir un rejet non attrapé.
    work.catch(() => undefined);
    const result = await Promise.race([
      work,
      new Promise<typeof timedOut>((resolve) => {
        timer = setTimeout(() => resolve(timedOut), timeoutMs);
      }),
    ]);
    if (result === timedOut) {
      logger.warn(UPSELL_SERVE_LOG.failed, { placement, step: 'timeout', timeout_ms: timeoutMs });
      return null;
    }
    return result;
  } catch (error) {
    logger.error(UPSELL_SERVE_LOG.failed, { placement, step: 'load', error: error instanceof Error ? error.message : String(error) });
    return null;
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}
