# Contrôle de lot

Fait par le chef d'orchestre (ou un agent de revue distinct de ceux qui ont écrit le code), après la fusion des voies du lot dans `feat/upsell-duo`, avant de lancer le lot suivant. Chaque ligne se constate : une commande, un fichier, un écran. Les commandes se lancent depuis `apps/web`.

## 1. Contrôle commun

| # | À constater | Comment |
|---|---|---|
| 1 | Chaque voie a rendu son compte rendu ; « non vérifié » y est écrit | `12-plans/comptes-rendus/lot-N-voie-*.md` |
| 2 | Les voies fusionnent sans conflit | `git merge --no-ff upsell/lotN-<voie>` : un conflit veut dire qu'une voie est sortie de ses fichiers |
| 3 | Aucun fichier touché hors des listes | `git diff --name-only <début du lot>..HEAD`, comparé aux champs `fichiers` des tâches du lot |
| 4 | Types et lint verts après fusion | `pnpm typecheck` ; `pnpm lint` |
| 5 | Les tests ciblés du lot passent **après fusion** | les `test_cible` des tâches du lot, mis bout à bout en une commande `pnpm exec vitest run <chemins>` |
| 6 | La suite complète n'a pas été lancée | comptes rendus, §3 |
| 7 | Service coupé par défaut | `upsell_settings.enabled` à `false` dans la migration ; aucun défaut à `true` |
| 8 | Aucun prix en dur | commande C8 ci-dessous : ne rend rien |
| 9 | Aucune case cochée d'avance | commande C9 : ne rend rien |
| 10 | Aucune donnée personnelle journalisée | commande C10 : ne rend rien |
| 11 | Aucun fichier `.env*` indexé, aucun secret | commande C11 : ne rend rien |
| 12 | Le plan reste cohérent | `python3 docs/upsell-duo/13-execution-agentique/verifier-plan.py` : « Tout est conforme » |
| 13 | États mis à jour | `etat: fait` pour les tâches contrôlées, par le chef d'orchestre |

## 2. Contrôle propre à chaque lot

| Lot | À constater en plus | Comment |
|---|---|---|
| 0 | La migration passe deux fois ; rien de visible | `pnpm exec vitest run src/lib/upsell/db/migration.pglite.integration.test.ts` ; `node scripts/_validate-migrations.mjs` ; aucune route, aucune entrée de menu |
| 0 | Les fichiers à verrou du tunnel n'ont pas changé de comportement | `pnpm exec vitest run src/lib/checkout/state src/lib/checkout/schemas src/lib/checkout/i18n src/lib/tracking/first-party-events.test.ts` |
| 1 | Les règles de dépendance tiennent | commandes L1a et L1b : ne rendent rien |
| 1 | Le moteur est déterministe | relancer deux fois `pnpm exec vitest run src/lib/upsell/experiment` : mêmes résultats ; commande L1c : ne rend rien |
| 2 | Les 36 cas de prix passent des deux côtés | `pnpm exec vitest run src/lib/upsell/compose-cart.test.ts src/lib/checkout/repos` |
| 2 | Chaque route d'admin commence par la garde | commande L2 : ne rend aucun fichier |
| 2 | Service coupé : webhooks, commande, Meta inchangés | les tests `COUPE-*` et `WEBH-03` de `11-qualite-tests/matrice-tests.csv` |
| 3 | Upsell coupé : étape 2 identique | `pnpm exec vitest run src/components/checkout/wizard/steps` |
| 3 | À l'œil, sur un serveur local à soi, avec une expérience de test : la carte, le total, le remerciement, l'atelier | `contexte-de-travail.md` §4 ; noter ce qui a été regardé |
| 3 | Ancienne étape 2 et `/commander` non touchés | `git diff --stat <début>..HEAD -- src/components/checkout/wizard/steps/AddressStep.tsx src/app` ne montre ni `AddressStep.tsx` ni `commander` |
| 4 | Voir UPS-058 (revue) et UPS-059 (pré-fusion) ; puis `12-plans/runbook-deploiement.md` et `12-plans/mise-en-ligne.md` | — |

### Les commandes citées

Depuis `apps/web`. Une sortie vide est le résultat attendu.

```
# C8 — prix en dur
rg -n "\b(5900|9900|15800|29800|19900)\b" src/lib/upsell src/components/checkout/upsell src/components/admin/upsell --glob '!**/*.test.*' --glob '!**/__fixtures__/**'
# C9 — case cochée d'avance
rg -n "defaultChecked|defaultSelected|preselected" src/components/checkout/upsell src/lib/upsell
# C10 — données personnelles dans les journaux
rg -n "logger\.(info|warn|error|debug)\(.*(phone|firstName|prenom|address)" src/lib/upsell 'src/app/api/checkout/lead/[leadId]/upsell'
# C11 — fichier .env indexé
git diff --name-only <début du lot>..HEAD | rg "\.env"
# L1a — le module ne dépend ni des composants ni des pages
rg -n "from '@/(components|app)/" src/lib/upsell
# L1b — gabarits purs
rg -n "wizard-store|useTracking|useWizardTranslation|fetch\(" src/components/checkout/upsell/templates src/components/checkout/upsell/UpsellPrice.tsx
# L1c — ni hasard ni horloge dans le calcul pur
rg -n "Math\.random|Date\.now|new Date\(\)" src/lib/upsell/experiment src/lib/upsell/compose-cart.ts src/lib/upsell/content.ts --glob '!**/*.test.*' --glob '!**/tick.ts'
# L2 — routes d'admin sans garde
rg --files-without-match "requireUpsell" src/app/api/admin/upsell --glob '**/route.ts'
```

Si `rg` manque sur le poste : `grep -rnE` avec le même motif.

## 3. Si un contrôle échoue

Le lot n'est pas fini. Rouvrir la tâche concernée (`etat: a_faire`), donner à un agent neuf la ligne en échec et la tâche, refaire le contrôle du lot. On ne lance pas la suite complète pour « voir » : on relance le test ciblé qui échoue.
