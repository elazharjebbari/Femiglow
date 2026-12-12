/**
 * GET   /api/admin/upsell/settings  → la ligne `default` et le coupe-circuit du serveur   droit read
 * PATCH /api/admin/upsell/settings  → interrupteur, part témoin par défaut, garde-fou     droit publish
 *
 * L'interrupteur change ce que voient les clientes : `publish` (roles.md §3).
 * Chaque changement écrit `audit_events` (`upsell.settings.update`) et, pour
 * chaque expérience en cours ou en pause, une ligne `manual` à son journal
 * (`detail.type = 'settings'`, ecrans/reglages.md).
 * La valeur de `CHECKOUT_UPSELL` n'est jamais rendue : seulement `on` ou `off`.
 */
import { NextResponse } from 'next/server';

import {
  auditUpsell,
  changedFields,
  guardUpsellRoute,
  logManualOnExperiments,
  parseInput,
  readJsonBody,
  toExpectedDate,
  upsellFail,
  upsellRepoFailure,
  upsellRouteError,
  upsellSettingsPatchSchema,
} from '@/lib/upsell/admin/respond';
import { isUpsellEnvOn } from '@/lib/upsell/config';
import { UPSELL_ERROR_CODES, UPSELL_SETTINGS_ID } from '@/lib/upsell/contracts';
import { upsellExperimentsRepo } from '@/lib/upsell/db/repos/experiments';
import { upsellSettingsRepo } from '@/lib/upsell/db/repos/settings';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const ROUTE = '/api/admin/upsell/settings';
const AUDITED_FIELDS = ['enabled', 'holdoutDefaultPct', 'guardrailDropBp'] as const;

const serverSwitch = (): 'on' | 'off' => (isUpsellEnvOn() ? 'on' : 'off');

export async function GET(request: Request): Promise<Response> {
  try {
    await guardUpsellRoute(request, 'read', ROUTE);
    const settings = await upsellSettingsRepo.get();
    if (!settings) return upsellFail(UPSELL_ERROR_CODES.notFound);
    return NextResponse.json({ settings, serverSwitch: serverSwitch() });
  } catch (error) {
    return upsellRouteError(error, ROUTE);
  }
}

export async function PATCH(request: Request): Promise<Response> {
  try {
    const session = await guardUpsellRoute(request, 'publish', ROUTE);
    const { expectedUpdatedAt, ...patch } = parseInput(upsellSettingsPatchSchema, await readJsonBody(request));

    const before = await upsellSettingsRepo.get();
    if (!before) return upsellFail(UPSELL_ERROR_CODES.notFound);

    const now = new Date();
    const result = await upsellSettingsRepo.update(patch, { now, actorId: session.adminId, expectedUpdatedAt: toExpectedDate(expectedUpdatedAt) });
    if (!result.ok) return upsellRepoFailure(result, { route: ROUTE, resourceId: UPSELL_SETTINGS_ID, actorId: session.adminId });

    const changes = changedFields(before, result.value, AUDITED_FIELDS);
    await auditUpsell(session, 'upsell.settings.update', 'upsell_settings', UPSELL_SETTINGS_ID, { changes });
    if (Object.keys(changes).length > 0) {
      const [running, paused] = await Promise.all([
        upsellExperimentsRepo.list({ status: 'running' }),
        upsellExperimentsRepo.list({ status: 'paused' }),
      ]);
      await logManualOnExperiments(
        [...running, ...paused].map((experiment) => experiment.id),
        { type: 'settings', action: 'settings_update', before: Object.fromEntries(Object.entries(changes).map(([k, v]) => [k, v.before])), after: Object.fromEntries(Object.entries(changes).map(([k, v]) => [k, v.after])) },
        session.adminId,
        now,
      );
    }
    return NextResponse.json({ settings: result.value, serverSwitch: serverSwitch() });
  } catch (error) {
    return upsellRouteError(error, ROUTE);
  }
}
