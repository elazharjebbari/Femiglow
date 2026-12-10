'use client';

/**
 * Mise en place guidée en cinq étapes (UPS-052) — 05-back-office/wizard.md.
 *
 * L'assistant ne fait rien que les écrans ne sachent faire : il enchaîne les
 * mêmes routes, avec les valeurs du brief préremplies.
 *
 *   - PAS D'ÉTAT PROPRE (BO-06) : chaque étape enregistre un brouillon réel ;
 *     l'URL porte `step`, `offer`, `presentation`, `experiment`. Recharger la
 *     page, la quitter, y revenir : tout se relit en base ;
 *   - rien n'est visible par les clientes avant le lancement de l'étape 5 ;
 *   - étape 1 : `OfferForm`, tel quel (aucune copie) ;
 *   - étape 2 : choix du gabarit, puis `PresentationEditor`, tel quel, avec ses
 *     textes de départ ;
 *   - étape 4 : le réglage du premier test sur la route des expériences, et un
 *     lien vers l'écran de l'expérience pour tout le reste (autres bras) ;
 *   - étape 5 : le premier test de `09-experimentation/premier-test.yaml`
 *     (parts fixes, témoin, décision à la main : AR23), puis l'enchaînement
 *     offre active → service → lancement, chaque appel seulement si le
 *     précédent a réussi. L'écran dit ce qui a été fait et ce qui ne l'a pas été.
 */
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from 'react';

import { UPSELL_TEMPLATES, type UpsellTemplate } from '@/lib/upsell/contracts';
import type { UpsellContentSegment } from '@/lib/upsell/content';

import {
  isUpsellApiError,
  upsellApi,
  type ExperimentDetail,
  type ExperimentInput,
  type OfferDetail,
  type OfferWire,
  type PresentationDetail,
  type PreviewResult,
  type SettingsResult,
} from './api';
import { isOfferOutOfStock, OfferForm, type OfferFormValues, type OfferVariantOption } from './OfferForm';
import { PresentationEditor, UPSELL_DEFAULT_STYLE, UPSELL_STARTING_CONTENT } from './PresentationEditor';
import { upsellErrorTextKey, upsellExtraText, upsellText, type UpsellTextKey } from './texts';
import { formatUpsellCount, formatUpsellDate, formatUpsellMad, UPSELL_ADMIN_ROOT, UpsellBreadcrumb, UpsellConfirm } from './UpsellTabs';

export const UPSELL_SETUP_STEPS = [1, 2, 3, 4, 5] as const;
export type UpsellSetupStep = (typeof UPSELL_SETUP_STEPS)[number];

/**
 * Le premier test, tel que `09-experimentation/premier-test.yaml` le fixe :
 * parts fixes, témoin, décision à la main (AR23). L'assistant crée le témoin
 * et le bras A (la présentation de l'étape 2), à parts égales (wizard.md §3,
 * étape 4) ; les bras B et C du fichier s'ajoutent dans l'écran de l'expérience.
 */
export const UPSELL_FIRST_TEST = {
  offer: {
    key: 'duo-maman',
    name: 'Duo maman',
    crmLabel: 'Kit duo',
    quantity: 1,
    maxPerOrder: 1,
    unitPriceCents: 9900,
    unitPriceWithCodeCents: 5900,
    compareAtUnitPriceCents: 9900,
    compareAtSource: 'main_net',
  },
  /** Bras A : les textes de départ de l'éditeur pour ce gabarit sont ceux du fichier. */
  presentation: {
    name: 'carte-case-maman',
    template: 'carte_case',
  },
  experiment: {
    key: 'duo-premier-test',
    name: 'Premier test duo',
    placement: 'step2_inline',
    strategy: 'fixed',
    autoSwitch: false,
    holdoutPct: 10,
    minDays: 7,
    minPerArm: 400,
    strategyConfig: {
      decision: { prob_best_min: 0.95, max_expected_loss_pct: 1.0, max_days: 42, cooldown_hours: 24 },
      guardrail: { alert_prob: 0.9, pause_prob: 0.975, min_per_arm: 400, pooled_alert_prob: 0.975 },
      srm: { p_threshold: 0.0005, min_total: 200, min_expected_per_arm: 5 },
      posterior: { draws: 10000, prior_pseudo_count: 2, max_distinct_amounts: 30 },
      maturity_minutes: 60,
      starved_hours: 48,
      delivery_reminder_days: 14,
    },
    control: { key: 'temoin', label: 'Témoin — sans encadré', baseWeightBp: 5000 },
    arm: { key: 'a', label: 'Carte « pour maman ou ma sœur »', baseWeightBp: 5000 },
  },
} as const;

/** Valeurs du brief pour `OfferForm` (étape 1), en dirhams. */
export const UPSELL_SETUP_OFFER_DEFAULTS: Partial<OfferFormValues> = {
  name: UPSELL_FIRST_TEST.offer.name,
  key: UPSELL_FIRST_TEST.offer.key,
  type: 'extra_unit',
  quantity: String(UPSELL_FIRST_TEST.offer.quantity),
  price: String(UPSELL_FIRST_TEST.offer.unitPriceCents / 100),
  priceWithCode: String(UPSELL_FIRST_TEST.offer.unitPriceWithCodeCents / 100),
  compareAtSource: UPSELL_FIRST_TEST.offer.compareAtSource,
  compareAt: String(UPSELL_FIRST_TEST.offer.compareAtUnitPriceCents / 100),
  crmLabel: UPSELL_FIRST_TEST.offer.crmLabel,
  maxPerOrder: String(UPSELL_FIRST_TEST.offer.maxPerOrder),
};

export interface UpsellSetupLocation {
  step: UpsellSetupStep;
  offer?: string | null;
  presentation?: string | null;
  experiment?: string | null;
}

/** L'adresse d'une étape : tout l'état de l'assistant tient dans ces quatre paramètres. */
export function upsellSetupHref(location: UpsellSetupLocation): string {
  const params = new URLSearchParams({ step: String(location.step) });
  if (location.offer) params.set('offer', location.offer);
  if (location.presentation) params.set('presentation', location.presentation);
  if (location.experiment) params.set('experiment', location.experiment);
  return `${UPSELL_ADMIN_ROOT}/setup?${params.toString()}`;
}

export interface SetupWizardProps {
  step: UpsellSetupStep;
  offerId: string | null;
  presentationId: string | null;
  experimentId: string | null;
  rights: { write: boolean; publish: boolean };
  /** Variantes que l'offre peut viser, lues par la page (prix, stock). */
  variants: readonly OfferVariantOption[];
  /** Horloge, pour les tests. */
  now?: () => Date;
}

const DAY_MS = 86_400_000;
const KEY_PATTERN = /^[a-z0-9][a-z0-9-]{1,39}$/u;
const CARD = 'rounded-lg border border-stone-200 bg-white p-4';
const CARD_TITLE = 'text-xs font-medium uppercase tracking-wide text-stone-500';
const INPUT = 'w-full rounded-md border border-stone-300 bg-white px-3 py-1.5 text-sm text-stone-900 disabled:bg-stone-100 disabled:text-stone-500';
const PRIMARY = 'inline-block rounded-md bg-stone-900 px-3 py-1.5 text-sm font-medium text-white hover:bg-stone-800 disabled:opacity-50';
const SECONDARY = 'inline-block rounded-md border border-stone-300 bg-white px-3 py-1.5 text-sm text-stone-700 hover:bg-stone-100 disabled:opacity-50';
const LINK = 'text-sm text-stone-700 underline underline-offset-2 hover:text-stone-900';

const STEP_NAME: Record<UpsellSetupStep, UpsellTextKey> = {
  1: 'upsell.assistant.etape.1',
  2: 'upsell.assistant.etape.2',
  3: 'upsell.assistant.etape.3',
  4: 'upsell.assistant.etape.4',
  5: 'upsell.assistant.etape.5',
};
const STEP_QUESTION: Record<UpsellSetupStep, UpsellTextKey> = {
  1: 'upsell.assistant.q.1',
  2: 'upsell.assistant.q.2',
  3: 'upsell.assistant.q.3',
  4: 'upsell.assistant.q.4',
  5: 'upsell.assistant.q.5',
};

/** Texte d'un refus : celui de son code quand il en a un, sinon « l'enregistrement n'a pas abouti ». */
function failureText(error: unknown): string {
  if (isUpsellApiError(error)) {
    if (error.code === 'upsell_key_taken') return upsellExtraText('upsell.plus.offre.cle.prise');
    if (error.code === 'upsell_presentation_frozen') return upsellText('upsell.editeur.figee');
    const key = upsellErrorTextKey(error.code);
    if (key) return upsellText(key, { nom: '', etat: '' }).trim();
  }
  return upsellExtraText('upsell.plus.commun.erreur.enregistrement');
}

const isNotFound = (error: unknown): boolean => isUpsellApiError(error) && error.status === 404;

function Failure({ text, onRetry }: { text: string; onRetry?: () => void }) {
  return (
    <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800" data-testid="assistant-echec">
      <p>{text}</p>
      {onRetry ? (
        <button type="button" className={PRIMARY} onClick={onRetry}>
          {upsellText('upsell.commun.action.reessayer')}
        </button>
      ) : null}
    </div>
  );
}

const Loading = () => (
  <p role="status" className="text-sm text-stone-500" data-testid="assistant-chargement">
    {upsellText('upsell.commun.action.en_cours')}
  </p>
);

/** Une étape ouverte sans le brouillon de la précédente : on y renvoie. */
function MissingStep({ step, location }: { step: UpsellSetupStep; location: UpsellSetupLocation }) {
  return (
    <div className={CARD} data-testid="assistant-etape-manquante">
      <p className="text-sm text-stone-700">{upsellExtraText('upsell.plus.assistant.etape_precedente', { n: step })}</p>
      <Link href={upsellSetupHref({ ...location, step })} className={`${SECONDARY} mt-3`}>
        {upsellText('upsell.assistant.etape', { n: step })}
      </Link>
    </div>
  );
}

/** Un brouillon supprimé ailleurs : on le dit et on renvoie à son étape. */
function GoneStep({ step, location }: { step: UpsellSetupStep; location: UpsellSetupLocation }) {
  return (
    <div role="alert" className={CARD} data-testid="assistant-brouillon-absent">
      <p className="text-sm text-stone-700">{upsellExtraText('upsell.plus.assistant.brouillon_absent', { n: step })}</p>
      <Link href={upsellSetupHref({ ...location, step })} className={`${SECONDARY} mt-3`}>
        {upsellText('upsell.assistant.etape', { n: step })}
      </Link>
    </div>
  );
}

type StepProps = SetupWizardProps & { go: (location: UpsellSetupLocation) => void; here: UpsellSetupLocation; clock: () => Date };

// ─── Étape 1 — Offre ─────────────────────────────────────────────────────────

interface Resume {
  name: string;
  location: UpsellSetupLocation;
}

/** Retrouve les brouillons créés par l'assistant (clés du premier test) et l'étape où reprendre. */
async function findResume(): Promise<Resume | null> {
  const offers = await upsellApi.offers.list();
  const offer = offers.items.find((item) => item.key === UPSELL_FIRST_TEST.offer.key && item.status !== 'archived');
  if (!offer) return null;
  const [presentations, experiments] = await Promise.all([upsellApi.presentations.list({ offer: offer.id }), upsellApi.experiments.list()]);
  const presentation = presentations.items.find((item) => item.status !== 'archived') ?? null;
  const experiment = experiments.items.find((item) => item.key === UPSELL_FIRST_TEST.experiment.key) ?? null;
  const step: UpsellSetupStep = !presentation ? 2 : experiment ? 5 : presentation.status === 'published' ? 4 : 3;
  return { name: offer.name, location: { step, offer: offer.id, presentation: presentation?.id ?? null, experiment: presentation ? (experiment?.id ?? null) : null } };
}

function OfferStep({ offerId, rights, variants, go, here }: StepProps) {
  const [resume, setResume] = useState<Resume | null>(null);
  const [outOfStock, setOutOfStock] = useState(false);

  useEffect(() => {
    if (offerId) return undefined;
    let cancelled = false;
    // La reprise est une aide : si la lecture échoue, l'étape 1 s'affiche simplement vide.
    findResume().then(
      (found) => {
        if (!cancelled) setResume(found);
      },
      () => undefined,
    );
    return () => {
      cancelled = true;
    };
  }, [offerId]);

  const onSaved = useCallback(
    (offer: OfferWire) => {
      const [line] = offer.lines;
      const variant = variants.find((option) => option.sku === line?.sku);
      // Bloquant ici seulement : on ne lance pas une offre en rupture. Stock non lu : le lancement le rejugera.
      if (variant && isOfferOutOfStock(variant.stock, line?.quantity ?? 1) === true) {
        setOutOfStock(true);
        return;
      }
      go({ ...here, step: 2, offer: offer.id });
    },
    [variants, go, here],
  );

  return (
    <div className="space-y-4">
      {resume ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900" data-testid="assistant-reprise">
          <p>{upsellExtraText('upsell.plus.assistant.reprise', { nom: resume.name })}</p>
          <span className="flex flex-wrap gap-2">
            <Link href={upsellSetupHref(resume.location)} className={PRIMARY}>
              {upsellText('upsell.assistant.reprendre', { n: resume.location.step })}
            </Link>
            <button type="button" className={SECONDARY} onClick={() => setResume(null)}>
              {upsellText('upsell.assistant.recommencer')}
            </button>
          </span>
        </div>
      ) : null}
      {outOfStock ? <Failure text={upsellExtraText('upsell.plus.assistant.rupture')} /> : null}
      <OfferForm
        key={offerId ?? 'nouvelle'}
        offerId={offerId ?? undefined}
        canWrite={rights.write}
        canPublish={rights.publish}
        canDelete={false}
        variants={variants}
        defaults={UPSELL_SETUP_OFFER_DEFAULTS}
        onSaved={onSaved}
        embedded
        saveLabel={upsellText('upsell.commun.action.continuer')}
      />
    </div>
  );
}

// ─── Étape 2 — Présentation ──────────────────────────────────────────────────

function PresentationStep({ offerId, presentationId, rights, go, here }: StepProps) {
  const [name, setName] = useState<string>(UPSELL_FIRST_TEST.presentation.name);
  const [template, setTemplate] = useState<UpsellTemplate>(UPSELL_FIRST_TEST.presentation.template);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);

  if (!offerId) return <MissingStep step={1} location={here} />;

  // Le brouillon existe : l'éditeur de l'atelier, tel quel. Il enregistre de lui-même.
  if (presentationId) {
    return (
      <div className="space-y-4" data-testid="assistant-presentation">
        <PresentationEditor
          key={presentationId}
          presentationId={presentationId}
          rights={{ write: rights.write, publish: rights.publish, delete: false }}
          embedded
          onNavigate={(id) => go({ ...here, step: 2, presentation: id })}
          onPublished={(presentation) => go({ ...here, step: 4, presentation: presentation.id })}
        />
        <p>
          <Link href={upsellSetupHref({ ...here, step: 3 })} className={PRIMARY} data-testid="assistant-continuer">
            {upsellText('upsell.commun.action.continuer')}
          </Link>
        </p>
      </div>
    );
  }

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setBusy(true);
    setFailure(null);
    try {
      // Brouillon neuf aux textes de départ de l'éditeur pour le gabarit choisi : rien n'est recopié ici.
      const saved = await upsellApi.presentations.create({
        offerId,
        name: name.trim(),
        template,
        placement: 'step2_inline',
        content: UPSELL_STARTING_CONTENT[template],
        style: { ...UPSELL_DEFAULT_STYLE },
      });
      go({ ...here, step: 2, presentation: saved.presentation.id });
    } catch (error) {
      setFailure(failureText(error));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={(event) => void submit(event)} noValidate className="space-y-4" data-testid="assistant-gabarit">
      <fieldset className={`${CARD} space-y-3`} disabled={!rights.write || busy}>
        <legend className={CARD_TITLE}>{upsellText('upsell.editeur.gabarit')}</legend>
        <div>
          <label htmlFor="assistant-presentation-nom" className="mb-1 block text-sm font-medium text-stone-800">
            {upsellExtraText('upsell.plus.assistant.presentation.nom')}
          </label>
          <input id="assistant-presentation-nom" className={INPUT} value={name} maxLength={80} onChange={(event) => setName(event.target.value)} />
        </div>
        <div role="radiogroup" aria-label={upsellText('upsell.editeur.gabarit')} className="grid gap-2 sm:grid-cols-2">
          {UPSELL_TEMPLATES.map((option) => (
            <label key={option} className={`flex cursor-pointer gap-2 rounded-md border p-3 text-sm ${template === option ? 'border-stone-900 bg-stone-50' : 'border-stone-200 bg-white'}`}>
              <input type="radio" name="assistant-gabarit" checked={template === option} onChange={() => setTemplate(option)} />
              <span>
                <span className="block font-medium text-stone-900">{upsellText(`upsell.editeur.gabarit.${option}`)}</span>
                <span className="block text-xs text-stone-500">{upsellText(`upsell.editeur.gabarit.${option}.aide`)}</span>
              </span>
            </label>
          ))}
        </div>
      </fieldset>

      {failure ? <Failure text={failure} /> : null}
      <div className="flex flex-wrap items-center gap-3">
        <button type="submit" className={PRIMARY} disabled={busy || name.trim() === '' || !rights.write} data-testid="assistant-continuer">
          {busy ? upsellText('upsell.commun.action.en_cours') : upsellText('upsell.commun.action.continuer')}
        </button>
        {name.trim() === '' ? (
          <span className="text-sm text-stone-600" data-testid="assistant-raison">
            {upsellExtraText('upsell.plus.commun.obligatoire')}
          </span>
        ) : null}
      </div>
    </form>
  );
}

// ─── Étape 3 — Aperçu ────────────────────────────────────────────────────────

const PREVIEW_CASES = [
  { locale: 'fr', priceCase: 'with_code' },
  { locale: 'fr', priceCase: 'no_code' },
  { locale: 'ar', priceCase: 'with_code' },
  { locale: 'ar', priceCase: 'no_code' },
] as const;
const REVIEW_KEYS = ['upsell.assistant.relecture.total', 'upsell.assistant.relecture.arabe', 'upsell.assistant.relecture.bouton', 'upsell.assistant.relecture.coche'] as const;

function Segments({ segments }: { segments: readonly UpsellContentSegment[] }) {
  return (
    <>
      {segments.map((segment, index) => {
        if (segment.type === 'amount') {
          return (
            <bdi key={index} dir="ltr">
              {formatUpsellMad(segment.cents, { round: true })}
            </bdi>
          );
        }
        if (segment.type === 'unknown') return <span key={index}>{segment.raw}</span>;
        return <span key={index}>{segment.text}</span>;
      })}
    </>
  );
}

function PreviewStep({ presentationId, rights, go, here }: StepProps) {
  const [state, setState] = useState<{ status: 'loading' } | { status: 'error' } | { status: 'gone' } | { status: 'ready'; detail: PresentationDetail; previews: PreviewResult[] }>({
    status: 'loading',
  });
  const [attempt, setAttempt] = useState(0);
  const [checked, setChecked] = useState<readonly boolean[]>([false, false, false, false]);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);

  useEffect(() => {
    if (!presentationId) return undefined;
    let cancelled = false;
    setState({ status: 'loading' });
    (async () => {
      try {
        const detail = await upsellApi.presentations.get(presentationId);
        const previews = await Promise.all(PREVIEW_CASES.map((entry) => upsellApi.presentations.preview({ presentationId, locale: entry.locale, priceCase: entry.priceCase })));
        if (!cancelled) setState({ status: 'ready', detail, previews });
      } catch (error) {
        if (!cancelled) setState({ status: isNotFound(error) ? 'gone' : 'error' });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [presentationId, attempt]);

  if (!presentationId) return <MissingStep step={2} location={here} />;
  if (state.status === 'loading') return <Loading />;
  if (state.status === 'gone') return <GoneStep step={2} location={{ ...here, presentation: null }} />;
  if (state.status === 'error') return <Failure text={upsellExtraText('upsell.plus.assistant.apercu.erreur')} onRetry={() => setAttempt((value) => value + 1)} />;

  const { detail, previews } = state;
  const presentation = detail.presentation;
  const published = presentation.status === 'published';
  const issues = previews[0]?.lint ?? detail.lint;
  const errors = issues.filter((issue) => issue.niveau === 'bloquant');
  const warnings = issues.filter((issue) => issue.niveau !== 'bloquant');
  const blocking = previews.some((preview) => preview.blocking || !preview.resolved.ok) || errors.length > 0;
  const totals = [previews[0], previews[1]].map((preview) => (typeof preview?.variables.total === 'number' ? formatUpsellCount(preview.variables.total / 100) : '—')).join(' / ');
  const allChecked = checked.every(Boolean);
  const reason = blocking
    ? upsellText('upsell.editeur.conf.erreurs', { n: Math.max(errors.length, 1) })
    : !allChecked
      ? upsellExtraText('upsell.plus.assistant.apercu.cases')
      : !rights.publish
        ? upsellText('upsell.assistant.sans_droit')
        : null;

  const publish = async () => {
    setBusy(true);
    setFailure(null);
    try {
      await upsellApi.presentations.publish(presentation.id, { expectedUpdatedAt: presentation.updatedAt });
      go({ ...here, step: 4 });
    } catch (error) {
      setFailure(isUpsellApiError(error) && error.code === 'upsell_content_lint_failed' ? upsellText('upsell.editeur.conf.erreurs', { n: Math.max(errors.length, 1) }) : failureText(error));
    } finally {
      setBusy(false);
      setConfirming(false);
    }
  };

  return (
    <div className="space-y-4" data-testid="assistant-apercu">
      <p className="text-xs text-stone-500">{upsellText('upsell.editeur.apercu.exemple')}</p>
      <div className="grid gap-3 sm:grid-cols-2">
        {previews.map((preview, index) => {
          const entry = PREVIEW_CASES[index];
          if (!entry) return null;
          const title = upsellExtraText('upsell.plus.assistant.apercu.cas', {
            langue: upsellText(`upsell.editeur.langue.${entry.locale}`),
            cas: upsellText(entry.priceCase === 'with_code' ? 'upsell.editeur.apercu.avec_code' : 'upsell.editeur.apercu.sans_code'),
          });
          return (
            <section key={`${entry.locale}-${entry.priceCase}`} className={CARD} aria-label={title} data-testid={`assistant-apercu-${entry.locale}-${entry.priceCase}`}>
              <h3 className={CARD_TITLE}>{title}</h3>
              {preview.resolved.ok ? (
                <dl className="mt-2 space-y-1 text-sm text-stone-800" dir={entry.locale === 'ar' ? 'rtl' : 'ltr'} lang={entry.locale}>
                  {Object.entries(preview.resolved.blocks).map(([block, resolved]) =>
                    resolved && !resolved.empty ? (
                      <div key={block}>
                        <dt className="sr-only">{block}</dt>
                        <dd>
                          <Segments segments={resolved.segments} />
                        </dd>
                      </div>
                    ) : null,
                  )}
                </dl>
              ) : (
                <p className="mt-2 text-sm text-rose-800">{upsellExtraText('upsell.plus.assistant.apercu.incomplet')}</p>
              )}
            </section>
          );
        })}
      </div>

      <section className={CARD} aria-label={upsellText('upsell.editeur.conformite')} data-testid="assistant-conformite">
        <h3 className={CARD_TITLE}>{upsellText('upsell.editeur.conformite')}</h3>
        {issues.length === 0 ? (
          <p className="mt-2 text-sm text-stone-700">{upsellText('upsell.editeur.conf.tout_bon')}</p>
        ) : (
          <>
            {errors.length > 0 ? <p className="mt-2 text-sm font-medium text-rose-800">{upsellText('upsell.editeur.conf.erreurs', { n: errors.length })}</p> : null}
            {warnings.length > 0 ? <p className="mt-2 text-sm text-stone-700">{upsellText('upsell.editeur.conf.avertissements', { n: warnings.length })}</p> : null}
            <ul className="mt-2 list-disc space-y-1 ps-5 text-sm text-stone-700">
              {issues.map((issue, index) => (
                <li key={`${issue.id}-${index}`}>
                  {issue.id} · {issue.message}
                </li>
              ))}
            </ul>
          </>
        )}
        <p className="mt-3">
          <Link href={`${UPSELL_ADMIN_ROOT}/presentations/${encodeURIComponent(presentation.id)}`} className={LINK}>
            {upsellExtraText('upsell.plus.assistant.presentation.editeur')}
          </Link>
        </p>
      </section>

      {published ? (
        <div className={`${CARD} space-y-3`} data-testid="assistant-presentation-publiee">
          <p className="text-sm text-stone-700">{upsellExtraText('upsell.plus.assistant.presentation.publiee')}</p>
          <Link href={upsellSetupHref({ ...here, step: 4 })} className={PRIMARY}>
            {upsellText('upsell.commun.action.continuer')}
          </Link>
        </div>
      ) : (
        <>
          <fieldset className={`${CARD} space-y-2`}>
            <legend className={CARD_TITLE}>{upsellExtraText('upsell.plus.assistant.apercu.relecture')}</legend>
            {REVIEW_KEYS.map((key, index) => (
              <label key={key} className="flex items-start gap-2 text-sm text-stone-700">
                <input type="checkbox" className="mt-1" checked={checked[index] === true} onChange={(event) => setChecked((current) => current.map((value, at) => (at === index ? event.target.checked : value)))} />
                {upsellText(key, { total: totals })}
              </label>
            ))}
          </fieldset>

          {failure ? <Failure text={failure} /> : null}
          {confirming ? (
            <UpsellConfirm
              message={upsellText('upsell.editeur.confirmer.publier', { nom: presentation.name, n: presentation.version })}
              confirmLabel={upsellText('upsell.editeur.publier')}
              busy={busy}
              onConfirm={() => void publish()}
              onCancel={() => setConfirming(false)}
            />
          ) : null}
          <div className="flex flex-wrap items-center gap-3">
            <button type="button" className={PRIMARY} disabled={reason !== null || busy} onClick={() => setConfirming(true)} data-testid="assistant-publier">
              {upsellText('upsell.editeur.publier')}
            </button>
            {reason ? (
              <span className="text-sm text-stone-600" data-testid="assistant-raison">
                {reason}
              </span>
            ) : null}
          </div>
        </>
      )}
    </div>
  );
}

// ─── Étape 4 — Expérience ────────────────────────────────────────────────────

/** Le corps envoyé à `POST /experiments` : le premier test, témoin et bras A à parts égales. */
export function buildFirstTestExperiment(input: { key: string; name: string; minDays: number; minPerArm: number; presentationId: string }): ExperimentInput {
  const config = UPSELL_FIRST_TEST.experiment;
  return {
    key: input.key,
    name: input.name,
    placement: config.placement,
    strategy: config.strategy,
    strategyConfig: JSON.parse(JSON.stringify(config.strategyConfig)) as Record<string, unknown>,
    holdoutPct: config.holdoutPct,
    autoSwitch: config.autoSwitch,
    minDays: input.minDays,
    minPerArm: input.minPerArm,
    arms: [
      { key: config.control.key, label: config.control.label, isControl: true, presentationId: null, baseWeightBp: config.control.baseWeightBp },
      { key: config.arm.key, label: config.arm.label, isControl: false, presentationId: input.presentationId, baseWeightBp: config.arm.baseWeightBp },
    ],
  };
}

function ExperimentStep({ presentationId, experimentId, rights, go, here }: StepProps) {
  const [load, setLoad] = useState<'loading' | 'ready' | 'error' | 'gone'>(experimentId ? 'loading' : 'ready');
  const [attempt, setAttempt] = useState(0);
  const [existing, setExisting] = useState<ExperimentDetail | null>(null);
  const [name, setName] = useState<string>(UPSELL_FIRST_TEST.experiment.name);
  const [key, setKey] = useState<string>(UPSELL_FIRST_TEST.experiment.key);
  const [minDays, setMinDays] = useState(String(UPSELL_FIRST_TEST.experiment.minDays));
  const [minPerArm, setMinPerArm] = useState(String(UPSELL_FIRST_TEST.experiment.minPerArm));
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);

  useEffect(() => {
    if (!experimentId) return undefined;
    let cancelled = false;
    setLoad('loading');
    upsellApi.experiments.get(experimentId).then(
      (detail) => {
        if (cancelled) return;
        setExisting(detail);
        setName(detail.experiment.name);
        setKey(detail.experiment.key);
        setMinDays(String(detail.experiment.minDays));
        setMinPerArm(String(detail.experiment.minPerArm));
        setLoad('ready');
      },
      (error: unknown) => {
        if (!cancelled) setLoad(isNotFound(error) ? 'gone' : 'error');
      },
    );
    return () => {
      cancelled = true;
    };
  }, [experimentId, attempt]);

  if (!presentationId) return <MissingStep step={2} location={here} />;
  if (load === 'loading') return <Loading />;
  if (load === 'gone') return <GoneStep step={4} location={{ ...here, experiment: null }} />;
  if (load === 'error') return <Failure text={upsellText('upsell.commun.erreur.chargement')} onRetry={() => setAttempt((value) => value + 1)} />;

  const days = /^\d{1,3}$/u.test(minDays.trim()) ? Number.parseInt(minDays, 10) : Number.NaN;
  const perArm = /^\d{1,7}$/u.test(minPerArm.trim()) ? Number.parseInt(minPerArm, 10) : Number.NaN;
  const thresholdsOk = days >= UPSELL_FIRST_TEST.experiment.minDays && perArm >= UPSELL_FIRST_TEST.experiment.minPerArm;
  const keyOk = KEY_PATTERN.test(key.trim());
  const reason = !keyOk
    ? upsellExtraText('upsell.plus.offre.cle.format')
    : !thresholdsOk
      ? upsellExtraText('upsell.plus.assistant.experience.seuils')
      : name.trim() === ''
        ? upsellExtraText('upsell.plus.commun.obligatoire')
        : null;
  const launched = existing !== null && existing.experiment.status !== 'draft';
  const control = UPSELL_FIRST_TEST.experiment.control;
  const arm = UPSELL_FIRST_TEST.experiment.arm;

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (reason !== null) return;
    setBusy(true);
    setFailure(null);
    try {
      const body = buildFirstTestExperiment({ key: key.trim(), name: name.trim(), minDays: days, minPerArm: perArm, presentationId });
      const saved = existing
        ? // Reprise : seuls le nom, la clé et les seuils sont repris ; les bras réglés dans l'écran de l'expérience sont gardés.
          await upsellApi.experiments.update(existing.experiment.id, { key: body.key, name: body.name, minDays: days, minPerArm: perArm, expectedUpdatedAt: existing.experiment.updatedAt })
        : await upsellApi.experiments.create(body);
      go({ ...here, step: 5, experiment: saved.experiment.id });
    } catch (error) {
      setFailure(failureText(error));
    } finally {
      setBusy(false);
    }
  };

  if (launched && existing) {
    return (
      <div className={`${CARD} space-y-3`} data-testid="assistant-experience-lancee">
        <p className="text-sm text-stone-700">{upsellText('upsell.experience.strategie.verrou')}</p>
        <Link href={upsellSetupHref({ ...here, step: 5 })} className={PRIMARY}>
          {upsellText('upsell.commun.action.continuer')}
        </Link>
      </div>
    );
  }

  const arms = existing
    ? existing.arms.map((entry) => ({ key: entry.key, label: entry.label, pct: entry.baseWeightBp / 100 }))
    : [
        { key: control.key, label: upsellExtraText('upsell.plus.assistant.experience.bras.temoin'), pct: control.baseWeightBp / 100 },
        { key: arm.key, label: upsellExtraText('upsell.plus.assistant.experience.bras.a', { nom: arm.label }), pct: arm.baseWeightBp / 100 },
      ];

  return (
    <form onSubmit={(event) => void submit(event)} noValidate className="space-y-4" data-testid="assistant-experience">
      <fieldset className={`${CARD} space-y-3`} disabled={!rights.write || busy}>
        <legend className={CARD_TITLE}>{upsellText('upsell.assistant.etape.4')}</legend>
        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <label htmlFor="assistant-experience-nom" className="mb-1 block text-sm font-medium text-stone-800">
              {upsellExtraText('upsell.plus.assistant.experience.nom')}
            </label>
            <input id="assistant-experience-nom" className={INPUT} value={name} maxLength={120} onChange={(event) => setName(event.target.value)} />
          </div>
          <div>
            <label htmlFor="assistant-experience-cle" className="mb-1 block text-sm font-medium text-stone-800">
              {upsellExtraText('upsell.plus.assistant.experience.cle')}
            </label>
            <input id="assistant-experience-cle" className={INPUT} value={key} aria-describedby="assistant-experience-cle-aide" onChange={(event) => setKey(event.target.value)} />
            <p id="assistant-experience-cle-aide" className="mt-1 text-xs text-stone-500">
              {upsellExtraText('upsell.plus.assistant.experience.cle.aide')}
            </p>
          </div>
          <div>
            <label htmlFor="assistant-experience-jours" className="mb-1 block text-sm font-medium text-stone-800">
              {upsellText('upsell.experience.reglage.jours')}
            </label>
            <input id="assistant-experience-jours" className={INPUT} inputMode="numeric" value={minDays} onChange={(event) => setMinDays(event.target.value)} />
          </div>
          <div>
            <label htmlFor="assistant-experience-fiches" className="mb-1 block text-sm font-medium text-stone-800">
              {upsellText('upsell.experience.reglage.fiches')}
            </label>
            <input id="assistant-experience-fiches" className={INPUT} inputMode="numeric" value={minPerArm} onChange={(event) => setMinPerArm(event.target.value)} />
          </div>
        </div>
      </fieldset>

      <section className={`${CARD} space-y-2 text-sm text-stone-700`} data-testid="assistant-premier-test" aria-label={upsellText('upsell.experience.strategie')}>
        <h3 className={CARD_TITLE}>{upsellText('upsell.experience.strategie')}</h3>
        <p>
          <strong className="font-medium text-stone-900">{upsellText('upsell.experience.strategie.fixed')}</strong> · {upsellText('upsell.experience.strategie.fixed.aide')}
        </p>
        <ul className="space-y-1" data-testid="assistant-bras">
          {arms.map((entry) => (
            <li key={entry.key}>
              {entry.label} · {upsellExtraText('upsell.plus.assistant.experience.part', { pct: formatUpsellCount(entry.pct) })}
            </li>
          ))}
        </ul>
        <p>
          {upsellText('upsell.experience.reglage.bascule')} : {upsellExtraText('upsell.plus.assistant.experience.bascule_non')}
        </p>
        <p>
          {upsellText('upsell.experience.reglage.temoin')} : {upsellExtraText('upsell.plus.assistant.experience.part', { pct: UPSELL_FIRST_TEST.experiment.holdoutPct })}
        </p>
        <p className="text-stone-500">{upsellText('upsell.experience.reglage.duree_inconnue')}</p>
        <p className="text-stone-500">{upsellExtraText('upsell.plus.assistant.experience.autres_bras')}</p>
        {existing ? (
          <Link href={`${UPSELL_ADMIN_ROOT}/experiments/${encodeURIComponent(existing.experiment.id)}?tab=reglage`} className={LINK}>
            {upsellExtraText('upsell.plus.assistant.experience.ouvrir')}
          </Link>
        ) : null}
      </section>

      {failure ? <Failure text={failure} /> : null}
      <div className="flex flex-wrap items-center gap-3">
        <button type="submit" className={PRIMARY} disabled={busy || reason !== null || !rights.write} data-testid="assistant-continuer">
          {busy ? upsellText('upsell.commun.action.en_cours') : upsellText('upsell.commun.action.continuer')}
        </button>
        {reason ? (
          <span className="text-sm text-stone-600" data-testid="assistant-raison">
            {reason}
          </span>
        ) : null}
      </div>
    </form>
  );
}

// ─── Étape 5 — Lancement ─────────────────────────────────────────────────────

interface LaunchData {
  offer: OfferDetail;
  experiment: ExperimentDetail;
  presentations: PresentationDetail[];
  settings: SettingsResult;
  /** Une AUTRE expérience en cours sur l'étape 2 (`UNE-SEULE`). */
  otherRunning: string | null;
}
type Done = 'fait' | 'non' | 'sans_objet';
interface Progress {
  offer: Done;
  service: Done;
  start: Done;
}

function LaunchStep({ offerId, presentationId, experimentId, rights, variants, here, clock }: StepProps) {
  const [state, setState] = useState<{ status: 'loading' } | { status: 'error' } | { status: 'gone' } | { status: 'ready'; data: LaunchData }>({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const [crm, setCrm] = useState(false);
  const [team, setTeam] = useState(false);
  const [enableService, setEnableService] = useState(true);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<Progress | null>(null);
  const [failure, setFailure] = useState<string | null>(null);

  useEffect(() => {
    if (!offerId || !experimentId) return undefined;
    let cancelled = false;
    setState({ status: 'loading' });
    (async () => {
      try {
        const [offer, experiment, settings, running] = await Promise.all([
          upsellApi.offers.get(offerId),
          upsellApi.experiments.get(experimentId),
          upsellApi.settings.get(),
          upsellApi.experiments.list({ status: 'running' }),
        ]);
        const ids = [...new Set(experiment.arms.map((arm) => arm.presentationId).filter((id): id is string => id !== null))];
        const presentations = await Promise.all(ids.map((id) => upsellApi.presentations.get(id)));
        const other = running.items.find((item) => item.id !== experiment.experiment.id && item.placement === experiment.experiment.placement) ?? null;
        if (!cancelled) setState({ status: 'ready', data: { offer, experiment, presentations, settings, otherRunning: other?.name ?? null } });
      } catch (error) {
        if (!cancelled) setState({ status: isNotFound(error) ? 'gone' : 'error' });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [offerId, experimentId, attempt]);

  if (!offerId) return <MissingStep step={1} location={here} />;
  if (!presentationId) return <MissingStep step={2} location={here} />;
  if (!experimentId) return <MissingStep step={4} location={here} />;
  if (state.status === 'loading') return <Loading />;
  if (state.status === 'gone') return <GoneStep step={4} location={{ ...here, experiment: null }} />;
  if (state.status === 'error') return <Failure text={upsellText('upsell.commun.erreur.chargement')} onRetry={() => setAttempt((value) => value + 1)} />;

  const { offer, experiment, presentations, settings, otherRunning } = state.data;
  const exp = experiment.experiment;
  const decisionDate = formatUpsellDate(new Date((exp.startedAt ? new Date(exp.startedAt).getTime() : clock().getTime()) + exp.minDays * DAY_MS));
  const experimentHref = `${UPSELL_ADMIN_ROOT}/experiments/${encodeURIComponent(exp.id)}`;

  // Lancée : l'écran de fin se lit sur l'état de l'expérience, pas sur une mémoire de l'assistant.
  if (exp.status !== 'draft') {
    return (
      <div className={`${CARD} space-y-3`} data-testid="assistant-fin">
        <p className="text-sm font-medium text-stone-900">{upsellText('upsell.assistant.fin', { date: decisionDate })}</p>
        <p className="text-sm text-stone-700">{upsellText('upsell.assistant.fin.rappel')}</p>
        <Link href={experimentHref} className={PRIMARY}>
          {upsellText('upsell.vue.carte.experience.ouvrir')}
        </Link>
      </div>
    );
  }

  const [line] = offer.offer.lines;
  const variant = variants.find((option) => option.sku === line?.sku);
  const stockOut = variant ? isOfferOutOfStock(variant.stock, line?.quantity ?? 1) : null;
  const serverOn = settings.serverSwitch === 'on';
  const serviceOn = settings.settings.enabled;
  const control = experiment.arms.filter((arm) => arm.isControl);
  const shown = experiment.arms.filter((arm) => !arm.isControl);
  const allPublished = shown.length > 0 && presentations.length > 0 && presentations.every((detail) => detail.presentation.status === 'published' && !detail.lint.some((issue) => issue.niveau === 'bloquant'));
  const reviewed = presentations.every((detail) => Boolean(detail.presentation.content?.ar?._relu));
  const shownPct = shown.reduce((sum, arm) => sum + arm.baseWeightBp, 0) / 100;
  const controlPct = control.reduce((sum, arm) => sum + arm.baseWeightBp, 0) / 100;

  const checks: Array<{ id: string; label: string; ok: boolean; blocking: boolean }> = [
    { id: 'serveur', label: upsellText('upsell.assistant.controle.serveur'), ok: serverOn, blocking: true },
    { id: 'unique', label: upsellText('upsell.assistant.controle.unique'), ok: otherRunning === null, blocking: true },
    { id: 'stock', label: upsellText('upsell.assistant.controle.stock'), ok: offer.offer.status !== 'archived' && variant !== undefined && stockOut !== true, blocking: true },
    { id: 'presentations', label: upsellText('upsell.assistant.controle.presentations'), ok: allPublished, blocking: true },
    { id: 'droit', label: upsellExtraText('upsell.plus.assistant.controle.droit'), ok: rights.publish, blocking: true },
    { id: 'darija', label: upsellText('upsell.assistant.controle.darija'), ok: reviewed, blocking: false },
  ];
  const blockers = [...checks.filter((check) => check.blocking && !check.ok).map((check) => check.label), ...(crm ? [] : [upsellText('upsell.assistant.controle.crm')]), ...(team ? [] : [upsellText('upsell.assistant.controle.equipe')])];

  /** Offre active → service (si demandé) → lancement : chaque appel seulement si le précédent a réussi. */
  const launch = async () => {
    setBusy(true);
    setFailure(null);
    const done: Progress = { offer: offer.offer.status === 'active' ? 'sans_objet' : 'non', service: serviceOn || !enableService ? 'sans_objet' : 'non', start: 'non' };
    try {
      if (done.offer === 'non') {
        await upsellApi.offers.update(offer.offer.id, { status: 'active', expectedUpdatedAt: offer.offer.updatedAt });
        done.offer = 'fait';
      }
      if (done.service === 'non') {
        await upsellApi.settings.update({ enabled: true, expectedUpdatedAt: settings.settings.updatedAt });
        done.service = 'fait';
      }
      await upsellApi.experiments.act(exp.id, 'start', { expectedUpdatedAt: exp.updatedAt });
      done.start = 'fait';
      setProgress(done);
      // L'état lancé se relit en base : l'écran de fin vient de là.
      setAttempt((value) => value + 1);
    } catch (error) {
      setProgress({ ...done });
      const key = isUpsellApiError(error) ? upsellErrorTextKey(error.code) : null;
      setFailure(`${upsellText('upsell.assistant.echec')}${key ? ` ${upsellText(key, { nom: otherRunning ?? '', etat: '' })}` : ''}`);
    } finally {
      setBusy(false);
      setConfirming(false);
    }
  };
  const doneText = (value: Done): string => upsellExtraText(value === 'fait' ? 'upsell.plus.assistant.fait.oui' : value === 'non' ? 'upsell.plus.assistant.fait.non' : 'upsell.plus.assistant.fait.sans_objet');

  return (
    <div className="space-y-4" data-testid="assistant-lancement">
      <section className={`${CARD} space-y-1 text-sm text-stone-700`} data-testid="assistant-recap" aria-label={upsellExtraText('upsell.plus.assistant.recap')}>
        <h3 className={CARD_TITLE}>{upsellExtraText('upsell.plus.assistant.recap')}</h3>
        {line ? (
          <p>
            {upsellExtraText('upsell.plus.assistant.recap.offre', {
              nom: offer.offer.name,
              avec: formatUpsellMad(line.unitPriceWithCodeCents ?? line.unitPriceCents, { round: true }),
              sans: formatUpsellMad(line.unitPriceCents, { round: true }),
            })}
          </p>
        ) : null}
        <p className="font-medium text-stone-900">
          {exp.name} · {upsellText(`upsell.experience.strategie.${exp.strategy}`)}
        </p>
        <ul>
          {experiment.arms.map((arm) => (
            <li key={arm.id}>
              {arm.isControl ? upsellText('upsell.experience.temoin') : arm.label} · {upsellExtraText('upsell.plus.assistant.experience.part', { pct: formatUpsellCount(arm.baseWeightBp / 100) })}
            </li>
          ))}
        </ul>
        <p>{upsellText('upsell.assistant.regle_arret', { date: decisionDate, n: formatUpsellCount(exp.minPerArm) })}</p>
        <p>
          <Link href={experimentHref} className={LINK}>
            {upsellExtraText('upsell.plus.assistant.experience.ouvrir')}
          </Link>
        </p>
      </section>

      <section className={`${CARD} space-y-2 text-sm text-stone-700`} data-testid="assistant-controles" aria-label={upsellExtraText('upsell.plus.assistant.controles')}>
        <h3 className={CARD_TITLE}>{upsellExtraText('upsell.plus.assistant.controles')}</h3>
        <ul className="space-y-1">
          {checks.map((check) => (
            <li key={check.id} className="flex gap-2" data-testid={`assistant-controle-${check.id}`} data-ok={check.ok ? 'oui' : 'non'}>
              <span aria-hidden="true">{check.ok ? '✓' : check.blocking ? '✕' : '▲'}</span>
              <span>
                {check.label}
                {check.id === 'unique' && otherRunning ? ` (${otherRunning})` : ''}
              </span>
            </li>
          ))}
        </ul>
        <label className="flex items-start gap-2">
          <input type="checkbox" className="mt-1" checked={crm} onChange={(event) => setCrm(event.target.checked)} />
          {upsellText('upsell.assistant.controle.crm')}
        </label>
        <label className="flex items-start gap-2">
          <input type="checkbox" className="mt-1" checked={team} onChange={(event) => setTeam(event.target.checked)} />
          {upsellText('upsell.assistant.controle.equipe')}
        </label>
        {!serviceOn ? (
          <label className="flex items-start gap-2">
            <input type="checkbox" className="mt-1" checked={enableService} onChange={(event) => setEnableService(event.target.checked)} />
            {upsellText('upsell.assistant.controle.service')}
          </label>
        ) : null}
      </section>

      {failure ? <Failure text={failure} /> : null}
      {progress ? (
        <section className={`${CARD} text-sm text-stone-700`} data-testid="assistant-suivi" aria-label={upsellExtraText('upsell.plus.assistant.suivi')}>
          <h3 className={CARD_TITLE}>{upsellExtraText('upsell.plus.assistant.suivi')}</h3>
          <ul className="mt-2 space-y-1">
            <li>
              {upsellExtraText('upsell.plus.assistant.fait.offre')} : {doneText(progress.offer)}
            </li>
            <li>
              {upsellExtraText('upsell.plus.assistant.fait.service')} : {doneText(progress.service)}
            </li>
            <li>
              {upsellExtraText('upsell.plus.assistant.fait.lancement')} : {doneText(progress.start)}
            </li>
          </ul>
        </section>
      ) : null}

      {confirming ? (
        <UpsellConfirm
          message={upsellText('upsell.experience.confirmer.lancer', { nom: exp.name, pct: formatUpsellCount(shownPct), temoin: formatUpsellCount(controlPct), date: decisionDate })}
          confirmLabel={upsellText('upsell.assistant.lancer')}
          busy={busy}
          onConfirm={() => void launch()}
          onCancel={() => setConfirming(false)}
        />
      ) : null}
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" className={PRIMARY} disabled={blockers.length > 0 || busy} onClick={() => setConfirming(true)} data-testid="assistant-lancer">
          {progress && progress.start !== 'fait' ? upsellExtraText('upsell.plus.assistant.reessayer_lancement') : upsellText('upsell.assistant.lancer')}
        </button>
        {blockers.length > 0 ? (
          <span className="text-sm text-stone-600" data-testid="assistant-raison">
            {upsellExtraText('upsell.plus.assistant.bloque', { raisons: blockers.join(' ; ') })}
          </span>
        ) : null}
      </div>
    </div>
  );
}

// ─── Coquille de l'assistant ─────────────────────────────────────────────────

export function SetupWizard(props: SetupWizardProps) {
  const { step, offerId, presentationId, experimentId, rights, now } = props;
  const router = useRouter();
  const here: UpsellSetupLocation = { step, offer: offerId, presentation: presentationId, experiment: experimentId };
  const go = useCallback((location: UpsellSetupLocation) => router.push(upsellSetupHref(location)), [router]);
  const clock = now ?? (() => new Date());
  const stepProps: StepProps = { ...props, go, here, clock };
  // Une étape est « faite » quand son brouillon existe : c'est l'URL qui le dit.
  const reached: Record<UpsellSetupStep, boolean> = { 1: true, 2: offerId !== null, 3: presentationId !== null, 4: presentationId !== null, 5: experimentId !== null };

  let body: ReactNode;
  if (!rights.write) body = <Failure text={upsellText('upsell.commun.erreur.droit')} />;
  else if (step === 1) body = <OfferStep {...stepProps} />;
  else if (step === 2) body = <PresentationStep key={presentationId ?? 'nouvelle'} {...stepProps} />;
  else if (step === 3) body = <PreviewStep {...stepProps} />;
  else if (step === 4) body = <ExperimentStep key={experimentId ?? 'nouvelle'} {...stepProps} />;
  else body = <LaunchStep {...stepProps} />;

  return (
    <div className="space-y-4" data-testid="assistant">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <UpsellBreadcrumb items={[{ label: upsellText('upsell.assistant.titre'), href: upsellSetupHref({ step: 1 }) }, { label: upsellText('upsell.assistant.etape', { n: step }) }]} />
        <Link href={UPSELL_ADMIN_ROOT} className={LINK} data-testid="assistant-quitter">
          {upsellText('upsell.assistant.quitter')}
        </Link>
      </div>

      <p className="rounded-lg border border-stone-300 bg-stone-100 px-4 py-2 text-sm text-stone-700" data-testid="assistant-bandeau">
        {upsellText('upsell.assistant.bandeau')}
      </p>

      <nav aria-label={upsellExtraText('upsell.plus.assistant.etapes')}>
        <ol className="flex flex-wrap gap-2" data-testid="assistant-etapes">
          {UPSELL_SETUP_STEPS.map((value) => {
            const current = value === step;
            const done = value < step;
            const pill = `flex items-center gap-2 rounded-full border px-3 py-1 text-sm ${
              current ? 'border-stone-900 bg-stone-900 text-white' : done ? 'border-stone-300 bg-white text-stone-900' : 'border-stone-300 bg-white text-stone-500'
            }`;
            const content = (
              <>
                <span aria-hidden="true">{done ? '✓' : value}</span>
                <span>{upsellText(STEP_NAME[value])}</span>
              </>
            );
            return (
              <li key={value} data-state={current ? 'courante' : done ? 'faite' : 'a_venir'}>
                {!current && reached[value] ? (
                  <Link href={upsellSetupHref({ ...here, step: value })} className={pill}>
                    {content}
                  </Link>
                ) : (
                  <span className={pill} aria-current={current ? 'step' : undefined}>
                    {content}
                  </span>
                )}
              </li>
            );
          })}
        </ol>
      </nav>

      <h2 className="text-base font-medium text-stone-900" data-testid="assistant-question">
        {upsellText(STEP_QUESTION[step])}
      </h2>

      {body}

      {step > 1 ? (
        <p>
          <Link href={upsellSetupHref({ ...here, step: (step - 1) as UpsellSetupStep })} className={LINK} data-testid="assistant-retour">
            {upsellText('upsell.commun.action.retour')}
          </Link>
        </p>
      ) : null}
    </div>
  );
}
