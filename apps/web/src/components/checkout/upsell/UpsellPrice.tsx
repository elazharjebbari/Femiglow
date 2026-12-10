/**
 * UpsellPrice — un montant de la carte d'upsell « 2e kit » (UPS-024).
 * docs/upsell-duo/04-experience-cliente/composants.md §4.
 *
 * Seul formateur de prix de la carte : aucun gabarit ne formate un montant.
 *  - Centimes entiers en entrée. Jamais d'arrondi : un montant rond s'écrit
 *    sans décimales (« 59 »), un autre avec ses deux décimales (« 64,50 »).
 *    Un montant qui n'est pas un nombre entier de centimes n'est pas affiché.
 *  - La devise n'est jamais écrite ici : c'est le libellé du formulaire
 *    (« MAD », « درهم »), reçu dans `format` (AR12, AR29).
 *  - `<bdi dir="ltr">` autour du signe, du nombre et de la devise : en arabe,
 *    « +59 درهم » ne se retourne pas. Chiffres latins dans toutes les langues.
 *
 * Composant de rendu pur : ni store, ni traduction, ni réseau, ni mesure.
 * Il porte la feuille de style de la carte, pour que tout gabarit rendu
 * (formulaire ou aperçu de l'admin) l'ait avec lui.
 */
import './upsell.css';

/** Langues d'affichage du formulaire. */
export type UpsellPriceLanguage = 'fr' | 'ar' | 'en';

/** Ce que le formulaire fournit pour écrire un montant. */
export interface UpsellPriceFormat {
  /** Libellé de devise du formulaire, tel qu'il est affiché ailleurs dans l'étape. */
  currency: string;
  /** Langue d'affichage : virgule décimale en français et en arabe, point en anglais. */
  language: UpsellPriceLanguage;
}

export interface UpsellPriceProps {
  /** Montant en centimes entiers. */
  cents: number;
  format: UpsellPriceFormat;
  /** « + » devant le nombre, dans le même `<bdi>` : il reste devant en arabe. */
  sign?: '+' | null;
  /** Prix de référence : rendu dans `<s>`, avec `srPrefix` pour le lecteur d'écran. */
  struck?: boolean;
  /** Mots du bloc `prix_reference` sans le montant (« au lieu de »), lus et non affichés. */
  srPrefix?: string;
  /** Taille : prix de l'offre, prix de référence, ou celle du texte qui l'entoure. */
  size?: 'offer' | 'reference' | 'inline';
}

const CENTS_PER_UNIT = 100;

/**
 * Nombre affiché pour un montant en centimes, sans devise. `null` quand le
 * montant ne peut pas être écrit exactement (pas un entier, négatif, infini) :
 * on n'arrondit jamais un prix.
 */
export function formatUpsellAmount(cents: number, language: UpsellPriceLanguage): string | null {
  if (!Number.isSafeInteger(cents) || cents < 0) return null;
  const remainder = cents % CENTS_PER_UNIT;
  const units = (cents - remainder) / CENTS_PER_UNIT;
  if (remainder === 0) return String(units);
  const separator = language === 'en' ? '.' : ',';
  return `${units}${separator}${String(remainder).padStart(2, '0')}`;
}

export function UpsellPrice({
  cents,
  format,
  sign = null,
  struck = false,
  srPrefix,
  size = 'inline',
}: UpsellPriceProps) {
  const amount = formatUpsellAmount(cents, format.language);
  if (amount === null) return null;

  const body = (
    <bdi dir="ltr" className="upsell-amount" data-size={size}>
      {sign}
      {amount}
      {format.currency ? (
        <>
          {' '}
          <span className="upsell-currency">{format.currency}</span>
        </>
      ) : null}
    </bdi>
  );

  if (!struck) return body;

  const prefix = srPrefix?.trim();
  return (
    <s className="upsell-ref">
      {prefix ? <span className="sr-only">{prefix} </span> : null}
      {body}
    </s>
  );
}
