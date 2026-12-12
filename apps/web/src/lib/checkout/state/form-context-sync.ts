/**
 * CHA-232 — Réconciliation du `formContext` props → store du wizard.
 *
 * La route (`/fr`, `/ar`, `/en`) est la SOURCE DE VÉRITÉ de la langue d'affichage.
 * Le `formContext` étant persisté (localStorage), un état d'une visite antérieure
 * pouvait masquer la langue de la route : c'est le bug où le wizard restait en
 * français sur `/ar`. Cette fonction décide si le store doit être réécrasé.
 *
 * Toute différence sur `formId`, `formMode`, `variantKey` OU `language` doit
 * déclencher la mise à jour — `language` inclus explicitement pour empêcher le
 * shadowing par un état persisté.
 *
 * Upsell « 2e kit » (UPS-027, docs/upsell-duo/07-prix-commande/compose-cart.md §5) :
 *  - `upsellArmId` (bras tiré par le serveur, témoin compris) est comparé lui
 *    aussi. Il ne part jamais dans le `formContext` envoyé au serveur ;
 *  - `shouldResetUpsellSelection` dit si la sélection persistée doit être effacée.
 */
import type { UpsellSelection } from '@/lib/upsell/contracts';

import type { WizardFormContext } from './wizard-store';

/**
 * Contexte comparé. `upsellArmId` est facultatif et déclaré ici tant que
 * `WizardFormContext` (wizard-store.ts) ne le porte pas : absent des deux
 * côtés, la comparaison est celle d'avant.
 */
type ComparedFormContext = WizardFormContext & { upsellArmId?: string };

export function shouldSyncFormContext(
  stored: ComparedFormContext | null,
  incoming: ComparedFormContext,
): boolean {
  if (!stored) return true;
  return (
    stored.formId !== incoming.formId ||
    stored.formMode !== incoming.formMode ||
    stored.variantKey !== incoming.variantKey ||
    stored.language !== incoming.language ||
    stored.step2Variant !== incoming.step2Variant ||
    Boolean(stored.step2Ack) !== Boolean(incoming.step2Ack) ||
    stored.upsellArmId !== incoming.upsellArmId
  );
}

/**
 * Vrai quand la sélection d'upsell persistée ne correspond plus à ce que la
 * page apporte : plus d'upsell (service coupé, cliente non éligible), ou une
 * autre expérience, un autre bras, une autre offre. Sans sélection : faux.
 * Même expérience, même bras, même offre : la coche d'une visite précédente
 * est gardée ; le prix, lui, vient toujours de l'offre du jour.
 */
export function shouldResetUpsellSelection(
  stored: UpsellSelection | null,
  incoming: { experimentId: string; armId: string; offerId: string | null } | null,
): boolean {
  if (!stored) return false;
  if (!incoming) return true;
  return (
    stored.experimentId !== incoming.experimentId ||
    stored.armId !== incoming.armId ||
    stored.offerId !== incoming.offerId
  );
}
