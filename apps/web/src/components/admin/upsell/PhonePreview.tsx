/**
 * Aperçu d'une présentation tel que la cliente le verra (UPS-050).
 * docs/upsell-duo/05-back-office/editeur-presentation.md §7.
 *
 *  - Les gabarits rendus sont CEUX du formulaire
 *    (`src/components/checkout/upsell/templates`), pas une imitation : le
 *    contenu passe par `resolveContent`, les montants par `UpsellPrice`.
 *  - Le rendu se fait dans un cadre isolé (`<iframe>`) de 270 px de large : la
 *    feuille de la carte change à 640 px de large D'ÉCRAN ; dans la page de
 *    l'admin (écran large) la carte prendrait sa forme d'ordinateur. Dans le
 *    cadre, elle a sa forme de téléphone, et sa hauteur se mesure pour de bon.
 *  - Hauteur (règle A3, décision CO-15) : la carte décochée est mesurée en
 *    français et en arabe, avec et sans code ; la plus haute est rendue à
 *    l'éditeur par `onMeasure`.
 *  - Valeurs d'exemple (AR27, AR28, AR30) : avec code 59 / 99 barré, sans code
 *    99 / 199 barré, lues sur la ligne de l'offre. Même calcul que
 *    `POST /api/admin/upsell/preview`.
 *
 * Aucun réglage ne coche la case d'avance (D01) : l'état « Cochée » est un
 * état de l'aperçu, jamais une donnée de la présentation.
 */
'use client';

import {
  Fragment,
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ComponentType,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';

import { BasculeDuo } from '@/components/checkout/upsell/templates/BasculeDuo';
import { CarteCase } from '@/components/checkout/upsell/templates/CarteCase';
import { CartePhoto } from '@/components/checkout/upsell/templates/CartePhoto';
import { LigneDiscrete } from '@/components/checkout/upsell/templates/LigneDiscrete';
import type {
  ResolvedBlocks,
  UpsellTemplateMedia,
  UpsellTemplateProps,
} from '@/components/checkout/upsell/templates/types';
import { UpsellPrice, type UpsellPriceFormat } from '@/components/checkout/upsell/UpsellPrice';
import { getWizardDictionary } from '@/lib/checkout/i18n/dictionary';
import { resolveContent, type UpsellResolvedBlock } from '@/lib/upsell/content';
import {
  UPSELL_BLOCK_KEYS,
  UPSELL_CONTENT_LOCALES,
  UPSELL_PRICE_CASES,
  type UpsellBlockKey,
  type UpsellContent,
  type UpsellContentLocale,
  type UpsellOfferLine,
  type UpsellPriceCase,
  type UpsellStyle,
  type UpsellTemplate,
  type UpsellVariables,
} from '@/lib/upsell/contracts';

import { upsellText, upsellExtraText } from './texts';

/** Largeur de la carte dans l'étape 2 d'un téléphone : celle pour laquelle elle est dessinée. */
export const UPSELL_PREVIEW_WIDTH = 270;

/** Hauteur maximale de la carte décochée, par gabarit (règle A3 : 76 px, 88 avec photo). */
export const UPSELL_PREVIEW_HEIGHT_LIMITS: Readonly<Record<UpsellTemplate, number>> = {
  carte_case: 76,
  carte_photo: 88,
  bascule_duo: 76,
  ligne_discrete: 76,
};

/**
 * Valeurs d'exemple quand l'offre ou le prix du kit ne sont pas connus :
 * celles du référentiel (`prix.avec_code`, `prix.sans_code`).
 */
export const UPSELL_PREVIEW_EXAMPLE = {
  kitCents: 19900,
  kitWithCodeCents: 9900,
  offerCents: 9900,
  offerWithCodeCents: 5900,
  ville: 'Casablanca',
  prenom: 'Salma',
} as const;

/** Gabarit → composant du formulaire. */
const TEMPLATES: Readonly<Record<UpsellTemplate, ComponentType<UpsellTemplateProps>>> = {
  carte_case: CarteCase,
  carte_photo: CartePhoto,
  bascule_duo: BasculeDuo,
  ligne_discrete: LigneDiscrete,
};

export type UpsellPreviewOfferLine = Pick<
  UpsellOfferLine,
  'quantity' | 'unitPriceCents' | 'unitPriceWithCodeCents' | 'compareAtUnitPriceCents' | 'compareAtSource'
>;

export interface UpsellPreviewVariablesOptions {
  /** Prix affiché du kit sans code (défaut : 199 MAD d'exemple). */
  kitCents?: number;
  /** Faux : prénom et ville inconnus, pour voir la phrase de repli. */
  nameKnown?: boolean;
}

/**
 * Valeurs des variables pour un cas de prix. Même calcul que l'aperçu du
 * serveur (`/api/admin/upsell/preview`) : prix de l'offre selon le code, prix de
 * référence = prix net du kit payé (AR19) ou prix fixe de la ligne.
 */
export function previewVariables(
  line: UpsellPreviewOfferLine | null | undefined,
  priceCase: UpsellPriceCase,
  options: UpsellPreviewVariablesOptions = {},
): UpsellVariables {
  const withCode = priceCase === 'with_code';
  const quantity = line?.quantity ?? 1;
  const unit = line
    ? withCode
      ? (line.unitPriceWithCodeCents ?? line.unitPriceCents)
      : line.unitPriceCents
    : withCode
      ? UPSELL_PREVIEW_EXAMPLE.offerWithCodeCents
      : UPSELL_PREVIEW_EXAMPLE.offerCents;
  const mainNet = withCode ? UPSELL_PREVIEW_EXAMPLE.kitWithCodeCents : (options.kitCents ?? UPSELL_PREVIEW_EXAMPLE.kitCents);
  const candidate = line && line.compareAtSource === 'fixed' ? line.compareAtUnitPriceCents : mainNet;
  const reference = candidate !== null && candidate > unit ? candidate : null;
  const prix = unit * quantity;
  const total = mainNet + prix;
  const kits = 1 + quantity;
  const known = options.nameKnown !== false;
  return {
    prix,
    prix_reference: reference === null ? null : reference * quantity,
    economie: reference === null ? null : (reference - unit) * quantity,
    total,
    prix_par_kit: total % kits === 0 ? total / kits : Math.floor(total / kits),
    nb_kits: kits,
    ville: known ? UPSELL_PREVIEW_EXAMPLE.ville : null,
    prenom: known ? UPSELL_PREVIEW_EXAMPLE.prenom : null,
    taux_prise: null,
  };
}

/** Devise et langue du formulaire pour une langue de contenu (AR12, AR29). */
export function previewPriceFormat(locale: UpsellContentLocale): UpsellPriceFormat {
  return { currency: getWizardDictionary(locale).cartRecap.currency, language: locale };
}

// ─── Rendu d'un bloc : comme `UpsellSlot` ────────────────────────────────────
// `UpsellSlot` n'exporte pas ces deux fonctions ; elles sont reprises ici à
// l'identique (un « + » écrit devant un montant entre dans son `<bdi>`).

const SIGN = '+';

function renderBlock(block: UpsellResolvedBlock, key: UpsellBlockKey, format: UpsellPriceFormat): ReactNode {
  const size = key === 'prix' ? 'offer' : 'inline';
  const nodes: ReactNode[] = [];
  block.segments.forEach((segment, index) => {
    const next = block.segments[index + 1];
    if (segment.type === 'text') {
      const signed = next?.type === 'amount' && segment.text.endsWith(SIGN);
      const text = signed ? segment.text.slice(0, -SIGN.length) : segment.text;
      if (text !== '') nodes.push(<Fragment key={index}>{text}</Fragment>);
      return;
    }
    if (segment.type === 'amount') {
      const previous = block.segments[index - 1];
      const signed = previous?.type === 'text' && previous.text.endsWith(SIGN);
      nodes.push(<UpsellPrice key={index} cents={segment.cents} format={format} sign={signed ? SIGN : null} size={size} />);
      return;
    }
    if (segment.type === 'value') {
      nodes.push(<bdi key={index}>{segment.text}</bdi>);
      return;
    }
    nodes.push(<Fragment key={index}>{segment.raw}</Fragment>);
  });
  return nodes.length === 0 ? null : nodes;
}

function referencePrefix(block: UpsellResolvedBlock | undefined): string {
  if (!block) return '';
  return block.segments
    .map((segment) => (segment.type === 'text' ? segment.text : ''))
    .join(' ')
    .replace(/\s+/gu, ' ')
    .trim();
}

// ─── La carte ────────────────────────────────────────────────────────────────

export interface UpsellPreviewPresentation {
  template: UpsellTemplate;
  content: UpsellContent;
  style: UpsellStyle;
  /** `carte_photo` : image de la médiathèque telle que la page la servira. */
  media: UpsellTemplateMedia | null;
}

export interface UpsellPreviewCardProps {
  presentation: UpsellPreviewPresentation;
  locale: UpsellContentLocale;
  variables: UpsellVariables;
  selected: boolean;
  onToggle?(next: boolean): void;
  /** Reçoit la racine du gabarit (pour la mesure). */
  rootRef?(element: HTMLElement | null): void;
  /** Faux : la carte ne répond pas (planche, mesure). */
  interactive?: boolean;
}

/**
 * Une carte, rendue par le vrai gabarit, dans sa langue (`dir`, `lang`).
 * Contenu incomplet : le site n'afficherait rien ; l'aperçu le dit.
 */
export function UpsellPreviewCard({
  presentation,
  locale,
  variables,
  selected,
  onToggle,
  rootRef,
  interactive = true,
}: UpsellPreviewCardProps) {
  const inputId = useId();
  const format = useMemo(() => previewPriceFormat(locale), [locale]);
  const content = useMemo(
    () => resolveContent(presentation.content, locale, variables, presentation.template),
    [presentation.content, presentation.template, locale, variables],
  );
  const Template = TEMPLATES[presentation.template];
  const dir = locale === 'ar' ? 'rtl' : 'ltr';

  if (!content.ok) {
    return (
      <div
        dir="ltr"
        lang="fr"
        data-testid="upsell-preview-missing"
        data-locale={locale}
        className="rounded-md border border-dashed border-stone-300 bg-stone-50 px-3 py-3 text-xs text-stone-600"
      >
        {upsellExtraText('upsell.plus.editeur.apercu.manquant', {
          langue: upsellText(`upsell.editeur.langue.${locale}`),
          blocs: content.missingBlocks.map((key) => upsellText(`upsell.editeur.bloc.${key}`)).join(', ') || '—',
        })}
      </div>
    );
  }

  const blocks: ResolvedBlocks = {};
  for (const key of UPSELL_BLOCK_KEYS) {
    const block = content.blocks[key];
    // `prix_reference` : le gabarit écrit lui-même le prix barré, avec ses mots en préfixe lu.
    if (!block || block.empty || key === 'prix_reference') continue;
    blocks[key] = renderBlock(block, key, format);
  }
  const referenceBlock = content.blocks.prix_reference;
  const referenceCents = referenceBlock && !referenceBlock.empty && variables.prix_reference !== null ? variables.prix_reference : null;

  // Planche, mesure, vignette : la carte garde son aspect normal, mais ne répond ni au doigt ni au clavier.
  const still = interactive ? {} : { inert: '' as unknown as boolean, style: { pointerEvents: 'none' as const } };

  return (
    <div
      dir={dir}
      lang={locale}
      data-testid="upsell-preview-card"
      data-locale={locale}
      data-template={presentation.template}
      data-selected={selected ? 'true' : 'false'}
      {...still}
    >
      <Template
        blocks={blocks}
        srReferencePrefix={referencePrefix(referenceBlock)}
        amounts={{ offerCents: variables.prix, referenceCents }}
        priceFormat={format}
        style={presentation.style}
        media={presentation.template === 'carte_photo' ? presentation.media : null}
        selected={selected}
        disabled={false}
        onToggle={(next) => onToggle?.(next)}
        inputId={inputId}
        viewRef={rootRef}
      />
    </div>
  );
}

// ─── Cadre isolé ─────────────────────────────────────────────────────────────

const FRAME_DOCUMENT = '<!doctype html><html><head><meta charset="utf-8"></head><body></body></html>';
const STYLE_SELECTOR = 'link[rel="stylesheet"], style';
const COPIED = 'data-upsell-preview-style';

/** Recopie les feuilles de style de la page dans le cadre, et les garde à jour. */
function mirrorStyles(source: Document, target: Document): () => void {
  const sync = () => {
    target.head.querySelectorAll(`[${COPIED}]`).forEach((node) => node.remove());
    source.head.querySelectorAll(STYLE_SELECTOR).forEach((node) => {
      const copy = target.importNode(node, true) as Element;
      copy.setAttribute(COPIED, '');
      target.head.appendChild(copy);
    });
  };
  sync();
  target.documentElement.className = source.documentElement.className;
  target.body.className = source.body.className;
  target.body.style.margin = '0';
  target.body.style.minHeight = '0';
  target.body.style.background = 'transparent';
  if (typeof MutationObserver === 'undefined') return () => undefined;
  // Les feuilles arrivent parfois après la page (découpage du code) : on suit l'en-tête.
  const observer = new MutationObserver(sync);
  observer.observe(source.head, { childList: true });
  return () => observer.disconnect();
}

interface PreviewFrameProps {
  title: string;
  width: number;
  /** Cadre de mesure : hors de l'écran, hors de la lecture et du clavier, mais mis en page. */
  offscreen?: boolean;
  /** Cadre de décor (vignette) : hors du clavier. */
  inert?: boolean;
  /** Appelé après chaque rendu et chaque changement de taille du contenu, avec sa hauteur en px. */
  onLayout?(height: number): void;
  testId?: string;
  children: ReactNode;
}

/**
 * Un document à part, de la largeur d'un téléphone. Son contenu est rendu par
 * React (portail) : il réagit comme le reste de l'éditeur.
 */
function PreviewFrame({ title, width, offscreen = false, inert = false, onLayout, testId, children }: PreviewFrameProps) {
  const frameRef = useRef<HTMLIFrameElement | null>(null);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const [body, setBody] = useState<HTMLElement | null>(null);
  const [height, setHeight] = useState(0);
  const layoutRef = useRef(onLayout);
  layoutRef.current = onLayout;

  const attach = useCallback(() => {
    const target = frameRef.current?.contentDocument;
    if (!target || !target.body) return;
    setBody((current) => (current === target.body ? current : target.body));
  }, []);

  // Le document du cadre peut être déjà prêt (jsdom, cache) ou arriver avec `load`.
  useEffect(() => {
    attach();
  }, [attach]);

  useEffect(() => {
    if (!body) return undefined;
    return mirrorStyles(document, body.ownerDocument);
  }, [body]);

  const report = useCallback(() => {
    const root = rootRef.current;
    if (!body || !root) return;
    const next = Math.ceil(root.getBoundingClientRect().height);
    setHeight((current) => (current === next ? current : next));
    layoutRef.current?.(next);
  }, [body]);

  // Après chaque rendu : le contenu a pu changer de hauteur.
  useEffect(() => {
    report();
  });

  useEffect(() => {
    if (!body) return undefined;
    const view = body.ownerDocument.defaultView;
    const fonts = (body.ownerDocument as Document & { fonts?: { ready?: Promise<unknown> } }).fonts;
    let alive = true;
    // Les polices changent la hauteur des lignes : on remesure quand elles sont là.
    void fonts?.ready?.then(() => {
      if (alive) report();
    });
    const Observer = view?.ResizeObserver ?? (typeof ResizeObserver === 'undefined' ? undefined : ResizeObserver);
    const observer = Observer ? new Observer(() => report()) : null;
    observer?.observe(body);
    if (rootRef.current) observer?.observe(rootRef.current);
    return () => {
      alive = false;
      observer?.disconnect();
    };
  }, [body, report]);

  return (
    <iframe
      ref={frameRef}
      title={title}
      srcDoc={FRAME_DOCUMENT}
      onLoad={attach}
      data-testid={testId}
      width={width}
      height={Math.max(height, 1)}
      tabIndex={offscreen || inert ? -1 : undefined}
      aria-hidden={offscreen ? true : undefined}
      style={
        offscreen
          ? { position: 'absolute', insetInlineStart: -10000, top: 0, width, height: 1200, border: 0, visibility: 'hidden' }
          : { display: 'block', width, height: Math.max(height, 1), border: 0 }
      }
    >
      {body
        ? createPortal(
            // `flow-root` : les marges du contenu comptent dans la hauteur mesurée.
            <div ref={rootRef} style={{ display: 'flow-root' }}>
              {children}
            </div>,
            body,
          )
        : null}
    </iframe>
  );
}

// ─── Vignette (liste des présentations) ──────────────────────────────────────

export interface UpsellPreviewThumbnailProps {
  presentation: UpsellPreviewPresentation;
  offerLine?: UpsellPreviewOfferLine | null;
  /** Largeur affichée ; la carte est rendue à 270 px puis réduite. */
  width?: number;
  title: string;
}

/** La carte décochée, en français, avec code : rendue à sa vraie largeur, puis réduite. */
export function UpsellPreviewThumbnail({ presentation, offerLine = null, width = 180, title }: UpsellPreviewThumbnailProps) {
  const [height, setHeight] = useState(0);
  const scale = width / UPSELL_PREVIEW_WIDTH;
  const onLayout = useCallback((next: number) => {
    setHeight((current) => (current === next ? current : next));
  }, []);
  return (
    <div
      data-testid="upsell-preview-thumbnail"
      aria-hidden="true"
      style={{ width, height: Math.max(1, Math.ceil(height * scale)), overflow: 'hidden', pointerEvents: 'none' }}
    >
      <div style={{ width: UPSELL_PREVIEW_WIDTH, transform: `scale(${scale})`, transformOrigin: 'top left' }}>
        <PreviewFrame title={title} width={UPSELL_PREVIEW_WIDTH} onLayout={onLayout} inert>
          <UpsellPreviewCard
            presentation={presentation}
            locale="fr"
            variables={previewVariables(offerLine, 'with_code')}
            selected={false}
            interactive={false}
          />
        </PreviewFrame>
      </div>
    </div>
  );
}

// ─── Mesure de la hauteur (A3) ───────────────────────────────────────────────

export interface UpsellPreviewMeasureCase {
  locale: UpsellContentLocale;
  priceCase: UpsellPriceCase;
  /** Hauteur de la carte décochée, en px ; nul si la carte ne s'affiche pas. */
  height: number | null;
}

export interface UpsellPreviewMeasure {
  template: UpsellTemplate;
  /** La plus haute des cartes mesurées ; nul tant que rien n'a pu être mesuré. */
  maxHeight: number | null;
  /** Plafond du gabarit : 76 px, 88 pour `carte_photo`. */
  limit: number;
  cases: UpsellPreviewMeasureCase[];
}

const defaultMeasureElement = (element: HTMLElement): number => Math.round(element.getBoundingClientRect().height);

const MEASURE_CASES: ReadonlyArray<{ locale: UpsellContentLocale; priceCase: UpsellPriceCase }> = UPSELL_CONTENT_LOCALES.flatMap(
  (locale) => UPSELL_PRICE_CASES.map((priceCase) => ({ locale, priceCase })),
);

interface HeightProbeProps {
  presentation: UpsellPreviewPresentation;
  offerLine: UpsellPreviewOfferLine | null;
  kitCents?: number;
  measureElement(element: HTMLElement): number;
  onMeasure(measure: UpsellPreviewMeasure): void;
}

/** Les quatre cartes décochées (fr, ar × avec et sans code), rendues à 270 px, hors de l'écran. */
function HeightProbe({ presentation, offerLine, kitCents, measureElement, onMeasure }: HeightProbeProps) {
  const roots = useRef(new Map<string, HTMLElement>());
  const last = useRef('');
  const template = presentation.template;

  const onLayout = useCallback(() => {
    const cases = MEASURE_CASES.map(({ locale, priceCase }) => {
      const element = roots.current.get(`${locale}:${priceCase}`);
      const height = element ? measureElement(element) : null;
      return { locale, priceCase, height: height !== null && height > 0 ? height : null };
    });
    const heights = cases.flatMap((entry) => (entry.height === null ? [] : [entry.height]));
    const measure: UpsellPreviewMeasure = {
      template,
      maxHeight: heights.length === 0 ? null : Math.max(...heights),
      limit: UPSELL_PREVIEW_HEIGHT_LIMITS[template],
      cases,
    };
    const signature = JSON.stringify(measure);
    if (signature === last.current) return;
    last.current = signature;
    onMeasure(measure);
  }, [measureElement, onMeasure, template]);

  return (
    <PreviewFrame
      title={upsellText('upsell.editeur.apercu')}
      width={UPSELL_PREVIEW_WIDTH}
      offscreen
      onLayout={onLayout}
      testId="upsell-preview-probe"
    >
      {MEASURE_CASES.map(({ locale, priceCase }) => (
        <div key={`${locale}:${priceCase}`} style={{ width: UPSELL_PREVIEW_WIDTH, marginBottom: 8 }}>
          <UpsellPreviewCard
            presentation={presentation}
            locale={locale}
            variables={previewVariables(offerLine, priceCase, { kitCents })}
            selected={false}
            interactive={false}
            rootRef={(element) => {
              if (element) roots.current.set(`${locale}:${priceCase}`, element);
              else roots.current.delete(`${locale}:${priceCase}`);
            }}
          />
        </div>
      ))}
    </PreviewFrame>
  );
}

// ─── L'étape 2 réduite à l'essentiel ─────────────────────────────────────────

interface StepMockProps {
  presentation: UpsellPreviewPresentation;
  locale: UpsellContentLocale;
  priceCase: UpsellPriceCase;
  selected: boolean;
  variables: UpsellVariables;
  onToggle?(next: boolean): void;
  interactive: boolean;
}

/**
 * La carte à sa place : sous la ville et l'adresse, au-dessus du total et du
 * bouton. Les libellés sont ceux du dictionnaire du formulaire.
 */
function StepMock({ presentation, locale, priceCase, selected, variables, onToggle, interactive }: StepMockProps) {
  const t = getWizardDictionary(locale);
  const format = previewPriceFormat(locale);
  const kitCents = variables.total - variables.prix;
  const totalCents = selected ? variables.total : kitCents;
  return (
    <div
      dir={locale === 'ar' ? 'rtl' : 'ltr'}
      lang={locale}
      data-testid="upsell-preview-step"
      data-locale={locale}
      data-price-case={priceCase}
      style={{ width: UPSELL_PREVIEW_WIDTH, background: 'var(--color-creme)', color: 'var(--color-encre)' }}
      className="space-y-2 pb-2 pt-2 text-start"
    >
      <p className="text-[15px] font-semibold leading-snug">{t.addressV2.title}</p>
      <div className="rounded-lg border border-stone-200 bg-white px-2.5 py-1.5">
        <p className="text-[10.5px] text-stone-500">{t.addressV2.cityLabel}</p>
        <p className="text-[13px]">{UPSELL_PREVIEW_EXAMPLE.ville}</p>
      </div>
      <div className="rounded-lg border border-stone-200 bg-white px-2.5 py-1.5">
        <p className="text-[10.5px] text-stone-500">{t.addressV2.addressLabel}</p>
        <p className="text-[13px]">&nbsp;</p>
      </div>
      <UpsellPreviewCard
        presentation={presentation}
        locale={locale}
        variables={variables}
        selected={selected}
        onToggle={onToggle}
        interactive={interactive}
      />
      <div className="flex items-baseline justify-between pt-1 text-[12px]">
        <span>{t.addressV2.totalLabel}</span>
        <strong className="text-[15px]" data-testid="upsell-preview-total">
          <UpsellPrice cents={totalCents} format={format} />
        </strong>
      </div>
      <div
        className="rounded-full px-3 py-2.5 text-center text-[13px] font-semibold"
        style={{ background: 'var(--color-action)', color: 'var(--color-creme)' }}
        aria-hidden="true"
      >
        {t.addressV2.ctaConfirm}
      </div>
    </div>
  );
}

// ─── Bascules ────────────────────────────────────────────────────────────────

interface SegmentProps<T extends string> {
  label: string;
  value: T;
  options: ReadonlyArray<{ value: T; label: string }>;
  onChange(next: T): void;
}

function Segment<T extends string>({ label, value, options, onChange }: SegmentProps<T>) {
  return (
    <div role="group" aria-label={label} className="inline-flex overflow-hidden rounded-md border border-stone-300 bg-white">
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          aria-pressed={option.value === value}
          onClick={() => onChange(option.value)}
          className={`px-2.5 py-1 text-xs font-medium ${
            option.value === value ? 'bg-stone-900 text-white' : 'text-stone-700 hover:bg-stone-50'
          }`}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

// ─── Aperçu ──────────────────────────────────────────────────────────────────

export interface PhonePreviewProps {
  presentation: UpsellPreviewPresentation;
  /** Première ligne de l'offre : ses deux prix donnent les valeurs d'exemple. */
  offerLine: UpsellPreviewOfferLine | null;
  /** Prix affiché du kit sans code, s'il est connu. */
  kitCents?: number;
  /** Mesure de la hauteur de la carte décochée (A3). */
  onMeasure?(measure: UpsellPreviewMeasure): void;
  /** Mesure d'un élément ; remplaçable dans les tests (jsdom ne met rien en page). */
  measureElement?(element: HTMLElement): number;
  /** Langue montrée au départ. */
  initialLocale?: UpsellContentLocale;
}

const usesName = (content: UpsellContent): boolean =>
  UPSELL_CONTENT_LOCALES.some((locale) =>
    UPSELL_BLOCK_KEYS.some((key) => /\{\{\s*(?:prenom|ville)\s*\}\}/u.test(content[locale]?.[key] ?? '')),
  );

export function PhonePreview({
  presentation,
  offerLine,
  kitCents,
  onMeasure,
  measureElement = defaultMeasureElement,
  initialLocale = 'fr',
}: PhonePreviewProps) {
  const [locale, setLocale] = useState<UpsellContentLocale>(initialLocale);
  const [selected, setSelected] = useState(false);
  const [priceCase, setPriceCase] = useState<UpsellPriceCase>('with_code');
  const [nameKnown, setNameKnown] = useState(true);
  const [showAll, setShowAll] = useState(false);
  const [measure, setMeasure] = useState<UpsellPreviewMeasure | null>(null);

  const withName = usesName(presentation.content);
  const variables = useMemo(
    () => previewVariables(offerLine, priceCase, { kitCents, nameKnown: nameKnown || !withName }),
    [offerLine, priceCase, kitCents, nameKnown, withName],
  );

  const measureRef = useRef(onMeasure);
  measureRef.current = onMeasure;
  const handleMeasure = useCallback((next: UpsellPreviewMeasure) => {
    setMeasure(next);
    measureRef.current?.(next);
  }, []);

  const frameTitle = upsellText('upsell.editeur.apercu');
  const tooHigh = measure !== null && measure.maxHeight !== null && measure.maxHeight > measure.limit;

  return (
    <div data-testid="upsell-phone-preview" className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <Segment<UpsellContentLocale>
          label={upsellText('upsell.editeur.apercu.langue')}
          value={locale}
          onChange={setLocale}
          options={[
            { value: 'fr', label: 'FR' },
            { value: 'ar', label: 'AR' },
          ]}
        />
        <Segment
          label={upsellExtraText('upsell.plus.editeur.apercu.etat')}
          value={selected ? 'on' : 'off'}
          onChange={(next) => setSelected(next === 'on')}
          options={[
            { value: 'off', label: upsellText('upsell.editeur.apercu.decochee') },
            { value: 'on', label: upsellText('upsell.editeur.apercu.cochee') },
          ]}
        />
        <Segment<UpsellPriceCase>
          label={upsellExtraText('upsell.plus.editeur.apercu.code')}
          value={priceCase}
          onChange={setPriceCase}
          options={[
            { value: 'with_code', label: upsellText('upsell.editeur.apercu.avec_code') },
            { value: 'no_code', label: upsellText('upsell.editeur.apercu.sans_code') },
          ]}
        />
        {withName ? (
          <Segment
            label={upsellText('upsell.editeur.variable.prenom')}
            value={nameKnown ? 'known' : 'unknown'}
            onChange={(next) => setNameKnown(next === 'known')}
            options={[
              { value: 'known', label: upsellExtraText('upsell.plus.editeur.apercu.prenom_connu') },
              { value: 'unknown', label: upsellExtraText('upsell.plus.editeur.apercu.prenom_inconnu') },
            ]}
          />
        ) : null}
        <button
          type="button"
          aria-pressed={showAll}
          onClick={() => setShowAll((current) => !current)}
          className={`rounded-md border px-2.5 py-1 text-xs font-medium ${
            showAll ? 'border-stone-900 bg-stone-900 text-white' : 'border-stone-300 bg-white text-stone-700 hover:bg-stone-50'
          }`}
        >
          {upsellText('upsell.editeur.apercu.tout_voir')}
        </button>
      </div>

      {showAll ? (
        <div className="flex flex-wrap gap-4" data-testid="upsell-preview-board">
          {UPSELL_CONTENT_LOCALES.flatMap((boardLocale) =>
            UPSELL_PRICE_CASES.flatMap((boardCase) =>
              [false, true].map((boardSelected) => {
                const caption = [
                  boardLocale === 'ar' ? 'AR' : 'FR',
                  upsellText(boardSelected ? 'upsell.editeur.apercu.cochee' : 'upsell.editeur.apercu.decochee'),
                  upsellText(boardCase === 'with_code' ? 'upsell.editeur.apercu.avec_code' : 'upsell.editeur.apercu.sans_code'),
                ].join(' · ');
                return (
                  <figure key={`${boardLocale}:${boardCase}:${String(boardSelected)}`} className="space-y-1">
                    <figcaption className="text-[11px] font-medium text-stone-500">{caption}</figcaption>
                    <div className="rounded-lg border border-stone-200 bg-white p-2">
                      <PreviewFrame title={`${frameTitle} — ${caption}`} width={UPSELL_PREVIEW_WIDTH} testId="upsell-preview-board-frame">
                        <UpsellPreviewCard
                          presentation={presentation}
                          locale={boardLocale}
                          variables={previewVariables(offerLine, boardCase, { kitCents, nameKnown: nameKnown || !withName })}
                          selected={boardSelected}
                          interactive={false}
                        />
                      </PreviewFrame>
                    </div>
                  </figure>
                );
              }),
            ),
          )}
        </div>
      ) : (
        <div className="mx-auto w-fit rounded-[28px] border-[8px] border-stone-800 bg-[var(--color-creme)] px-[10px] py-3 shadow-sm">
          <PreviewFrame title={frameTitle} width={UPSELL_PREVIEW_WIDTH} testId="upsell-preview-frame">
            <StepMock
              presentation={presentation}
              locale={locale}
              priceCase={priceCase}
              selected={selected}
              variables={variables}
              onToggle={setSelected}
              interactive
            />
          </PreviewFrame>
        </div>
      )}

      <HeightProbe
        presentation={presentation}
        offerLine={offerLine}
        kitCents={kitCents}
        measureElement={measureElement}
        onMeasure={handleMeasure}
      />

      <p
        data-testid="upsell-preview-height"
        data-over={tooHigh ? 'true' : 'false'}
        className={`text-center text-xs ${tooHigh ? 'font-semibold text-amber-800' : 'text-stone-600'}`}
      >
        {measure !== null && measure.maxHeight !== null
          ? `${tooHigh ? '▲ ' : ''}${upsellText('upsell.editeur.apercu.hauteur', { n: measure.maxHeight, max: measure.limit })}`
          : upsellExtraText('upsell.plus.editeur.apercu.hauteur_inconnue')}
      </p>
      <p className="text-center text-xs text-stone-500">{upsellText('upsell.editeur.apercu.exemple')}</p>
    </div>
  );
}
