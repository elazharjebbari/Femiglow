# 09 — Le moteur d'expérience

Dossier de code : `src/lib/upsell/experiment/` (`allocate.ts`, `thompson.ts`, `test-and-roll.ts`, `guardrail.ts`, `decide.ts`, `tick.ts`), plus `src/lib/upsell/assignment.ts` pour l'accès à la base. Règle G3 : tout ce qui calcule est pur ; la base, l'horloge et le hasard entrent par les arguments.

| Fichier | Pur | Rôle |
|---|---|---|
| `experiment/allocate.ts` | oui | tirer un bras à partir d'une graine et des poids |
| `experiment/thompson.ts` | oui | générateur à graine, tirages a posteriori, probabilité d'être le meilleur, perte attendue, poids du bandit |
| `experiment/test-and-roll.ts` | oui | taille de l'essai, fin de l'essai, choix du bras |
| `experiment/guardrail.ts` | oui | probabilité de baisse du taux de commande ; contrôle de répartition (khi-deux) |
| `experiment/decide.ts` | oui | à partir des chiffres par bras et de la configuration, la liste des actions à faire |
| `experiment/tick.ts` | non | `runUpsellTick()` : lit, appelle `decide`, écrit (voir [tache-planifiee.md](tache-planifiee.md)) |
| `assignment.ts` | non | affecter une fiche, enregistrer vue et coche |

## 1. Ce qui existe déjà et pourquoi on ne le reprend pas tel quel

Constaté : `assignVariant(experimentKey, visitorId, variants)` (`src/lib/chat/services/ab-engine.ts:90-105`) hache `clé|visiteur` en FNV-1a 32 bits, ramène à [0, 1) et parcourt des poids cumulés en nombres à virgule. Il accepte N variantes. Les trois tests de `/kit` s'en servent, dans le navigateur, sans rien écrire en base.

Trois limites pour l'upsell :

| Limite | Conséquence | Réponse |
|---|---|---|
| Tirage dans le navigateur, rien en base | le bras n'est connu que par les événements, donc seulement avec consentement (cartographie §7.4) | tirage et écriture par le serveur (D06) |
| Poids en virgule flottante, valeur `'default'` hors somme | une somme à 0,9999 envoie des visiteuses nulle part | poids entiers en points de base, somme contrôlée à 10 000 |
| FNV-1a seul mélange mal le dernier caractère | deux graines qui ne diffèrent que par la fin donnent des tirages voisins (calculé : `…0001`, `…0002`, `…0003` → 0,3203, 0,3164, 0,3125). Sans effet avec un `fg_aid` aléatoire ; gênant si la graine de secours est un identifiant qui se suit | un tour de mélange final après FNV-1a (§2). Calculé sur 9 999 graines `x-0001` … `x-9999`, 4 bras égaux : FNV-1a seul donne 25,3 / 21,6 / 28,6 / 24,5 % ; avec le mélange, 24,0 / 25,2 / 24,8 / 26,0 % |

Le moteur ne modifie pas `ab-engine.ts`.

## 2. Le tirage

### Graine

| Ordre | Graine | Quand |
|---|---|---|
| 1 | `fg_aid` (cookie `fg_aid`, lu par le serveur dans la requête) | cas normal |
| 2 | `anonymousId` envoyé dans le corps de l'appel | cookie illisible côté serveur |
| 3 | identifiant de la fiche (`chat_lead.id`) | ni l'un ni l'autre |

La graine retenue est écrite dans `upsell_assignment.anonymous_id`.

### Fonction

```ts
/** FNV-1a 32 bits puis mélange final (fmix32 de MurmurHash3). Entier non signé. */
export function hash32(seed: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < seed.length; i += 1) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  h ^= h >>> 16; h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13; h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return h >>> 0;
}

/** Case de 0 à 9 999, stable pour un couple (expérience, graine). */
export function bucketBp(experimentKey: string, seed: string): number {
  return hash32(`${experimentKey}|${seed}`) % 10_000;
}

export interface AllocArm {
  id: string;
  key: string;
  isControl: boolean;
  /** Poids courant, en points de base. 0 pour un bras en pause ou arrêté. */
  weightBp: number;
}

export type AllocateResult =
  | { ok: true; armId: string; bucket: number }
  | { ok: false; reason: 'no_arms' | 'weights_sum_zero' | 'weights_sum_invalid' };

export function allocate(experimentKey: string, seed: string, arms: readonly AllocArm[]): AllocateResult;
```

Algorithme de `allocate` :

1. Trier les bras : le témoin d'abord, puis les autres par `key` croissante. L'ordre ne dépend ni de la base ni de la date de création.
2. Somme des `weightBp`. Zéro : `weights_sum_zero`. Différente de 10 000 : `weights_sum_invalid` (le moteur ne renormalise pas en silence ; c'est `decide` qui garantit la somme).
3. `bucket = bucketBp(experimentKey, seed)`.
4. Parcourir les bras dans l'ordre en cumulant les poids ; le premier dont le cumul dépasse `bucket` gagne.

Le témoin occupe toujours les premières cases, `[0, poids du témoin)`. Tant que sa part ne change pas, **une visiteuse du témoin reste au témoin** quoi qu'il arrive aux autres poids.

Exemple, clé `duo-premier-test`, poids 2 500 / 2 500 / 2 500 / 2 500 :

| Case tirée | Bras |
|---|---|
| 0 à 2 499 | témoin |
| 2 500 à 4 999 | A |
| 5 000 à 7 499 | B |
| 7 500 à 9 999 | C |

### La clé d'expérience ne change jamais après le lancement

Même règle que `STEP2_EXPERIMENT_KEY` (`src/lib/checkout/step2-variant.ts:13`). Une nouvelle expérience a une nouvelle clé : les tirages sont indépendants d'un test à l'autre, et indépendants des tests `kit-step2-v2`, `kit-step2-ack` et défilement / panneau.

## 3. L'affectation, côté serveur

Une fiche est affectée **une fois par expérience**, à son arrivée à l'étape 2. Le navigateur appelle `PATCH /api/checkout/lead/[leadId]/upsell` dès que l'étape 2 se monte, avant que la ville soit choisie ; l'encadré, lui, n'apparaît qu'une fois la ville choisie (A4). Le délai de la réponse ne se voit donc pas.

```ts
export interface AssignInput {
  leadId: string;
  anonymousId: string | null;     // corps de la requête
  cookieAid: string | null;       // cookie fg_aid de la requête
  locale: 'fr' | 'ar';
  device: 'mobile' | 'tablet' | 'desktop';
  hasCoupon: boolean;
  step2Variant: 'v2' | 'control';
  forcedArmKey?: string | null;   // recette : ?upsell=<clé de bras>
  now: Date;
}

export type AssignOutcome =
  | { status: 'assigned' | 'existing' | 'reused'; assignmentId: string; experimentId: string;
      armId: string; isControl: boolean; presentationId: string | null; offerId: string | null }
  | { status: 'forced'; armId: string; presentationId: string | null; offerId: string | null }
  | { status: 'skipped'; reason: AssignSkipReason };

export type AssignSkipReason =
  | 'env_off' | 'settings_off' | 'no_experiment' | 'experiment_paused'
  | 'out_of_scope' | 'not_eligible' | 'lead_not_found' | 'lead_already_purchased' | 'weights_invalid';

export async function assignLead(input: AssignInput, deps: AssignDeps): Promise<AssignOutcome>;
```

Déroulé, dans cet ordre :

| N° | Étape | Si non |
|---|---|---|
| 1 | `CHECKOUT_UPSELL` n'est pas `off` et `upsell_settings.enabled` est vrai | `skipped` (`env_off`, `settings_off`) |
| 2 | L'étape 2 servie est la V2 (périmètre de la version 1) | `skipped` (`out_of_scope`) |
| 3 | Une expérience est servie sur `step2_inline` : celle qui est `running`, sinon la plus récente `completed` dont un bras a le statut `winner` et un poids non nul | `skipped` (`no_experiment`, `experiment_paused`) |
| 4 | La fiche existe et n'a pas déjà commandé | `skipped` (`lead_not_found`, `lead_already_purchased`) |
| 5 | `forcedArmKey` reconnu (et service non coupé) : écrire ou mettre à jour la ligne de la fiche avec ce bras et `forced = true`, puis le renvoyer. `?upsell=off` : pas de carte, rien d'écrit | — (`forced`) |
| 6 | Une ligne existe déjà pour (expérience, fiche) : la renvoyer | — (`existing`) |
| 7 | La fiche est éligible aux offres de **tous** les bras, sur ce qui est connu à cet instant : langue, appareil, présence d'un code | `skipped` (`not_eligible`) : la fiche n'entre pas dans l'expérience |
| 8 | La même graine a déjà une ligne dans cette expérience (autre fiche de la même visiteuse) et ce bras est encore actif : reprendre ce bras | — (`reused`) |
| 9 | Sinon `allocate()` avec les poids courants | `skipped` (`weights_invalid`) + journal d'erreur |
| 10 | `INSERT … ON CONFLICT (experiment_id, chat_lead_id) DO NOTHING`, puis relecture | deux appels simultanés donnent la même ligne |
| 11 | Écrire `chat_lead.upsell_state` (`experimentId`, `armId`, `offerId`, `presentationId`, `exposed: false`, `selected: false`, `upsellCents: 0`) | — |

Règles :

- **Tout échec donne « pas d'encadré ».** Route en erreur, base lente, pas de réponse en 1,5 s côté navigateur (AR01, AR24) : la cliente voit le formulaire d'aujourd'hui (pas de carte). Si le serveur a tout de même écrit un bras, la fiche reste comptée dans ce bras (intention de traiter, §5), sans exposition : `exposed_at` reste nul. Si rien n'a été écrit, la fiche n'entre pas dans l'expérience. La commande n'attend jamais cet appel (G6).
- **Fiche créée en tâche de fond** (mode optimiste, cartographie §4.1) : si la fiche n'existe pas encore côté serveur, la route répond `lead_not_found` ; le navigateur réessaie une fois quand la fiche est confirmée, puis renonce.
- **Bras forcé** (`?upsell=a`, `?upsell=temoin`, `?upsell=off`) : pour la recette (AR21). Ignoré quand le service est coupé. La ligne de `upsell_assignment` porte `forced = true` : toutes les statistiques, le contrôle de répartition et `decide()` l'excluent. La commande qui suit porte sa ligne d'upsell et `orders.upsell_arm_id`.
- **Éligibilité par la ville** : la ville n'est pas connue à l'affectation. Une offre limitée à certaines villes est évaluée à l'affichage ; la fiche d'une autre ville reste dans son bras et compte dans son dénominateur. Cela dilue l'effet mesuré, sans le fausser.
- **Unicité** : contrainte unique sur (`experiment_id`, `chat_lead_id`) ; `experiment_id` se déduit de `arm_id`. À porter dans `06-donnees/`.

Journaux :

| Nom | Niveau | Champs |
|---|---|---|
| `upsell.assignment.created` | info | `experiment`, `arm`, `bucket`, `status` (`assigned` ou `reused`) |
| `upsell.assignment.skipped` | debug | `reason` |
| `upsell.assignment.failed` | error | `code`, `error` |
| `upsell.assignment.weights_invalid` | error | `experiment`, `sum_bp` |

Aucun téléphone, aucun prénom dans ces journaux.

## 4. Quand les poids changent

Les poids changent dans quatre cas : mise à jour du bandit, mise en pause d'un bras, bascule, action manuelle.

| Question | Règle |
|---|---|
| Les fiches déjà affectées | ne bougent jamais. La ligne `upsell_assignment` est définitive |
| Une cliente affectée qui revient sur la même fiche | même bras, même si ce bras est maintenant en pause : elle a vu cet encadré, elle le retrouve. La présentation d'un bras en pause reste servie aux fiches qui l'ont déjà (pas aux nouvelles) |
| La même visiteuse avec une nouvelle fiche | étape 8 : elle reprend son bras s'il est actif ; sinon nouveau tirage avec les poids courants |
| Une nouvelle visiteuse | `allocate()` avec les poids courants |
| Bras gagnant déclaré | les fiches des bras arrêtés qui reviennent gardent leur encadré ; les nouvelles voient le gagnant ou le témoin |
| Exception | si le bras a été mis en pause pour une raison de sécurité (texte fautif, prix faux), l'admin l'**arrête** (`stopped`) : plus personne ne le voit, les fiches concernées passent au formulaire sans encadré |

Chaque changement de poids écrit une ligne `upsell_decision_log` de type `weights` avec les anciens et les nouveaux poids. C'est cette suite de lignes qui permet de contrôler la répartition quand les parts ont varié ([regle-arret-bascule.md](regle-arret-bascule.md) §4).

`upsell_arm.base_weight_bp` garde la part de départ ; `weight_bp` est la part courante. Une remise à zéro (annulation d'une bascule, reprise après pause) repart de `base_weight_bp`.

## 5. Exposition contre affectation

| | Affectation | Exposition |
|---|---|---|
| Définition | le serveur a tiré un bras pour la fiche | l'encadré a été visible à 50 % pendant 1 s |
| Colonne | `assigned_at` | `exposed_at` |
| Dépend du comportement de la cliente | non | oui (elle fait défiler ou non, elle choisit sa ville ou non) |
| Existe pour le témoin | oui | pas naturellement : rien n'est affiché |

**L'analyse se fait en intention de traiter : le dénominateur est la fiche affectée.** Raison : comparer « celles qui ont vu l'encadré A » à « tout le témoin » compare deux populations différentes. Celles qui voient l'encadré sont celles qui ont choisi leur ville et sont restées une seconde : elles commandent plus, encadré ou pas. Diviser par les fiches exposées ferait gagner n'importe quel encadré.

Conséquences :

- K02 et K04 se calculent sur toutes les fiches affectées au bras.
- Une fiche affectée dont l'encadré n'a jamais été vu compte quand même dans son bras, avec ce qu'elle a commandé.
- Un bras dont l'encadré est rarement vu (K05 bas) aura un effet dilué : c'est un fait sur ce bras, pas un biais.

Pour pouvoir quand même comparer K05 entre bras et témoin, le témoin enregistre une **exposition fictive** : `UpsellSlot` pose à l'emplacement de l'encadré une sentinelle vide, sans hauteur ni contenu, observée avec la même règle (50 %, 1 s, ville choisie). `exposed_at` est rempli de la même façon ; aucun événement `upsell_view` n'est émis. La sentinelle ne change ni la mise en page ni l'arbre d'accessibilité (`aria-hidden`, hauteur 0). Elle sert à deux contrôles : K05 du témoin doit être proche de celui des encadrés (sinon l'observateur est cassé), et l'analyse secondaire « exposées contre exposées » devient possible. Elle ne sert jamais à décider.

Fiches mûres : les calculs écartent les fiches affectées depuis moins de 60 minutes (`maturity_minutes`). Sans cela, avec des parts variables, le bras dont la part vient de monter porte plus de fiches trop jeunes pour avoir commandé et paraît moins bon qu'il n'est.

## 6. Décider : `decide()`

```ts
export interface ArmStats {
  armId: string;
  key: string;
  isControl: boolean;
  status: 'active' | 'paused' | 'winner' | 'stopped';
  baseWeightBp: number;
  weightBp: number;
  /** Fiches mûres affectées. */
  n: number;
  /** Fiches avec commande. */
  orders: number;
  /** Effectif par montant commandé hors livraison, en centimes. Clé 0 = sans commande. */
  amounts: ReadonlyMap<number, number>;
  /** Fiches tirées (hors reprises d'une visiteuse déjà affectée), pour le contrôle de répartition. */
  drawn: number;
  /** Fiches attendues d'après les poids journalisés, même périmètre que `drawn`. */
  expectedDrawn: number;
}

export interface DecideInput {
  experiment: {
    id: string; key: string; status: 'running' | 'completed';
    strategy: 'fixed' | 'test_and_roll' | 'thompson';
    config: StrategyConfig;            // configuration.yaml
    holdoutPct: number; autoSwitch: boolean; minDays: number; minPerArm: number;
    startedAt: Date; winnerArmId: string | null; winnerAt: Date | null;
  };
  settings: { guardrailDropBp: number };
  arms: readonly ArmStats[];
  now: Date;
  rng: Rng;
}

export type DecideAction =
  | { kind: 'weights'; weightsBp: Record<string, number>; reason: 'thompson' | 'pause' | 'winner' | 'test_end' }
  | { kind: 'pause_arm'; armId: string; probability: number }
  | { kind: 'winner'; armId: string; isControl: boolean; criterion: 'prob_best' | 'expected_loss' | 'test_end' }
  | { kind: 'pause_experiment'; reason: 'all_arms_paused' }
  | { kind: 'alert'; code: AlertCode; armId?: string; value?: number };

export type AlertCode =
  | 'guardrail_warning' | 'srm' | 'arm_starved' | 'no_conclusion'
  | 'winner_guardrail' | 'delivery_check_due';

export interface DecideOutput {
  actions: DecideAction[];
  diagnostics: {
    probBest: Record<string, number>;
    expectedLossMad: Record<string, number>;
    meanMad: Record<string, number>;
    interval90Mad: Record<string, [number, number]>;
    orderRateDropProb: Record<string, number>;
    srm: { chi2: number; df: number; pValue: number } | null;
    daysElapsed: number;
    blockers: string[];      // ce qui manque pour basculer : 'min_days', 'min_per_arm:uar_…', …
    seed: number; draws: number;
  };
}

export function decide(input: DecideInput): DecideOutput;
```

`decide` ne lit ni la base ni l'horloge. Appelé deux fois avec la même entrée et la même graine, il renvoie la même sortie. C'est aussi lui que l'admin appelle pour afficher la probabilité d'être le meilleur et « ce qui manque pour basculer » : l'écran et la tâche planifiée ne peuvent pas diverger.

Autres fonctions pures :

```ts
// thompson.ts
export interface Rng { next(): number }                    // uniforme sur [0, 1)
export function mulberry32(seed: number): Rng;
export function seedFrom(text: string): number;            // hash32
export function sampleGamma(shape: number, rng: Rng): number;
export function posteriorMeanDraws(arms: readonly ArmStats[], opts: { draws: number; priorPseudoCount: number }, rng: Rng): number[][];
export function probabilityBest(draws: number[][]): number[];
export function expectedLoss(draws: number[][]): number[];
export function thompsonWeights(probBestAmongOffers: Record<string, number>, opts: { controlBp: number; floorBp: number }): Record<string, number>;

// guardrail.ts
export function orderRateDropProbability(arm: { n: number; orders: number }, control: { n: number; orders: number },
  marginBp: number, draws: number, rng: Rng): number;
export function srmCheck(observed: readonly number[], expected: readonly number[]): { chi2: number; df: number; pValue: number };
export function chiSquareSurvival(x: number, df: number): number;

// test-and-roll.ts
export function testSizePerArm(opts: { population: number; sd: number; priorSd: number }): number;
export function testPhaseOver(arms: readonly ArmStats[], sizePerArm: number, daysElapsed: number, minDays: number): boolean;
```

Algorithmes : [strategies.md](strategies.md). Règle de bascule : [regle-arret-bascule.md](regle-arret-bascule.md).

## 7. Le hasard est injecté

| Où | Hasard | Comment il est fixé |
|---|---|---|
| Tirage du bras | aucun : c'est un hachage | — |
| Probabilités a posteriori | `Rng` | en production : `mulberry32(seedFrom(experimentId + '|' + heure ISO tronquée))`. La graine et le nombre de tirages sont écrits dans le journal de décision : on peut refaire le calcul |
| Tests | `Rng` | graine en dur |

Aucun appel à `Math.random()` ni à `Date.now()` dans `experiment/` (à vérifier par une règle de lint ou un test qui lit les fichiers).

## 8. Tests ciblés

| Fichier | Vérifie |
|---|---|
| `experiment/allocate.test.ts` | même graine, même bras ; 100 000 graines aléatoires : parts à ± 0,5 point des poids ; graines qui se suivent (`x-0001` … `x-9999`) : parts à ± 1,5 point (c'est le test que FNV-1a seul rate) ; témoin stable quand les poids des autres changent ; somme ≠ 10 000 refusée ; bras à poids 0 jamais tiré |
| `experiment/thompson.test.ts` | même graine, mêmes tirages ; moyenne de `sampleGamma(k)` ≈ k ; deux bras identiques : probabilité ≈ 0,5 ; exemple chiffré de [strategies.md](strategies.md) §6 à ± 0,01 ; plancher respecté ; somme des poids = 10 000 |
| `experiment/guardrail.test.ts` | exemple chiffré ; khi-deux contre des valeurs de table (1,000 à 3 degrés → 0,8013) ; attendu nul ignoré |
| `experiment/decide.test.ts` | chaque cas limite de [regle-arret-bascule.md](regle-arret-bascule.md) §8 ; déterminisme |
| `assignment.pglite.integration.test.ts` | deux appels simultanés : une seule ligne ; coupe-circuit : aucune ligne ; bras forcé : ligne `forced = true`, absente des statistiques ; bras forcé avec service coupé : aucune ligne ; reprise du bras par la même graine |

## Non vérifié

- Que le serveur lit bien le cookie `fg_aid` dans une requête `PATCH` du formulaire (il le lit pour `/api/track` par le corps de l'événement, pas par le cookie). D'où la graine de secours.
- La forme du corps de `PATCH /api/checkout/lead/[leadId]/upsell` est fixée par [`07-prix-commande/contrat-api.yaml`](../07-prix-commande/contrat-api.yaml) : `action: assign` au montage de l'étape 2 (le serveur tire le bras, AR01), puis `action: state` avec `exposed` et `selected`. Correspondance des raisons : `env_off`, `settings_off` → `upsell_off` ; `no_experiment`, `experiment_paused`, `out_of_scope`, `weights_invalid` → `experiment_not_running` ; `lead_already_purchased` → `lead_frozen` ; `not_eligible` et `lead_not_found` gardent leur nom.
- Le coût réel de 10 000 tirages × 4 bras × 5 montants dans Node (ordre de grandeur attendu : quelques dizaines de millisecondes ; mesuré en Python : 20 000 tirages en moins d'une seconde).
