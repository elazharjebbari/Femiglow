/**
 * Alertes de l'atelier (UPS-035) — `computeUpsellAlerts(etat, maintenant)` :
 * A-UPS-01 à A-UPS-09 de 05-back-office/interface-proactive.md §3.
 *
 * Fonction PURE : les chiffres, le journal des décisions, le stock et le
 * contenu arrivent en entrée ; la liste des alertes ouvertes sort. Ni base, ni
 * horloge (`maintenant` est un argument), ni texte : chaque alerte porte un
 * code, une gravité et des valeurs ; les phrases sont celles de l'atelier
 * (`src/components/admin/upsell/texts.ts`). Pas de table d'alertes : elles sont
 * recalculées à chaque lecture. Ne lève jamais.
 *
 * Règles tenues ici :
 *   - aucun « gagnant » n'est signalé avant les seuils (BO-09) : A-UPS-03 ne
 *     s'ouvre que si le SEUL blocage rendu par `decide` est la bascule
 *     automatique désactivée ;
 *   - le rappel de livraison se calcule depuis la ligne `winner` du journal
 *     (BO-11), 14 jours après, et monte d'un cran 7 jours plus tard ;
 *   - une alerte « action requise » ne se ferme que si sa cause a disparu.
 */
import { UPSELL_TEMPLATE_BLOCKS, type UpsellArmStatus, type UpsellContent, type UpsellExperimentStatus, type UpsellPresentationStatus, type UpsellTemplate } from '../contracts';

export const UPSELL_ADMIN_ALERT_CODES = [
  'A-UPS-01',
  'A-UPS-01b',
  'A-UPS-02',
  'A-UPS-03',
  'A-UPS-04',
  'A-UPS-05',
  'A-UPS-05b',
  'A-UPS-06',
  'A-UPS-06b',
  'A-UPS-07',
  'A-UPS-08',
  'A-UPS-09',
] as const;
export type UpsellAdminAlertCode = (typeof UPSELL_ADMIN_ALERT_CODES)[number];

/** Gravités (interface-proactive.md §2) : action requise, à savoir, information. */
export const UPSELL_ALERT_SEVERITIES = ['action', 'notice', 'info'] as const;
export type UpsellAlertSeverity = (typeof UPSELL_ALERT_SEVERITIES)[number];

export interface UpsellAdminAlert {
  code: UpsellAdminAlertCode;
  severity: UpsellAlertSeverity;
  /** Quand la cause est apparue, si elle est datée. */
  at: Date | null;
  experimentId: string | null;
  armId: string | null;
  offerId: string | null;
  presentationId: string | null;
  /** Chiffres et noms à glisser dans le texte de l'atelier. */
  values: Record<string, string | number | boolean | null>;
  /** Envoi hors admin prévu pour ce code (colonne « Envoi »). */
  send: boolean;
}

export interface UpsellAlertLogLine {
  at: Date;
  kind: string;
  detail: Record<string, unknown>;
  actor: string;
}

export interface UpsellAlertArm {
  armId: string;
  key: string;
  isControl: boolean;
  status: UpsellArmStatus;
  weightBp: number;
  /** Fiches mûres et commandes du bras. */
  n: number;
  orders: number;
}

export interface UpsellAlertExperiment {
  id: string;
  name: string;
  status: UpsellExperimentStatus;
  autoSwitch: boolean;
  minDays: number;
  minPerArm: number;
  startedAt: Date | null;
  winnerArmId: string | null;
  arms: readonly UpsellAlertArm[];
  /** Journal des décisions de l'expérience, dans un ordre quelconque. */
  log: readonly UpsellAlertLogLine[];
  /** Diagnostics de `decide` (lecture seule), s'ils ont été calculés. */
  diagnostics?: {
    blockers: readonly string[];
    leaderArmId: string | null;
    probBest?: Readonly<Record<string, number>>;
    orderRateDropProb?: Readonly<Record<string, number>>;
  };
  /** Trafic récent, pour A-UPS-04 : dernière fiche affectée, fiches arrivées à l'étape 2 depuis 2 h. */
  traffic?: { lastAssignedAt: Date | null; step2LeadsLast2h: number };
}

export interface UpsellAlertOffer {
  offerId: string;
  name: string;
  /** Offre active, visée par une expérience servie. */
  served: boolean;
  lines: ReadonlyArray<{
    sku: string;
    quantity: number;
    /** Nul : la variante n'a pas de compteur de stock. */
    stock: { available: number; reserved: number; sellWhenOut: boolean } | null;
    /** Unités vendues sur 7 jours. */
    sold7d: number;
  }>;
}

export interface UpsellAlertPresentation {
  presentationId: string;
  name: string;
  version: number;
  status: UpsellPresentationStatus;
  template: UpsellTemplate;
  content: UpsellContent;
  /** Présentation d'un bras d'une expérience servie. */
  served: boolean;
}

export interface UpsellAlertsState {
  /** État de service, pour dire la cause probable d'une expérience sans trafic. */
  service?: 'on' | 'env_off' | 'settings_off';
  experiments: readonly UpsellAlertExperiment[];
  offers?: readonly UpsellAlertOffer[];
  presentations?: readonly UpsellAlertPresentation[];
}

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;
/** Acteur de la tâche planifiée dans le journal des décisions. */
const TICK_ACTOR = 'system:tick';
/** Une alerte du jour reste ouverte jusqu'au passage du lendemain. */
const DAILY_ALERT_WINDOW_MS = 25 * HOUR_MS;
const GUARDRAIL_ALERT_PROB = 0.9;
export const UPSELL_DELIVERY_REMINDER_DAYS = 14;
export const UPSELL_DELIVERY_ESCALATION_DAYS = 7;
export const UPSELL_STALE_CONCLUSION_DAYS = 7;
export const UPSELL_NO_TRAFFIC_HOURS = 2;
export const UPSELL_LOW_STOCK_DAYS = 3;

const SEVERITY_ORDER: Record<UpsellAlertSeverity, number> = { action: 0, notice: 1, info: 2 };

const alert = (
  code: UpsellAdminAlertCode,
  severity: UpsellAlertSeverity,
  send: boolean,
  fields: Partial<Omit<UpsellAdminAlert, 'code' | 'severity' | 'send'>>,
): UpsellAdminAlert => ({
  code,
  severity,
  send,
  at: fields.at ?? null,
  experimentId: fields.experimentId ?? null,
  armId: fields.armId ?? null,
  offerId: fields.offerId ?? null,
  presentationId: fields.presentationId ?? null,
  values: fields.values ?? {},
});

const newestFirst = (log: readonly UpsellAlertLogLine[]): UpsellAlertLogLine[] => [...log].sort((a, b) => b.at.getTime() - a.at.getTime());

/** « Vu » : ligne `manual`, `detail.type = 'ack'`, pour ce code (et ce bras), posée après l'événement. */
function acknowledged(log: readonly UpsellAlertLogLine[], code: UpsellAdminAlertCode, armId: string | null, since: Date): boolean {
  return log.some(
    (line) =>
      line.kind === 'manual' &&
      line.detail.type === 'ack' &&
      line.detail.code === code &&
      (armId === null || line.detail.arm === undefined || line.detail.arm === null || line.detail.arm === armId) &&
      line.at.getTime() >= since.getTime(),
  );
}

/** Bras visés par une ligne `pause_arm` (la tâche range `arms: [{ arm }]`, et `arm` pour le premier). */
function pausedArmsOf(line: UpsellAlertLogLine): string[] {
  const out = new Set<string>();
  if (typeof line.detail.arm === 'string') out.add(line.detail.arm);
  if (Array.isArray(line.detail.arms)) {
    for (const entry of line.detail.arms) {
      if (typeof entry === 'object' && entry !== null && typeof (entry as { arm?: unknown }).arm === 'string') out.add((entry as { arm: string }).arm);
    }
  }
  return [...out];
}

/** Heure du Maroc, de 0 à 23. */
function moroccoHour(date: Date): number {
  const text = new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Casablanca', hour: '2-digit', hourCycle: 'h23' }).format(date);
  return Number.parseInt(text, 10);
}

const rate = (orders: number, n: number): number | null => (n > 0 ? orders / n : null);

function experimentAlerts(experiment: UpsellAlertExperiment, state: UpsellAlertsState, now: Date): UpsellAdminAlert[] {
  const out: UpsellAdminAlert[] = [];
  const log = newestFirst(experiment.log);
  const armById = new Map(experiment.arms.map((arm) => [arm.armId, arm]));
  const control = experiment.arms.find((arm) => arm.isControl) ?? null;
  const running = experiment.status === 'running';
  const servedCompleted = experiment.status === 'completed' && experiment.arms.some((arm) => arm.status === 'winner' && arm.weightBp > 0);
  const base = { experimentId: experiment.id };
  const name = experiment.name;

  // A-UPS-01 — bras mis en pause par le garde-fou ; fermé par « Vu » ou par la reprise du bras.
  const reported = new Set<string>();
  for (const line of log) {
    if (line.kind !== 'pause_arm' || line.actor !== TICK_ACTOR) continue;
    for (const armId of pausedArmsOf(line)) {
      if (reported.has(armId)) continue;
      reported.add(armId);
      const arm = armById.get(armId);
      if (!arm || arm.status !== 'paused' || acknowledged(log, 'A-UPS-01', armId, line.at)) continue;
      out.push(
        alert('A-UPS-01', 'notice', true, {
          ...base,
          armId,
          at: line.at,
          values: {
            experiment: name,
            arm: arm.key,
            n: arm.n,
            orderRate: rate(arm.orders, arm.n),
            controlOrderRate: control ? rate(control.orders, control.n) : null,
            threshold: typeof line.detail.threshold === 'number' ? line.detail.threshold : null,
          },
        }),
      );
    }
  }

  // A-UPS-01b — garde-fou à surveiller : alerte du jour, bras toujours en service.
  if (running) {
    const warned = new Set<string>();
    for (const line of log) {
      if (line.kind !== 'alert' || line.detail.code !== 'guardrail_warning' || typeof line.detail.arm !== 'string') continue;
      const armId = line.detail.arm;
      if (warned.has(armId)) continue;
      warned.add(armId);
      const arm = armById.get(armId);
      if (!arm || arm.status !== 'active' || now.getTime() - line.at.getTime() > DAILY_ALERT_WINDOW_MS) continue;
      // Avec les diagnostics du moment : fermée dès que la probabilité repasse sous 90 %.
      const probability = experiment.diagnostics?.orderRateDropProb?.[armId];
      if (experiment.diagnostics?.orderRateDropProb && !(probability !== undefined && probability > GUARDRAIL_ALERT_PROB)) continue;
      out.push(
        alert('A-UPS-01b', 'notice', false, {
          ...base,
          armId,
          at: line.at,
          values: {
            experiment: name,
            arm: arm.key,
            n: arm.n,
            minPerArm: experiment.minPerArm,
            orderRate: rate(arm.orders, arm.n),
            controlOrderRate: control ? rate(control.orders, control.n) : null,
            probability: probability ?? (typeof line.detail.value === 'number' ? line.detail.value : null),
            weightBp: arm.weightBp,
          },
        }),
      );
    }
  }

  // Ligne `winner` en vigueur : la plus récente, si l'expérience est toujours basculée sur ce bras.
  const winnerLine = experiment.status === 'completed' && experiment.winnerArmId ? (log.find((line) => line.kind === 'winner') ?? null) : null;
  const winnerArm = experiment.winnerArmId ? (armById.get(experiment.winnerArmId) ?? null) : null;

  // A-UPS-02 — gagnant déclaré automatiquement ; fermé par « Vu ».
  if (winnerLine && winnerArm && winnerLine.actor === TICK_ACTOR && !acknowledged(log, 'A-UPS-02', null, winnerLine.at)) {
    const probBest = winnerLine.detail.prob_best;
    out.push(
      alert('A-UPS-02', 'notice', true, {
        ...base,
        armId: winnerArm.armId,
        at: winnerLine.at,
        values: {
          experiment: name,
          arm: winnerArm.key,
          criterion: typeof winnerLine.detail.criterion === 'string' ? winnerLine.detail.criterion : null,
          probBest:
            typeof probBest === 'object' && probBest !== null && typeof (probBest as Record<string, unknown>)[winnerArm.key] === 'number'
              ? ((probBest as Record<string, number>)[winnerArm.key] ?? null)
              : null,
          weightBp: winnerArm.weightBp,
          controlWeightBp: control?.weightBp ?? null,
        },
      }),
    );
  }

  // A-UPS-08 — rappel de livraison, 14 jours après la ligne `winner` (BO-11) ; fermé par la saisie.
  if (winnerLine && winnerArm && !winnerArm.isControl) {
    const elapsedDays = (now.getTime() - winnerLine.at.getTime()) / DAY_MS;
    const checked = log.some((line) => line.kind === 'manual' && line.detail.type === 'delivery_check' && line.at.getTime() >= winnerLine.at.getTime());
    if (elapsedDays >= UPSELL_DELIVERY_REMINDER_DAYS && !checked) {
      const escalated = elapsedDays >= UPSELL_DELIVERY_REMINDER_DAYS + UPSELL_DELIVERY_ESCALATION_DAYS;
      out.push(
        alert('A-UPS-08', escalated ? 'notice' : 'info', false, {
          ...base,
          armId: winnerArm.armId,
          at: new Date(winnerLine.at.getTime() + UPSELL_DELIVERY_REMINDER_DAYS * DAY_MS),
          values: { experiment: name, arm: winnerArm.key, daysSinceWinner: Math.floor(elapsedDays), winnerAt: winnerLine.at.toISOString() },
        }),
      );
    }
  }

  // A-UPS-07 — répartition anormale ; reste ouverte tant que le contrôle échoue.
  if (running || servedCompleted) {
    const srmLine = log.find((line) => line.kind === 'alert' && line.detail.code === 'srm') ?? null;
    const recent = srmLine !== null && now.getTime() - srmLine.at.getTime() <= DAILY_ALERT_WINDOW_MS;
    const failing = experiment.diagnostics ? experiment.diagnostics.blockers.includes('srm') : recent;
    if (failing) {
      out.push(
        alert('A-UPS-07', 'action', true, {
          ...base,
          at: srmLine?.at ?? null,
          values: { experiment: name, pValue: srmLine && typeof srmLine.detail.value === 'number' ? srmLine.detail.value : null },
        }),
      );
    }
  }

  if (running) {
    const blockers = experiment.diagnostics?.blockers ?? null;
    const leader = experiment.diagnostics?.leaderArmId ? (armById.get(experiment.diagnostics.leaderArmId) ?? null) : null;

    // A-UPS-03 — conditions remplies, bascule automatique désactivée. Jamais avant les seuils (BO-09).
    if (!experiment.autoSwitch && blockers !== null && blockers.length === 1 && blockers[0] === 'auto_switch_off' && leader) {
      out.push(
        alert('A-UPS-03', 'notice', false, {
          ...base,
          armId: leader.armId,
          values: { experiment: name, arm: leader.key, isControl: leader.isControl, probBest: experiment.diagnostics?.probBest?.[leader.armId] ?? null },
        }),
      );
    }

    // A-UPS-09 — seuils atteints depuis 7 jours, aucun bras ne se détache.
    const active = experiment.arms.filter((arm) => arm.status === 'active');
    const thresholdsSince = experiment.startedAt ? experiment.startedAt.getTime() + experiment.minDays * DAY_MS : null;
    if (
      blockers !== null &&
      blockers.includes('certainty') &&
      !blockers.some((blocker) => blocker === 'min_days' || blocker.startsWith('min_per_arm')) &&
      thresholdsSince !== null &&
      now.getTime() - thresholdsSince >= UPSELL_STALE_CONCLUSION_DAYS * DAY_MS &&
      active.length > 0 &&
      active.every((arm) => arm.n >= experiment.minPerArm)
    ) {
      out.push(
        alert('A-UPS-09', 'info', false, {
          ...base,
          at: new Date(thresholdsSince),
          values: { experiment: name, daysSinceThresholds: Math.floor((now.getTime() - thresholdsSince) / DAY_MS) },
        }),
      );
    }

    // A-UPS-04 — expérience en cours sans trafic depuis 2 h, de 9 h à 23 h, alors que l'étape 2 reçoit des fiches.
    const traffic = experiment.traffic;
    const hour = moroccoHour(now);
    if (traffic && hour >= 9 && hour < 23 && traffic.step2LeadsLast2h > 0) {
      const reference = traffic.lastAssignedAt ?? experiment.startedAt;
      if (reference !== null && now.getTime() - reference.getTime() >= UPSELL_NO_TRAFFIC_HOURS * HOUR_MS) {
        out.push(
          alert('A-UPS-04', 'action', true, {
            ...base,
            at: traffic.lastAssignedAt,
            values: {
              experiment: name,
              step2Leads: traffic.step2LeadsLast2h,
              hours: UPSELL_NO_TRAFFIC_HOURS,
              cause: state.service === 'env_off' || state.service === 'settings_off' ? state.service : null,
            },
          }),
        );
      }
    }
  }

  return out;
}

function offerAlerts(offer: UpsellAlertOffer): UpsellAdminAlert[] {
  if (!offer.served) return [];
  const out: UpsellAdminAlert[] = [];
  for (const line of offer.lines) {
    const stock = line.stock;
    // Même règle que l'éligibilité (stock.md §4) : un kit principal plus la quantité de l'offre.
    const sellable = stock ? stock.available - stock.reserved : 0;
    const outOfStock = stock === null || (!stock.sellWhenOut && sellable < 1 + line.quantity);
    if (outOfStock) {
      out.push(alert('A-UPS-05', 'action', true, { offerId: offer.offerId, values: { offer: offer.name, sku: line.sku, available: stock ? stock.available : null } }));
      continue;
    }
    if (stock && line.sold7d > 0) {
      const days = stock.available / (line.sold7d / 7);
      if (days < UPSELL_LOW_STOCK_DAYS) {
        out.push(
          alert('A-UPS-05b', 'notice', false, {
            offerId: offer.offerId,
            values: { offer: offer.name, sku: line.sku, available: stock.available, days: Math.max(0, Math.floor(days)) },
          }),
        );
      }
    }
  }
  return out;
}

const isBlank = (value: unknown): boolean => typeof value !== 'string' || value.trim() === '';

function presentationAlerts(presentation: UpsellAlertPresentation): UpsellAdminAlert[] {
  const out: UpsellAdminAlert[] = [];
  const base = { presentationId: presentation.presentationId };
  const label = { presentation: presentation.name, version: presentation.version };

  // A-UPS-06 — brouillon avec un bloc obligatoire vide en français ou en arabe (une publiée ne peut pas l'être).
  if (presentation.status === 'draft') {
    const required = UPSELL_TEMPLATE_BLOCKS[presentation.template] ?? [];
    for (const locale of ['fr', 'ar'] as const) {
      const blocks = presentation.content[locale] ?? {};
      const missing = required.filter((key) => isBlank(blocks[key]));
      if (missing.length > 0) {
        out.push(alert('A-UPS-06', 'info', false, { ...base, values: { ...label, locale, block: missing[0] ?? null, missing: missing.length } }));
      }
    }
  }

  // A-UPS-06b — arabe d'une présentation servie non marqué comme relu.
  if (presentation.served && presentation.content.ar && !presentation.content.ar._relu) {
    out.push(alert('A-UPS-06b', 'info', false, { ...base, values: label }));
  }
  return out;
}

/**
 * Les alertes ouvertes, la plus grave d'abord (action requise, à savoir,
 * information), puis par code. Une entrée hors contrat donne une liste vide
 * pour l'objet concerné, jamais une exception.
 */
export function computeUpsellAlerts(state: UpsellAlertsState, now: Date): UpsellAdminAlert[] {
  const out: UpsellAdminAlert[] = [];
  const guarded = <T>(items: readonly T[] | undefined, compute: (item: T) => UpsellAdminAlert[]): void => {
    for (const item of items ?? []) {
      try {
        out.push(...compute(item));
      } catch {
        // Objet illisible : pas d'alerte pour lui ; le reste de la liste est rendu.
        continue;
      }
    }
  };
  guarded(state.experiments, (experiment) => experimentAlerts(experiment, state, now));
  guarded(state.offers, offerAlerts);
  guarded(state.presentations, presentationAlerts);
  return out.sort(
    (a, b) =>
      SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity] ||
      UPSELL_ADMIN_ALERT_CODES.indexOf(a.code) - UPSELL_ADMIN_ALERT_CODES.indexOf(b.code) ||
      (a.at?.getTime() ?? 0) - (b.at?.getTime() ?? 0),
  );
}

/** Nombre d'alertes ouvertes, pour la pastille du menu. */
export function countUpsellAlerts(alerts: readonly UpsellAdminAlert[]): Record<UpsellAlertSeverity, number> & { total: number } {
  const count = { action: 0, notice: 0, info: 0, total: alerts.length };
  for (const item of alerts) count[item.severity] += 1;
  return count;
}
