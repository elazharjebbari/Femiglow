# Qualité du code

Ce que le code de l'upsell doit être : modulaire, testable seul, déboguable par ses journaux, et incapable de faire échouer une commande. Noms et décisions : [referentiel.yaml](../00-cadrage/referentiel.yaml). Fichiers : [arborescence.txt](arborescence.txt).

## 1. Conventions

| Sujet | Règle |
|---|---|
| Langue | Commentaires, messages de commit et documents en français, comme le dépôt. Identifiants de code en anglais, noms métier du référentiel tels quels (`carte_case`, `step2_inline`) |
| Argent | Toujours en **centimes entiers** (`…Cents`) dans le code, la base et les contrats. Le dirham n'apparaît qu'à l'affichage (`UpsellPrice`) et dans les événements (`upsell_price`, comme `value`) |
| Devise | Jamais écrite dans un texte : elle vient du formateur du formulaire (AR12) |
| Identifiants | Préfixe + nanoid : `uof_`, `upr_`, `uex_`, `uar_`, `uas_`, `udl_` |
| Types | Tout ce qui traverse une frontière (route, store, base `jsonb`, props venues de la page) est validé par un schéma Zod de `contracts.ts`. Pas de `any`, pas de `as` pour faire taire le compilateur |
| Fonctions pures | Ni horloge, ni hasard, ni réseau, ni store : `now`, `rng` et les données arrivent en arguments. Elles ne lèvent pas : elles rendent un résultat qui dit pourquoi rien n'a été fait (`reason`) |
| Fichiers | Un fichier, une responsabilité, son test à côté (`x.ts` → `x.test.ts`). Test sur base : `x.pglite.integration.test.ts`, avec `// @vitest-environment node` en tête |
| Listes fermées | Statuts, gabarits, emplacements, stratégies : une constante `as const` dans `contracts.ts`, la même liste que la contrainte `CHECK` de la migration |
| Textes | Cliente : contenu de la présentation, ou section `upsell` du dictionnaire du formulaire. Admin : `src/components/admin/upsell/texts.ts`. Aucun libellé en dur dans un composant |
| Style | Tailwind, couleurs de `src/styles/tokens.css` en couleurs pleines. Propriétés logiques pour le RTL. Feuille `upsell.css` pour les couleurs de la carte |
| Dépendances | Aucune bibliothèque nouvelle. Tout ce qu'il faut est déjà là : Zod, Zustand, Drizzle, PGlite, MSW, Testing Library, jest-axe, Playwright |

## 2. Règles de dépendance

```
                       src/lib/upsell/contracts.ts        (types, schémas, codes ; n'importe que zod
                               ▲                           et les types du schéma de panier)
        ┌──────────────────────┼──────────────────────────┐
   calcul pur             données                     service (serveur)
   compose-cart           db/schema                   config · serve · assignment
   offer-quote            db/repos/*                  experiment/tick · admin/guard · admin/alerts
   eligibility            stats/queries
   content · content-lint
   experiment/{allocate,thompson,test-and-roll,guardrail,decide}
   tracking-events
```

| # | Règle | Contrôle |
|---|---|---|
| D1 | `src/lib/upsell/**` n'importe rien de `src/components/**` ni de `src/app/**` | commande L1a de `13-execution-agentique/controle-de-lot.md` |
| D2 | Le **calcul pur** n'importe ni `db/`, ni `server-only`, ni `next/*`, ni `src/lib/env.ts`. Il tourne à l'identique dans le navigateur, sur le serveur et dans les tests | revue ; `content.ts`, `content-lint.ts` et `compose-cart.ts` sont importés par des composants |
| D3 | Les **données** (`db/repos/*`, `stats/queries.ts`) ne décident rien : elles lisent et écrivent. Les règles métier vivent dans le calcul pur ou le service | revue |
| D4 | Seuls `experiment/tick.ts`, `assignment.ts`, `serve.ts` et les routes lisent l'horloge et le hasard réels, et les passent en argument | commande L1c |
| D5 | Le tunnel existant (`src/lib/checkout/**`, `src/components/checkout/wizard/**`) n'importe de l'upsell que : `contracts.ts` (types), `compose-cart.ts`, `config.ts`, `offer-quote.ts`, les dépôts dont la route a besoin, et côté écran `UpsellSlot` et `use-upsell` | revue |
| D6 | `order-repo.ts` n'appelle **pas** `composeCart` : le serveur recalcule ligne par ligne depuis la base. Un test de contrat prouve que les deux donnent le même total | test `PRIX-*` |
| D7 | Un gabarit n'importe que `UpsellPrice`, `templates/types.ts` et React. Ni store, ni traduction, ni réseau, ni mesure | commande L1b |
| D8 | `UpsellSlot` est le **seul** composant de l'upsell importé par l'étape 2. `use-upsell.ts` est le seul endroit qui appelle `composeCart` côté navigateur | revue |
| D9 | L'admin n'importe du côté cliente que les gabarits (pour l'aperçu) et le calcul pur. Il n'importe ni `use-upsell`, ni le store du formulaire | revue |
| D10 | `contracts.ts` ne dépend d'aucun autre fichier du module. Après le lot 0, on ne le modifie qu'en passant par le chef d'orchestre | `matrice-parallelisme.csv` |

## 3. Gestion des erreurs

Principe : **l'upsell peut échouer, la commande non.** Chaque échec a un nom, un niveau, et une conséquence écrite.

| Où | En cas d'échec | Ce que voit la cliente |
|---|---|---|
| Chargement par la page (`serve.ts`) | `null` + journal | Le formulaire d'aujourd'hui |
| Affectation (`PATCH … action assign`) | `applied: false` ; sans réponse en 1,5 s : pas de carte. Si le serveur a écrit un bras, la fiche y reste comptée, sans exposition ; sinon elle n'entre pas dans l'expérience (AR24) | Le formulaire d'aujourd'hui |
| Enregistrement de la coche | 2 nouveaux essais (1 s, 3 s), puis `sync: failed` + `upsell.patch_failed`. La commande porte la sélection : le serveur l'écrit lui-même | Rien |
| Rendu d'un gabarit | Barrière d'erreur : rien d'affiché + `upsell.render_failed` | Le formulaire sans carte |
| Ligne d'upsell invendable à la commande | 409 `upsell_unavailable` ; le navigateur retire la ligne et renvoie **une** fois (AR10) | Remerciement : « 1 kit. Le 2e n'était plus disponible. » |
| Prix différent | 422 `price_mismatch` ; même relance si la demande portait un 2e kit | idem |
| Lien de mesure après la commande | Non bloquant + `checkout.order.upsell_link_failed` ; rattrapage par la requête R8 | Rien |
| Tâche planifiée | Attrapée par la route `/api/cron/tick` + `upsell.tick.failed` ; prochain essai dans une heure | Rien |
| Route d'admin | Code HTTP et code `upsell_*` ; message lisible dans l'écran | — |

Règles :

- Une route publique de l'upsell ne répond jamais 5xx pour une raison métier. `PATCH …/upsell` répond 200 avec `applied: false` et une raison.
- Aucun `catch` vide. Un `catch` journalise avec un nom, puis rend un résultat dégradé.
- Aucune exception de l'upsell ne remonte dans `order-repo.ts` au-delà de ce qui existe : une erreur sur la ligne d'upsell devient `upsell_unavailable`, pas une 500.
- Codes d'erreur : ceux de `07-prix-commande/erreurs.csv` et de `05-back-office/roles.md` §4, déclarés une fois dans `contracts.ts`.

## 4. Journaux nommés

Journal du projet (`logger`), un nom stable par événement, des champs structurés, **jamais** de téléphone, de prénom ni d'adresse. Les identifiants (`leadId`, `experimentId`, `armId`, `offerId`, `orderId`) suffisent.

| Famille | Noms | Niveau | Émis par |
|---|---|---|---|
| Carte (navigateur) | `upsell.patch_failed`, `upsell.line_refused` | avertissement | `use-upsell.ts` |
| | `upsell.template_unknown`, `upsell.render_failed`, `upsell.content_missing` | erreur | `UpsellSlot.tsx` |
| | `upsell.media_failed` | info | `CartePhoto.tsx`, remonté par `UpsellSlot` |
| Service | `upsell.hidden_stock` | info | `serve.ts` |
| État de la fiche | `upsell.state.saved`, `upsell.state.skipped` | info | route `…/upsell` |
| | `upsell.state.failed` | erreur | route `…/upsell` |
| Affectation | `upsell.assignment.created`, `upsell.assignment.skipped`, `upsell.assignment.failed`, `upsell.assignment.weights_invalid` | info à erreur | `assignment.ts` |
| Commande | `checkout.order.upsell_applied`, `checkout.order.upsell_unavailable`, `checkout.order.upsell_invalid`, `checkout.order.upsell_quote_stale` | info à avertissement | `order-repo.ts`, route de commande |
| | `checkout.order.upsell_link_failed` | erreur | route de commande |
| Tâche planifiée | `upsell.tick.done`, `upsell.tick.skipped`, `upsell.tick.weights_changed`, `upsell.tick.arm_paused`, `upsell.tick.winner` | info | `experiment/tick.ts` |
| | `upsell.tick.timeout`, `upsell.tick.budget_exceeded`, `upsell.tick.failed` | avertissement à erreur | `experiment/tick.ts`, route `cron/tick` |
| Alertes | `upsell.alert.sent`, `upsell.alert.failed` | info, erreur | `experiment/tick.ts` |
| Admin | `upsell.admin.forbidden`, `upsell.admin.stale`, `upsell.admin.experiment.conflict`, `upsell.admin.experiment.invalid`, `upsell.admin.presentation.lint_failed` | avertissement | routes d'admin |

Tous ces noms sont des constantes de `contracts.ts`. Un journal du navigateur passe par le même canal que les journaux existants du formulaire ; s'il n'en existe pas pour un niveau donné, l'agent le signale au lieu d'en créer un.

En plus des journaux : `audit_events` pour chaque écriture d'admin, `upsell_decision_log` pour chaque décision sur une expérience lancée, humaine ou automatique.

## 5. Coupe-circuit

Deux interrupteurs (D16). L'upsell est servi seulement si **les deux** l'autorisent.

| Interrupteur | Où | Défaut | Qui | Délai |
|---|---|---|---|---|
| `CHECKOUT_UPSELL` (`on` ou `off`) | Variable du serveur, lue par `config.ts` | `on` | Propriétaire, sur le serveur | Un redémarrage |
| `upsell_settings.enabled` | Base, `/admin/upsell/settings` | `false` à la migration | Compte avec `upsell:publish` | Immédiat |

Ce que « coupé » veut dire, point par point. Chaque ligne a un test (`COUPE-*` dans [matrice-tests.csv](matrice-tests.csv)).

| Endroit | Coupé |
|---|---|
| Page `/kit` | `loadServedUpsell` rend `null` : aucune prop, aucun nœud, aucune classe. L'arbre rendu est celui d'aujourd'hui |
| Store | `upsell: null` ; `useComposedCart` rend le panier reçu **par identité** |
| `PATCH …/upsell` | 200, `applied: false`, raison `upsell_off` ; aucune écriture |
| Commande sans ligne d'upsell | Mêmes lignes, même total, mêmes colonnes qu'avant (défauts : `line_kind = 'main'`, `upsell_cents = 0`) |
| Commande portant une ligne d'upsell (onglet resté ouvert) | 409 `upsell_unavailable`, raison `off` ; le navigateur renvoie sans le 2e kit |
| Tâche planifiée | Ne lit rien d'autre, ne journalise rien |
| Webhooks, événements, Meta | Identiques à aujourd'hui |
| `?upsell=<clé>` | Ignoré (AR21) |
| Admin | L'atelier reste accessible : on prépare offres et présentations service coupé |

Ordre de lecture côté serveur : la variable d'abord (aucune requête), la base ensuite. Une base injoignable vaut « coupé ».

## 6. Ce qui est interdit

| # | Interdit | Raison | Recherche de contrôle (depuis `apps/web`, sortie vide attendue) |
|---|---|---|---|
| I1 | Une case cochée d'avance, un réglage qui le permet | D01 | commande C9 du contrôle de lot |
| I2 | Un prix en dur hors de l'offre et des jeux de test | AR28, R4 | commande C8 |
| I3 | Un `toFixed`, une division par 100 hors de `UpsellPrice.tsx` | Un seul formateur | commande I3 ci-dessous |
| I4 | Écrire le panier composé dans `cartSnapshot` | D05 | `rg -n "setCartSnapshot" src/components/checkout/upsell src/lib/upsell` |
| I5 | `Math.random`, `Date.now()`, `new Date()` dans le calcul pur | Reproductibilité | commande L1c |
| I6 | `dangerouslySetInnerHTML` pour un texte de présentation | Les blocs sont du texte et des variables | `rg -n "dangerouslySetInnerHTML" src/components/checkout/upsell src/components/admin/upsell` |
| I7 | Un `await` de l'upsell sur le chemin de l'envoi de la commande | R1 | revue de `use-wizard-mutations.ts` |
| I8 | Un événement `upsell_*` hors de la liste interne ; une clé ajoutée à un schéma strict existant | D12 | test `EVT-02`, `EVT-03` |
| I9 | Un champ nouveau dans la charge utile d'un webhook | D13 | test `WEBH-03` ; `payload.ts` non modifié |
| I10 | Une donnée personnelle dans un journal | Loi 09-08 | commande C10 |
| I11 | Le grenat dans la carte ; un code couleur dans un `.tsx` ; fond teinté **et** bordure | AR13, AR17 | `rg -n "#[0-9a-fA-F]{3,6}\b" src/components/checkout/upsell --glob '*.tsx'` |
| I12 | Une animation en boucle, une durée hors 200 à 400 ms, une animation du total de la barre | AR14 | revue de `upsell.css` |
| I13 | Un second encadré, un carrousel, un compte à rebours, une fausse rareté, un point d'exclamation, un emoji | D22, C1–C9 | `content-lint.ts` ; revue |
| I14 | Toucher `AddressStep.tsx`, `/commander`, les tables `experiments*`, `ab-engine.ts`, une migration déjà jouée | Périmètre v1, D07 | `git diff --stat` au contrôle de lot |
| I15 | Une route d'admin sans `requireUpsell` ; une écriture d'admin sans ligne d'audit | D17 | commande L2 |
| I16 | Un test existant supprimé, sauté ou affaibli | Non-régression | commande I16 ci-dessous, à relire à la main |

```
# I3 — formatage de prix hors de UpsellPrice
rg -n "toFixed|/ 100" src/components/checkout/upsell src/lib/upsell --glob '!**/UpsellPrice.tsx' --glob '!**/*.test.*'
# I16 — lignes de test retirées dans des fichiers de test existants
git diff b51660cb..HEAD -- '*.test.ts' '*.test.tsx' | rg "^-.*\b(it|test|expect)\("
```

## 7. Définition de « terminé »

Une **tâche** est terminée quand tout ce qui suit est vrai :

1. Chaque critère de `taches.yaml` est vrai, et vérifié par un test ou une commande dont le résultat est collé dans le compte rendu.
2. Sa commande `test_cible` est verte. Elle contient les tests existants des fichiers partagés qu'elle a touchés.
3. `pnpm typecheck` et `pnpm lint` sont verts.
4. Elle n'a touché que les fichiers de sa liste.
5. Elle n'a lancé ni la suite complète, ni `next build`, ni une commande de base lisant `.env`.
6. Un commit, un seul, au format convenu.
7. Ce qui n'a pas été vérifié est écrit.

Un **lot** est terminé quand son contrôle (`13-execution-agentique/controle-de-lot.md`) est passé après fusion des voies.

Le **développement** est terminé quand UPS-059 est vert : suite complète sans nouvel échec, types, lint, deux parcours Playwright, validation des migrations.

Le **projet** est terminé au bilan de livraison (UPS-065), pas à la mise en ligne.

## 8. Revue (UPS-058)

Faite par un agent qui n'a écrit aucun fichier de l'upsell. Il a le code, pas les comptes rendus des auteurs.

| À relire | Question |
|---|---|
| `order-repo.ts`, route de commande | Une erreur de l'upsell peut-elle faire échouer une commande d'un kit ? Le prix vient-il toujours de la base ? |
| `use-wizard-mutations.ts` | Sans upsell, le corps envoyé est-il identique à avant ? La relance est-elle unique ? |
| `compose-cart.ts` contre `order-repo.ts` | Les deux calculs peuvent-ils diverger sur un cas absent de `cas-de-prix.csv` ? |
| `assignment.ts`, `tick.ts` | Deux appels simultanés : que se passe-t-il ? |
| Les 55 fichiers existants modifiés | Chaque modification est-elle sans effet quand l'upsell est coupé ? |
| Textes | Ni exclamation, ni emoji, ni devise en dur, vouvoiement |
| Recherches du §6 | Toutes vides |

## 9. Non vérifié

- Aucune de ces règles n'a été confrontée à du code : rien n'est écrit.
- Le canal des journaux du navigateur (comment un `upsell.*` émis dans le navigateur arrive dans un journal lisible) n'a pas été lu dans le code.
- Les recherches `rg` n'ont pas été essayées sur un vrai fichier fautif.
