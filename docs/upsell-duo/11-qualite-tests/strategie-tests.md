# Stratégie de tests

## 1. La règle, impérative

> **Pendant le développement, on ne lance JAMAIS la suite complète. Seulement des tests ciblés.**
> **La suite complète, la vérification de types, le lint et Playwright tournent UNE fois, avant la fusion.**

Décision D20 du référentiel, voulue par le propriétaire. Elle s'applique aux agents, au chef d'orchestre et aux contrôles de lot.

| Interdit pendant le développement | Permis |
|---|---|
| `pnpm test` | `pnpm exec vitest run <chemins>` — la commande `test_cible` de la tâche |
| `pnpm exec vitest run` (sans chemin) | `pnpm typecheck`, `pnpm lint` (ce ne sont pas des suites de tests) |
| `pnpm test:watch`, `pnpm test:coverage` | `pnpm exec vitest run <dossier du lot>` au contrôle de lot |
| `pnpm test:e2e`, `pnpm exec playwright test` (sans fichier) | `pnpm exec playwright test e2e/<fichier> --project=chromium` au lot 4 |

Une seule tâche fait exception : **UPS-059**. Sa commande :

```
pnpm typecheck && pnpm lint && pnpm exec vitest run && node scripts/_validate-migrations.mjs \
  && PLAYWRIGHT_BASE_URL=… E2E_DATABASE_URL=… pnpm exec playwright test \
     e2e/upsell-step2.spec.ts e2e/upsell-admin.spec.ts e2e/checkout-step2-v2.spec.ts \
     e2e/kit-etape2-accuse.spec.ts e2e/checkout-wizard-kit.spec.ts --project=chromium
```

Si elle échoue : on corrige, puis on relance **les fichiers en échec seulement**. On ne relance pas la suite « pour être sûr ».

Pourquoi cette règle tient : chaque tâche qui touche un fichier existant porte, dans sa commande, les tests existants de ce fichier ([non-regression.md](non-regression.md)). La suite complète ne sert qu'à attraper ce que personne n'avait prévu.

## 2. Commande exacte par tâche

Depuis `apps/web`, Node 22. La commande de chaque tâche est dans `13-execution-agentique/taches.yaml`, champ `test_cible`. Forme :

```
source ~/.nvm/nvm.sh && nvm use 22 >/dev/null && pnpm exec vitest run <fichier 1> <fichier 2> …
```

Exemples :

| Tâche | Commande |
|---|---|
| UPS-012 | `pnpm exec vitest run src/lib/upsell/compose-cart.test.ts` |
| UPS-009 | `pnpm exec vitest run src/lib/checkout/state/wizard-store.upsell.test.ts src/lib/checkout/state/wizard-store.test.ts src/lib/checkout/state/wizard-store.coupon.test.ts src/lib/checkout/state/wizard-store.loyalty.test.ts src/lib/checkout/state/wizard-store.purge.test.ts` |
| UPS-033 | `pnpm exec vitest run 'src/app/api/checkout/lead/[leadId]/upsell/route.test.ts' …` (les crochets demandent des guillemets) |
| UPS-054 | `PLAYWRIGHT_BASE_URL=http://127.0.0.1:3220 E2E_DATABASE_URL=… pnpm exec playwright test e2e/upsell-step2.spec.ts --project=chromium --no-deps` |

Un seul test d'un fichier : `pnpm exec vitest run <fichier> -t "<nom du test>"`.

## 3. La pyramide

| Niveau | Outil | Ce qu'il couvre | Fichiers | Nombre dans la matrice |
|---|---|---|---|---|
| **Unitaire pur** | Vitest, sans DOM utile, sans base | `composeCart` et les 36 cas de prix ; devis ; éligibilité ; contenu ; conformité ; tirage, bandit, garde-fou, décision (graine fixe) ; constructeurs d'événements ; webhooks (fonctions de charge utile) ; Meta | `src/lib/upsell/**/*.test.ts`, `src/lib/webhooks/outbound/sources/*.upsell.test.ts`, `src/lib/tracking/**` | 49, plus 18 cas de prix joués aux deux niveaux |
| **Composant** | Vitest + jsdom + Testing Library + jest-axe ; MSW pour le réseau | Les 4 gabarits (deux états, clavier, `axe`, `dir="rtl"`) ; `UpsellPrice` ; `use-upsell` ; `UpsellSlot` ; l'étape 2 avec et sans upsell ; le remerciement ; l'envoi de la commande ; les écrans de l'atelier | `src/components/checkout/upsell/**/*.test.tsx`, `…/wizard/**/*.upsell.test.tsx`, `src/components/admin/upsell/*.test.tsx` | 31 |
| **Intégration PGlite** | Vitest, `// @vitest-environment node`, PostgreSQL en mémoire | Migration jouée deux fois ; dépôts ; affectation simultanée ; statistiques ; `order-repo` sur le vrai SQL (12 cas de prix non 201) ; tâche planifiée | `*.pglite.integration.test.ts` | 30 |
| **Route** | Vitest, gestionnaire de route appelé directement, dépendances simulées | `PATCH …/upsell` ; route de commande ; `cron/tick` ; routes d'admin (droits, validation, transitions) | `src/app/api/**/route.test.ts`, `…/order/__tests__/` | 9 |
| **Bout en bout** | Playwright, Chromium, vue mobile 375 px, serveur local à soi, base de test | Parcours FR et AR (RTL), page et panneau, coche et décoche, service coupé, route de la coche en panne, `axe`, atelier | `e2e/upsell-step2.spec.ts`, `e2e/upsell-admin.spec.ts` | 12 |

Total : 149 tests dans [matrice-tests.csv](matrice-tests.csv). Chaque ligne nomme la règle ou la décision couverte et la tâche qui l'écrit.

Règle de placement : on teste au niveau le plus bas qui peut prouver la chose. Un calcul de prix ne se prouve pas par Playwright ; une contrainte unique ne se prouve pas par une simulation.

## 4. Ce que chaque famille prouve

| Famille | Identifiants | Preuve |
|---|---|---|
| Prix | `PRIX-P01` à `P36`, `CART-*` | Les 36 cas de `07-prix-commande/cas-de-prix.csv` (prix avec code 5900, sans code 9900 : AR27, AR28). Les 22 cas « 201 » passent **deux fois** : par `composeCart` (navigateur) et par `order-repo` (serveur), avec le même total |
| Service coupé | `COUPE-01` à `08` | Coupé = rien ne change : schéma, commande, corps envoyé, arbre rendu, remerciement, parcours |
| Moteur | `MOT-01` à `14` | Graine fixe partout : un test qui passe passe toujours |
| Base | `BASE-01` à `09` | Migration jouée deux fois ; règles tenues par la base |
| Service | `SERV-*`, `ROUTE-*` | Simultanéité, coupe-circuit, bras forcé, refus toujours en 200 |
| Composants | `COMP-*` | Chaque pièce seule, puis l'étape 2 assemblée |
| Accessibilité | `A11Y-01` à `06` | `jest-axe` sur chaque gabarit, clavier, annonce unique, `axe` dans le navigateur |
| RTL | `RTL-01` à `05` | `dir="rtl"` en composant, `/ar/kit` à 360 px en bout en bout |
| Webhooks | `WEBH-01` à `06` | Charges utiles de `10-crm-abandon/exemples-webhook.json` produites à l'identique |
| Événements | `EVT-01` à `07` | Schémas stricts, internes, `purchase`, Meta |
| Bout en bout | `E2E-01` à `09` | Le cas du brief (99 +59 = 158) de l'écran à la base |

## 5. Outils et doublures

| Besoin | Moyen | Remarque |
|---|---|---|
| Base | PGlite par `src/test/upsell/pglite.ts` (UPS-004) | Modèle : `src/lib/checkout/repos/order-duplicate.pglite.integration.test.ts`. Aucun conteneur |
| Réseau du navigateur | MSW (`src/test/setup/msw.setup.ts` existant) | `PATCH …/upsell` et la commande simulés |
| Temps | `vi.useFakeTimers()` pour les 400 ms, 1 s, 1,5 s, 3 s | Jamais d'attente réelle |
| Hasard | `mulberry32(graine)` passé en argument | Aucun `Math.random` simulé globalement |
| `IntersectionObserver` | Doublure locale au test de `use-upsell` | jsdom n'en a pas |
| Données | `src/test/factories/upsell.factory.ts`, `src/lib/upsell/__fixtures__/` | Copies de `06-donnees/exemples.json` et de `cas-de-prix.csv`, vérifiées par empreinte |
| Accessibilité | `jest-axe` (`src/test/axe.ts` existant), `@axe-core/playwright` (`e2e/_helpers/axe-e2e.ts` existant) | — |
| Bout en bout | `e2e/_helpers/upsell.ts` (UPS-054) pose et retire offre, présentations, expérience | Sans `E2E_DATABASE_URL`, les parcours se sautent, comme les parcours existants |

## 6. Ce que les tests ne prouvent pas

| Sujet | Pourquoi | Où c'est couvert |
|---|---|---|
| Un vrai téléphone, un vrai clavier, un navigateur intégré d'Instagram ou de Facebook | Playwright émule | [recette.md](recette.md) |
| Un lecteur d'écran réel | `axe` ne lit pas à voix haute | [recette.md](recette.md), ligne facultative |
| L'arabe | Aucun test ne juge une langue | Relecture native (Q8) |
| Baiti et Trello | Hors dépôt | Essai du palier P1 (Q5) |
| Les plateformes publicitaires | Hors dépôt | `08-suivi-analytique/valeur-achat-pixels.md` |
| L'effet sur les ventes | C'est l'objet de l'expérience | `09-experimentation/` |
| La migration sur le PostgreSQL de production | Seulement PGlite, et le conteneur de test si disponible | `12-plans/runbook-deploiement.md` : sauvegarde, plan, migration rejouable |

## 7. Non vérifié

- Aucun test n'est écrit ni lancé. Les nombres de la pyramide sont ceux de la matrice.
- Que PGlite accepte tout le SQL de la migration dans le banc de test du dépôt : `06-donnees/README.md` dit l'avoir fait avec des tables factices, hors Vitest.
- La durée de la suite complète sur ce poste.
