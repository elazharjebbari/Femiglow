/**
 * Jeton du lien de recette de l'upsell (revue indépendante, constat I3 ; AR21).
 *
 * `?upsell=<clé de bras>` seul ne force plus rien. Le forçage d'un bras exige
 * un lien de recette `?upsell=<clé de bras>&k=<jeton>`, où le jeton est un
 * HMAC-SHA256 de la clé de bras, dans son expérience, par un secret du serveur.
 * Le lien est donné par l'atelier (détail d'une expérience, droit `write`). Il
 * est vérifié deux fois, en temps constant : au rendu de la page (`serve.ts`)
 * et au tirage (`PATCH …/upsell`, `assignment.ts`).
 *
 * Le jeton lie la clé de bras À SON EXPÉRIENCE : le lien de recette d'un bras
 * « a » ne force pas le bras « a » de l'expérience suivante.
 *
 * Secret : `PRICE_QUOTE_SECRET` (32 caractères au moins), le même que le devis
 * du kit et le devis d'offre, avec une clé dérivée distincte : un devis ne
 * peut pas servir de jeton, ni l'inverse. Sans secret : aucun jeton émis ni
 * accepté — pas de forçage, aucune exception.
 *
 * Module serveur uniquement (secret). Modèle : `offer-quote.ts`.
 */
import { createHmac, timingSafeEqual } from 'node:crypto';

const KEY_CONTEXT = 'femiglow:upsell-force:v1';

/** Paramètre d'URL du jeton, à côté de `?upsell=<clé de bras>`. */
export const UPSELL_FORCE_TOKEN_QUERY_PARAM = 'k';
/** Un jeton est un HMAC-SHA256 en base64url : 43 caractères. Tout ce qui dépasse est refusé sans calcul. */
export const UPSELL_FORCE_TOKEN_MAX_LENGTH = 64;

export interface UpsellForceScope {
  experimentId: string;
  armKey: string;
}

/** Clé HMAC dérivée de `PRICE_QUOTE_SECRET`, ou `null` si le secret est absent ou trop court. */
function signingKey(): Buffer | null {
  const secret = process.env.PRICE_QUOTE_SECRET;
  if (!secret || secret.length < 32) return null;
  return createHmac('sha256', secret).update(KEY_CONTEXT).digest();
}

function mac(key: Buffer, scope: UpsellForceScope): Buffer {
  // Longueurs préfixées : aucun couple (expérience, clé) ne peut en imiter un autre.
  const message = `${scope.experimentId.length}:${scope.experimentId}|${scope.armKey.length}:${scope.armKey}`;
  return createHmac('sha256', key).update(message).digest();
}

/** Jeton du lien de recette d'un bras. `null` sans secret, ou si l'entrée est vide. Ne lève jamais. */
export function signUpsellForceToken(scope: UpsellForceScope): string | null {
  if (!scope.experimentId || !scope.armKey) return null;
  const key = signingKey();
  if (!key) return null;
  return mac(key, scope).toString('base64url');
}

/**
 * Le jeton est-il celui de ce bras, dans cette expérience ? Comparaison en
 * temps constant. Faux : pas de secret, jeton absent, mal formé, d'un autre
 * bras ou d'une autre expérience. Ne lève jamais.
 */
export function verifyUpsellForceToken(scope: UpsellForceScope, token: unknown): boolean {
  if (typeof token !== 'string' || token === '' || token.length > UPSELL_FORCE_TOKEN_MAX_LENGTH) return false;
  if (!scope.experimentId || !scope.armKey) return false;
  const key = signingKey();
  if (!key) return false;
  const good = mac(key, scope);
  const given = Buffer.from(token, 'base64url');
  return given.length === good.length && timingSafeEqual(given, good);
}

/** Paramètres d'URL du lien de recette (`upsell=<clé>&k=<jeton>`), ou `null` sans secret. */
export function upsellRecipeQuery(scope: UpsellForceScope): string | null {
  const token = signUpsellForceToken(scope);
  if (!token) return null;
  return new URLSearchParams({ upsell: scope.armKey, [UPSELL_FORCE_TOKEN_QUERY_PARAM]: token }).toString();
}
