// @vitest-environment node
/**
 * Coupe-circuit serveur CHECKOUT_UPSELL (UPS-005) : off coupe tout, absent = on,
 * valeur inconnue = on avec journal ; jamais de lecture de la base.
 * Décision CO-03 : `off`, `false`, `0` et `no` coupent, sans égard à la casse.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { UPSELL_LOG } from './contracts';

const ORIGINAL = process.env.CHECKOUT_UPSELL;
const read = (file: string) => readFileSync(resolve(__dirname, file), 'utf8');

/** Recharge `env.ts` et `config.ts` avec la variable posée (ou absente). */
async function loadWith(value: string | undefined) {
  if (value === undefined) delete process.env.CHECKOUT_UPSELL;
  else process.env.CHECKOUT_UPSELL = value;
  vi.resetModules();
  return import('./config');
}

let warn: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
});

afterEach(() => {
  warn.mockRestore();
  if (ORIGINAL === undefined) delete process.env.CHECKOUT_UPSELL;
  else process.env.CHECKOUT_UPSELL = ORIGINAL;
  vi.resetModules();
  vi.doUnmock('@/lib/db/client');
});

describe('isUpsellEnvOn — variable du serveur', () => {
  it('off coupe', async () => {
    expect((await loadWith('off')).isUpsellEnvOn()).toBe(false);
    expect(warn).not.toHaveBeenCalled();
  });

  it.each(['OFF', ' off ', 'Off\n'])('%j coupe aussi (casse et espaces ignorés)', async (value) => {
    expect((await loadWith(value)).isUpsellEnvOn()).toBe(false);
  });

  it('absente : ouvert (défaut on)', async () => {
    expect((await loadWith(undefined)).isUpsellEnvOn()).toBe(true);
    expect(warn).not.toHaveBeenCalled();
  });

  it.each(['on', 'ON', ''])('%j : ouvert, sans journal', async (value) => {
    expect((await loadWith(value)).isUpsellEnvOn()).toBe(true);
    expect(warn).not.toHaveBeenCalled();
  });

  // CO-03 : celui qui écrit « false », « 0 » ou « no » veut couper.
  it.each(['false', '0', 'no', 'FALSE', 'False', 'No', 'NO', ' false ', '0\n', '\tno '])(
    '%j coupe, sans journal [CO-03]',
    async (value) => {
      expect((await loadWith(value)).isUpsellEnvOn()).toBe(false);
      expect(warn).not.toHaveBeenCalled();
    },
  );

  it.each(['non', 'offf', 'true', '1', 'yes', 'oui', '00', 'faux', 'n', 'null', 'disabled'])('valeur inconnue %j : ouvert, avec journal', async (value) => {
    const config = await loadWith(value);
    expect(config.isUpsellEnvOn()).toBe(true);
    expect(warn).toHaveBeenCalledTimes(1);
    const line = JSON.parse(String(warn.mock.calls[0]?.[0])) as Record<string, unknown>;
    expect(line).toEqual({
      level: 'warn',
      event: UPSELL_LOG.configUnknownValue,
      variable: 'CHECKOUT_UPSELL',
      length: value.length,
      readAs: 'on',
    });
    // La valeur n'est pas écrite dans le journal, et il ne part qu'une fois.
    expect(String(warn.mock.calls[0]?.[0])).not.toContain(`"${value}"`);
    config.isUpsellEnvOn();
    config.isUpsellEnvOn();
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it('une valeur inconnue n\'empêche pas env.ts de se charger', async () => {
    process.env.CHECKOUT_UPSELL = 'n-importe-quoi';
    vi.resetModules();
    const { env } = await import('@/lib/env');
    expect(env.CHECKOUT_UPSELL).toBe('n-importe-quoi');
  });

  it('off rend faux sans lire la base', async () => {
    const db = vi.fn(() => {
      throw new Error('la base ne doit pas être lue');
    });
    vi.doMock('@/lib/db/client', () => ({ db }));
    const config = await loadWith('off');
    expect(config.isUpsellEnvOn()).toBe(false);
    expect(db).not.toHaveBeenCalled();
  });
});

describe('readUpsellEnvSwitch — lecture pure', () => {
  it('rend la valeur et dit si elle est reconnue', async () => {
    const { readUpsellEnvSwitch } = await loadWith(undefined);
    expect(readUpsellEnvSwitch(undefined)).toEqual({ value: 'on', recognized: true });
    expect(readUpsellEnvSwitch('off')).toEqual({ value: 'off', recognized: true });
    expect(readUpsellEnvSwitch('on')).toEqual({ value: 'on', recognized: true });
    expect(readUpsellEnvSwitch('true')).toEqual({ value: 'on', recognized: false });
    expect(readUpsellEnvSwitch(0)).toEqual({ value: 'on', recognized: false });
  });

  it('les quatre valeurs qui coupent sont reconnues [CO-03]', async () => {
    const { readUpsellEnvSwitch, UPSELL_ENV_OFF_VALUES } = await loadWith(undefined);
    expect([...UPSELL_ENV_OFF_VALUES]).toEqual(['off', 'false', '0', 'no']);
    for (const value of UPSELL_ENV_OFF_VALUES) {
      expect(readUpsellEnvSwitch(value)).toEqual({ value: 'off', recognized: true });
      expect(readUpsellEnvSwitch(value.toUpperCase())).toEqual({ value: 'off', recognized: true });
    }
    // Une valeur qui n'est pas une chaîne ne coupe pas : la variable du serveur en est toujours une.
    expect(readUpsellEnvSwitch(false)).toEqual({ value: 'on', recognized: false });
  });
});

describe('déclaration et dépendances', () => {
  const envSource = read('../env.ts');
  const configSource = read('config.ts');

  it('la variable est dans le schéma ET dans l\'objet lu de process.env', () => {
    expect(envSource).toMatch(/^\s*CHECKOUT_UPSELL: z\.string\(\)\.optional\(\),$/mu);
    expect(envSource).toMatch(/^\s*CHECKOUT_UPSELL: process\.env\.CHECKOUT_UPSELL,$/mu);
  });

  it('aucune variable NEXT_PUBLIC_ pour l\'upsell', () => {
    expect(envSource).not.toMatch(/NEXT_PUBLIC_[A-Z_]*UPSELL/u);
    expect(configSource).not.toMatch(/NEXT_PUBLIC_[A-Z_]*UPSELL/u);
  });

  it('config.ts n\'importe ni la base ni le journal du serveur', () => {
    const imports = [...configSource.matchAll(/from '([^']+)'/gu)].map((m) => m[1]);
    expect(imports).toEqual(['@/lib/env', './contracts']);
  });

  it('les délais sont ceux des arbitrages', async () => {
    const config = await loadWith(undefined);
    expect(config.UPSELL_ASSIGN_TIMEOUT_MS).toBe(1500);
    expect(config.UPSELL_PATCH_DEBOUNCE_MS).toBe(400);
    expect(config.UPSELL_PATCH_RETRY_DELAYS_MS).toEqual([1000, 3000]);
    expect(config.UPSELL_VIEW_THRESHOLD).toBe(0.5);
    expect(config.UPSELL_VIEW_DWELL_MS).toBe(1000);
    expect(config.UPSELL_TICK_MIN_INTERVAL_MS).toBe(3600000);
    expect(config.UPSELL_FORCE_QUERY_PARAM).toBe('upsell');
  });
});
