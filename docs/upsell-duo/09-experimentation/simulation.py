#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Simulation des trois stratégies de trafic de l'upsell « 2e kit ».

Bibliothèque standard seulement. Graine fixe : deux exécutions donnent les mêmes chiffres.
Ce script ne mesure rien : il tire des fiches fictives sous des HYPOTHÈSES écrites
ci-dessous (taux de commande, part de paniers sans code, taux de prise).

Usage :
    python3 simulation.py                    # tout, sortie Markdown sur la sortie standard
    python3 simulation.py --reps 100         # plus rapide, moins précis
    python3 simulation.py --csv tailles-echantillon.csv   # écrit aussi la table des tailles
    python3 simulation.py --jobs 4           # plusieurs processus (mêmes chiffres : graine par cellule)

Unité de temps : le jour. La vraie tâche planifiée passe toutes les heures ; ici la
règle est évaluée une fois par jour (24 regards de moins par jour : la simulation est
donc un peu optimiste sur les fausses alertes).
"""
import argparse
import csv
import math
import random
import sys
import time

GRAINE = 20261210

# --------------------------------------------------------------------------------------
# Hypothèses (à remplacer par les valeurs lues en base, question Q3)
# --------------------------------------------------------------------------------------
P0 = 0.57              # taux de commande de l'étape 2 (43 % de départs mesurés le 31/10, à relire)
PART_SANS_CODE = 0.15  # part des commandes au prix affiché (199) ; le reste avec GLOW99 (99). Hypothèse.
PRIX_CODE = 99.0
PRIX_SANS_CODE = 199.0
PRIX_UPSELL_CODE = 59.0        # 2e kit quand un code promo est appliqué (AR27)
PRIX_UPSELL_SANS_CODE = 99.0   # 2e kit sans code promo (AR28)
HORIZON_JOURS = 60     # durée totale observée ; après une bascule, le gagnant reçoit 90 %, le témoin 10 %
PART_TEMOIN_APRES = 0.10
TRAFICS = (100, 200, 400)   # fiches entrées à l'étape 2 par jour

# Montants possibles d'une fiche, hors livraison (MAD)
VALEURS = (0.0, PRIX_CODE, PRIX_CODE + PRIX_UPSELL_CODE, PRIX_SANS_CODE, PRIX_SANS_CODE + PRIX_UPSELL_SANS_CODE)
CARRES = tuple(v * v for v in VALEURS)


def loi_bras(p, t):
    """Probabilités des 5 montants pour un bras de taux de commande p et de taux de prise t."""
    s = PART_SANS_CODE
    return (1 - p, p * (1 - s) * (1 - t), p * (1 - s) * t, p * s * (1 - t), p * s * t)


def moyenne_vraie(p, t):
    return sum(pr * v for pr, v in zip(loi_bras(p, t), VALEURS))


def ecart_type_vrai(p, t):
    loi = loi_bras(p, t)
    m = sum(pr * v for pr, v in zip(loi, VALEURS))
    return math.sqrt(sum(pr * v * v for pr, v in zip(loi, VALEURS)) - m * m)


# Scénarios : liste de bras (clé, taux de commande, taux de prise). Le premier est le témoin.
def scenarios():
    def prise(t):
        return [('temoin', P0, 0.0), ('A', P0, t), ('B', P0, 0.75 * t), ('C', P0, 0.5 * t)]
    return [
        ('sans_effet', [('temoin', P0, 0.0), ('A', P0, 0.0), ('B', P0, 0.0), ('C', P0, 0.0)]),
        ('prise_5', prise(0.05)),
        ('prise_10', prise(0.10)),
        ('prise_20', prise(0.20)),
        # A : 10 % de prise mais 2 points de commandes en moins. B et C sains.
        ('bras_nocif_2pts', [('temoin', P0, 0.0), ('A', P0 - 0.02, 0.10), ('B', P0, 0.075), ('C', P0, 0.05)]),
        # A : 10 % de prise mais 8 points de commandes en moins (encadré cassé ou repoussant).
        ('bras_casse_8pts', [('temoin', P0, 0.0), ('A', P0 - 0.08, 0.10), ('B', P0, 0.075), ('C', P0, 0.05)]),
    ]


# --------------------------------------------------------------------------------------
# Règles de décision comparées
# --------------------------------------------------------------------------------------
REGLE_REFERENTIEL = dict(
    nom='referentiel',
    min_jours=7, min_par_bras=400,
    p_meilleur=0.95,        # probabilité d'être le meilleur (tous bras, témoin compris)
    perte_max=None,         # pas de critère de perte attendue
    max_jours=None,
    gf_marge=0.015, gf_proba=0.90,
    gf_min_par_bras=100,    # le référentiel ne fixe pas de minimum : 100 retenu pour simuler
)
REGLE_PROPOSEE = dict(
    nom='proposee',
    min_jours=7, min_par_bras=400,   # inchangés
    p_meilleur=0.95,
    perte_max=0.65,         # MAD par fiche, soit 1 % du revenu par fiche du témoin (64,98 MAD ici)
    max_jours=42,           # au-delà : alerte « sans conclusion », décision à la main
    gf_marge=0.015, gf_proba=0.975,   # 0,90 devient un seuil d'alerte, 0,975 le seuil de pause
    gf_min_par_bras=400,
)


# --------------------------------------------------------------------------------------
# Outils numériques
# --------------------------------------------------------------------------------------
RACINE_2 = math.sqrt(2.0)
RACINE_2PI = math.sqrt(2.0 * math.pi)


def phi_cdf(z):
    return 0.5 * (1.0 + math.erf(z / RACINE_2))


def resume_bras(compte):
    """(n, moyenne, variance de la moyenne) sous approximation normale de la loi a posteriori."""
    n = sum(compte)
    if n < 2:
        return n, 0.0, 1e6
    m = sum(c * v for c, v in zip(compte, VALEURS)) / n
    var = sum(c * q for c, q in zip(compte, CARRES)) / n - m * m
    return n, m, max(var, 1.0) / n


def proba_meilleur_et_perte(stats, points=48):
    """
    stats : liste de (moyenne, variance_de_la_moyenne) par bras.
    Renvoie (liste P(meilleur), liste perte attendue) par intégration numérique :
      P_i = ∫ f_i(x) Π_{j≠i} F_j(x) dx        perte_i = E[max_j μ_j] − m_i
    """
    k = len(stats)
    if k == 1:
        return [1.0], [0.0]
    sds = [math.sqrt(v) for _, v in stats]
    bas = min(m - 5 * s for (m, _), s in zip(stats, sds))
    haut = max(m + 5 * s for (m, _), s in zip(stats, sds))
    pas = (haut - bas) / points
    p = [0.0] * k
    e_max = 0.0
    f_prec = 0.0
    for g in range(points + 1):
        x = bas + g * pas
        cdfs = []
        pdfs = []
        for (m, _), s in zip(stats, sds):
            z = (x - m) / s
            cdfs.append(phi_cdf(z))
            pdfs.append(math.exp(-0.5 * z * z) / (s * RACINE_2PI))
        produit = 1.0
        for c in cdfs:
            produit *= c
        poids = 0.5 if g in (0, points) else 1.0
        for i in range(k):
            autres = 1.0
            for j in range(k):
                if j != i:
                    autres *= cdfs[j]
            p[i] += poids * pdfs[i] * autres * pas
        if g > 0:
            e_max += (x - 0.5 * pas) * (produit - f_prec)
        f_prec = produit
    total = sum(p) or 1.0
    p = [x / total for x in p]
    pertes = [max(e_max - m, 0.0) for m, _ in stats]
    return p, pertes


def proba_baisse_commande(compte_bras, compte_temoin, marge):
    """P(taux de commande du bras < taux du témoin − marge), lois Bêta(1+k, 1+n−k), approx. normale."""
    def moments(compte):
        n = sum(compte)
        k_ = n - compte[0]
        a, b = 1.0 + k_, 1.0 + n - k_
        return a / (a + b), a * b / ((a + b) ** 2 * (a + b + 1.0))
    ma, va = moments(compte_bras)
    mc, vc = moments(compte_temoin)
    return phi_cdf((-marge - (ma - mc)) / math.sqrt(va + vc))


def gamma_inc_sup(a, x):
    """Gamma incomplète régularisée supérieure Q(a, x) (série puis fraction continue)."""
    if x <= 0:
        return 1.0
    if x < a + 1.0:
        terme = 1.0 / a
        somme = terme
        n = a
        for _ in range(500):
            n += 1.0
            terme *= x / n
            somme += terme
            if abs(terme) < abs(somme) * 1e-14:
                break
        return 1.0 - somme * math.exp(-x + a * math.log(x) - math.lgamma(a))
    b = x + 1.0 - a
    c = 1.0 / 1e-300
    d = 1.0 / b
    h = d
    for i in range(1, 500):
        an = -i * (i - a)
        b += 2.0
        d = an * d + b
        if abs(d) < 1e-300:
            d = 1e-300
        c = b + an / c
        if abs(c) < 1e-300:
            c = 1e-300
        d = 1.0 / d
        delta = d * c
        h *= delta
        if abs(delta - 1.0) < 1e-14:
            break
    return math.exp(-x + a * math.log(x) - math.lgamma(a)) * h


def khi2_p_valeur(observes, attendus):
    """Test du khi-deux d'ajustement. Renvoie (statistique, degrés de liberté, p-valeur)."""
    paires = [(o, e) for o, e in zip(observes, attendus) if e > 0]
    stat = sum((o - e) ** 2 / e for o, e in paires)
    ddl = len(paires) - 1
    if ddl < 1:
        return 0.0, 0, 1.0
    return stat, ddl, gamma_inc_sup(ddl / 2.0, stat / 2.0)


def taille_test_and_roll(population, ecart_type, sigma_prior):
    """Feit et Berman 2019, deux bras symétriques : taille par bras qui maximise le profit attendu."""
    r = (ecart_type / sigma_prior) ** 2
    return math.sqrt(population / 4.0 * r + (0.75 * r) ** 2) - 0.75 * r


def taille_classique(delta, var_a, var_b, z_alpha=1.6449, z_beta=0.8416):
    """Fiches par bras pour voir un écart delta (unilatéral 5 %, puissance 80 %)."""
    return (z_alpha + z_beta) ** 2 * (var_a + var_b) / (delta * delta)


# --------------------------------------------------------------------------------------
# Méthode de production (Dirichlet sur les montants observés) — sert ici de contrôle
# --------------------------------------------------------------------------------------
def proba_meilleur_dirichlet(comptes, tirages, rng, prior_total=2.0):
    """
    comptes : liste par bras des effectifs par montant (même ordre que VALEURS).
    A priori commun : prior_total fiches fictives réparties comme l'ensemble des bras.
    """
    k = len(VALEURS)
    global_ = [sum(c[i] for c in comptes) for i in range(k)]
    total = float(sum(global_)) or 1.0
    alpha0 = [prior_total * g / total for g in global_]
    gains = [0] * len(comptes)
    for _ in range(tirages):
        meilleur, meilleur_m = 0, -1.0
        for a, c in enumerate(comptes):
            somme = 0.0
            m = 0.0
            for i in range(k):
                forme = alpha0[i] + c[i]
                if forme <= 0.0:
                    continue
                g = rng.gammavariate(forme, 1.0)
                somme += g
                m += g * VALEURS[i]
            m = m / somme if somme > 0 else 0.0
            if m > meilleur_m:
                meilleur, meilleur_m = a, m
        gains[meilleur] += 1
    return [g / float(tirages) for g in gains]


# --------------------------------------------------------------------------------------
# Une expérience simulée
# --------------------------------------------------------------------------------------
def poids_thompson(p_meilleur_upsell, actifs_upsell, part_temoin, plancher=0.10):
    """Témoin à part fixe ; le reste suit P(meilleur parmi les encadrés), plancher par bras."""
    reste = 1.0 - part_temoin
    n = len(actifs_upsell)
    if n == 0:
        return {}
    plancher = min(plancher, reste / n)
    libre = reste - plancher * n
    total = sum(p_meilleur_upsell[i] for i in actifs_upsell) or 1.0
    return {i: plancher + libre * p_meilleur_upsell[i] / total for i in actifs_upsell}


def simuler(bras, trafic, strategie, regle, rng, n_test=None):
    """
    Renvoie un dict : jour de décision (ou None), gagnant (indice ou None), perte pendant
    l'essai, perte sur l'horizon, fausses pauses, bras nocif mis en pause.
    """
    k = len(bras)
    vraies = [moyenne_vraie(p, t) for _, p, t in bras]
    p_temoin = bras[0][1]
    admissible = [(p_temoin - p) <= regle['gf_marge'] + 1e-9 for _, p, _ in bras]
    meilleure = max(v for v, ok in zip(vraies, admissible) if ok)
    cumuls = []
    for _, p, t in bras:
        acc, cw = 0.0, []
        for pr in loi_bras(p, t):
            acc += pr
            cw.append(acc)
        cumuls.append(cw)
    comptes = [[0] * 5 for _ in range(k)]
    actif = [True] * k
    poids = [1.0 / k] * k
    part_temoin = 1.0 / k
    perte_essai = 0.0
    fausse_pause = False
    nocif_en_pause = False
    gagnant = None
    jour_decision = None
    indices = list(range(k))
    cinq = list(range(5))

    for jour in range(1, HORIZON_JOURS + 1):
        # 1. affectation du jour
        cw, acc = [], 0.0
        for w in poids:
            acc += w
            cw.append(acc)
        tirage = rng.choices(indices, cum_weights=cw, k=trafic)
        for i in indices:
            n_i = tirage.count(i)
            if n_i == 0:
                continue
            issues = rng.choices(cinq, cum_weights=cumuls[i], k=n_i)
            c = comptes[i]
            for v in cinq:
                c[v] += issues.count(v)
            perte_essai += n_i * (meilleure - vraies[i])

        # 2. garde-fou : pause des encadrés qui font baisser le taux de commande
        n_temoin = sum(comptes[0])
        for i in range(1, k):
            if not actif[i]:
                continue
            if sum(comptes[i]) >= regle['gf_min_par_bras'] and n_temoin >= regle['gf_min_par_bras']:
                if proba_baisse_commande(comptes[i], comptes[0], regle['gf_marge']) > regle['gf_proba']:
                    actif[i] = False
                    if admissible[i]:
                        fausse_pause = True
                    else:
                        nocif_en_pause = True
        actifs = [i for i in indices if actif[i]]
        upsell_actifs = [i for i in actifs if i != 0]
        if not upsell_actifs:
            gagnant, jour_decision = 0, jour      # tous les encadrés en pause : retour au témoin
            break

        # 3. décision
        res = [resume_bras(comptes[i]) for i in actifs]
        n_min = min(r[0] for r in res)
        stats = [(r[1], r[2]) for r in res]
        if strategie == 'test_and_roll':
            if jour >= 7 and n_min >= n_test:
                gagnant = actifs[max(range(len(actifs)), key=lambda j: stats[j][0])]
                jour_decision = jour
                break
        else:
            besoin_proba = strategie == 'thompson'
            pret = jour >= regle['min_jours'] and n_min >= regle['min_par_bras']
            if pret or besoin_proba:
                pm, pertes = proba_meilleur_et_perte(stats)
            if pret:
                tete = max(range(len(actifs)), key=lambda j: pm[j])
                ok = pm[tete] >= regle['p_meilleur']
                if not ok and regle['perte_max'] is not None:
                    ok = pertes[tete] <= regle['perte_max']
                if ok:
                    gagnant, jour_decision = actifs[tete], jour
                    break
            if regle['max_jours'] is not None and jour >= regle['max_jours']:
                break       # sans conclusion : les parts restent, décision à la main (non simulée)

        # 4. parts du lendemain
        if strategie == 'thompson':
            st_u = [(resume_bras(comptes[i])[1], resume_bras(comptes[i])[2]) for i in upsell_actifs]
            pm_u, _ = proba_meilleur_et_perte(st_u)
            w = poids_thompson(dict(zip(upsell_actifs, pm_u)), upsell_actifs, part_temoin)
            poids = [0.0] * k
            poids[0] = part_temoin
            for i, v in w.items():
                poids[i] = v
        else:
            poids = [(1.0 / len(actifs)) if actif[i] else 0.0 for i in indices]

    # Perte sur l'horizon complet
    jours_faits = jour
    reste = HORIZON_JOURS - jours_faits
    perte_horizon = perte_essai
    if reste > 0:
        if gagnant is None:
            par_fiche = sum(w * (meilleure - v) for w, v in zip(poids, vraies))
        elif gagnant == 0:
            par_fiche = meilleure - vraies[0]
        else:
            par_fiche = ((1 - PART_TEMOIN_APRES) * (meilleure - vraies[gagnant])
                         + PART_TEMOIN_APRES * (meilleure - vraies[0]))
        perte_horizon += reste * trafic * par_fiche

    meilleur_indice = max((i for i in indices if admissible[i]), key=lambda i: vraies[i])
    tous_egaux = max(vraies) - min(vraies) < 1e-9
    if gagnant is None:
        verdict = 'aucune'
    elif tous_egaux:
        verdict = 'indifferent'
    elif not admissible[gagnant]:
        verdict = 'mauvaise'                      # bras qui casse le garde-fou déclaré gagnant
    elif gagnant == 0 or vraies[gagnant] < vraies[0] - 1e-9:
        verdict = 'mauvaise'                      # retour au témoin alors qu'un encadré rapporte
    elif gagnant == meilleur_indice:
        verdict = 'meilleur'
    else:
        verdict = 'correct'                       # mieux que le témoin, pas le meilleur
    return dict(jour=jour_decision, verdict=verdict, perte_essai=perte_essai,
                perte_horizon=perte_horizon, fausse_pause=fausse_pause,
                nocif_en_pause=nocif_en_pause, nocif_present=not all(admissible))


VARIANTES = [
    # (libellé, stratégie, règle)
    ('fixed / référentiel', 'fixed', REGLE_REFERENTIEL),
    ('fixed / proposée', 'fixed', REGLE_PROPOSEE),
    ('test_and_roll / 400 par bras', 'test_and_roll', REGLE_REFERENTIEL),
    ('test_and_roll / taille calculée', 'test_and_roll', REGLE_PROPOSEE),
    ('thompson / référentiel', 'thompson', REGLE_REFERENTIEL),
    ('thompson / proposée', 'thompson', REGLE_PROPOSEE),
]


def taille_tr_calculee(trafic):
    s = ecart_type_vrai(P0, 0.0)
    return int(round(taille_test_and_roll(trafic * 90.0, s, 3.0)))


def cellule(args):
    (id_cellule, nom_scenario, bras, trafic, libelle, strategie, regle, reps) = args
    rng = random.Random(GRAINE * 1000 + id_cellule)
    n_test = None
    if strategie == 'test_and_roll':
        n_test = 400 if regle['nom'] == 'referentiel' else taille_tr_calculee(trafic)
    sorties = [simuler(bras, trafic, strategie, regle, rng, n_test) for _ in range(reps)]
    decides = sorted(s['jour'] for s in sorties if s['jour'] is not None)
    n = float(len(sorties))

    def part(cle):
        return 100.0 * sum(1 for s in sorties if s['verdict'] == cle) / n
    nocifs = [s for s in sorties if s['nocif_present']]
    return dict(
        scenario=nom_scenario, trafic=trafic, variante=libelle,
        decide=100.0 * len(decides) / n,
        jour_median=(decides[len(decides) // 2] if decides else None),
        jour_p90=(decides[min(len(decides) - 1, int(0.9 * len(decides)))] if decides else None),
        meilleur=part('meilleur'), correct=part('correct'), mauvaise=part('mauvaise'),
        indifferent=part('indifferent'),
        fausse_pause=100.0 * sum(1 for s in sorties if s['fausse_pause']) / n,
        nocif_pause=(100.0 * sum(1 for s in nocifs if s['nocif_en_pause']) / len(nocifs)) if nocifs else None,
        perte_essai=sum(s['perte_essai'] for s in sorties) / n,
        perte_horizon=sum(s['perte_horizon'] for s in sorties) / n,
        n_test=n_test,
    )


# --------------------------------------------------------------------------------------
# Sorties
# --------------------------------------------------------------------------------------
def f(x, d=0):
    if x is None:
        return '—'
    return ('%.' + str(d) + 'f') % x


def imprimer_hypotheses():
    print('## 1. Hypothèses de la simulation')
    print()
    print('| Hypothèse | Valeur |')
    print('|---|---|')
    print('| Graine | %d |' % GRAINE)
    print('| Taux de commande de l\'étape 2 (témoin) | %.0f %% |' % (100 * P0))
    print('| Part des commandes sans code (kit à 199) | %.0f %% |' % (100 * PART_SANS_CODE))
    print('| Prix : kit avec code, kit sans code | 99, 199 MAD |')
    print('| Prix du 2e kit : avec code, sans code | 59, 99 MAD |')
    print('| Revenu par fiche du témoin | %.2f MAD (écart-type %.1f) |' % (moyenne_vraie(P0, 0), ecart_type_vrai(P0, 0)))
    print('| Bras | témoin + A, B, C à parts égales au départ |')
    print('| Scénarios de prise | A = taux annoncé, B = 75 % de ce taux, C = 50 % |')
    print('| Horizon | %d jours ; après bascule : gagnant %.0f %%, témoin %.0f %% |'
          % (HORIZON_JOURS, 100 * (1 - PART_TEMOIN_APRES), 100 * PART_TEMOIN_APRES))
    print('| Regards | un par jour (la tâche réelle : un par heure) |')
    print()
    print('Revenu vrai par fiche, par scénario (MAD) :')
    print()
    print('| Scénario | Témoin | A | B | C |')
    print('|---|---|---|---|---|')
    for nom, bras in scenarios():
        print('| %s | %s |' % (nom, ' | '.join('%.2f' % moyenne_vraie(p, t) for _, p, t in bras)))
    print()
    print('Règles comparées :')
    print()
    print('| Paramètre | Référentiel (D11) | Proposée |')
    print('|---|---|---|')
    for cle, lib in [('min_jours', 'Jours minimum'), ('min_par_bras', 'Fiches minimum par bras'),
                     ('p_meilleur', 'Probabilité d\'être le meilleur'),
                     ('perte_max', 'ou perte attendue du bras en tête ≤ (MAD par fiche)'),
                     ('max_jours', 'Durée maximum (jours)'),
                     ('gf_marge', 'Garde-fou : baisse tolérée du taux de commande'),
                     ('gf_proba', 'Garde-fou : probabilité qui déclenche la pause'),
                     ('gf_min_par_bras', 'Garde-fou : fiches minimum par bras avant de juger')]:
        print('| %s | %s | %s |' % (lib, '—' if REGLE_REFERENTIEL[cle] is None else REGLE_REFERENTIEL[cle],
                                    '—' if REGLE_PROPOSEE[cle] is None else REGLE_PROPOSEE[cle]))
    print()
    print('`test_and_roll / taille calculée` : fiches par bras = formule de Feit et Berman (2019) '
          'avec population = 90 jours de trafic, écart-type du revenu par fiche, '
          'écart-type a priori entre bras = 3 MAD : %s fiches par bras pour %s fiches par jour.'
          % (', '.join(str(taille_tr_calculee(t)) for t in TRAFICS), ', '.join(str(t) for t in TRAFICS)))
    print()


def imprimer_controle(rng):
    print('## 2. Contrôle des outils de calcul')
    print()
    print('Probabilité d\'être le meilleur : méthode de production (Dirichlet sur les montants, '
          '20 000 tirages) contre l\'approximation normale utilisée pour simuler vite.')
    print()
    print('| Jeu de données | Bras | Dirichlet | Approx. normale |')
    print('|---|---|---|---|')
    jeux = [
        ('400 fiches par bras, prise 10 %', 400, [(P0, 0), (P0, .10), (P0, .075), (P0, .05)]),
        ('1 500 fiches par bras, prise 20 %', 1500, [(P0, 0), (P0, .20), (P0, .15), (P0, .10)]),
        ('120 fiches par bras, sans effet', 120, [(P0, 0), (P0, 0), (P0, 0), (P0, 0)]),
    ]
    noms = ['témoin', 'A', 'B', 'C']
    for lib, n, params in jeux:
        comptes = []
        for p, t in params:
            acc, cw = 0.0, []
            for pr in loi_bras(p, t):
                acc += pr
                cw.append(acc)
            issues = rng.choices(range(5), cum_weights=cw, k=n)
            comptes.append([issues.count(v) for v in range(5)])
        d = proba_meilleur_dirichlet(comptes, 20000, rng)
        a, _ = proba_meilleur_et_perte([(resume_bras(c)[1], resume_bras(c)[2]) for c in comptes])
        for i in range(4):
            print('| %s | %s | %.3f | %.3f |' % (lib if i == 0 else '', noms[i], d[i], a[i]))
    print()
    stat, ddl, pv = khi2_p_valeur([260, 240, 255, 245], [250, 250, 250, 250])
    print('Khi-deux : observé 260/240/255/245 contre 250 attendus → statistique %.3f, %d degrés de liberté, '
          'p = %.4f (valeur de table : 0,8013).' % (stat, ddl, pv))
    print()


def imprimer_srm(rng, reps):
    print('## 7. Contrôle de répartition (khi-deux, seuil 0,0005)')
    print()
    print('Un contrôle par jour pendant 30 jours, 4 bras. « Fausse alerte » : au moins une alerte en 30 jours '
          'alors que le tirage est sain. « Panne » : un bras perd une part de ses affectations. '
          'L\'attendu est la somme, jour par jour, du nombre de fiches multiplié par les poids journalisés.')
    print()
    print('| Fiches par jour | Parts | Fausse alerte | Panne 10 % vue à 14 j | Panne 10 % vue à 30 j | '
          'Panne 30 % vue à 7 j | Panne 30 % vue à 14 j |')
    print('|---|---|---|---|---|---|---|')
    for trafic in TRAFICS:
        for lib, variable in (('fixes', False), ('variables (bandit)', True)):
            vus = {}
            for mode, fuite in (('sain', 0.0), ('p10', 0.10), ('p30', 0.30)):
                jours_alerte = []
                for _ in range(reps):
                    obs = [0, 0, 0, 0]
                    att = [0.0, 0.0, 0.0, 0.0]
                    alerte_jour = None
                    for jour in range(1, 31):
                        if variable:
                            brut = [rng.uniform(0.1, 0.5) for _ in range(3)]
                            tot = sum(brut)
                            w = [0.25] + [0.75 * b / tot for b in brut]
                        else:
                            w = [0.25] * 4
                        cw, acc = [], 0.0
                        for x in w:
                            acc += x
                            cw.append(acc)
                        tir = rng.choices(range(4), cum_weights=cw, k=trafic)
                        for i in range(4):
                            n_i = tir.count(i)
                            if fuite and i == 2:
                                n_i = sum(1 for _ in range(n_i) if rng.random() > fuite)
                            obs[i] += n_i
                            att[i] += trafic * w[i]
                        total_obs = float(sum(obs))
                        total_att = sum(att)
                        attendus = [a * total_obs / total_att for a in att]
                        if alerte_jour is None and khi2_p_valeur(obs, attendus)[2] < 0.0005:
                            alerte_jour = jour
                    jours_alerte.append(alerte_jour)
                vus[mode] = jours_alerte

            def part(mode, limite):
                return 100.0 * sum(1 for j in vus[mode] if j is not None and j <= limite) / reps
            print('| %d | %s | %.1f %% | %.0f %% | %.0f %% | %.0f %% | %.0f %% |'
                  % (trafic, lib, part('sain', 30), part('p10', 14), part('p10', 30), part('p30', 7), part('p30', 14)))
    print()


def imprimer_reference():
    print('## 6. Repère : ce que coûterait de ne pas tester')
    print()
    print('Perte sur %d jours si le bras A était servi à %.0f %% dès le premier jour, sans essai '
          '(seule la part témoin coûte, plus l\'écart de A au meilleur bras). Calcul exact, sans tirage.'
          % (HORIZON_JOURS, 100 * (1 - PART_TEMOIN_APRES)))
    print()
    print('| Scénario | ' + ' | '.join('%d fiches/jour' % t for t in TRAFICS) + ' |')
    print('|---|' + '---|' * len(TRAFICS))
    for nom, bras in scenarios():
        vraies = [moyenne_vraie(p, t) for _, p, t in bras]
        adm = [(bras[0][1] - p) <= 0.015 + 1e-9 for _, p, _ in bras]
        best = max(v for v, ok in zip(vraies, adm) if ok)
        par_fiche = (1 - PART_TEMOIN_APRES) * (best - vraies[1]) + PART_TEMOIN_APRES * (best - vraies[0])
        print('| %s | %s |' % (nom, ' | '.join('%.0f' % (HORIZON_JOURS * t * par_fiche) for t in TRAFICS)))
    print()


def lignes_tailles():
    """Table des tailles d'échantillon (formule classique, unilatéral 5 %, puissance 80 %)."""
    lignes = []
    for p0 in (0.45, 0.57, 0.70):
        s = PART_SANS_CODE
        panier = (1 - s) * PRIX_CODE + s * PRIX_SANS_CODE
        upsell_moyen = (1 - s) * PRIX_UPSELL_CODE + s * PRIX_UPSELL_SANS_CODE

        def var_rev(p, t):
            m = p * (panier + t * upsell_moyen)
            e2 = p * ((1 - s) * ((1 - t) * PRIX_CODE ** 2 + t * (PRIX_CODE + PRIX_UPSELL_CODE) ** 2)
                      + s * ((1 - t) * PRIX_SANS_CODE ** 2 + t * (PRIX_SANS_CODE + PRIX_UPSELL_SANS_CODE) ** 2))
            return e2 - m * m
        for t in (0.05, 0.10, 0.15, 0.20, 0.30):
            delta = p0 * t * upsell_moyen
            n = taille_classique(delta, var_rev(p0, t), var_rev(p0, 0.0))
            lignes.append(('K02 revenu par fiche, encadré contre témoin', p0, 'taux de prise %d %%' % round(100 * t),
                           round(delta, 2), round(math.sqrt(var_rev(p0, 0.0)), 1), int(math.ceil(n))))
        for t_a, t_b in ((0.10, 0.075), (0.20, 0.15), (0.20, 0.10)):
            delta = p0 * (t_a - t_b) * upsell_moyen
            n = taille_classique(delta, var_rev(p0, t_a), var_rev(p0, t_b))
            lignes.append(('K02 revenu par fiche, encadré contre encadré', p0,
                           'prise %d %% contre %s %%' % (round(100 * t_a), ('%g' % (100 * t_b)).replace('.', ',')),
                           round(delta, 2), round(math.sqrt(var_rev(p0, t_b)), 1), int(math.ceil(n))))
        for d in (0.015, 0.02, 0.03, 0.05, 0.08):
            p1 = p0 - d
            n = taille_classique(d, p1 * (1 - p1), p0 * (1 - p0))
            lignes.append(('K04 taux de commande, baisse à détecter', p0,
                           'baisse de %s point(s)' % ('%g' % (100 * d)).replace('.', ','),
                           d, round(math.sqrt(p0 * (1 - p0)), 3), int(math.ceil(n))))
        for ta, tb in ((0.10, 0.05), (0.10, 0.075), (0.20, 0.15)):
            # K01 : taux de prise parmi les commandes ; fiches = commandes / p0
            n_cmd = taille_classique(ta - tb, ta * (1 - ta), tb * (1 - tb))
            lignes.append(('K01 taux de prise, encadré contre encadré', p0,
                           'prise %d %% contre %s %%' % (round(100 * ta), ('%g' % (100 * tb)).replace('.', ',')),
                           round(ta - tb, 3), round(math.sqrt(tb * (1 - tb)), 3), int(math.ceil(n_cmd / p0))))
    sortie = []
    for (indic, p0, effet, delta, sd, n) in lignes:
        for trafic in TRAFICS:
            for nb in (2, 4):
                jours = int(math.ceil(n * nb / float(trafic)))
                sortie.append([indic, ('%.2f' % p0), effet, delta, sd, n, trafic, nb, jours])
    return sortie


def ecrire_csv(chemin):
    with open(chemin, 'w', newline='', encoding='utf-8') as fh:
        w = csv.writer(fh)
        w.writerow(['indicateur', 'taux_commande_temoin', 'effet_a_detecter', 'ecart', 'ecart_type_par_fiche',
                    'fiches_par_bras', 'fiches_par_jour', 'nombre_de_bras', 'jours_a_parts_egales'])
        for ligne in lignes_tailles():
            w.writerow(ligne)


def imprimer_resultats(resultats):
    print('## 3. Résultats par scénario')
    print()
    print('Colonnes : **Décidé** = part des essais où une bascule automatique a eu lieu avant %d jours ; '
          '**Jour** = jour médian de la bascule (et 9e décile) ; **Meilleur** = le vrai meilleur bras a gagné ; '
          '**Correct** = un encadré meilleur que le témoin, mais pas le meilleur ; '
          '**Mauvaise** = retour au témoin alors qu\'un encadré rapporte, ou bras hors garde-fou déclaré gagnant ; '
          '**Fausse pause** = un bras sain mis en pause par le garde-fou ; '
          '**Perte essai** = revenu commandé perdu avant la décision, contre le meilleur bras servi à tous (MAD) ; '
          '**Perte %d j** = même perte sur les %d jours, bascule et part témoin comprises.'
          % (HORIZON_JOURS, HORIZON_JOURS, HORIZON_JOURS))
    print()
    for nom, _ in scenarios():
        print('### Scénario `%s`' % nom)
        print()
        entete = '| Fiches/jour | Stratégie / règle | Décidé | Jour (méd. – p90) | Meilleur | Correct | Mauvaise | Fausse pause |'
        sep = '|---|---|---|---|---|---|---|---|'
        nocif = any(r['nocif_pause'] is not None for r in resultats if r['scenario'] == nom)
        if nocif:
            entete += ' Bras nocif en pause |'
            sep += '---|'
        entete += ' Perte essai | Perte %d j |' % HORIZON_JOURS
        sep += '---|---|'
        print(entete)
        print(sep)
        for r in resultats:
            if r['scenario'] != nom:
                continue
            jour = '—' if r['jour_median'] is None else '%d – %d' % (r['jour_median'], r['jour_p90'])
            if nom == 'sans_effet':
                meilleur, correct, mauvaise = '(égaux)', '(égaux)', '(égaux)'
            else:
                meilleur, correct, mauvaise = f(r['meilleur']) + ' %', f(r['correct']) + ' %', f(r['mauvaise']) + ' %'
            ligne = '| %d | %s | %s %% | %s | %s | %s | %s | %s %% |' % (
                r['trafic'], r['variante'], f(r['decide']), jour, meilleur, correct, mauvaise, f(r['fausse_pause']))
            if nocif:
                ligne += ' %s %% |' % f(r['nocif_pause'])
            ligne += ' %s | %s |' % (f(r['perte_essai']), f(r['perte_horizon']))
            print(ligne)
        print()


def imprimer_synthese(resultats):
    print('## 4. Synthèse par règle (moyenne des scénarios `prise_5`, `prise_10`, `prise_20`)')
    print()
    print('| Fiches/jour | Stratégie / règle | Décidé | Jour médian moyen | Meilleur | Mauvaise | Fausse pause | Perte %d j (MAD) |'
          % HORIZON_JOURS)
    print('|---|---|---|---|---|---|---|---|')
    for trafic in TRAFICS:
        for lib, _, _ in VARIANTES:
            lot = [r for r in resultats if r['trafic'] == trafic and r['variante'] == lib
                   and r['scenario'].startswith('prise_')]
            if not lot:
                continue
            n = float(len(lot))
            jours = [r['jour_median'] for r in lot if r['jour_median'] is not None]
            print('| %d | %s | %s %% | %s | %s %% | %s %% | %s %% | %s |' % (
                trafic, lib, f(sum(r['decide'] for r in lot) / n),
                f(sum(jours) / len(jours)) if jours else '—',
                f(sum(r['meilleur'] for r in lot) / n), f(sum(r['mauvaise'] for r in lot) / n),
                f(sum(r['fausse_pause'] for r in lot) / n), f(sum(r['perte_horizon'] for r in lot) / n)))
    print()
    print('## 5. Garde-fou seul')
    print()
    print('| Fiches/jour | Règle | Fausse pause (scénario `sans_effet`, stratégie fixed) | '
          'Bras à −2 points mis en pause | Bras à −8 points mis en pause |')
    print('|---|---|---|---|---|')
    for trafic in TRAFICS:
        for lib in ('fixed / référentiel', 'fixed / proposée'):
            def val(sc, cle):
                for r in resultats:
                    if r['trafic'] == trafic and r['variante'] == lib and r['scenario'] == sc:
                        return r[cle]
                return None
            print('| %d | %s | %s %% | %s %% | %s %% |' % (
                trafic, lib.split(' / ')[1], f(val('sans_effet', 'fausse_pause')),
                f(val('bras_nocif_2pts', 'nocif_pause')), f(val('bras_casse_8pts', 'nocif_pause'))))
    print()


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--reps', type=int, default=400, help='essais simulés par cellule')
    ap.add_argument('--jobs', type=int, default=1)
    ap.add_argument('--csv', default=None, help='écrit la table des tailles d\'échantillon')
    ap.add_argument('--scenario', default=None, help='ne simuler que ce scénario')
    args = ap.parse_args()

    debut = time.time()
    if args.csv:
        ecrire_csv(args.csv)

    taches = []
    id_cellule = 0
    for nom, bras in scenarios():
        for trafic in TRAFICS:
            for lib, strategie, regle in VARIANTES:
                id_cellule += 1
                if args.scenario and nom != args.scenario:
                    continue
                taches.append((id_cellule, nom, bras, trafic, lib, strategie, regle, args.reps))

    if args.jobs > 1:
        from concurrent.futures import ProcessPoolExecutor
        with ProcessPoolExecutor(max_workers=args.jobs) as ex:
            resultats = list(ex.map(cellule, taches))
    else:
        resultats = [cellule(t) for t in taches]

    rng = random.Random(GRAINE)
    print('# Sortie de simulation.py — %d essais par cellule, graine %d' % (args.reps, GRAINE))
    print()
    print('Simulation sous hypothèses. Aucune de ces valeurs n\'est une mesure du site.')
    print()
    imprimer_hypotheses()
    imprimer_controle(rng)
    imprimer_resultats(resultats)
    imprimer_synthese(resultats)
    imprimer_reference()
    imprimer_srm(random.Random(GRAINE + 1), max(100, args.reps))
    sys.stderr.write('durée : %.0f s\n' % (time.time() - debut))


if __name__ == '__main__':
    main()
