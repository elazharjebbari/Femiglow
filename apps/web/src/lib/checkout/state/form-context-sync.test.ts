import { describe, expect, it } from 'vitest';

import type { UpsellSelection } from '@/lib/upsell/contracts';

import { shouldResetUpsellSelection, shouldSyncFormContext } from './form-context-sync';
import type { WizardFormContext } from './wizard-store';

const base: WizardFormContext = {
  formId: 'wizard_kit',
  formMode: 'wizard_embed',
  variantKey: 'A',
  source: 'wizard_kit',
  language: 'fr',
};

describe('shouldSyncFormContext', () => {
  it('synchronise quand le store est vide', () => {
    expect(shouldSyncFormContext(null, base)).toBe(true);
  });

  it('ne resynchronise pas un contexte identique', () => {
    expect(shouldSyncFormContext({ ...base }, { ...base })).toBe(false);
  });

  it('REGRESSION — un store persisté en fr est écrasé quand la route est ar', () => {
    const storedFr: WizardFormContext = { ...base, language: 'fr' };
    const incomingAr: WizardFormContext = { ...base, language: 'ar' };
    expect(shouldSyncFormContext(storedFr, incomingAr)).toBe(true);
  });

  it('détecte un changement de langue seul (fr → en)', () => {
    expect(
      shouldSyncFormContext({ ...base, language: 'fr' }, { ...base, language: 'en' }),
    ).toBe(true);
  });

  it('détecte un changement de formId / formMode / variantKey', () => {
    expect(shouldSyncFormContext(base, { ...base, formId: 'wizard_commander' })).toBe(
      true,
    );
    expect(shouldSyncFormContext(base, { ...base, formMode: 'wizard_cart' })).toBe(
      true,
    );
    expect(shouldSyncFormContext(base, { ...base, variantKey: 'B' })).toBe(true);
  });
});

describe('shouldSyncFormContext — bras de l\'upsell', () => {
  const BRAS_A = 'uar_brasa000000000000001';
  const BRAS_B = 'uar_brasb000000000000001';

  it('sans bras des deux côtés : rien ne change pour les appelants actuels', () => {
    expect(shouldSyncFormContext({ ...base }, { ...base })).toBe(false);
    expect(shouldSyncFormContext({ ...base, upsellArmId: undefined }, { ...base })).toBe(false);
  });

  it('même bras : pas de resynchronisation', () => {
    expect(
      shouldSyncFormContext({ ...base, upsellArmId: BRAS_A }, { ...base, upsellArmId: BRAS_A }),
    ).toBe(false);
  });

  it('bras apparu, disparu ou changé : resynchronise', () => {
    expect(shouldSyncFormContext({ ...base }, { ...base, upsellArmId: BRAS_A })).toBe(true);
    expect(shouldSyncFormContext({ ...base, upsellArmId: BRAS_A }, { ...base })).toBe(true);
    expect(
      shouldSyncFormContext({ ...base, upsellArmId: BRAS_A }, { ...base, upsellArmId: BRAS_B }),
    ).toBe(true);
  });
});

describe('shouldResetUpsellSelection', () => {
  const stored: UpsellSelection = {
    experimentId: 'uex_exp00000000000000001',
    armId: 'uar_brasa000000000000001',
    offerId: 'uof_offre000000000000001',
    presentationId: 'upr_pres0000000000000001',
    exposed: true,
    selected: true,
    promoCodeApplied: false,
  };
  const same = {
    experimentId: stored.experimentId,
    armId: stored.armId,
    offerId: stored.offerId,
  };

  it('aucune sélection persistée : faux, quoi que la page apporte', () => {
    expect(shouldResetUpsellSelection(null, null)).toBe(false);
    expect(shouldResetUpsellSelection(null, same)).toBe(false);
  });

  it('la page n\'apporte plus d\'upsell : la sélection est effacée', () => {
    expect(shouldResetUpsellSelection(stored, null)).toBe(true);
  });

  it.each([
    ['une autre expérience', { ...same, experimentId: 'uex_exp00000000000000002' }],
    ['un autre bras', { ...same, armId: 'uar_brasb000000000000001' }],
    ['une autre offre', { ...same, offerId: 'uof_offre000000000000002' }],
    ['un bras sans offre (témoin)', { ...same, offerId: null }],
  ])('%s : la sélection est effacée', (_cas, incoming) => {
    expect(shouldResetUpsellSelection(stored, incoming)).toBe(true);
  });

  it('même expérience, même bras, même offre : la coche est gardée', () => {
    expect(shouldResetUpsellSelection(stored, same)).toBe(false);
    // Ni la présentation, ni l'exposition, ni la coche, ni le code n'entrent dans la décision.
    expect(
      shouldResetUpsellSelection(
        { ...stored, presentationId: 'upr_pres0000000000000002', selected: false, promoCodeApplied: true },
        same,
      ),
    ).toBe(false);
  });

  it('ne modifie pas ses entrées', () => {
    const frozen = Object.freeze({ ...stored });
    expect(() => shouldResetUpsellSelection(frozen, Object.freeze({ ...same }))).not.toThrow();
  });
});
