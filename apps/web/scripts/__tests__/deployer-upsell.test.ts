// @vitest-environment node
/**
 * Script de mise en production de l'upsell (`bin/deployer-upsell.sh`) — contrôles sans serveur.
 * Rien n'est lancé : le script est lu, sa syntaxe est vérifiée (`bash -n`), et la seule fonction
 * `garder_statiques` est extraite puis exécutée dans un dossier temporaire.
 *
 * [revue B1] À la bascule, les fichiers statiques de l'ancienne version restent servis.
 * [revue B2] Le script dit si `CHECKOUT_UPSELL` est posée, sans jamais la poser ni afficher de contenu.
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterEach, describe, expect, it } from 'vitest';

const SCRIPT = fileURLToPath(new URL('../../../../bin/deployer-upsell.sh', import.meta.url));
const source = readFileSync(SCRIPT, 'utf8');

/** Partie du script qui tourne sur le serveur (document en ligne « DISTANT »). */
function distant(): string {
  const start = source.indexOf("<<'DISTANT'\n");
  const end = source.indexOf('\nDISTANT\n', start);
  expect(start).toBeGreaterThan(0);
  expect(end).toBeGreaterThan(start);
  return source.slice(start + "<<'DISTANT'\n".length, end + 1);
}

function fonction(name: string): string {
  const match = new RegExp(`^${name}\\(\\) \\{[^\\n]*\\n[\\s\\S]*?^\\}$`, 'm').exec(distant());
  if (!match) throw new Error(`fonction ${name} introuvable dans le script`);
  return match[0];
}

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function fichier(path: string, content: string): void {
  mkdirSync(join(path, '..'), { recursive: true });
  writeFileSync(path, content);
}

describe('bin/deployer-upsell.sh — syntaxe', () => {
  it('bash -n : le script du Mac et la partie envoyée au serveur sont valides', () => {
    execFileSync('bash', ['-n', SCRIPT]);
    execFileSync('bash', ['-n'], { input: distant() });
  });
});

describe('[revue B1] bascule — les fichiers statiques de la version quittée restent servis', () => {
  it('garder_statiques ajoute les fichiers absents, ne remplace jamais un fichier présent, laisse la source entière', () => {
    const root = mkdtempSync(join(tmpdir(), 'deployer-upsell-'));
    dirs.push(root);
    const ancien = join(root, '.next');
    const neuf = join(root, '.next-build');
    fichier(join(ancien, 'static/chunks/etape2-ancien.js'), 'ancien morceau');
    fichier(join(ancien, 'static/chunks/commun.js'), 'commun, version en ligne');
    fichier(join(ancien, 'static/BUILD-A/_buildManifest.js'), 'manifeste A');
    fichier(join(ancien, 'BUILD_ID'), 'BUILD-A');
    fichier(join(neuf, 'static/chunks/etape2-neuf.js'), 'nouveau morceau');
    fichier(join(neuf, 'static/chunks/commun.js'), 'commun, nouvelle compilation');
    fichier(join(neuf, 'BUILD_ID'), 'BUILD-B');

    execFileSync('bash', ['-c', `set -euo pipefail\n${fonction('garder_statiques')}\ngarder_statiques "$1" "$2"`, 'bash', ancien, neuf]);

    // L'ancien morceau chargé à la demande est servi par la nouvelle version.
    expect(readFileSync(join(neuf, 'static/chunks/etape2-ancien.js'), 'utf8')).toBe('ancien morceau');
    expect(readFileSync(join(neuf, 'static/BUILD-A/_buildManifest.js'), 'utf8')).toBe('manifeste A');
    // Sans écrasement : le fichier de la nouvelle compilation gagne.
    expect(readFileSync(join(neuf, 'static/chunks/commun.js'), 'utf8')).toBe('commun, nouvelle compilation');
    expect(readFileSync(join(neuf, 'static/chunks/etape2-neuf.js'), 'utf8')).toBe('nouveau morceau');
    // Rien hors de static/ n'est recopié, et l'ancienne version reste entière (pour « annuler »).
    expect(readFileSync(join(neuf, 'BUILD_ID'), 'utf8')).toBe('BUILD-B');
    expect(readFileSync(join(ancien, 'static/chunks/etape2-ancien.js'), 'utf8')).toBe('ancien morceau');
    expect(readFileSync(join(ancien, 'static/chunks/commun.js'), 'utf8')).toBe('commun, version en ligne');
  });

  it('une source sans static/ ne fait rien et ne lève pas', () => {
    const root = mkdtempSync(join(tmpdir(), 'deployer-upsell-'));
    dirs.push(root);
    mkdirSync(join(root, 'a'));
    mkdirSync(join(root, 'b'));
    execFileSync('bash', ['-c', `set -euo pipefail\n${fonction('garder_statiques')}\ngarder_statiques "$1" "$2"`, 'bash', join(root, 'a'), join(root, 'b')]);
  });

  it('installer : la copie se fait après l’essai et avant la bascule ; .next devient .next-prev en entier', () => {
    const script = distant();
    const essai = script.indexOf('log "essai réussi : bascule"');
    const copie = script.indexOf('garder_statiques .next .next-build');
    const retrait = script.indexOf('rm -rf .next-prev\nmv .next .next-prev');
    expect(essai).toBeGreaterThan(0);
    expect(copie).toBeGreaterThan(essai);
    expect(retrait).toBeGreaterThan(copie);
    // L'ancienne version n'est déplacée qu'une fois, sans suppression de son dossier static/.
    expect(script).not.toMatch(/rm -rf [^\n]*\.next\/static/);
  });

  it('annuler et le retour automatique gardent aussi les fichiers statiques de la version retirée', () => {
    const copies = distant().match(/garder_statiques \.next \.next-prev/g) ?? [];
    expect(copies).toHaveLength(2);
  });
});

describe('[revue B2] variable CHECKOUT_UPSELL — dite posée ou non, jamais posée, jamais affichée', () => {
  /** Lance `variable_upsell` dans un faux dossier de serveur ; `systemctl` ne rend aucun processus. */
  function lancer(fichiers: Record<string, string>): string {
    const root = mkdtempSync(join(tmpdir(), 'deployer-upsell-'));
    dirs.push(root);
    mkdirSync(join(root, 'apps/web'), { recursive: true });
    for (const [name, content] of Object.entries(fichiers)) fichier(join(root, 'apps/web', name), content);
    const script = `set -euo pipefail\nlog() { echo "$*"; }\nsystemctl() { echo 0; }\n${fonction('variable_upsell')}\nvariable_upsell`;
    return execFileSync('bash', ['-c', script], { cwd: root, encoding: 'utf8' });
  }

  it('variable absente : « non », et le rappel que le serveur tient alors l’upsell coupé', () => {
    const out = lancer({ '.env': 'DATABASE_URL=postgres://utilisateur:motdepasse@hote/base\nAUTRE=valeur-secrete\n' });
    expect(out).toContain("fichier d'environnement de l'application = non");
    expect(out).toContain("non trouvée : sans elle, l'upsell est coupé par le serveur");
    expect(out).toContain('le propriétaire ajoute CHECKOUT_UPSELL=on');
    expect(out).not.toMatch(/motdepasse|valeur-secrete|postgres:|DATABASE_URL|AUTRE/);
  });

  it('variable posée dans un fichier : « oui », sans sa valeur ni aucune autre ligne', () => {
    const out = lancer({
      '.env': 'DATABASE_URL=postgres://utilisateur:motdepasse@hote/base\n',
      '.env.production': '# note\nCHECKOUT_UPSELL=valeur-a-ne-pas-montrer\nJETON=abc123\n',
    });
    expect(out).toContain("fichier d'environnement de l'application = oui");
    expect(out).not.toContain('non trouvée');
    expect(out).not.toMatch(/valeur-a-ne-pas-montrer|motdepasse|JETON|abc123|note/);
  });

  it('une variable au nom voisin ou en commentaire ne compte pas', () => {
    const out = lancer({ '.env': '# CHECKOUT_UPSELL=on\nNEXT_CHECKOUT_UPSELL=on\nCHECKOUT_UPSELL_AUTRE=on\n' });
    expect(out).toContain("fichier d'environnement de l'application = non");
  });

  it('verifier appelle le contrôle ; aucune ligne du script n’écrit la variable', () => {
    const script = distant();
    const verifier = script.slice(script.indexOf('if [ "$MODE" = verifier ]; then'), script.indexOf('if [ "$MODE" = preparer ]; then'));
    expect(verifier).toContain('\n  variable_upsell\n');
    // Écritures possibles d'une variable : redirection, sed -i, tee, systemctl set-environment/edit.
    const lignes = source.split('\n').filter((line) => line.includes('CHECKOUT_UPSELL') && !line.trimStart().startsWith('#'));
    expect(lignes.length).toBeGreaterThan(0);
    for (const line of lignes) {
      expect(line).not.toMatch(/>>|[^2]>\s*[\w./$"]|sed -i|\btee\b|set-environment|systemctl edit/);
    }
    expect(source).not.toMatch(/set-environment|systemctl edit/);
  });
});

describe('[revue M14] journal de l’essai sur le port 8019', () => {
  it('nom aléatoire créé par mktemp (0600), plus de /tmp/essai-8019.log fixe ; supprimé après un essai réussi', () => {
    const code = distant();
    expect(code).not.toContain('/tmp/essai-8019.log');
    expect(code).toMatch(/ESSAI_LOG=\$\(mktemp \/tmp\/essai-8019\.XXXXXX\)/u);
    expect(code).toContain('> "$ESSAI_LOG" 2>&1');
    expect(code).toContain('tail -15 "$ESSAI_LOG"');
    expect(code.indexOf('rm -f "$ESSAI_LOG"')).toBeGreaterThan(code.indexOf('ESSAI EN ECHEC'));
    expect(code.indexOf('rm -f "$ESSAI_LOG"')).toBeLessThan(code.indexOf('essai réussi : bascule'));
  });
});
