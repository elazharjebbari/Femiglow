/**
 * UpsellSlot — le SEUL composant de l'upsell importé par l'étape 2 (UPS-037).
 * docs/upsell-duo/04-experience-cliente/composants.md §2.
 *
 * Il branche tout : l'état vient de `use-upsell`, le rendu d'un gabarit pur.
 *  - Rien à montrer (service coupé, témoin, pas de réponse du serveur, texte
 *    manquant) : `null`. Aucun nœud, aucune classe : l'étape 2 est celle
 *    d'aujourd'hui.
 *  - Conteneur replié tant que la ville n'est pas connue : hauteur nulle,
 *    `inert`, `aria-hidden`. Une fois ouverte, la carte ne se referme plus
 *    pendant la visite (pas de mise en page qui rebondit), sauf refus de la
 *    ligne par le serveur.
 *  - Une erreur de rendu d'un gabarit est attrapée : rien n'est affiché, un
 *    journal est écrit, le formulaire continue — et rien n'est facturé.
 *  - Une seule zone `aria-live` polie, vide au repos.
 *
 * Aucun texte, aucun prix, aucune couleur ici : les textes viennent de la
 * présentation, les montants passent par `UpsellPrice`, la devise est celle du
 * formulaire (AR12), les couleurs sont dans la feuille de la carte.
 */
'use client';

import {
  Component,
  Fragment,
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  type ComponentType,
  type ErrorInfo,
  type ReactNode,
} from 'react';

import { useWizardTranslation } from '@/lib/checkout/i18n/use-wizard-translation';
import { useWizardStore } from '@/lib/checkout/state/wizard-store';
import { cn } from '@/lib/utils/cn';
import { blockUpsell, logUpsellClient } from '@/lib/upsell/client';
import { resolveContent, type UpsellResolvedBlock } from '@/lib/upsell/content';
import { UPSELL_BLOCK_KEYS, UPSELL_LOG, type UpsellBlockKey, type UpsellLogName } from '@/lib/upsell/contracts';

import { UpsellPrice, type UpsellPriceFormat } from './UpsellPrice';
import { BasculeDuo } from './templates/BasculeDuo';
import { CarteCase } from './templates/CarteCase';
import { CartePhoto } from './templates/CartePhoto';
import { LigneDiscrete } from './templates/LigneDiscrete';
import type { ResolvedBlocks, UpsellTemplateProps } from './templates/types';
import { useUpsell, type UpsellSlotPlacement } from './use-upsell';

export interface UpsellSlotProps {
  /** Seul emplacement de la version 1. */
  placement: UpsellSlotPlacement;
  /** `AddressStepV2` passe `cityKnown`. */
  open: boolean;
  /** `AddressStepV2` passe `submitting` : la carte se fige pendant l'envoi. */
  disabled?: boolean;
}

/** Gabarit → composant. Un gabarit absent de cette table n'est pas rendu. */
const TEMPLATES: Readonly<Record<string, ComponentType<UpsellTemplateProps> | undefined>> = {
  carte_case: CarteCase,
  carte_photo: CartePhoto,
  bascule_duo: BasculeDuo,
  ligne_discrete: LigneDiscrete,
};

const SIGN = '+';

/**
 * Un bloc résolu → nœuds React. Un montant devient un `<UpsellPrice>` ; un
 * « + » écrit juste devant lui entre dans le même `<bdi>` (il reste devant en
 * arabe). Ville, prénom, nombre : texte isolé par `<bdi>`.
 */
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
      nodes.push(
        <UpsellPrice key={index} cents={segment.cents} format={format} sign={signed ? SIGN : null} size={size} />,
      );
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

/** Mots du bloc `prix_reference` sans le montant (« au lieu de ») : lus, non affichés. */
function referencePrefix(block: UpsellResolvedBlock | undefined): string {
  if (!block) return '';
  return block.segments
    .map((segment) => (segment.type === 'text' ? segment.text : ''))
    .join(' ')
    .replace(/\s+/gu, ' ')
    .trim();
}

interface BoundaryProps {
  onError(error: unknown): void;
  children: ReactNode;
}

/**
 * Barrière d'erreur de la carte : un gabarit qui lève ne casse pas le
 * formulaire (G6). Elle est montée avec une clé par carte : une carte saine
 * n'hérite pas d'une erreur passée.
 */
class UpsellBoundary extends Component<BoundaryProps, { failed: boolean }> {
  override state = { failed: false };

  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true };
  }

  override componentDidCatch(error: Error, _info: ErrorInfo): void {
    this.props.onError(error);
  }

  override render(): ReactNode {
    return this.state.failed ? null : this.props.children;
  }
}

export function UpsellSlot({ placement, open, disabled = false }: UpsellSlotProps) {
  // Une fois ouverte, la carte le reste : effacer la ville ne la referme pas.
  const opened = useRef(false);
  if (open) opened.current = true;
  const isOpen = opened.current;

  const view = useUpsell(placement, { open: isOpen });
  const { t, language } = useWizardTranslation();
  const leadId = useWizardStore((state) => state.leadId);
  const inputId = useId();

  const shown = view.status !== 'off';
  const presentation = shown ? view.presentation : null;
  const variables = shown ? view.variables : null;
  const Template = presentation ? TEMPLATES[presentation.template] : undefined;

  const priceFormat = useMemo<UpsellPriceFormat>(
    () => ({ currency: t.cartRecap.currency, language }),
    [t.cartRecap.currency, language],
  );

  const content = useMemo(
    () =>
      presentation && variables && Template
        ? resolveContent(presentation.content, language, variables, presentation.template)
        : null,
    [presentation, variables, Template, language],
  );

  const blocks = useMemo<ResolvedBlocks | null>(() => {
    if (!content || !content.ok) return null;
    const rendered: ResolvedBlocks = {};
    for (const key of UPSELL_BLOCK_KEYS) {
      const block = content.blocks[key];
      // `prix_reference` : le gabarit écrit lui-même le prix barré, avec ses mots en préfixe lu.
      if (!block || block.empty || key === 'prix_reference') continue;
      rendered[key] = renderBlock(block, key, priceFormat);
    }
    return rendered;
  }, [content, priceFormat]);

  // Carte impossible à rendre : journal, et plus rien n'est composé pour la fiche.
  const failure: UpsellLogName | null = !presentation
    ? null
    : !Template
      ? UPSELL_LOG.templateUnknown
      : content && !content.ok
        ? UPSELL_LOG.contentMissing
        : null;
  const presentationId = presentation?.presentationId ?? null;
  const template = presentation?.template ?? null;
  useEffect(() => {
    if (failure === null) return;
    logUpsellClient('error', failure, { leadId, presentationId, template, language });
    if (leadId) blockUpsell(leadId, failure);
  }, [failure, leadId, presentationId, template, language]);

  const onRenderError = useCallback(
    (error: unknown) => {
      logUpsellClient('error', UPSELL_LOG.renderFailed, {
        leadId,
        presentationId,
        template,
        error: error instanceof Error ? error.name : 'unknown',
      });
      if (leadId) blockUpsell(leadId, UPSELL_LOG.renderFailed);
    },
    [leadId, presentationId, template],
  );

  const onMediaError = useCallback(() => {
    // Niveau « info » dans le dossier ; le navigateur n'a que l'avertissement.
    logUpsellClient('warn', UPSELL_LOG.mediaFailed, { leadId, presentationId });
  }, [leadId, presentationId]);

  if (view.status === 'off' || !presentation || !Template || !blocks || !content || !content.ok) return null;

  const unavailable = view.status === 'unavailable';
  const collapsed = !isOpen || unavailable;
  const state = unavailable ? 'unavailable' : !isOpen ? 'hidden' : view.selected ? 'selected' : 'idle';
  const referenceBlock = content.blocks.prix_reference;
  const referenceCents =
    referenceBlock && !referenceBlock.empty && view.variables.prix_reference !== null
      ? view.variables.prix_reference
      : null;

  return (
    <div
      data-testid="wizard-upsell"
      data-upsell-state={state}
      data-upsell-sync={view.sync}
      data-upsell-price={view.priceCase}
      data-upsell-viewed={view.exposed ? 'true' : 'false'}
      data-template={presentation.template}
      data-arm={view.meta.armId}
      {...(collapsed ? { inert: '' as unknown as boolean, 'aria-hidden': true } : {})}
    >
      <div
        className={cn(
          'grid transition-[grid-template-rows,opacity] duration-[240ms] ease-out motion-reduce:transition-none',
          // Ouverte : 4 px de marge autour de la carte, pour que l'anneau de focus ne soit pas rogné.
          collapsed ? 'grid-rows-[0fr] opacity-0' : '-m-1 grid-rows-[1fr] opacity-100',
        )}
      >
        <div className={cn('min-h-0 overflow-hidden', !collapsed && 'p-1')}>
          <UpsellBoundary key={`${presentation.presentationId}:${language}`} onError={onRenderError}>
            <Template
              blocks={blocks}
              srReferencePrefix={referencePrefix(referenceBlock)}
              amounts={{ offerCents: view.variables.prix, referenceCents }}
              priceFormat={priceFormat}
              style={presentation.style}
              media={presentation.media}
              selected={view.selected}
              disabled={disabled || unavailable}
              onToggle={view.toggle}
              inputId={inputId}
              viewRef={view.viewRef}
              onMediaError={onMediaError}
            />
          </UpsellBoundary>
        </div>
      </div>
      <p className="sr-only" aria-live="polite" aria-atomic="true">
        {view.announcement}
      </p>
    </div>
  );
}
