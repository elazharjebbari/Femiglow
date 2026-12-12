/**
 * Aperçu de l'éditeur — recopie des feuilles de style dans le cadre isolé.
 * Constat du parcours navigateur (UPS-055) : chaque changement de l'en-tête de
 * la page retirait toutes les feuilles du cadre avant de les remettre ; la
 * carte restait sans style le temps du rechargement et sa hauteur était mesurée
 * à ce moment-là (95 px au lieu de 76, faux avertissement A3).
 */
import { afterEach, describe, expect, it } from 'vitest';

import { mirrorStyles } from './PhonePreview';

const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

function frameDocument(): Document {
  return document.implementation.createHTMLDocument('cadre');
}

describe('mirrorStyles — feuilles de style du cadre d’aperçu', () => {
  const added: Element[] = [];
  const addStyle = (css: string): HTMLStyleElement => {
    const style = document.createElement('style');
    style.textContent = css;
    document.head.appendChild(style);
    added.push(style);
    return style;
  };

  afterEach(() => {
    for (const node of added.splice(0)) node.remove();
  });

  it('recopie les feuilles présentes, puis celles qui arrivent après, sans toucher aux premières', async () => {
    addStyle('.a{color:red}');
    const target = frameDocument();
    const stop = mirrorStyles(document, target);
    const first = target.head.querySelector('[data-upsell-preview-style]');
    expect(first).not.toBeNull();
    expect(first?.textContent).toBe('.a{color:red}');

    addStyle('.b{color:blue}');
    await flush();
    const copies = [...target.head.querySelectorAll('[data-upsell-preview-style]')];
    expect(copies.map((node) => node.textContent)).toEqual(['.a{color:red}', '.b{color:blue}']);
    // Le même nœud, pas une nouvelle copie : la feuille déjà chargée ne se recharge pas.
    expect(copies[0]).toBe(first);
    stop();
  });

  it('retire du cadre la feuille qui quitte la page, et seulement elle', async () => {
    addStyle('.a{color:red}');
    const late = addStyle('.b{color:blue}');
    const target = frameDocument();
    const stop = mirrorStyles(document, target);
    const kept = target.head.querySelector('[data-upsell-preview-style]');
    late.remove();
    await flush();
    const copies = [...target.head.querySelectorAll('[data-upsell-preview-style]')];
    expect(copies.map((node) => node.textContent)).toEqual(['.a{color:red}']);
    expect(copies[0]).toBe(kept);
    stop();
  });

  it('après l’arrêt, le cadre ne suit plus la page', async () => {
    const target = frameDocument();
    const stop = mirrorStyles(document, target);
    stop();
    addStyle('.c{color:green}');
    await flush();
    expect([...target.head.querySelectorAll('[data-upsell-preview-style]')].some((node) => node.textContent === '.c{color:green}')).toBe(false);
  });
});
