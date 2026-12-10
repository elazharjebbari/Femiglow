'use client';

/**
 * Réglages de l'upsell (UPS-049) — 05-back-office/ecrans/reglages.md.
 *
 * Couper ou remettre l'upsell en un geste, et fixer les deux valeurs par
 * défaut du moteur. Droit `read` pour voir, `publish` pour modifier (BO-07 :
 * l'interrupteur change ce que voient les clientes).
 *
 *   - l'interrupteur demande une confirmation qui dit ce que verront les clientes ;
 *   - il n'affiche jamais un état que le serveur n'a pas confirmé : sa position
 *     ne vient que de la réponse du serveur ;
 *   - couper est un geste d'urgence : un clic, une confirmation, rien à saisir.
 */
import { useCallback, useEffect, useState, type FormEvent } from 'react';

import { isUpsellApiError, upsellApi, type SettingsPatch, type SettingsResult } from './api';
import { upsellErrorTextKey, upsellExtraText, upsellText } from './texts';
import { formatUpsellDateTime, formatUpsellDate, UpsellBreadcrumb, UpsellConfirm } from './UpsellTabs';

export const UPSELL_HOLDOUT_MIN = 5;
export const UPSELL_HOLDOUT_MAX = 50;
export const UPSELL_GUARDRAIL_MIN_BP = 50;
export const UPSELL_GUARDRAIL_MAX_BP = 500;

/** « 1,5 » ou « 1.5 » point → 150 points de base. Hors bornes, plus d'une décimale, vide : nul. */
export function parseGuardrailPoints(text: string): number | null {
  const trimmed = text.trim();
  if (!/^\d(?:[.,]\d)?$/u.test(trimmed)) return null;
  const bp = Math.round(Number.parseFloat(trimmed.replace(',', '.')) * 100);
  return bp >= UPSELL_GUARDRAIL_MIN_BP && bp <= UPSELL_GUARDRAIL_MAX_BP ? bp : null;
}

/** 150 points de base → « 1,5 ». */
export function guardrailToPoints(bp: number): string {
  return (bp / 100).toFixed(1).replace('.', ',');
}

/** Entier de 5 à 50, sinon nul. */
export function parseHoldoutPct(text: string): number | null {
  const trimmed = text.trim();
  if (!/^\d{1,2}$/u.test(trimmed)) return null;
  const value = Number.parseInt(trimmed, 10);
  return value >= UPSELL_HOLDOUT_MIN && value <= UPSELL_HOLDOUT_MAX ? value : null;
}

export interface SettingsFormProps {
  canPublish: boolean;
}

type Load = { status: 'loading' } | { status: 'error' } | { status: 'ready' };
type Pending = { kind: 'switch'; enabled: boolean } | { kind: 'defaults'; patch: SettingsPatch } | null;

const CARD = 'rounded-lg border border-stone-200 bg-white p-4';
const CARD_TITLE = 'text-xs font-medium uppercase tracking-wide text-stone-500';
const INPUT = 'w-24 rounded-md border border-stone-300 bg-white px-3 py-1.5 text-sm text-stone-900 disabled:bg-stone-100 disabled:text-stone-500';
const PRIMARY = 'rounded-md bg-stone-900 px-3 py-1.5 text-sm font-medium text-white hover:bg-stone-800 disabled:opacity-50';

export function SettingsForm({ canPublish }: SettingsFormProps) {
  const [load, setLoad] = useState<Load>({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);
  /** Dernier état confirmé par le serveur : la seule source de la position de l'interrupteur. */
  const [confirmed, setConfirmed] = useState<SettingsResult | null>(null);
  const [runningName, setRunningName] = useState<string | null>(null);
  const [holdout, setHoldout] = useState('');
  const [guardrail, setGuardrail] = useState('');
  const [errors, setErrors] = useState<{ holdout?: boolean; guardrail?: boolean }>({});
  const [pending, setPending] = useState<Pending>(null);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<{ text: string; retry: SettingsPatch } | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const adopt = useCallback((result: SettingsResult) => {
    setConfirmed(result);
    setHoldout(String(result.settings.holdoutDefaultPct));
    setGuardrail(guardrailToPoints(result.settings.guardrailDropBp));
  }, []);

  useEffect(() => {
    let cancelled = false;
    setLoad({ status: 'loading' });
    (async () => {
      try {
        const result = await upsellApi.settings.get();
        // Le nom de l'expérience en cours sert aux confirmations ; sans lui, elles restent justes mais moins précises.
        const running = await upsellApi.experiments.list({ status: 'running' }).then(
          (list) => list.items[0]?.name ?? null,
          () => null,
        );
        if (cancelled) return;
        adopt(result);
        setRunningName(running);
        setLoad({ status: 'ready' });
      } catch {
        if (!cancelled) setLoad({ status: 'error' });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [attempt, adopt]);

  const send = useCallback(
    async (patch: SettingsPatch) => {
      if (!confirmed) return;
      setBusy(true);
      setFailure(null);
      setNotice(null);
      try {
        adopt(await upsellApi.settings.update({ ...patch, expectedUpdatedAt: confirmed.settings.updatedAt }));
        setNotice(upsellExtraText('upsell.plus.reglages.enregistre'));
      } catch (error) {
        // L'état affiché reste celui du serveur : rien n'a été changé à l'écran avant sa réponse.
        const key = isUpsellApiError(error) ? upsellErrorTextKey(error.code) : null;
        setFailure({ text: key ? upsellText(key) : upsellText('upsell.reglages.erreur'), retry: patch });
      } finally {
        setBusy(false);
        setPending(null);
      }
    },
    [confirmed, adopt],
  );

  const submitDefaults = useCallback(
    (event: FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      if (!confirmed) return;
      const holdoutValue = parseHoldoutPct(holdout);
      const guardrailValue = parseGuardrailPoints(guardrail);
      setErrors({ holdout: holdoutValue === null, guardrail: guardrailValue === null });
      if (holdoutValue === null || guardrailValue === null) return;
      const patch: SettingsPatch = {};
      if (holdoutValue !== confirmed.settings.holdoutDefaultPct) patch.holdoutDefaultPct = holdoutValue;
      if (guardrailValue !== confirmed.settings.guardrailDropBp) patch.guardrailDropBp = guardrailValue;
      if (Object.keys(patch).length === 0) return;
      // Le seuil du garde-fou s'applique à l'expérience en cours : on le dit avant.
      if (patch.guardrailDropBp !== undefined && runningName !== null) setPending({ kind: 'defaults', patch });
      else void send(patch);
    },
    [confirmed, holdout, guardrail, runningName, send],
  );

  const header = <UpsellBreadcrumb items={[{ label: upsellText('upsell.reglages.titre') }]} />;

  if (load.status === 'loading') {
    return (
      <div className="space-y-4" data-testid="reglages">
        {header}
        <p role="status" className="text-sm text-stone-500" data-testid="reglages-chargement">
          {upsellText('upsell.commun.action.en_cours')}
        </p>
      </div>
    );
  }
  if (load.status === 'error' || !confirmed) {
    return (
      <div className="space-y-4" data-testid="reglages">
        {header}
        <div role="alert" className={`${CARD} flex flex-wrap items-center justify-between gap-3`} data-testid="reglages-erreur-chargement">
          <p className="text-sm text-stone-700">{upsellText('upsell.commun.erreur.chargement')}</p>
          <button type="button" className={PRIMARY} onClick={() => setAttempt((value) => value + 1)}>
            {upsellText('upsell.commun.action.reessayer')}
          </button>
        </div>
      </div>
    );
  }

  const { settings, serverSwitch } = confirmed;
  const enabled = settings.enabled;
  const serverOff = serverSwitch === 'off';

  return (
    <div className="space-y-4" data-testid="reglages">
      {header}

      {serverOff ? (
        <p className="rounded-lg border border-stone-300 bg-stone-100 px-4 py-3 text-sm text-stone-700" data-testid="reglages-serveur-off">
          {upsellText('upsell.reglages.serveur.bandeau')}
        </p>
      ) : null}
      {!canPublish ? (
        <p className="text-sm text-stone-500" data-testid="reglages-lecture-seule">
          {upsellExtraText('upsell.plus.reglages.lecture_seule')}
        </p>
      ) : null}

      <section className={`${CARD} space-y-3`} aria-label={upsellExtraText('upsell.plus.reglages.bloc.service')}>
        <h2 className={CARD_TITLE}>{upsellExtraText('upsell.plus.reglages.bloc.service')}</h2>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <span id="reglages-service-label" className="text-sm font-medium text-stone-900">
            {upsellText('upsell.reglages.service')}
          </span>
          <span className="flex items-center gap-2 text-sm text-stone-700">
            <button
              type="button"
              role="switch"
              aria-checked={enabled}
              aria-labelledby="reglages-service-label"
              disabled={!canPublish || busy}
              onClick={() => {
                setFailure(null);
                setNotice(null);
                setPending({ kind: 'switch', enabled: !enabled });
              }}
              data-testid="reglages-interrupteur"
              className={`relative inline-flex h-6 w-11 items-center rounded-full border transition disabled:opacity-50 ${enabled ? 'border-stone-900 bg-stone-900' : 'border-stone-300 bg-stone-200'}`}
            >
              <span aria-hidden="true" className={`inline-block h-4 w-4 rounded-full bg-white transition ${enabled ? 'translate-x-6' : 'translate-x-1'}`} />
            </button>
            <span data-testid="reglages-interrupteur-etat">{upsellExtraText(enabled ? 'upsell.plus.reglages.oui' : 'upsell.plus.reglages.non')}</span>
          </span>
        </div>
        <p className="text-sm text-stone-600">
          {upsellText('upsell.reglages.service.aide')} {upsellExtraText('upsell.plus.reglages.coupe.detail')}
        </p>
        <p className="text-sm text-stone-600" data-testid="reglages-serveur">
          {upsellText('upsell.reglages.serveur')} (CHECKOUT_UPSELL) : {upsellText(serverOff ? 'upsell.reglages.serveur.coupe' : 'upsell.reglages.serveur.autorise')}
        </p>

        {pending?.kind === 'switch' ? (
          pending.enabled ? (
            <UpsellConfirm
              message={runningName !== null ? upsellText('upsell.reglages.confirmer.remettre', { nom: runningName }) : upsellText('upsell.reglages.confirmer.remettre_vide')}
              confirmLabel={upsellExtraText('upsell.plus.reglages.remettre')}
              busy={busy}
              onConfirm={() => void send({ enabled: true })}
              onCancel={() => setPending(null)}
            />
          ) : (
            <UpsellConfirm
              message={upsellText('upsell.reglages.confirmer.couper')}
              confirmLabel={upsellText('upsell.reglages.couper')}
              danger
              busy={busy}
              onConfirm={() => void send({ enabled: false })}
              onCancel={() => setPending(null)}
            />
          )
        ) : null}
      </section>

      <form onSubmit={submitDefaults} noValidate className={`${CARD} space-y-3`} aria-label={upsellExtraText('upsell.plus.reglages.bloc.defauts')}>
        <h2 className={CARD_TITLE}>{upsellExtraText('upsell.plus.reglages.bloc.defauts')}</h2>
        <div>
          <label htmlFor="reglages-temoin" className="mb-1 block text-sm font-medium text-stone-800">
            {upsellText('upsell.reglages.temoin')}
          </label>
          <span className="flex items-center gap-2 text-sm text-stone-600">
            <input
              id="reglages-temoin"
              className={INPUT}
              inputMode="numeric"
              value={holdout}
              disabled={!canPublish || busy}
              aria-invalid={errors.holdout ? true : undefined}
              aria-describedby="reglages-temoin-bornes"
              onChange={(event) => setHoldout(event.target.value)}
            />
            {upsellExtraText('upsell.plus.reglages.temoin.unite')}
          </span>
          <p id="reglages-temoin-bornes" role={errors.holdout ? 'alert' : undefined} className={`mt-1 text-xs ${errors.holdout ? 'text-rose-700' : 'text-stone-500'}`}>
            {upsellText('upsell.reglages.temoin.bornes')}
          </p>
        </div>
        <div>
          <label htmlFor="reglages-gardefou" className="mb-1 block text-sm font-medium text-stone-800">
            {upsellText('upsell.reglages.gardefou')}
          </label>
          <span className="flex items-center gap-2 text-sm text-stone-600">
            <input
              id="reglages-gardefou"
              className={INPUT}
              inputMode="decimal"
              value={guardrail}
              disabled={!canPublish || busy}
              aria-invalid={errors.guardrail ? true : undefined}
              aria-describedby="reglages-gardefou-bornes"
              onChange={(event) => setGuardrail(event.target.value)}
            />
            {upsellExtraText('upsell.plus.reglages.gardefou.unite')}
          </span>
          <p id="reglages-gardefou-bornes" role={errors.guardrail ? 'alert' : undefined} className={`mt-1 text-xs ${errors.guardrail ? 'text-rose-700' : 'text-stone-500'}`}>
            {upsellText('upsell.reglages.gardefou.bornes')}
          </p>
        </div>

        {pending?.kind === 'defaults' ? (
          <UpsellConfirm
            message={upsellExtraText('upsell.plus.reglages.confirmer.gardefou')}
            confirmLabel={upsellText('upsell.commun.action.enregistrer')}
            busy={busy}
            onConfirm={() => void send(pending.patch)}
            onCancel={() => setPending(null)}
          />
        ) : null}

        {canPublish ? (
          <button type="submit" className={PRIMARY} disabled={busy} data-testid="reglages-enregistrer">
            {busy ? upsellText('upsell.commun.action.en_cours') : upsellText('upsell.commun.action.enregistrer')}
          </button>
        ) : null}
      </form>

      {failure ? (
        <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800" data-testid="reglages-echec">
          <p>{failure.text}</p>
          <button type="button" className={PRIMARY} disabled={busy} onClick={() => void send(failure.retry)}>
            {upsellText('upsell.commun.action.reessayer')}
          </button>
        </div>
      ) : null}
      {notice ? (
        <p role="status" className="text-sm text-stone-600" data-testid="reglages-note">
          {notice}
        </p>
      ) : null}

      <p className="text-xs text-stone-500" data-testid="reglages-modifie">
        {upsellText('upsell.reglages.modifie', {
          date: `${formatUpsellDate(settings.updatedAt)} ${formatUpsellDateTime(settings.updatedAt).split(' ')[1] ?? ''}`.trim(),
          qui: settings.updatedBy ?? '—',
        })}
      </p>
    </div>
  );
}
