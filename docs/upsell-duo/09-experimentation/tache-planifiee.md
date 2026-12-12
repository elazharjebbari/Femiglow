# 09 — La tâche planifiée `runUpsellTick()`

Fichier : `src/lib/upsell/experiment/tick.ts`. Appelée par `POST /api/cron/tick`.

## 1. Ce qui existe (constaté)

`src/app/api/cron/tick/route.ts` :

| Ligne | Fait |
|---|---|
| `:13` | `maxDuration = 60` secondes |
| `:15` | `MAX_DURATION_MS = 50 000` : budget de la boucle des webhooks |
| `:22-26` | protégée par `Authorization: Bearer CRON_SECRET` |
| `:33-36` | balayage des paniers abandonnés, puis des abandons d'étape 1 |
| `:39-50` | synchronisation des campagnes e-mail, dans un `try/catch` |
| `:56-62` | boucle `processBatch` jusqu'à 50 secondes depuis le début |
| `:65-79` | journal `cron.tick.completed`, ligne d'audit `system.cron_tick`, réponse JSON |

Fréquence d'appel : une fois par minute d'après `docs/AUDIT-2026-05.md:587`. Non vérifié sur le serveur.

Ce fichier diffère entre la production et la branche `feat/assistant-vocal` (cartographie, en-tête) : conflit de fusion à prévoir, sur quelques lignes.

## 2. Où et comment l'appeler

Après les deux balayages d'abandon, avant la synchronisation des campagnes et la boucle des webhooks :

```ts
// Upsell : poids du bandit, garde-fous, bascule. Borné à 8 s, jamais bloquant.
let upsellTick: UpsellTickSummary | { error: string } = { skipped: 'not_run' };
try {
  upsellTick = await runUpsellTick({ now: new Date(), budgetMs: 8_000 });
} catch (err) {
  upsellTick = { error: err instanceof Error ? err.message : String(err) };
  logger.error('upsell.tick.failed', { error: String(err) });
}
```

`upsellTick` est ajouté au journal `cron.tick.completed`, à la ligne d'audit et à la réponse JSON, comme `cart_abandon`.

Pourquoi à cet endroit : les relances d'abandon passent d'abord (elles ont une valeur immédiate) ; la boucle des webhooks peut consommer tout le temps restant, donc la tâche d'upsell doit passer avant elle. Son budget de 8 secondes est pris sur les 50 de cette boucle.

## 3. Fréquence et réservation

La route est appelée chaque minute ; la tâche ne travaille qu'**une fois par heure et par expérience** (référentiel : « au plus une fois par heure »).

Réservation atomique, sans verrou à relâcher :

```sql
UPDATE upsell_experiment
SET weights_updated_at = now()
WHERE id = $1
  AND (weights_updated_at IS NULL OR weights_updated_at < now() - interval '55 minutes')
RETURNING id;
```

| Cas | Résultat |
|---|---|
| La requête renvoie une ligne | ce passage a la main pour cette expérience |
| Elle ne renvoie rien | un autre passage l'a eue, ou l'heure n'est pas écoulée : on saute, sans journal |
| Deux appels simultanés (deux processus, relance du planificateur) | la base n'en sert qu'un : pas de double bascule |

55 minutes et non 60 : avec un appel par minute, la tâche tourne à heure fixe sans dériver.

La réservation est validée **avant** le calcul. Si le calcul échoue, on ne réessaie pas à la minute suivante : prochain essai dans une heure. Raison : une base lente ne doit pas subir soixante tentatives par heure.

Expériences concernées : celles de statut `running`, et les `completed` encore servies (gagnant de poids non nul) pour le garde-fou du gagnant et le rappel à 14 jours.

## 4. Déroulé d'un passage

```ts
export interface UpsellTickSummary {
  skipped?: 'env_off' | 'settings_off' | 'no_experiment' | 'not_run';
  experiments?: Array<{
    id: string;
    claimed: boolean;
    actions: string[];          // 'weights', 'pause_arm:uar_…', 'winner:uar_…', 'alert:srm', …
    tookMs: number;
    error?: string;
  }>;
  tookMs?: number;
}

export async function runUpsellTick(opts: {
  now: Date;
  budgetMs: number;
  deps?: Partial<TickDeps>;     // base, journal, alerte, générateur : remplaçables dans les tests
}): Promise<UpsellTickSummary>;
```

| N° | Étape | Durée bornée par |
|---|---|---|
| 1 | `CHECKOUT_UPSELL=off` ou `upsell_settings.enabled` faux : sortir (`skipped`) | une lecture |
| 2 | Lister les expériences concernées (au plus quelques lignes) | 1 s |
| 3 | Pour chacune, tant que le budget n'est pas dépassé : réservation (§3) | 1 s |
| 4 | Lire les chiffres par bras : **une** requête agrégée sur `upsell_assignment` (effectifs par bras et par montant, fiches mûres), plus les lignes `weights` du journal pour l'attendu | 3 s |
| 5 | `decide()` : calcul pur, 10 000 tirages | quelques dizaines de ms |
| 6 | Appliquer les actions dans **une transaction** : poids, statuts, lignes de journal | 3 s |
| 7 | Envoyer les alertes, après la validation de la transaction | 2 s, sans attendre au-delà |
| 8 | Journal `upsell.tick.done` | — |

Bornes :

- Budget global : `budgetMs` (8 s). Avant chaque étape, si `Date.now() − début > budgetMs`, on s'arrête là : journal `upsell.tick.budget_exceeded`, les expériences non traitées gardent leur réservation libre et passeront à la minute suivante.
- Par requête : `SET LOCAL statement_timeout = '3000ms'` dans chaque transaction de la tâche.
- Nombre d'expériences par passage : 5 au plus.

## 5. Si la base est lente

| Situation | Comportement |
|---|---|
| La lecture des chiffres dépasse 3 s | la requête est annulée par la base ; `upsell.tick.timeout` (étape `stats`) ; **aucun poids ne change** ; prochain essai dans une heure |
| L'écriture dépasse 3 s | la transaction est annulée en entier : ni poids, ni statut, ni journal partiels ; `upsell.tick.timeout` (étape `apply`) |
| L'alerte ne part pas | la décision est déjà écrite ; `upsell.alert.failed` ; le bandeau de l'admin l'affiche quand même (il lit le journal des décisions) |
| La base est injoignable | exception attrapée par la route ; `upsell.tick.failed` ; le reste de `/api/cron/tick` continue |
| Trois heures sans passage réussi | rien n'est écrit (la base va mal) ; c'est l'admin qui le montre : « dernier calcul il y a 3 h », d'après la date de la dernière ligne de journal ou `weights_updated_at` |

Dans tous ces cas le formulaire n'est pas touché : les fiches continuent d'être affectées avec les derniers poids connus. Une tâche en panne fige les parts, elle ne coupe pas l'upsell.

Requête de lecture, prévue pour rester rapide : filtre sur `arm_id IN (…)` et `assigned_at`, agrégat par (`arm_id`, `order_net_cents`). Index à prévoir dans `06-donnees/` : (`arm_id`, `assigned_at`). À 400 fiches par jour pendant 42 jours, la table compte 17 000 lignes : une lecture séquentielle tiendrait encore.

## 6. Ce qui est journalisé

### Journal applicatif (`logger`)

| Nom | Niveau | Champs |
|---|---|---|
| `upsell.tick.done` | info | `experiment`, `actions`, `took_ms`, `n_total`, `seed`, `draws` |
| `upsell.tick.skipped` | debug | `reason` (`env_off`, `settings_off`, `no_experiment`) — pas à chaque minute : une fois par heure au plus |
| `upsell.tick.timeout` | warn | `experiment`, `step` (`stats`, `apply`), `took_ms` |
| `upsell.tick.budget_exceeded` | warn | `done`, `remaining` |
| `upsell.tick.failed` | error | `error` |
| `upsell.tick.weights_changed` | info | `experiment`, `previous_weights_bp`, `weights_bp` |
| `upsell.tick.arm_paused` | warn | `experiment`, `arm`, `probability`, `n`, `orders` |
| `upsell.tick.winner` | warn | `experiment`, `arm`, `criterion`, `prob_best`, `expected_loss_mad` |
| `upsell.alert.sent` / `upsell.alert.failed` | info / error | `code`, `experiment`, `arm` |

Aucune donnée de cliente dans ces journaux : des identifiants d'expérience et de bras, des comptes, des probabilités.

### Journal des décisions (`upsell_decision_log`)

Seulement quand quelque chose **change** ou qu'une alerte part : voir [regle-arret-bascule.md](regle-arret-bascule.md) §9. Un passage sans changement n'écrit rien en base, à part `weights_updated_at`. Pour `fixed`, cela fait une poignée de lignes par expérience ; pour `thompson`, au plus 24 lignes `weights` par jour (moins, grâce à `min_change_bp`).

Les probabilités affichées dans l'admin ne viennent pas du journal : l'écran appelle le même `decide()` en lecture seule, avec la graine de l'heure courante. Il affiche donc exactement ce que la tâche a calculé à son dernier passage de l'heure.

### Audit

La ligne `system.cron_tick` existante reçoit `upsell: <résumé>`. Les actions humaines (lancer, mettre en pause, déclarer, annuler) passent par `logAuditEvent` dans leurs routes, comme le reste de l'admin.

## 7. Tests ciblés

| Fichier | Vérifie |
|---|---|
| `experiment/tick.pglite.integration.test.ts` | deux appels à la suite : le second saute (réservation) ; horloge avancée de 56 minutes : il passe |
| | bascule : statuts, poids, ligne `winner`, une seule alerte |
| | pause d'un bras : sa part est redistribuée, la somme reste 10 000 |
| | `decide` qui lève une erreur : aucune écriture, `error` dans le résumé |
| | budget à 0 ms : rien n'est fait, résumé `budget_exceeded` |
| | upsell coupé : aucune requête sur `upsell_experiment` |
| `src/app/api/cron/tick/route.test.ts` (s'il existe, sinon à créer) | `runUpsellTick` qui lève une erreur n'empêche ni les balayages d'abandon ni `processBatch` |

## Non vérifié

- La fréquence réelle de l'appel à `/api/cron/tick` en production, et le planificateur qui l'émet.
- Que `SET LOCAL statement_timeout` passe avec le pilote de base utilisé et avec PGlite dans les tests.
- Le canal des alertes : voir `05-back-office/`.
- Le coût réel de `decide()` dans Node.
