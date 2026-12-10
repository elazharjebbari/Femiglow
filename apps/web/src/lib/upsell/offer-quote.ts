/**
 * Devis signé d'une ligne d'offre d'upsell (UPS-013, D04).
 *
 * Le serveur signe, au rendu de la page, les DEUX prix de la ligne d'offre
 * qu'il affiche (sans code promo et avec : AR28). À la commande, un devis
 * valide dit seulement : « cette offre a bien été proposée par le serveur il
 * y a moins de 6 heures ».
 *
 * Règle de fond (DP3) : le devis n'impose JAMAIS un prix. Avec ou sans devis,
 * le prix facturé est celui de l'offre active en base, pour le cas en cours.
 * Le devis sert à retrouver l'offre (`off`) quand l'affectation n'a pas pu
 * être écrite, et à journaliser qu'un prix a changé pendant la session
 * (`upsellQuoteMatchesOffer` faux → `checkout.order.upsell_quote_stale`).
 * Ce module n'expose donc aucune fonction qui rende un prix à facturer.
 *
 * Secret : `PRICE_QUOTE_SECRET` (32 caractères au moins), le même que le devis
 * du kit, avec une clé dérivée distincte : un devis du kit rejoué sur une
 * ligne d'upsell ne vérifie pas, et l'inverse non plus (cas P30). Sans secret :
 * aucun devis émis ni accepté, aucune exception (cas P16).
 *
 * Module serveur uniquement (secret). Modèle : `lib/checkout/price-quote.ts`.
 */
import { createHmac, timingSafeEqual } from 'node:crypto';

import { PRICE_QUOTE_TTL_MS } from '@/lib/checkout/price-quote';

import { upsellQuoteSchema, type UpsellOfferLine, type UpsellQuote } from './contracts';

/** Durée de validité : celle du devis du kit (6 h). */
export const UPSELL_QUOTE_TTL_MS = PRICE_QUOTE_TTL_MS;

const KEY_CONTEXT = 'femiglow:upsell-quote:v1';
const TOKEN_MAX_LENGTH = 1000;

/** Clé HMAC dérivée de `PRICE_QUOTE_SECRET`, ou `null` si le secret est absent ou trop court. */
function signingKey(): Buffer | null {
  const secret = process.env.PRICE_QUOTE_SECRET;
  if (!secret || secret.length < 32) return null;
  return createHmac('sha256', secret).update(KEY_CONTEXT).digest();
}

function b64url(buf: Buffer | string): string {
  return Buffer.from(buf).toString('base64url');
}

function mac(key: Buffer, payload: string): Buffer {
  return createHmac('sha256', key).update(payload).digest();
}

export type UpsellQuoteInput = Pick<UpsellQuote, 'off' | 'sku' | 'unit' | 'unitc' | 'qty' | 'cmp' | 'cur'>;

/**
 * Signe les deux prix d'une ligne d'offre. `null` sans secret, ou si l'entrée
 * n'a pas la forme d'un devis (prix ≤ 0, quantité < 1…) : la ligne part alors
 * sans `priceQuote`. Ne lève jamais.
 */
export function signUpsellQuote(input: UpsellQuoteInput, now: number = Date.now()): string | null {
  const key = signingKey();
  if (!key) return null;
  const parsed = upsellQuoteSchema.safeParse({
    v: 1,
    k: 'upsell',
    off: input.off,
    sku: input.sku,
    unit: input.unit,
    unitc: input.unitc,
    qty: input.qty,
    cmp: input.cmp,
    cur: input.cur,
    exp: now + UPSELL_QUOTE_TTL_MS,
  });
  if (!parsed.success) return null;
  const payload = b64url(JSON.stringify(parsed.data));
  const token = `${payload}.${b64url(mac(key, payload))}`;
  return token.length > TOKEN_MAX_LENGTH ? null : token;
}

/**
 * Vérifie un devis d'offre pour un SKU et une devise. `null` : pas de secret,
 * signature fausse, expiré, mal formé, autre article, autre devise, ou devis
 * d'une autre nature (celui du kit). Ne lève jamais.
 */
export function verifyUpsellQuote(
  token: string | null | undefined,
  expected: { sku: string; currency: string },
  now: number = Date.now(),
): UpsellQuote | null {
  if (typeof token !== 'string' || token === '' || token.length > TOKEN_MAX_LENGTH) return null;
  const key = signingKey();
  if (!key) return null;
  const dot = token.indexOf('.');
  if (dot <= 0 || dot !== token.lastIndexOf('.')) return null;
  const payload = token.slice(0, dot);
  const given = Buffer.from(token.slice(dot + 1), 'base64url');
  const good = mac(key, payload);
  if (given.length !== good.length || !timingSafeEqual(given, good)) return null;
  let raw: unknown;
  try {
    raw = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
  } catch {
    // Charge utile signée mais illisible : devis refusé, la commande recalcule depuis l'offre.
    return null;
  }
  const parsed = upsellQuoteSchema.safeParse(raw);
  if (!parsed.success) return null;
  const quote = parsed.data;
  if (quote.exp <= now || quote.sku !== expected.sku || quote.cur !== expected.currency) return null;
  return quote;
}

/**
 * Le devis dit-il encore les prix de l'offre en base ? Faux : devis écarté
 * (journal `checkout.order.upsell_quote_stale`), le prix de l'offre s'applique
 * quand même. Vrai ou faux, le prix facturé ne vient jamais du devis (DP3).
 */
export function upsellQuoteMatchesOffer(
  quote: UpsellQuote,
  offer: { offerId: string; line: Pick<UpsellOfferLine, 'sku' | 'quantity' | 'unitPriceCents' | 'unitPriceWithCodeCents'> },
): boolean {
  return (
    quote.off === offer.offerId &&
    quote.sku === offer.line.sku &&
    quote.qty === offer.line.quantity &&
    quote.unit === offer.line.unitPriceCents &&
    quote.unitc === (offer.line.unitPriceWithCodeCents ?? null)
  );
}
