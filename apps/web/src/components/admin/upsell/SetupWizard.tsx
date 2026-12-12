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
 *   - étape 2 aussi : l'image du bras B (carte avec vignette), choisie dans la
 *     médiathèque — sans elle le serveur refuse de publier ce bras (CO-35) ;
 *   - étape 4 (CO-37) : le premier test du fichier — témoin, A, B et C à parts
 *     égales ; sans image pour B : témoin, A et C seulement, et l'écran le dit.
 *     Le brouillon créé, c'est le formulaire d'expérience de l'atelier
 *     (`DraftSettings`, UPS-051) qui s'affiche, tel quel ;
 *   - étape 5 : le premier test de `09-experimentation/premier-test.yaml`
 *     (parts fixes, témoin, décision à la main : AR23), puis l'enchaînement
 *     offre active → service → lancement, chaque appel seulement si le
 *     précédent a réussi. L'écran dit ce qui a été fait et ce qui ne l'a pas été.
 */
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from 'react';

import { MediaPickerDrawer } from '@/components/admin/components/MediaPickerDrawer';
import { UPSELL_TEMPLATES, type UpsellContent, type UpsellTemplate } from '@/lib/upsell/contracts';
import type { UpsellContentSegment } from '@/lib/upsell/content';

import {
  isUpsellApiError,
  upsellApi,
  type ArmInput,
  type ExperimentDetail,
  type ExperimentInput,
  type ExperimentPatch,
  type OfferDetail,
  type OfferWire,
  type PresentationDetail,
  type PresentationWire,
  type PreviewResult,
  type SettingsResult,
} from './api';
import { DraftSettings } from './ExperimentDetail';
import { isOfferOutOfStock, OfferForm, type OfferFormValues, type OfferVariantOption } from './OfferForm';
import { PresentationEditor, UPSELL_DEFAULT_STYLE, UPSELL_STARTING_CONTENT } from './PresentationEditor';
import { upsellErrorTextKey, upsellExtraText, upsellText, type UpsellTextKey } from './texts';
import { formatUpsellCount, formatUpsellDate, formatUpsellMad, formatUpsellRate, UPSELL_ADMIN_ROOT, UpsellBreadcrumb, UpsellConfirm } from './UpsellTabs';

export const UPSELL_SETUP_STEPS = [1, 2, 3, 4, 5] as const;
export type UpsellSetupStep = (typeof UPSELL_SETUP_STEPS)[number];

/**
 * Le premier test, tel que `09-experimentation/premier-test.yaml` le fixe :
 * parts fixes, témoin, décision à la main (AR23). Quatre bras à parts égales
 * (CO-37) : le témoin, A (la présentation de l'étape 2), B (la même carte avec
 * une vignette) et C (destinataire ouvert). B demande une image : sans elle,
 * le test part avec le témoin, A et C.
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
    control: { key: 'temoin', label: 'Témoin — sans encadré' },
    arm: { key: 'a', label: 'Carte « pour maman ou ma sœur »' },
  },
  /** Bras B et C : des présentations de la même offre, retrouvées en base par leur nom. */
  variants: {
    b: { key: 'b', label: 'Carte avec vignette de deux kits', name: 'carte-photo-maman', template: 'carte_photo' },
    c: {
      key: 'c',
      label: 'Carte « pour vous ou pour offrir »',
      name: 'carte-case-ouverte',
      template: 'carte_case',
      /** Seul le titre change par rapport au bras A (`textes.csv`, titre.ouvert). */
      titre: { fr: 'Un 2e kit, pour vous ou pour offrir', ar: 'كيت ثانٍ، لكِ أو لتهديه' },
    },
  },
} as const;

export type UpsellFirstTestVariantKey = keyof typeof UPSELL_FIRST_TEST.variants;

/** Contenu de départ d'un bras B ou C : les textes de départ de l'éditeur, le titre du fichier pour C. */
export function firstTestVariantContent(variant: UpsellFirstTestVariantKey): UpsellContent {
  const config = UPSELL_FIRST_TEST.variants[variant];
  const base = UPSELL_STARTING_CONTENT[config.template];
  if (!('titre' in config)) return base;
  return { ...base, fr: { ...base.fr, titre: config.titre.fr }, ar: { ...base.ar, titre: config.titre.ar } };
}

/**
 * La présentation d'un bras B ou C parmi celles de l'offre : même nom, même
 * gabarit, non archivée ; la publiée d'abord, puis la version la plus haute.
 * L'assistant ne range rien : il la retrouve en base à chaque affichage.
 */
export function findFirstTestVariant(items: readonly PresentationWire[], variant: UpsellFirstTestVariantKey): PresentationWire | null {
  const config = UPSELL_FIRST_TEST.variants[variant];
  const found = items.filter((item) => item.name === config.name && item.template === config.template && item.status !== 'archived');
  found.sort((a, b) => Number(b.status === 'published') - Number(a.status === 'published') || b.version - a.version);
  return found[0] ?? null;
}

const isFirstTestVariantName = (name: string): boolean => Object.values(UPSELL_FIRST_TEST.variants).some((variant) => variant.name === name);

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

/** Part d'un bras : « 25 » ; un tiers s'écrit « 33,3 », pas « 33 ». */
const formatPart = (weightBp: number): string => (weightBp % 100 === 0 ? formatUpsellCount(weightBp / 100) : formatUpsellRate(weightBp / 10_000));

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
  // Les présentations des bras B et C ne sont pas « la » présentation de l'étape 2.
  const presentation = presentations.items.find((item) => item.status !== 'archived' && !isFirstTestVariantName(item.name)) ?? null;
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
        <PhotoArmPanel offerId={offerId} canWrite={rights.write} />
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

/**
 * Bras B du premier test (carte avec vignette) : son image se choisit ici, dans
 * la médiathèque. Le serveur refuse de publier une `carte_photo` sans image
 * (CO-35) : sans elle, le premier test partira avec le témoin, A et C.
 * Aucun état propre : le brouillon du bras B est créé ou mis à jour en base, et
 * retrouvé par son nom.
 */
function PhotoArmPanel({ offerId, canWrite }: { offerId: string; canWrite: boolean }) {
  const [state, setState] = useState<{ status: 'loading' } | { status: 'error' } | { status: 'ready'; photo: PresentationWire | null }>({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const [picking, setPicking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const config = UPSELL_FIRST_TEST.variants.b;

  useEffect(() => {
    let cancelled = false;
    setState({ status: 'loading' });
    upsellApi.presentations.list({ offer: offerId }).then(
      (list) => {
        if (!cancelled) setState({ status: 'ready', photo: findFirstTestVariant(list.items, 'b') });
      },
      () => {
        if (!cancelled) setState({ status: 'error' });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [offerId, attempt]);

  const photo = state.status === 'ready' ? state.photo : null;
  const frozen = photo !== null && photo.status !== 'draft';
  const hasImage = photo !== null && photo.mediaId !== null;

  const choose = async (mediaId: string) => {
    setPicking(false);
    setBusy(true);
    setFailure(null);
    try {
      if (photo === null) {
        await upsellApi.presentations.create({
          offerId,
          name: config.name,
          template: config.template,
          placement: 'step2_inline',
          content: firstTestVariantContent('b'),
          style: { ...UPSELL_DEFAULT_STYLE },
          mediaId,
        });
      } else {
        await upsellApi.presentations.update(photo.id, { mediaId, expectedUpdatedAt: photo.updatedAt });
      }
      setAttempt((value) => value + 1);
    } catch (error) {
      setFailure(failureText(error));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className={`${CARD} space-y-2 text-sm text-stone-700`} aria-label={upsellExtraText('upsell.plus.assistant.b.titre')} data-testid="assistant-bras-b" data-image={hasImage ? 'oui' : 'non'}>
      <h3 className={CARD_TITLE}>{upsellExtraText('upsell.plus.assistant.b.titre')}</h3>
      <p>{upsellExtraText('upsell.plus.assistant.b.aide')}</p>
      {state.status === 'loading' ? <Loading /> : null}
      {state.status === 'error' ? <Failure text={upsellText('upsell.commun.erreur.chargement')} onRetry={() => setAttempt((value) => value + 1)} /> : null}
      {state.status === 'ready' ? (
        <>
          <p className={hasImage ? 'text-stone-900' : 'text-amber-800'} data-testid="assistant-bras-b-etat">
            {frozen ? upsellExtraText('upsell.plus.assistant.b.publiee') : hasImage ? upsellExtraText('upsell.plus.assistant.b.image_choisie') : upsellExtraText('upsell.plus.assistant.b.sans_image')}
          </p>
          {failure ? <Failure text={failure} /> : null}
          <div className="flex flex-wrap items-center gap-3">
            {!frozen ? (
              <button type="button" className={SECONDARY} disabled={!canWrite || busy} onClick={() => setPicking(true)} data-testid="assistant-bras-b-choisir">
                {busy ? upsellText('upsell.commun.action.en_cours') : hasImage ? upsellExtraText('upsell.plus.assistant.b.changer') : upsellText('upsell.editeur.image.choisir')}
              </button>
            ) : null}
            {photo !== null ? (
              <Link href={`${UPSELL_ADMIN_ROOT}/presentations/${encodeURIComponent(photo.id)}`} className={LINK}>
                {upsellExtraText('upsell.plus.assistant.presentation.editeur')}
              </Link>
            ) : null}
          </div>
        </>
      ) : null}
      {picking ? (
        <MediaPickerDrawer slotKey="upsell" slotLabel={config.name} acceptKinds={PHOTO_ARM_KINDS} onClose={() => setPicking(false)} onPick={(mediaId) => void choose(mediaId)} />
      ) : null}
    </section>
  );
}

const PHOTO_ARM_KINDS = ['image'] as const;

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

/**
 * Le corps envoyé à `POST /experiments` : le premier test du fichier. Témoin,
 * A, et B et C quand leur présentation est donnée, à parts égales (le reste de
 * la division va au témoin) : 25 % chacun à quatre bras, un tiers à trois.
 */
export function buildFirstTestExperiment(input: {
  key: string;
  name: string;
  minDays: number;
  minPerArm: number;
  presentations: { a: string; b?: string | null; c?: string | null };
}): ExperimentInput {
  const config = UPSELL_FIRST_TEST.experiment;
  const shown: Array<{ key: string; label: string; presentationId: string }> = [{ key: config.arm.key, label: config.arm.label, presentationId: input.presentations.a }];
  for (const variant of ['b', 'c'] as const) {
    const presentationId = input.presentations[variant];
    if (presentationId) shown.push({ key: UPSELL_FIRST_TEST.variants[variant].key, label: UPSELL_FIRST_TEST.variants[variant].label, presentationId });
  }
  const share = Math.floor(10_000 / (shown.length + 1));
  const arms: ArmInput[] = [
    { key: config.control.key, label: config.control.label, isControl: true, presentationId: null, baseWeightBp: 10_000 - share * shown.length },
    ...shown.map((arm) => ({ key: arm.key, label: arm.label, isControl: false, presentationId: arm.presentationId, baseWeightBp: share })),
  ];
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
    arms,
  };
}

interface ExperimentStepData {
  existing: ExperimentDetail | null;
  /** Présentations de l'offre (bras B et C retrouvés par leur nom), puis toutes, pour le réglage. */
  photo: PresentationWire | null;
  open: PresentationWire | null;
  presentations: PresentationWire[];
}

function ExperimentStep({ offerId, presentationId, experimentId, rights, go, here }: StepProps) {
  const [state, setState] = useState<{ status: 'loading' } | { status: 'error' } | { status: 'gone' } | { status: 'ready'; data: ExperimentStepData }>({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const [name, setName] = useState<string>(UPSELL_FIRST_TEST.experiment.name);
  const [key, setKey] = useState<string>(UPSELL_FIRST_TEST.experiment.key);
  const [minDays, setMinDays] = useState(String(UPSELL_FIRST_TEST.experiment.minDays));
  const [minPerArm, setMinPerArm] = useState(String(UPSELL_FIRST_TEST.experiment.minPerArm));
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);

  useEffect(() => {
    if (!offerId || !presentationId) return undefined;
    let cancelled = false;
    setState({ status: 'loading' });
    (async () => {
      try {
        const [existing, list] = await Promise.all([experimentId ? upsellApi.experiments.get(experimentId) : null, upsellApi.presentations.list()]);
        const ofOffer = list.items.filter((item) => item.offerId === offerId);
        if (!cancelled) setState({ status: 'ready', data: { existing, photo: findFirstTestVariant(ofOffer, 'b'), open: findFirstTestVariant(ofOffer, 'c'), presentations: list.items } });
      } catch (error) {
        if (!cancelled) setState({ status: isNotFound(error) ? 'gone' : 'error' });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [offerId, presentationId, experimentId, attempt]);

  if (!offerId) return <MissingStep step={1} location={here} />;
  if (!presentationId) return <MissingStep step={2} location={here} />;
  if (state.status === 'loading') return <Loading />;
  if (state.status === 'gone') return <GoneStep step={4} location={{ ...here, experiment: null }} />;
  if (state.status === 'error') return <Failure text={upsellText('upsell.commun.erreur.chargement')} onRetry={() => setAttempt((value) => value + 1)} />;

  const { existing, photo, open, presentations } = state.data;
  const stepTwo = upsellSetupHref({ ...here, step: 2 });

  if (existing && existing.experiment.status !== 'draft') {
    return (
      <div className={`${CARD} space-y-3`} data-testid="assistant-experience-lancee">
        <p className="text-sm text-stone-700">{upsellText('upsell.experience.strategie.verrou')}</p>
        <Link href={upsellSetupHref({ ...here, step: 5 })} className={PRIMARY}>
          {upsellText('upsell.commun.action.continuer')}
        </Link>
      </div>
    );
  }

  // Le brouillon existe : le formulaire d'expérience de l'atelier (UPS-051), tel quel.
  if (existing) {
    const save = async (body: ExperimentPatch) => {
      setBusy(true);
      setFailure(null);
      setSaved(false);
      try {
        await upsellApi.experiments.update(existing.experiment.id, { ...body, expectedUpdatedAt: existing.experiment.updatedAt });
        setSaved(true);
        // Le brouillon se relit en base : le formulaire repart de ce qui est enregistré.
        setAttempt((value) => value + 1);
      } catch (error) {
        setFailure(failureText(error));
      } finally {
        setBusy(false);
      }
    };
    const hasPhotoArm = existing.arms.some((arm) => arm.presentationId !== null && presentations.find((item) => item.id === arm.presentationId)?.template === 'carte_photo');
    return (
      <div className="space-y-4" data-testid="assistant-experience-reglage">
        {!hasPhotoArm ? (
          <p className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900" data-testid="assistant-sans-bras-b">
            {upsellExtraText('upsell.plus.assistant.experience.sans_b')}{' '}
            <Link href={stepTwo} className="underline underline-offset-2">
              {upsellExtraText('upsell.plus.assistant.experience.b.etape2')}
            </Link>
          </p>
        ) : null}
        <DraftSettings
          key={existing.experiment.updatedAt}
          experiment={existing.experiment}
          arms={existing.arms}
          presentations={presentations}
          canWrite={rights.write}
          busy={busy}
          error={failure}
          onSave={(body) => void save(body)}
        />
        {saved ? (
          <p role="status" className="text-sm text-stone-600" data-testid="assistant-experience-enregistree">
            {upsellExtraText('upsell.plus.assistant.experience.enregistree')}
          </p>
        ) : null}
        <p>
          <Link href={upsellSetupHref({ ...here, step: 5 })} className={PRIMARY} data-testid="assistant-continuer">
            {upsellText('upsell.commun.action.continuer')}
          </Link>
        </p>
      </div>
    );
  }

  // Pas encore d'expérience : le premier test du fichier est proposé.
  const photoReady = photo !== null && photo.mediaId !== null;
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
  // Aperçu des bras : mêmes parts que le corps qui sera envoyé.
  const proposed = buildFirstTestExperiment({ key: 'apercu', name: 'apercu', minDays: 7, minPerArm: 400, presentations: { a: presentationId, b: photoReady ? 'b' : null, c: 'c' } }).arms;

  /** Publie un brouillon si le rôle le peut ; sinon le laisse en brouillon (le lancement le dira). */
  const publishIfDraft = async (item: PresentationWire): Promise<PresentationWire> => {
    if (item.status !== 'draft' || !rights.publish) return item;
    return (await upsellApi.presentations.publish(item.id, { expectedUpdatedAt: item.updatedAt })).presentation;
  };

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (reason !== null) return;
    setBusy(true);
    setFailure(null);
    let stage: 'b' | 'c' | 'experience' = 'c';
    try {
      // Bras C : même carte que A, titre « pour vous ou pour offrir ». Créé ici s'il manque.
      const config = UPSELL_FIRST_TEST.variants.c;
      const draftOpen =
        open ??
        (
          await upsellApi.presentations.create({
            offerId,
            name: config.name,
            template: config.template,
            placement: 'step2_inline',
            content: firstTestVariantContent('c'),
            style: { ...UPSELL_DEFAULT_STYLE },
          })
        ).presentation;
      const readyOpen = await publishIfDraft(draftOpen);
      // Bras B : seulement avec son image (le serveur refuse de publier une carte avec photo sans image).
      stage = 'b';
      const readyPhoto = photoReady && photo ? await publishIfDraft(photo) : null;
      stage = 'experience';
      const body = buildFirstTestExperiment({
        key: key.trim(),
        name: name.trim(),
        minDays: days,
        minPerArm: perArm,
        presentations: { a: presentationId, b: readyPhoto?.id ?? null, c: readyOpen.id },
      });
      const created = await upsellApi.experiments.create(body);
      go({ ...here, step: 4, experiment: created.experiment.id });
    } catch (error) {
      const text = failureText(error);
      setFailure(stage === 'experience' ? text : `${upsellExtraText('upsell.plus.assistant.experience.publication', { bras: UPSELL_FIRST_TEST.variants[stage].key })} ${text}`);
      // Ce qui a été créé ou publié avant l'échec est en base : on le relit.
      setAttempt((value) => value + 1);
    } finally {
      setBusy(false);
    }
  };

  const armLabel = (arm: ArmInput): string => (arm.isControl ? upsellExtraText('upsell.plus.assistant.experience.bras.temoin') : upsellExtraText('upsell.plus.assistant.experience.bras', { cle: arm.key.toUpperCase(), nom: arm.label }));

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
          {proposed.map((arm) => (
            <li key={arm.key}>
              {armLabel(arm)} · {upsellExtraText('upsell.plus.assistant.experience.part', { pct: formatPart(arm.baseWeightBp) })}
            </li>
          ))}
        </ul>
        {!photoReady ? (
          <div className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-amber-900" role="status" data-testid="assistant-bras-b-manque">
            <p>{upsellExtraText('upsell.plus.assistant.experience.b.manque')}</p>
            <p className="mt-1">
              <Link href={stepTwo} className="font-medium underline underline-offset-2">
                {upsellExtraText('upsell.plus.assistant.experience.b.etape2')}
              </Link>
            </p>
          </div>
        ) : null}
        <p>
          {upsellText('upsell.experience.reglage.bascule')} : {upsellExtraText('upsell.plus.assistant.experience.bascule_non')}
        </p>
        <p>
          {upsellText('upsell.experience.reglage.temoin')} : {upsellExtraText('upsell.plus.assistant.experience.part', { pct: UPSELL_FIRST_TEST.experiment.holdoutPct })}
        </p>
        <p className="text-stone-500">{upsellText('upsell.experience.reglage.duree_inconnue')}</p>
        <p className="text-stone-500">{upsellExtraText(rights.publish ? 'upsell.plus.assistant.experience.publie_bc' : 'upsell.plus.assistant.experience.brouillons_bc')}</p>
      </section>

      {failure ? <Failure text={failure} /> : null}
      <div className="flex flex-wrap items-center gap-3">
        <button type="submit" className={PRIMARY} disabled={busy || reason !== null || !rights.write} data-testid="assistant-continuer">
          {busy ? upsellText('upsell.commun.action.en_cours') : photoReady ? upsellText('upsell.commun.action.continuer') : upsellExtraText('upsell.plus.assistant.experience.continuer_sans_b')}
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
  // CO-35 — une carte avec photo sans image ne peut pas être publiée : le lancement le dit en clair.
  const withoutImage = shown.filter((arm) => {
    const detail = presentations.find((entry) => entry.presentation.id === arm.presentationId);
    return detail !== undefined && detail.presentation.template === 'carte_photo' && detail.presentation.mediaId === null;
  });
  const shownPct = shown.reduce((sum, arm) => sum + arm.baseWeightBp, 0) / 100;
  const controlPct = control.reduce((sum, arm) => sum + arm.baseWeightBp, 0) / 100;

  const checks: Array<{ id: string; label: string; ok: boolean; blocking: boolean }> = [
    { id: 'serveur', label: upsellText('upsell.assistant.controle.serveur'), ok: serverOn, blocking: true },
    { id: 'unique', label: upsellText('upsell.assistant.controle.unique'), ok: otherRunning === null, blocking: true },
    { id: 'stock', label: upsellText('upsell.assistant.controle.stock'), ok: offer.offer.status !== 'archived' && variant !== undefined && stockOut !== true, blocking: true },
    { id: 'presentations', label: upsellText('upsell.assistant.controle.presentations'), ok: allPublished, blocking: true },
    ...(withoutImage.length > 0
      ? [{ id: 'image', label: upsellExtraText('upsell.plus.assistant.controle.image', { bras: withoutImage.map((arm) => arm.key.toUpperCase()).join(', ') }), ok: false, blocking: true }]
      : []),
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
              {arm.isControl ? upsellText('upsell.experience.temoin') : arm.label} · {upsellExtraText('upsell.plus.assistant.experience.part', { pct: formatPart(arm.baseWeightBp) })}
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
