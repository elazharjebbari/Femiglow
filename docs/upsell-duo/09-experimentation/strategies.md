# 09 — Les trois stratégies de trafic

Décision D10. Valeurs de configuration : [configuration.yaml](configuration.yaml). Règle de bascule commune : [regle-arret-bascule.md](regle-arret-bascule.md). Effet simulé : [resultats-simulation.md](resultats-simulation.md).

Tous les chiffres des exemples sont **inventés pour l'exemple** et calculés par script (graine 42, 20 000 tirages) ; recalculés après AR27 et AR28 avec les montants 0, 99, 158, 199, 298 (le même script reproduit d'abord à l'identique les anciens chiffres).

## 1. Ce que les trois ont en commun

- Un témoin sans encadré, toujours (F2). Sa part ne bouge pas pendant l'expérience : c'est la référence du garde-fou.
- Le tirage : [moteur.md](moteur.md) §2. Les stratégies ne changent que les **poids**.
- La mesure : revenu commandé hors livraison par fiche affectée (K02), fiches mûres.
- Le garde-fou et le contrôle de répartition tournent quelle que soit la stratégie.
- La même fonction `decide()` ; la stratégie n'en change que deux endroits : comment les poids évoluent, et quand on a le droit de conclure.

| | `fixed` | `test_and_roll` | `thompson` |
|---|---|---|---|
| Poids pendant l'essai | fixes | fixes | recalculés à chaque passage |
| Fin de l'essai | règle AR02 si `auto_switch`, sinon à la main | fin de la phase d'essai fixée à l'avance : `min_days` écoulés et taille atteinte (jamais sous 400 fiches mûres par bras) | règle AR02 |
| Choix du bras | règle AR02 : 95 % ou perte attendue ≤ 1 % | meilleur revenu par fiche attendu, sans seuil de probabilité, garde-fou respecté (AR22) | règle AR02 |
| À choisir quand | premier test (Q9) ; lecture simple | **par défaut (AR04)** ; trafic modeste, date de fin connue d'avance | plus de 400 fiches par jour, ou plus de 4 bras |
| Risque propre | aucun | décide même si rien n'est clair | chiffres par bras biaisés si le taux de commande varie dans le temps ([pieges.md](pieges.md) §7) |

## 2. Le modèle du revenu par fiche

### Le problème

Le revenu d'une fiche n'est ni un oui/non ni une courbe en cloche. Sur 100 fiches : une quarantaine valent 0, la plupart des autres 99, quelques-unes 158 (kit + 2e kit avec code), 199 ou 298 (sans code). Une loi normale par fiche serait fausse ; un simple taux ignorerait les montants.

### Le modèle retenu : une loi de Dirichlet sur les montants observés

Pour chaque bras, on compte les fiches par montant commandé hors livraison : `{0: 301, 9900: 339, 19900: 60}`. Le bras est décrit par les **parts** de chaque montant. Ces parts sont inconnues ; leur loi a posteriori est une Dirichlet de paramètres (a priori + effectifs). Le revenu par fiche du bras est la somme des parts × montants.

| Élément | Choix |
|---|---|
| Catégories | tous les montants distincts observés dans l'expérience, tous bras confondus, plus 0 |
| A priori | le même pour tous les bras : `prior_pseudo_count` (2) fiches fictives, réparties comme l'ensemble des fiches de l'expérience |
| A posteriori du bras | Dirichlet(a priori + effectifs du bras) |
| Un tirage | une part par montant (lois gamma normalisées), puis revenu = Σ part × montant |
| Probabilité d'être le meilleur | part des tirages où ce bras a le revenu le plus haut |
| Perte attendue d'un bras | moyenne, sur les tirages, de (meilleur revenu du tirage − revenu de ce bras) |

### Pourquoi celui-là

| Autre modèle | Pourquoi il est écarté |
|---|---|
| Normale sur la moyenne par fiche | correcte au-delà de quelques centaines de fiches (la simulation s'en sert pour aller vite, écart de 0,005 au plus), fausse en dessous : justement là où le bandit décide de ses premiers poids |
| Bêta (commande) × Bêta (part des commandes avec 2e kit) × panier fixe | suppose un seul panier de base. Faux dès qu'il y a deux prix (avec et sans code), un autre produit, ou deux offres de prix différents (59 contre 60) |
| Bêta × log-normale sur le panier | les paniers prennent 4 ou 5 valeurs, pas un continuum |
| Bootstrap bayésien pur | c'est le même calcul avec un a priori nul. Un bras sans aucune commande y vaut 0 avec certitude ; l'a priori commun de 2 fiches évite ce cas et ne pèse plus rien au-delà de 100 fiches |

Le modèle retenu contient le deuxième comme cas particulier (un seul panier) et se confond avec le dernier quand les effectifs montent. Il ne suppose rien sur les prix : il marche tel quel pour une offre `other_product`.

Garde : si l'expérience compte plus de 30 montants distincts (codes variés), les montants sont arrondis à la dizaine de MAD avant comptage.

### Ce que le modèle ne corrige pas

Le bruit vient surtout de « commande ou pas » : une fiche vaut 0 ou une centaine de MAD. Le gain d'un 2e kit, lui, vaut quelques MAD par fiche. Aucun modèle ne change ce rapport ; il fixe la durée des tests ([tailles-echantillon.csv](tailles-echantillon.csv)).

## 3. Pseudo-code : probabilité d'être le meilleur, générateur à graine

```ts
// Générateur déterministe (mulberry32). Même graine, même suite.
function mulberry32(seed: number): Rng {
  let a = seed >>> 0;
  return {
    next() {
      a = (a + 0x6d2b79f5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    },
  };
}

// Normale centrée réduite (Box-Muller), à partir du générateur.
function sampleNormal(rng: Rng): number {
  let u = 0;
  while (u === 0) u = rng.next();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * rng.next());
}

// Gamma(forme, 1) — Marsaglia et Tsang (2000). Forme < 1 : astuce de la puissance.
function sampleGamma(shape: number, rng: Rng): number {
  if (shape <= 0) return 0;
  if (shape < 1) {
    let u = 0;
    while (u === 0) u = rng.next();
    return sampleGamma(shape + 1, rng) * Math.pow(u, 1 / shape);
  }
  const d = shape - 1 / 3;
  const c = 1 / Math.sqrt(9 * d);
  for (;;) {
    let x: number;
    let v: number;
    do {
      x = sampleNormal(rng);
      v = 1 + c * x;
    } while (v <= 0);
    v = v * v * v;
    const u = rng.next();
    if (u < 1 - 0.0331 * x * x * x * x) return d * v;
    if (Math.log(u) < 0.5 * x * x + d * (1 - v + Math.log(v))) return d * v;
  }
}

// draws[t][a] = revenu par fiche (MAD) du bras a au tirage t.
function posteriorMeanDraws(arms: ArmStats[], opts: { draws: number; priorPseudoCount: number }, rng: Rng): number[][] {
  // 1. montants distincts, tous bras confondus (0 compris)
  const amounts = distinctAmounts(arms);                       // centimes, triés
  // 2. a priori commun : priorPseudoCount fiches réparties comme l'ensemble
  const total = sum(arms.map((a) => a.n));
  const prior = amounts.map((m) =>
    total > 0 ? (opts.priorPseudoCount * sum(arms.map((a) => a.amounts.get(m) ?? 0))) / total
              : opts.priorPseudoCount / amounts.length);
  // 3. tirages
  const out: number[][] = [];
  for (let t = 0; t < opts.draws; t += 1) {
    const row: number[] = [];
    for (const arm of arms) {
      let mass = 0;
      let revenue = 0;
      for (let k = 0; k < amounts.length; k += 1) {
        const g = sampleGamma(prior[k] + (arm.amounts.get(amounts[k]) ?? 0), rng);
        mass += g;
        revenue += g * amounts[k];
      }
      row.push(mass > 0 ? revenue / mass / 100 : 0);
    }
    out.push(row);
  }
  return out;
}

function probabilityBest(draws: number[][]): number[] {
  const wins = new Array(draws[0].length).fill(0);
  for (const row of draws) wins[argMax(row)] += 1;            // égalité : premier indice
  return wins.map((w) => w / draws.length);
}

function expectedLoss(draws: number[][]): number[] {
  const loss = new Array(draws[0].length).fill(0);
  for (const row of draws) {
    const best = Math.max(...row);
    row.forEach((v, a) => { loss[a] += best - v; });
  }
  return loss.map((l) => l / draws.length);
}

// Garde-fou : P(taux du bras < taux du témoin − marge). Bêta(1 + commandes, 1 + fiches − commandes).
function orderRateDropProbability(arm, control, marginBp: number, draws: number, rng: Rng): number {
  const beta = (a: number, b: number) => { const x = sampleGamma(a, rng); return x / (x + sampleGamma(b, rng)); };
  let hits = 0;
  for (let t = 0; t < draws; t += 1) {
    const pa = beta(1 + arm.orders, 1 + arm.n - arm.orders);
    const pc = beta(1 + control.orders, 1 + control.n - control.orders);
    if (pa < pc - marginBp / 10_000) hits += 1;
  }
  return hits / draws;
}
```

Ordre des appels au générateur, à figer et à tester : d'abord tous les tirages de revenu (bras dans l'ordre du §2 de [moteur.md](moteur.md), montants croissants), puis les garde-fous (bras dans le même ordre). Changer cet ordre change les chiffres à la troisième décimale, et casse les tests d'exemple.

Nombre de tirages : 10 000 (`draws`). L'erreur sur une probabilité de 0,95 est alors de ± 0,004.

## 4. Stratégie `fixed` — parts fixes

### Paramètres

| Paramètre | Où | Défaut |
|---|---|---|
| Part de chaque bras | `upsell_arm.base_weight_bp` | égales |
| `auto_switch` | `upsell_experiment.auto_switch` | faux pour le premier test (Q9) |
| Seuils de bascule et de garde-fou | communs, [configuration.yaml](configuration.yaml) | — |

### Algorithme, à chaque passage de la tâche

1. Lire les chiffres par bras (fiches mûres).
2. Contrôle de répartition ; alerte s'il échoue.
3. Garde-fou de chaque encadré : alerte ou pause. Un bras mis en pause rend sa part aux autres encadrés actifs, au prorata de leur part de départ ; la part du témoin ne change pas.
4. Si `auto_switch` : évaluer la règle AR02 (ex-D11). Sinon : ne rien décider ; l'admin affiche les mêmes chiffres et ce qui manque.
5. Rien d'autre : les poids ne bougent pas.

### Exemple complet

Jour 14, 200 fiches par jour, 4 bras à 25 %.

| Bras | Fiches | Commandes | dont 99 | dont 158 | dont 199 | dont 298 | K04 | K01 | K02 |
|---|---|---|---|---|---|---|---|---|---|
| témoin | 700 | 399 | 339 | — | 60 | — | 57,0 % | — | 65,00 |
| A | 700 | 405 | 310 | 35 | 53 | 7 | 57,9 % | 10,4 % | 69,79 |
| B | 700 | 392 | 305 | 27 | 55 | 5 | 56,0 % | 8,2 % | 66,99 |
| C | 700 | 362 | 284 | 23 | 50 | 5 | 51,7 % | 7,7 % | 61,70 |

Vérification de K02 pour A : (310 × 99 + 35 × 158 + 53 × 199 + 7 × 298) ÷ 700 = 48 853 ÷ 700 = 69,79.

A priori commun (2 fiches réparties comme les 2 800) : 0,887 sur « 0 », 0,884 sur « 99 », 0,061 sur « 158 », 0,156 sur « 199 », 0,012 sur « 298 ».

Résultat des 20 000 tirages :

| Bras | Probabilité d'être le meilleur | Perte attendue (MAD par fiche) | Probabilité de battre le témoin | Écart au témoin, intervalle à 90 % | Probabilité que le taux de commande baisse de plus de 1,5 point |
|---|---|---|---|---|---|
| témoin | 5,1 % | 5,33 | — | — | — |
| A | 75,0 % | 0,51 | 91,8 % | −0,84 à +10,54 | 18,4 % |
| B | 19,4 % | 3,36 | 71,6 % | −3,71 à +7,60 | 42,3 % |
| C | 0,4 % | 8,63 | 16,9 % | −8,91 à +2,40 | 92,4 % |

Lecture :

| Point | Règle du référentiel | Règle proposée |
|---|---|---|
| Répartition | 700 partout : khi-deux 0, rien à signaler | idem |
| Garde-fou de C (92,4 %) | > 90 % : **C est mis en pause** | > 90 % : alerte ; < 97,5 % : pas de pause |
| Conditions de temps et d'effectif | 14 jours ≥ 7, 700 ≥ 400 : remplies | idem |
| Bascule | A est à 75,0 %, sous 95 % : **pas de bascule** | perte attendue de A = 0,51 ≤ 1 % × 65,00 = 0,65 : **bascule sur A** |

Avec la règle du référentiel, après la pause de C, le recalcul sur trois bras donne A à 75,2 %, perte 0,51 : toujours pas de bascule. Il faudrait à ce rythme plusieurs semaines de plus pour atteindre 95 %, alors que l'écart d'un intervalle à l'autre ne dit déjà plus grand-chose d'utile.

## 5. Stratégie `test_and_roll` — essai puis bascule

### Principe

On fixe **à l'avance** le nombre de fiches par bras. Pendant l'essai, parts égales. À la fin, le bras au meilleur revenu par fiche attendu reçoit tout le trafic, moins la part témoin, sans exiger de seuil de probabilité, à condition que le garde-fou soit respecté (AR22 : le critère « 95 % ou perte ≤ 1 % » d'AR02 vaut pour `fixed` et `thompson`). La taille est choisie pour maximiser le revenu total attendu sur la période où l'offre vivra, pas pour « prouver » quoi que ce soit (Feit et Berman, 2019).

### Paramètres

| Paramètre | Sens | Défaut |
|---|---|---|
| `test_size_per_arm` | fiches par bras ; si nul, calculé | nul |
| `auto_size.population_days` | durée de vie prévue de l'offre, en jours de trafic | 90 |
| `auto_size.prior_sd_mad` | écart-type a priori des vraies différences de revenu par fiche entre bras | 3 |
| `min_days` (colonne de l'expérience) | durée minimum de l'essai | 7 |

Taille calculée, pour deux bras, avec s = écart-type du revenu par fiche, σ = `prior_sd_mad`, N = fiches attendues sur `population_days` :

```
n = racine( N/4 × (s/σ)² + (3/4 × (s/σ)²)² ) − 3/4 × (s/σ)²
```

La formule est écrite pour deux bras ; elle est appliquée telle quelle à chaque bras, ce qui est prudent (un peu trop de fiches) avec trois encadrés. s se lit sur les 14 derniers jours de commandes ; à défaut, 62,5 MAD (hypothèse de la simulation).

### Algorithme

1. Au lancement : calculer et figer `test_size_per_arm` (écrit dans le journal, type `manual`, avec N, s, σ).
2. Pendant l'essai : comme `fixed`, garde-fou et contrôle de répartition compris.
3. Fin de l'essai quand `min_days` sont écoulés **et** que chaque bras actif a `test_size_per_arm` fiches mûres.
4. Choisir le bras actif de plus haut revenu par fiche attendu (moyenne a posteriori), témoin compris, parmi ceux dont le garde-fou est respecté : ni en pause ni en alerte (AR22). Égalité : voir [regle-arret-bascule.md](regle-arret-bascule.md) §8.
5. Si `auto_switch` : bascule. Sinon : alerte « essai terminé, bras conseillé : … ».

### Exemple complet

200 fiches par jour, offre prévue pour 90 jours : N = 18 000. s = 62,5 ; σ = 3 ; (s/σ)² = 434.

n = racine(18 000 ÷ 4 × 434 + (0,75 × 434)²) − 0,75 × 434 = racine(1 953 000 + 105 950) − 325,5 = 1 434,9 − 325,5 ≈ **1 110 fiches par bras**.

Avec 4 bras à 50 fiches par jour chacun : 22,2 jours, donc fin au jour 23.

| Si | Taille par bras | Durée à 4 bras |
|---|---|---|
| 100 fiches par jour (N = 9 000) | 715 | 29 jours |
| 200 fiches par jour (N = 18 000) | 1 110 | 23 jours |
| 400 fiches par jour (N = 36 000) | 1 679 | 17 jours |
| 200 fiches par jour, σ = 2 (bras supposés plus proches) | 1 489 | 30 jours |
| 200 fiches par jour, σ = 5 (bras supposés plus différents) | 730 | 15 jours |

Au jour 23, avec les mêmes proportions que l'exemple du §4 : A a la meilleure moyenne, C est en alerte de garde-fou sans être en pause. A reçoit 90 %, le témoin 10 %.

Ce que dit la simulation : cette stratégie conclut toujours, à date connue, avec 3 à 6 % de retours à tort au témoin ; à 400 fiches par bras au lieu de la taille calculée, elle conclut en 7 à 17 jours avec 6 à 9 % d'erreurs.

## 6. Stratégie `thompson` — bandit avec plancher

### Principe

À chaque passage, la part de chaque encadré suit sa probabilité d'être le meilleur **parmi les encadrés**. Un bon bras reçoit plus de fiches pendant le test lui-même ; un mauvais en reçoit moins, sans jamais tomber sous le plancher (F6).

### Paramètres

| Paramètre | Sens | Défaut |
|---|---|---|
| `floor_bp` | part minimum d'un encadré actif, en points de base du trafic total | 1 000 (10 %) |
| `control_weight_bp` | part fixe du témoin ; si nul, `base_weight_bp` du témoin | nul |
| `update_minutes` | intervalle minimum entre deux mises à jour | 60 |
| `warmup_per_arm` | parts égales tant qu'un encadré actif a moins de fiches que cela | 100 |

### Algorithme, à chaque passage

1. Garde-fou et contrôle de répartition, comme `fixed`.
2. Si un encadré actif a moins de `warmup_per_arm` fiches mûres : parts de départ, fin.
3. Tirages a posteriori sur les **encadrés actifs seulement** ; `p[a]` = probabilité que `a` soit le meilleur d'entre eux.
4. `reste = 10 000 − part du témoin`. `plancher = min(floor_bp, reste ÷ nombre d'encadrés actifs)`. `libre = reste − plancher × nombre d'encadrés actifs`.
5. `poids[a] = plancher + arrondi(libre × p[a])`. Le reliquat d'arrondi va au bras de plus grande probabilité : la somme fait 10 000.
6. Si aucun poids ne change de plus de 50 points de base, ne rien écrire.
7. Sinon écrire les poids et une ligne de journal `weights`.
8. Évaluer la règle AR02 (ex-D11) sur **tous** les bras, témoin compris.

Le témoin ne participe pas au partage : sa part fixe garde la référence du garde-fou stable dans le temps, et garantit qu'une visiteuse du témoin y reste (cases `[0, part du témoin)`).

### Exemple complet

Mêmes chiffres qu'au §4. Part du témoin : 2 500. Plancher : 1 000.

Probabilité d'être le meilleur **parmi A, B, C** : A 78,5 %, B 21,0 %, C 0,6 %.

`reste` = 7 500 ; `libre` = 7 500 − 3 × 1 000 = 4 500.

| Bras | Calcul | Poids |
|---|---|---|
| témoin | fixe | 2 500 |
| A | 1 000 + 4 500 × 0,785, plus le reliquat | 4 532 |
| B | 1 000 + 4 500 × 0,210 | 1 943 |
| C | 1 000 + 4 500 × 0,006 | 1 025 |
| Somme | | 10 000 |

Si C est mis en pause par le garde-fou : `libre` = 7 500 − 2 × 1 000 = 5 500 ; parmi A et B : 78,8 % et 21,2 % ; poids A 5 336, B 2 164, C 0, témoin 2 500.

Effet sur les tirages : une nouvelle visiteuse dont la case vaut 6 200 tombait chez B avec les parts égales (5 000 à 7 499) et tombe chez A avec les nouveaux poids (2 500 à 7 031). Une visiteuse déjà affectée à B y reste.

Ce que dit la simulation : à 100, 200 et 400 fiches par jour, le bandit ne fait pas mieux que les parts fixes (pertes égales au bruit près). Son intérêt commence quand il y a beaucoup de bras à écarter.

## 7. Choisir

| Situation | Stratégie |
|---|---|
| Premier test (Q9, AR23 : exception, il sert aussi à vérifier la mesure) | `fixed`, `auto_switch` faux, décision à la main |
| Tests suivants, moins de 400 fiches par jour, 2 à 4 bras | `test_and_roll` (défaut, AR04) ; `fixed` avec `auto_switch` reste possible |
| Plus de 400 fiches par jour, ou 5 bras et plus | `thompson` ; en dessous, la simulation ne lui trouve aucun avantage et l'admin l'indique (AR04) |
| Moins de 100 fiches par jour | deux bras seulement (témoin + un encadré), `test_and_roll` |

## Non vérifié

- Le pseudo-code n'a pas été exécuté en TypeScript. La logique (a priori commun, tirages gamma, probabilité, perte, garde-fou Bêta) a été exécutée en Python pour produire les exemples ; les tests de `thompson.test.ts` doivent retrouver ces valeurs à ± 0,01.
- L'application de la formule de Feit et Berman à plus de deux bras est une approximation assumée.
- `prior_sd_mad` = 3 est un jugement (les encadrés diffèrent de quelques MAD par fiche au plus), pas une mesure.
