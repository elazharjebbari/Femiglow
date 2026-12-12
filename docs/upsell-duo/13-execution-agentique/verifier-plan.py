#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Contrôle du plan d'exécution. Lecture seule, sauf matrice-parallelisme.csv qu'il réécrit.

    python3 docs/upsell-duo/13-execution-agentique/verifier-plan.py

Vérifie : taches.yaml se charge ; identifiants uniques ; dépendances connues, sans cycle, jamais
vers un lot postérieur ; chaque tâche d'agent a une commande de test ciblée (une seule tâche lance
la suite complète) ; aucune paire de tâches non ordonnées ne partage un fichier ; arborescence.txt
et taches.yaml citent exactement les mêmes fichiers ; CSV réguliers. Calcule les vagues et le
chemin critique. Code de retour 0 si tout est vrai. Demande PyYAML.
"""
import csv, os, re, sys
import yaml

ICI = os.path.dirname(os.path.abspath(__file__))
DOSSIER = os.path.dirname(ICI)
PRE_FUSION = 'UPS-059'
JOURS = {'S': 0.5, 'M': 1.0, 'L': 2.0}   # estimation, en jours de travail d'un agent, relecture comprise
erreurs = []
def ko(msg): erreurs.append(msg)

doc = yaml.safe_load(open(os.path.join(ICI, 'taches.yaml'), encoding='utf-8'))
T = doc['taches']
ids = [t['id'] for t in T]
by = {t['id']: t for t in T}
if len(ids) != len(set(ids)): ko('identifiants en double')
lots = {l['lot'] for l in doc['lots']}

for t in T:
    for champ in ('id', 'titre', 'lot', 'voie', 'type', 'taille', 'depend_de', 'fichiers', 'lire', 'criteres', 'etat'):
        if champ not in t: ko('%s : champ %s absent' % (t.get('id'), champ))
    if t['lot'] not in lots: ko('%s : lot inconnu' % t['id'])
    if t['type'] not in ('agent', 'proprietaire'): ko('%s : type inconnu' % t['id'])
    if t['etat'] not in doc['etats']: ko('%s : état inconnu' % t['id'])
    if not t['criteres']: ko('%s : aucun critère' % t['id'])
    for d in t['depend_de']:
        if d not in by: ko('%s dépend de %s, inconnue' % (t['id'], d))
        elif by[d]['lot'] > t['lot']: ko('%s (lot %d) dépend de %s (lot %d)' % (t['id'], t['lot'], d, by[d]['lot']))
    for p in t['lire']:
        if not os.path.exists(os.path.join(DOSSIER, p)): ko('%s : à lire, introuvable : %s' % (t['id'], p))
    # commande de test
    if t['type'] == 'agent':
        c = t.get('test_cible') or ''
        if not c: ko('%s : pas de commande de test' % t['id'])
        ok = c.startswith(('pnpm exec vitest run ', 'bash -n ', 'pnpm typecheck && ')) or 'pnpm exec playwright test e2e/' in c
        if not ok: ko('%s : commande de test non reconnue : %s' % (t['id'], c[:60]))
        suite = bool(re.search(r'vitest run(\s*(&&|$))', c)) or bool(re.search(r'\bpnpm (run )?test(:e2e)?\b(?!:)', c)) \
                or bool(re.search(r'playwright test(\s*(&&|$)|\s+--)', c))
        if suite and t['id'] != PRE_FUSION: ko('%s lance une suite entière' % t['id'])
        if t['id'] == PRE_FUSION and not suite: ko('%s ne lance pas la suite complète' % PRE_FUSION)
    else:
        if 'test_cible' in t: ko('%s : tâche du propriétaire avec commande de test' % t['id'])
        if not t.get('verification'): ko('%s : pas de vérification' % t['id'])

# cycles + vagues (vague = 1 + plus longue chaîne de dépendances)
vague, pile = {}, set()
def niveau(i):
    if i in vague: return vague[i]
    if i in pile: ko('cycle passant par ' + i); return 0
    pile.add(i)
    v = 1 + max([niveau(d) for d in by[i]['depend_de'] if d in by], default=0)
    pile.discard(i); vague[i] = v
    return v
for i in ids: niveau(i)

# ancêtres (fermeture transitive)
anc = {}
for i in ids:   # parcours itératif : ne boucle pas, même s'il y a un cycle
    vus, pile_a = set(), [d for d in by[i]['depend_de'] if d in by]
    while pile_a:
        d = pile_a.pop()
        if d in vus: continue
        vus.add(d); pile_a.extend(x for x in by[d]['depend_de'] if x in by)
    anc[i] = vus

# fichiers
touche = {}   # fichier -> [(tâche, mode)]
for t in T:
    for mode, cle in (('C', 'crees'), ('M', 'modifies')):
        for p in t['fichiers'].get(cle, []):
            touche.setdefault(p, []).append((t['id'], mode))
collisions_vague, collisions_ordre = [], []
for p, l in touche.items():
    for a in range(len(l)):
        for b in range(a + 1, len(l)):
            x, y = l[a][0], l[b][0]
            if vague[x] == vague[y]: collisions_vague.append((p, x, y))
            if x not in anc[y] and y not in anc[x]: collisions_ordre.append((p, x, y))
    if sum(1 for _, m in l if m == 'C') > 1: ko('fichier créé par plusieurs tâches : ' + p)
for c in collisions_vague: ko('collision dans une même vague : %s (%s, %s)' % c)
for c in collisions_ordre: ko('même fichier, tâches non ordonnées : %s (%s, %s)' % c)

# matrice-parallelisme.csv : une ligne par (tâche, fichier)
with open(os.path.join(ICI, 'matrice-parallelisme.csv'), 'w', newline='', encoding='utf-8') as f:
    w = csv.writer(f)
    w.writerow(['tache', 'lot', 'voie', 'vague', 'type', 'fichier', 'mode', 'autres_taches_sur_ce_fichier', 'ordre_garanti_par'])
    for t in T:
        fs = [(p, 'C') for p in t['fichiers'].get('crees', [])] + [(p, 'M') for p in t['fichiers'].get('modifies', [])]
        if not fs:
            w.writerow([t['id'], t['lot'], t['voie'], vague[t['id']], t['type'], '(aucun fichier de code)', '', '', ''])
        for p, m in fs:
            autres = [x for x, _ in touche[p] if x != t['id']]
            garant = 'dépendance' if autres and all(x in anc[t['id']] or t['id'] in anc[x] for x in autres) else ('' if not autres else 'AUCUN')
            w.writerow([t['id'], t['lot'], t['voie'], vague[t['id']], t['type'], p, m, ' '.join(autres), garant])

# arborescence.txt ↔ taches.yaml
arbo = set()
for ligne in open(os.path.join(DOSSIER, '11-qualite-tests', 'arborescence.txt'), encoding='utf-8'):
    m = re.match(r'^([CM])  (\S+)  — (.+?)  \[(.+)\]\s*$', ligne)
    if m:
        arbo.add(m.group(2))
        if not m.group(3).strip(): ko('arborescence : rôle vide pour ' + m.group(2))
    elif ligne.strip() and not ligne.startswith('#'):
        ko('arborescence : ligne illisible : ' + ligne.strip()[:60])
for p in sorted(set(touche) - arbo): ko('dans taches.yaml, absent de arborescence.txt : ' + p)
for p in sorted(arbo - set(touche)): ko('dans arborescence.txt, couvert par aucune tâche : ' + p)

# fichiers existants : un « M » doit exister, un « C » ne doit pas (contrôle possible seulement dans le dépôt)
WEB = os.path.normpath(os.path.join(DOSSIER, '..', '..', 'apps', 'web'))
RACINE = os.path.normpath(os.path.join(DOSSIER, '..', '..'))
avert = []
if os.path.isdir(os.path.join(WEB, 'src')):
    for p, l in touche.items():
        base = RACINE if p.startswith(('bin/', 'docs/')) else WEB
        existe = os.path.exists(os.path.join(base, p))
        premier = sorted(l, key=lambda z: vague[z[0]])[0][1]
        if premier == 'M' and not existe: ko('à modifier mais introuvable : ' + p)
        if premier == 'C' and existe and by[sorted(l, key=lambda z: vague[z[0]])[0][0]]['etat'] == 'a_faire':
            avert.append('à créer mais déjà présent : ' + p)
    for t in T:   # les tests à relancer doivent exister ou être créés par une tâche
        if t['type'] == 'agent' and t['test_cible'].startswith('pnpm exec vitest run '):
            for p in re.findall(r"'([^']+)'|(\S+)", t['test_cible'][len('pnpm exec vitest run '):]):
                p = p[0] or p[1]
                if not (os.path.exists(os.path.join(WEB, p)) or p in touche or any(q.startswith(p.rstrip('/') + '/') for q in touche)): ko('%s : chemin de test introuvable : %s' % (t['id'], p))

# CSV réguliers
for rel in ('11-qualite-tests/matrice-tests.csv', '12-plans/plan-action.csv', '12-plans/risques.csv', '13-execution-agentique/matrice-parallelisme.csv'):
    chemin = os.path.join(DOSSIER, rel)
    if not os.path.exists(chemin): ko('CSV absent : ' + rel); continue
    lignes = list(csv.reader(open(chemin, encoding='utf-8')))
    n = len(lignes[0])
    for k, l in enumerate(lignes, 1):
        if len(l) != n: ko('%s ligne %d : %d colonnes au lieu de %d' % (rel, k, len(l), n))
    if rel.endswith('matrice-tests.csv'):
        col = lignes[0].index('tache')
        for l in lignes[1:]:
            for i in l[col].split():
                if i not in by: ko('matrice-tests : tâche inconnue ' + i)
        if len(lignes) - 1 < 90: ko('matrice-tests : moins de 90 tests')
    if rel.endswith('plan-action.csv'):
        if [l[0] for l in lignes[1:]] != ids: ko('plan-action.csv ne suit pas taches.yaml')

# chemin critique (jours estimés) — développement seul, puis avec les tâches du propriétaire
def critique(filtre):
    fin, pred = {}, {}
    for i in sorted(ids, key=lambda z: vague[z]):
        if not filtre(by[i]): continue
        deps = [d for d in by[i]['depend_de'] if d in fin]
        debut = max([fin[d] for d in deps], default=0.0)
        pred[i] = max(deps, key=lambda d: fin[d]) if deps else None
        fin[i] = debut + JOURS[by[i]['taille']]
    bout = max(fin, key=fin.get); chemin = []
    while bout: chemin.append(bout); bout = pred[bout]
    return list(reversed(chemin)), max(fin.values())
agents = [t for t in T if t['type'] == 'agent']
if any(e.startswith('cycle') for e in erreurs):
    print('%d ERREUR(S)' % len(erreurs))
    for e in erreurs: print(' - ' + e)
    sys.exit(1)
ch, duree = critique(lambda t: t['type'] == 'agent')
somme = sum(JOURS[t['taille']] for t in agents)
vagues_agents = sorted({vague[t['id']] for t in agents})
print('Tâches : %d (%d agent, %d propriétaire) ; lots : %d ; fichiers : %d (%d créés, %d modifiés)' % (
    len(T), len(agents), len(T) - len(agents), len(lots), len(touche),
    sum(1 for l in touche.values() if l[0][1] == 'C' and all(m == 'C' for _, m in l[:1])),
    sum(1 for l in touche.values() if l[0][1] == 'M')))
print('Vagues : %d au total, dont %d pour le développement (vagues %d à %d)' % (max(vague.values()), len(vagues_agents), vagues_agents[0], vagues_agents[-1]))
for v in sorted(set(vague.values())):
    l = [i for i in ids if vague[i] == v]
    print('  vague %2d (%2d) : %s' % (v, len(l), ' '.join(l)))
print('Largeur maximale (tâches d\'agent dans une même vague) : %d' % max(sum(1 for t in agents if vague[t['id']] == v) for v in vagues_agents))
print('Chemin critique du développement : %s' % ' → '.join(ch))
print('  durée estimée : %.1f jours de travail ; somme de toutes les tâches d\'agent : %.1f jours ; gain du parallélisme : ×%.1f' % (duree, somme, somme / duree))
for l in sorted(lots):
    tl = [t for t in agents if t['lot'] == l]
    if not tl: continue
    f = {}
    for t in sorted(tl, key=lambda z: vague[z['id']]):
        f[t['id']] = max([f[d] for d in t['depend_de'] if d in f], default=0.0) + JOURS[t['taille']]
    print('  lot %d : %2d tâches d\'agent, %4.1f jours en série, %4.1f jours en parallèle, voies %s' % (
        l, len(tl), sum(JOURS[t['taille']] for t in tl), max(f.values()), ' '.join(sorted({t['voie'] for t in tl}))))
print('Paires de tâches partageant un fichier : %d, toutes ordonnées par dépendance : %s' % (
    sum(len(l) * (len(l) - 1) // 2 for l in touche.values()), 'oui' if not collisions_ordre else 'NON'))
for a in avert: print('AVERTISSEMENT : ' + a)
if erreurs:
    print('\n%d ERREUR(S)' % len(erreurs))
    for e in erreurs: print(' - ' + e)
    sys.exit(1)
print('\nTout est conforme.')
