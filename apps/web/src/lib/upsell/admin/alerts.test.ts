// @vitest-environment node
/**
 * Alertes de l'atelier (UPS-035) — pour chaque code, une situation qui l'ouvre
 * et une qui ne l'ouvre pas. États fabriqués, horloge passée en argument.
 */
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import {
  computeUpsellAlerts,
  countUpsellAlerts,
  type UpsellAlertArm,
  type UpsellAlertExperiment,
  type UpsellAlertLogLine,
  type UpsellAlertOffer,
  type UpsellAlertPresentation,
  type UpsellAlertsState,
} from './alerts';

const EXPERIMENT = 'uex_duolancement00000001';
const CONTROL = 'uar_temoin00000000000001';
const ARM_A = 'uar_brasa000000000000001';
const ARM_B = 'uar_brasb000000000000001';
/** Lundi 28/12/2026, 13 h au Maroc. */
const NOW = new Date('2026-12-28T12:00:00.000Z');
const DAY = 86_400_000;
const HOUR = 3_600_000;
const ago = (ms: number) => new Date(NOW.getTime() - ms);

const arm = (armId: string, key: string, overrides: Partial<UpsellAlertArm> = {}): UpsellAlertArm => ({
  armId,
  key,
  isControl: armId === CONTROL,
  status: 'active',
  weightBp: 3333,
  n: 450,
  orders: 250,
  ...overrides,
});

const experiment = (overrides: Partial<UpsellAlertExperiment> = {}): UpsellAlertExperiment => ({
  id: EXPERIMENT,
  name: 'Premier test duo',
  status: 'running',
  autoSwitch: false,
  minDays: 7,
  minPerArm: 400,
  startedAt: ago(10 * DAY),
  winnerArmId: null,
  arms: [arm(CONTROL, 'temoin'), arm(ARM_A, 'a'), arm(ARM_B, 'b')],
  log: [],
  ...overrides,
});

const line = (kind: string, detail: Record<string, unknown>, at: Date, actor = 'system:tick'): UpsellAlertLogLine => ({ kind, detail, at, actor });

const run = (state: Partial<UpsellAlertsState>, now: Date = NOW) => computeUpsellAlerts({ experiments: [], ...state }, now);
const codes = (state: Partial<UpsellAlertsState>, now: Date = NOW) => run(state, now).map((item) => item.code);

/** Expérience basculée sur le bras A, encore servie. */
const switched = (winnerAt: Date, extraLog: UpsellAlertLogLine[] = [], actor = 'system:tick') =>
  experiment({
    status: 'completed',
    winnerArmId: ARM_A,
    arms: [arm(CONTROL, 'temoin', { weightBp: 1000 }), arm(ARM_A, 'a', { status: 'winner', weightBp: 9000 }), arm(ARM_B, 'b', { status: 'stopped', weightBp: 0 })],
    log: [line('winner', { arm: ARM_A, arm_key: 'a', criterion: 'prob_best', prob_best: { temoin: 0.01, a: 0.96, b: 0.03 } }, winnerAt, actor), ...extraLog],
  });

describe('computeUpsellAlerts — pure', () => {
  it('aucune alerte sur une expérience saine ; entrée et sortie indépendantes de l\'horloge du système', () => {
    const state = { experiments: [experiment()] };
    expect(run(state)).toEqual([]);
    expect(run(state)).toEqual(run(state));
  });

  it('le fichier ne lit ni la base, ni l\'horloge, ni le hasard', () => {
    const source = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), 'alerts.ts'), 'utf8');
    expect(source).not.toMatch(/Date\.now|new Date\(\)|Math\.random|@\/lib\/db|db\/repos|logger/u);
  });

  it('ne modifie pas son entrée et ne lève pas sur un objet illisible', () => {
    const frozen = Object.freeze(experiment({ log: Object.freeze([line('pause_arm', { arm: ARM_B }, ago(HOUR))]) as UpsellAlertLogLine[] }));
    expect(() => run({ experiments: [frozen] })).not.toThrow();
    const broken = { ...experiment(), log: null } as unknown as UpsellAlertExperiment;
    expect(run({ experiments: [broken, experiment({ id: 'uex_autre000000000000001' })] })).toEqual([]);
  });
});

describe('A-UPS-01 — bras mis en pause par le garde-fou', () => {
  const paused = (log: UpsellAlertLogLine[], status: UpsellAlertArm['status'] = 'paused') =>
    experiment({ arms: [arm(CONTROL, 'temoin', { orders: 300 }), arm(ARM_A, 'a'), arm(ARM_B, 'b', { status, weightBp: 0, n: 430, orders: 158 })], log });

  it('ouverte : ligne pause_arm du système, bras toujours en pause', () => {
    const [found] = run({ experiments: [paused([line('pause_arm', { arms: [{ arm: ARM_B }], arm: ARM_B, threshold: 0.975 }, ago(3 * HOUR))])] });
    expect(found).toMatchObject({ code: 'A-UPS-01', severity: 'notice', send: true, experimentId: EXPERIMENT, armId: ARM_B });
    expect(found?.values).toMatchObject({ arm: 'b', n: 430, threshold: 0.975 });
    expect(found?.values.orderRate).toBeCloseTo(158 / 430, 6);
    expect(found?.at?.toISOString()).toBe(ago(3 * HOUR).toISOString());
  });

  it('fermée : « Vu », reprise du bras, ou pause faite à la main', () => {
    const pauseLine = line('pause_arm', { arm: ARM_B }, ago(3 * HOUR));
    expect(codes({ experiments: [paused([pauseLine, line('manual', { type: 'ack', code: 'A-UPS-01', arm: ARM_B }, ago(HOUR), 'adm_1')])] })).toEqual([]);
    expect(codes({ experiments: [paused([pauseLine], 'active')] })).toEqual([]);
    expect(codes({ experiments: [paused([line('pause_arm', { arm: ARM_B }, ago(3 * HOUR), 'adm_1')])] })).toEqual([]);
    // Un « Vu » antérieur à la pause ne la ferme pas.
    expect(codes({ experiments: [paused([pauseLine, line('manual', { type: 'ack', code: 'A-UPS-01', arm: ARM_B }, ago(5 * HOUR), 'adm_1')])] })).toEqual(['A-UPS-01']);
  });
});

describe('A-UPS-01b — garde-fou à surveiller', () => {
  const warned = (at: Date, overrides: Partial<UpsellAlertExperiment> = {}) =>
    experiment({ log: [line('alert', { code: 'guardrail_warning', arm: ARM_B, value: 0.93, day: '2026-12-28' }, at)], ...overrides });

  it('ouverte : alerte du jour, bras en service ; pas d\'envoi', () => {
    const [found] = run({ experiments: [warned(ago(2 * HOUR))] });
    expect(found).toMatchObject({ code: 'A-UPS-01b', severity: 'notice', send: false, armId: ARM_B });
    expect(found?.values).toMatchObject({ probability: 0.93, minPerArm: 400 });
  });

  it('fermée : alerte ancienne, probabilité repassée sous 90 %, bras mis en pause, alerte d\'ensemble sans bras', () => {
    expect(codes({ experiments: [warned(ago(2 * DAY))] })).toEqual([]);
    expect(codes({ experiments: [warned(ago(2 * HOUR), { diagnostics: { blockers: [], leaderArmId: null, orderRateDropProb: { [ARM_B]: 0.7 } } })] })).toEqual([]);
    expect(codes({ experiments: [warned(ago(2 * HOUR), { diagnostics: { blockers: ['certainty'], leaderArmId: null, orderRateDropProb: { [ARM_B]: 0.95 } } })] })).toEqual([
      'A-UPS-01b',
    ]);
    expect(
      codes({ experiments: [warned(ago(2 * HOUR), { arms: [arm(CONTROL, 'temoin'), arm(ARM_A, 'a'), arm(ARM_B, 'b', { status: 'paused', weightBp: 0 })] })] }),
    ).toEqual([]);
    expect(codes({ experiments: [experiment({ log: [line('alert', { code: 'guardrail_warning', arm: null, value: 0.98 }, ago(HOUR))] })] })).toEqual([]);
  });
});

describe('A-UPS-02 — gagnant déclaré automatiquement', () => {
  it('ouverte : ligne winner du système', () => {
    const [found] = run({ experiments: [switched(ago(2 * HOUR))] });
    expect(found).toMatchObject({ code: 'A-UPS-02', severity: 'notice', send: true, armId: ARM_A });
    expect(found?.values).toMatchObject({ arm: 'a', criterion: 'prob_best', probBest: 0.96, weightBp: 9000, controlWeightBp: 1000 });
  });

  it('fermée : « Vu », gagnant déclaré à la main, bascule annulée', () => {
    expect(codes({ experiments: [switched(ago(2 * HOUR), [line('manual', { type: 'ack', code: 'A-UPS-02' }, ago(HOUR), 'adm_1')])] })).toEqual([]);
    expect(codes({ experiments: [switched(ago(2 * HOUR), [], 'adm_1')] })).toEqual([]);
    const rolledBack = experiment({ log: [line('rollback', {}, ago(HOUR), 'adm_1'), line('winner', { arm: ARM_A }, ago(2 * HOUR))] });
    expect(codes({ experiments: [rolledBack] })).toEqual([]);
  });
});

describe('A-UPS-03 — conditions remplies, bascule automatique désactivée (BO-09)', () => {
  const withBlockers = (blockers: string[], overrides: Partial<UpsellAlertExperiment> = {}) =>
    experiment({ diagnostics: { blockers, leaderArmId: ARM_A, probBest: { [ARM_A]: 0.97 } }, ...overrides });

  it('ouverte : le seul blocage est la bascule automatique désactivée', () => {
    const [found] = run({ experiments: [withBlockers(['auto_switch_off'])] });
    expect(found).toMatchObject({ code: 'A-UPS-03', severity: 'notice', send: false, armId: ARM_A });
    expect(found?.values).toMatchObject({ arm: 'a', probBest: 0.97 });
  });

  it('aucun « gagnant » avant les seuils : durée, effectif, certitude, garde-fou, répartition, ou pas de diagnostics', () => {
    for (const blocker of ['min_days', `min_per_arm:${ARM_A}`, 'certainty', `guardrail:${ARM_A}`, 'cooldown']) {
      expect(codes({ experiments: [withBlockers([blocker, 'auto_switch_off'])] })).not.toContain('A-UPS-03');
    }
    expect(codes({ experiments: [experiment()] })).toEqual([]);
    // Un bras nettement en tête mais trop tôt : rien, même avec 99 % de probabilité.
    const early = experiment({
      startedAt: ago(2 * DAY),
      arms: [arm(CONTROL, 'temoin', { n: 80, orders: 30 }), arm(ARM_A, 'a', { n: 80, orders: 70 })],
      diagnostics: { blockers: ['min_days', `min_per_arm:${CONTROL}`, `min_per_arm:${ARM_A}`, 'auto_switch_off'], leaderArmId: ARM_A, probBest: { [ARM_A]: 0.99 } },
    });
    expect(codes({ experiments: [early] })).toEqual([]);
    // Bascule automatique active : c'est la tâche qui bascule, pas une alerte.
    expect(codes({ experiments: [withBlockers([], { autoSwitch: true })] })).toEqual([]);
  });
});

describe('A-UPS-04 — expérience en cours sans trafic', () => {
  const quiet = (lastAssignedAt: Date | null, step2LeadsLast2h: number) => experiment({ traffic: { lastAssignedAt, step2LeadsLast2h } });

  it('ouverte : aucune fiche depuis 2 h en journée, alors que l\'étape 2 en reçoit ; la cause connue est rendue', () => {
    const [found] = run({ service: 'settings_off', experiments: [quiet(ago(3 * HOUR), 34)] });
    expect(found).toMatchObject({ code: 'A-UPS-04', severity: 'action', send: true });
    expect(found?.values).toMatchObject({ step2Leads: 34, cause: 'settings_off' });
    expect(run({ service: 'on', experiments: [quiet(null, 5)] })[0]?.values.cause).toBeNull();
  });

  it('fermée : fiches récentes, étape 2 vide, nuit, ou trafic non fourni', () => {
    expect(codes({ experiments: [quiet(ago(HOUR), 34)] })).toEqual([]);
    expect(codes({ experiments: [quiet(ago(3 * HOUR), 0)] })).toEqual([]);
    expect(codes({ experiments: [experiment()] })).toEqual([]);
    // 02:30 au Maroc : hors de la plage 9 h – 23 h.
    const night = new Date('2026-12-28T01:30:00.000Z');
    expect(codes({ experiments: [experiment({ traffic: { lastAssignedAt: new Date(night.getTime() - 5 * HOUR), step2LeadsLast2h: 3 } })] }, night)).toEqual([]);
  });
});

describe('A-UPS-05 et A-UPS-05b — stock', () => {
  const offer = (stock: UpsellAlertOffer['lines'][number]['stock'], sold7d = 0, served = true): UpsellAlertOffer => ({
    offerId: 'uof_duomaman000000000001',
    name: 'Duo maman',
    served,
    lines: [{ sku: 'FEMI-KIT-100', quantity: 1, stock, sold7d }],
  });

  it('rupture : stock épuisé et vente hors stock fermée, ou variante sans compteur', () => {
    const [found] = run({ offers: [offer({ available: 1, reserved: 0, sellWhenOut: false })] });
    expect(found).toMatchObject({ code: 'A-UPS-05', severity: 'action', send: true, offerId: 'uof_duomaman000000000001' });
    expect(codes({ offers: [offer(null)] })).toEqual(['A-UPS-05']);
    expect(codes({ offers: [offer({ available: 3, reserved: 2, sellWhenOut: false })] })).toEqual(['A-UPS-05']);
  });

  it('pas de rupture : vente hors stock ouverte, deux unités vendables, offre non servie', () => {
    expect(codes({ offers: [offer({ available: 0, reserved: 0, sellWhenOut: true })] })).toEqual([]);
    expect(codes({ offers: [offer({ available: 2, reserved: 0, sellWhenOut: false })] })).toEqual([]);
    expect(codes({ offers: [offer({ available: 0, reserved: 0, sellWhenOut: false }, 0, false)] })).toEqual([]);
  });

  it('stock bas : moins de 3 jours au rythme des 7 derniers jours', () => {
    const [found] = run({ offers: [offer({ available: 42, reserved: 0, sellWhenOut: true }, 147)] });
    expect(found).toMatchObject({ code: 'A-UPS-05b', severity: 'notice', send: false });
    expect(found?.values).toMatchObject({ available: 42, days: 2 });
    expect(codes({ offers: [offer({ available: 500, reserved: 0, sellWhenOut: true }, 147)] })).toEqual([]);
    expect(codes({ offers: [offer({ available: 5, reserved: 0, sellWhenOut: true }, 0)] })).toEqual([]);
  });
});

describe('A-UPS-06 et A-UPS-06b — contenu', () => {
  const fr = { titre: 'Un 2e kit', prix: '+{{prix}}', prix_reference: '{{prix_reference}}', assurance: 'Même colis.', titre_coche: 'Ajouté', detail_coche: '2 kits' };
  const presentation = (overrides: Partial<UpsellAlertPresentation> = {}): UpsellAlertPresentation => ({
    presentationId: 'upr_cartecasea0000000001',
    name: 'Pour vous ou pour offrir',
    version: 1,
    status: 'draft',
    template: 'carte_case',
    content: { fr, ar: { ...fr, _relu: { par: 'Salma', le: '2026-12-12' } } },
    served: false,
    ...overrides,
  });

  it('brouillon avec un bloc obligatoire vide dans une langue', () => {
    const { titre_coche: _removed, ...arIncomplete } = fr;
    const [found] = run({ presentations: [presentation({ content: { fr, ar: arIncomplete } })] });
    expect(found).toMatchObject({ code: 'A-UPS-06', severity: 'info', send: false, presentationId: 'upr_cartecasea0000000001' });
    expect(found?.values).toMatchObject({ locale: 'ar', block: 'titre_coche', missing: 1 });
    expect(codes({ presentations: [presentation({ content: { fr } })] })).toEqual(['A-UPS-06']);
  });

  it('brouillon complet : rien ; une présentation publiée n\'ouvre jamais A-UPS-06', () => {
    expect(codes({ presentations: [presentation()] })).toEqual([]);
    expect(codes({ presentations: [presentation({ status: 'published', content: { fr } })] })).toEqual([]);
  });

  it('arabe non relu sur une présentation servie', () => {
    const [found] = run({ presentations: [presentation({ status: 'published', served: true, content: { fr, ar: fr } })] });
    expect(found).toMatchObject({ code: 'A-UPS-06b', severity: 'info' });
    expect(codes({ presentations: [presentation({ status: 'published', served: true })] })).toEqual([]);
    expect(codes({ presentations: [presentation({ status: 'published', served: false, content: { fr, ar: fr } })] })).toEqual([]);
  });
});

describe('A-UPS-07 — répartition anormale', () => {
  it('ouverte : alerte srm du jour, ou blocage srm dans les diagnostics', () => {
    const [found] = run({ experiments: [experiment({ log: [line('alert', { code: 'srm', arm: null, value: 0.00002 }, ago(HOUR))] })] });
    expect(found).toMatchObject({ code: 'A-UPS-07', severity: 'action', send: true });
    expect(found?.values.pValue).toBe(0.00002);
    expect(codes({ experiments: [experiment({ autoSwitch: true, diagnostics: { blockers: ['srm'], leaderArmId: ARM_A } })] })).toEqual(['A-UPS-07']);
  });

  it('fermée : le contrôle repasse, l\'alerte est ancienne, ou l\'expérience est arrêtée', () => {
    const srm = line('alert', { code: 'srm', arm: null, value: 0.00002 }, ago(HOUR));
    expect(codes({ experiments: [experiment({ log: [srm], diagnostics: { blockers: ['min_days'], leaderArmId: null } })] })).toEqual([]);
    expect(codes({ experiments: [experiment({ log: [line('alert', { code: 'srm' }, ago(3 * DAY))] })] })).toEqual([]);
    const stopped = experiment({ status: 'completed', arms: [arm(CONTROL, 'temoin', { status: 'stopped', weightBp: 0 }), arm(ARM_A, 'a', { status: 'stopped', weightBp: 0 })], log: [srm] });
    expect(codes({ experiments: [stopped] })).toEqual([]);
  });
});

describe('A-UPS-08 — rappel de livraison (BO-11)', () => {
  const ack = line('manual', { type: 'ack', code: 'A-UPS-02' }, ago(13 * DAY), 'adm_1');

  it('calculé depuis la ligne winner du journal : rien à 13 jours, information à 14, « à savoir » à 21', () => {
    expect(codes({ experiments: [switched(ago(13 * DAY + 23 * HOUR), [ack])] })).toEqual([]);
    const [at14] = run({ experiments: [switched(ago(14 * DAY), [ack])] });
    expect(at14).toMatchObject({ code: 'A-UPS-08', severity: 'info', send: false, armId: ARM_A });
    expect(at14?.values).toMatchObject({ arm: 'a', daysSinceWinner: 14, winnerAt: ago(14 * DAY).toISOString() });
    expect(at14?.at?.toISOString()).toBe(NOW.toISOString());
    expect(run({ experiments: [switched(ago(21 * DAY), [ack])] })[0]).toMatchObject({ code: 'A-UPS-08', severity: 'notice' });
  });

  it('vaut aussi pour un gagnant déclaré à la main ; la date de fin de l\'expérience n\'entre pas dans le calcul', () => {
    expect(codes({ experiments: [switched(ago(15 * DAY), [], 'adm_1')] })).toEqual(['A-UPS-08']);
  });

  it('fermée : vérification saisie après la bascule ; pas de rappel si le témoin a gagné ou si la bascule est annulée', () => {
    expect(codes({ experiments: [switched(ago(15 * DAY), [ack, line('manual', { type: 'delivery_check' }, ago(DAY), 'adm_1')])] })).toEqual([]);
    // Une vérification saisie pour une bascule précédente ne ferme pas celle-ci.
    expect(codes({ experiments: [switched(ago(15 * DAY), [ack, line('manual', { type: 'delivery_check' }, ago(40 * DAY), 'adm_1')])] })).toEqual(['A-UPS-08']);
    const controlWon = experiment({
      status: 'completed',
      winnerArmId: CONTROL,
      arms: [arm(CONTROL, 'temoin', { status: 'winner', weightBp: 10000 }), arm(ARM_A, 'a', { status: 'stopped', weightBp: 0 })],
      log: [line('winner', { arm: CONTROL }, ago(20 * DAY), 'adm_1')],
    });
    expect(codes({ experiments: [controlWon] })).toEqual([]);
    expect(codes({ experiments: [experiment({ log: [line('winner', { arm: ARM_A }, ago(20 * DAY))] })] })).toEqual([]);
  });
});

describe('A-UPS-09 — seuils atteints depuis 7 jours sans bras qui se détache', () => {
  const stale = (startedDaysAgo: number, blockers: string[], n = 450) =>
    experiment({
      startedAt: ago(startedDaysAgo * DAY),
      arms: [arm(CONTROL, 'temoin', { n }), arm(ARM_A, 'a', { n }), arm(ARM_B, 'b', { n })],
      diagnostics: { blockers, leaderArmId: ARM_A },
    });

  it('ouverte : 7 jours après les seuils, aucun bras ne remplit la condition de certitude', () => {
    const [found] = run({ experiments: [stale(15, ['certainty', 'auto_switch_off'])] });
    expect(found).toMatchObject({ code: 'A-UPS-09', severity: 'info', send: false });
    expect(found?.values).toMatchObject({ daysSinceThresholds: 8 });
  });

  it('fermée : trop tôt, effectif manquant, ou un bras se détache', () => {
    expect(codes({ experiments: [stale(12, ['certainty', 'auto_switch_off'])] })).toEqual([]);
    expect(codes({ experiments: [stale(15, ['certainty', `min_per_arm:${ARM_B}`])] })).toEqual([]);
    expect(codes({ experiments: [stale(15, ['certainty'], 300)] })).toEqual([]);
    expect(codes({ experiments: [stale(15, ['auto_switch_off'])] })).toEqual(['A-UPS-03']);
  });
});

describe('ordre et comptes', () => {
  it('la plus grave d\'abord : action requise, à savoir, information', () => {
    const state: Partial<UpsellAlertsState> = {
      experiments: [
        experiment({
          arms: [arm(CONTROL, 'temoin'), arm(ARM_A, 'a'), arm(ARM_B, 'b', { status: 'paused', weightBp: 0 })],
          log: [line('pause_arm', { arm: ARM_B }, ago(3 * HOUR)), line('alert', { code: 'srm', value: 0.0001 }, ago(HOUR))],
        }),
      ],
      offers: [{ offerId: 'uof_duomaman000000000001', name: 'Duo maman', served: true, lines: [{ sku: 'FEMI-KIT-100', quantity: 1, stock: null, sold7d: 0 }] }],
      presentations: [
        { presentationId: 'upr_cartecasea0000000001', name: 'A', version: 1, status: 'draft', template: 'ligne_discrete', content: {}, served: false },
      ],
    };
    const alerts = run(state);
    expect(alerts.map((item) => item.code)).toEqual(['A-UPS-05', 'A-UPS-07', 'A-UPS-01', 'A-UPS-06', 'A-UPS-06']);
    expect(alerts.map((item) => item.severity)).toEqual(['action', 'action', 'notice', 'info', 'info']);
    expect(countUpsellAlerts(alerts)).toEqual({ action: 2, notice: 1, info: 2, total: 5 });
  });
});
