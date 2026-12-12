/**
 * Panneau de conformité de l'éditeur de présentation (UPS-050).
 * docs/upsell-duo/05-back-office/editeur-presentation.md §8.
 *
 * Il AFFICHE des résultats, il ne juge pas : les règles de texte et de style
 * viennent de `src/lib/upsell/content-lint.ts` (le même fichier que le
 * serveur) ; les deux règles mesurées — hauteur `A3-hauteur`, image
 * `D9-image` — viennent de l'aperçu et de la médiathèque (décision CO-15).
 *
 * Trois groupes, dans cet ordre : erreurs (bloquantes), avertissements, règles
 * respectées (repliées). Signe ET mot, jamais la couleur seule.
 */
'use client';

import { UPSELL_LINT_RULES, type UpsellLintLevel } from '@/lib/upsell/content-lint';
import type { UpsellContentLocale, UpsellLocale } from '@/lib/upsell/contracts';

import type { UpsellPreviewMeasure } from './PhonePreview';
import { isUpsellTextKey, upsellExtraText, upsellText } from './texts';

/** Règles mesurées par l'éditeur, hors de `content-lint` (CO-15). */
export const UPSELL_MEASURED_RULES = ['A3-hauteur', 'D9-image'] as const;
/** Alerte reprise comme avertissement : l'arabe n'est pas marqué comme relu. */
export const UPSELL_REVIEW_RULE = 'A-UPS-06b';

/** Un résultat affiché : une règle de `content-lint`, ou une règle mesurée par l'éditeur. */
export interface UpsellComplianceIssue {
  id: string;
  niveau: UpsellLintLevel;
  bloc: string | null;
  langue: UpsellLocale | null;
  message: string;
}

export interface UpsellComplianceCounts {
  blocking: number;
  warnings: number;
}

export function countComplianceIssues(issues: readonly UpsellComplianceIssue[]): UpsellComplianceCounts {
  const blocking = issues.filter((issue) => issue.niveau === 'bloquant').length;
  return { blocking, warnings: issues.length - blocking };
}

/** Identifiants de toutes les règles contrôlées, dans l'ordre d'affichage. */
export function complianceRuleIds(): string[] {
  return [...Object.keys(UPSELL_LINT_RULES), ...UPSELL_MEASURED_RULES];
}

export interface CompliancePanelProps {
  issues: readonly UpsellComplianceIssue[];
  /** Mesure de la hauteur rendue par l'aperçu ; nul tant qu'elle n'est pas faite. */
  measure: UpsellPreviewMeasure | null;
  /** Les résultats affichés sont ceux que le serveur a renvoyés (422 à la publication, vérification demandée). */
  fromServer?: boolean;
  /** Place le curseur dans le champ fautif. */
  onGoToField?(bloc: string, langue: UpsellContentLocale): void;
}

function blockLabel(bloc: string | null): string | null {
  if (bloc === null) return null;
  const key = `upsell.editeur.bloc.${bloc}`;
  if (isUpsellTextKey(key)) return upsellText(key);
  if (bloc === 'style') return upsellText('upsell.editeur.style');
  if (bloc === 'image') return upsellText('upsell.editeur.image');
  return bloc;
}

const localeTag = (langue: UpsellLocale | null): string | null => (langue === null ? null : langue.toUpperCase());

function IssueList({
  issues,
  onGoToField,
}: {
  issues: readonly UpsellComplianceIssue[];
  onGoToField?: CompliancePanelProps['onGoToField'];
}) {
  return (
    <ul className="mt-1.5 space-y-2">
      {issues.map((issue, index) => {
        const label = blockLabel(issue.bloc);
        const tag = localeTag(issue.langue);
        const target = issue.langue === 'fr' || issue.langue === 'ar' ? issue.langue : null;
        const canGo = onGoToField !== undefined && issue.bloc !== null && target !== null && isUpsellTextKey(`upsell.editeur.bloc.${issue.bloc}`);
        return (
          <li
            key={`${issue.id}:${issue.bloc ?? ''}:${issue.langue ?? ''}:${index}`}
            data-testid="upsell-compliance-issue"
            data-rule={issue.id}
            data-level={issue.niveau}
            className="text-xs leading-snug text-stone-800"
          >
            <span className="font-mono text-[11px] text-stone-500">{issue.id}</span>
            {label !== null ? (
              <span className="ms-1.5 font-medium">
                {label}
                {tag !== null ? ` (${tag})` : ''}
              </span>
            ) : null}
            <span className="block">{issue.message}</span>
            {canGo && issue.bloc !== null && target !== null ? (
              <button
                type="button"
                onClick={() => onGoToField?.(issue.bloc ?? '', target)}
                className="mt-0.5 text-[11px] font-medium text-stone-700 underline underline-offset-2 hover:text-stone-900"
              >
                {upsellText('upsell.editeur.conf.aller')}
              </button>
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}

export function CompliancePanel({ issues, measure, fromServer = false, onGoToField }: CompliancePanelProps) {
  const errors = issues.filter((issue) => issue.niveau === 'bloquant');
  const warnings = issues.filter((issue) => issue.niveau !== 'bloquant');
  const failed = new Set(issues.map((issue) => issue.id));
  const respected = complianceRuleIds().filter((id) => !failed.has(id));
  const tooHigh = measure !== null && measure.maxHeight !== null && measure.maxHeight > measure.limit;

  return (
    <section
      aria-label={upsellText('upsell.editeur.conformite')}
      data-testid="upsell-compliance"
      data-blocking={errors.length}
      data-warnings={warnings.length}
      className="space-y-4 rounded-lg border border-stone-200 bg-white p-4"
    >
      <h2 className="text-xs font-semibold uppercase tracking-wide text-stone-500">{upsellText('upsell.editeur.conformite')}</h2>

      {/* Annonce : le texte ne change que quand un compte change, pas à chaque frappe. */}
      <p className="sr-only" aria-live="polite" data-testid="upsell-compliance-live">
        {`${upsellText('upsell.presentations.erreurs', { n: errors.length })}, ${upsellText('upsell.presentations.avertissements', { n: warnings.length })}`}
      </p>

      {fromServer ? (
        <p className="rounded-md border border-stone-200 bg-stone-50 px-2.5 py-1.5 text-xs text-stone-700" data-testid="upsell-compliance-server">
          {upsellExtraText('upsell.plus.editeur.conf.serveur')}
        </p>
      ) : null}

      {errors.length > 0 ? (
        <div data-testid="upsell-compliance-errors">
          <p className="text-sm font-semibold text-rose-800">
            <span aria-hidden="true">✕ </span>
            {upsellText('upsell.editeur.conf.erreurs', { n: errors.length })}
          </p>
          <IssueList issues={errors} onGoToField={onGoToField} />
        </div>
      ) : null}

      {warnings.length > 0 ? (
        <div data-testid="upsell-compliance-warnings">
          <p className="text-sm font-semibold text-amber-800">
            <span aria-hidden="true">▲ </span>
            {upsellText('upsell.editeur.conf.avertissements', { n: warnings.length })}
          </p>
          <IssueList issues={warnings} onGoToField={onGoToField} />
        </div>
      ) : null}

      {issues.length === 0 ? (
        <p className="text-sm font-medium text-emerald-800" data-testid="upsell-compliance-ok">
          <span aria-hidden="true">✓ </span>
          {upsellText('upsell.editeur.conf.tout_bon')}
        </p>
      ) : null}

      <details className="text-xs text-stone-700">
        <summary className="cursor-pointer font-medium">
          <span aria-hidden="true">✓ </span>
          {upsellText('upsell.editeur.conf.respectees', { n: respected.length })}
        </summary>
        <ul className="mt-1.5 flex flex-wrap gap-1">
          {respected.map((id) => (
            <li key={id} className="rounded bg-stone-100 px-1.5 py-0.5 font-mono text-[11px] text-stone-600">
              {id}
            </li>
          ))}
        </ul>
      </details>

      <div className="border-t border-stone-200 pt-3 text-xs" data-testid="upsell-compliance-measures">
        <p className="font-semibold uppercase tracking-wide text-stone-500">{upsellExtraText('upsell.plus.editeur.conf.mesures')}</p>
        <p className={`mt-1 ${tooHigh ? 'font-semibold text-amber-800' : 'text-stone-700'}`}>
          {measure !== null && measure.maxHeight !== null
            ? upsellText('upsell.editeur.apercu.hauteur', { n: measure.maxHeight, max: measure.limit })
            : upsellExtraText('upsell.plus.editeur.apercu.hauteur_inconnue')}
        </p>
      </div>
    </section>
  );
}
