# 11 — Qualité et tests

Comment le code doit être écrit, où va chaque fichier, ce qui est testé et à quel niveau, ce qui protège le tunnel existant, comment diagnostiquer, et la recette sur téléphone. Noms et décisions : [referentiel.yaml](../00-cadrage/referentiel.yaml).

## Contenu

| Fichier | Ce qu'il fixe |
|---|---|
| [qualite-code.md](qualite-code.md) | Conventions, 10 règles de dépendance, gestion des erreurs, journaux nommés, coupe-circuit, 16 interdits avec leur recherche de contrôle, définition de « terminé », revue |
| [arborescence.txt](arborescence.txt) | Les 202 fichiers : 147 à créer, 55 existants à modifier ; chemin exact, rôle, tâches |
| [strategie-tests.md](strategie-tests.md) | La règle : tests ciblés pendant le développement, suite complète une fois. Pyramide, commandes, doublures |
| [matrice-tests.csv](matrice-tests.csv) | 149 tests : identifiant, niveau, fichier, ce qui est vérifié, règle ou décision, tâche |
| [non-regression.md](non-regression.md) | Fichier partagé touché → tests existants à relancer (chemins constatés dans le dépôt) |
| [debogage.md](debogage.md) | Du symptôme à la cause : attributs `data-*`, store, journaux `upsell.*`, requêtes SQL, `?upsell=<bras>` |
| [recette.md](recette.md) | Recette manuelle sur téléphone : français, arabe, avec et sans code, page et panneau, essai Baiti et Trello (Q5) |

## Décisions prises ici

| N° | Décision |
|---|---|
| QT1 | **La suite complète ne tourne qu'une fois**, dans UPS-059. Chaque tâche a une commande ciblée qui contient les tests existants des fichiers partagés qu'elle touche |
| QT2 | Les 18 cas de prix « 201 » sont joués deux fois : par `composeCart` et par `order-repo` sur PGlite. Les 12 autres (400, 409, 422, doublon) sur PGlite seulement |
| QT3 | « Coupé = rien ne change » se prouve par 8 tests qui comparent à une valeur de référence écrite dans le test, pas à un instantané |
| QT4 | Intégration sur **PGlite** par défaut. Le conteneur `femiglow-test-pg` ne sert qu'aux parcours Playwright et à une contre-vérification de la migration |
| QT5 | Les tests du plan vont dans des fichiers **nouveaux** (`*.upsell.test.tsx`), à côté des tests existants, pour ne pas les modifier. Exceptions nommées dans `taches.yaml` |
| QT6 | Le hasard et l'horloge sont des arguments : tout test du moteur a une graine fixe |
| QT7 | Une revue indépendante (UPS-058) précède la suite complète : on corrige avant de lancer, pas après |

## Noms ajoutés au référentiel

| Nom | Nature | Pourquoi |
|---|---|---|
| `src/lib/upsell/serve.ts`, `loadServedUpsell` | Fichier, fonction | Le référentiel dit que `KitCommanderSectionBound` « charge l'expérience en cours » sans dire où vit ce code |
| `src/lib/upsell/client.ts`, `patchUpsellState` | Fichier, fonction | L'appel de la route de la coche, à part de `wizard-client.ts` (fichier partagé) |
| `src/lib/upsell/__fixtures__/` | Dossier | Copies de `exemples.json`, `cas-de-prix.csv`, textes de départ |
| `src/test/upsell/pglite.ts`, `src/test/factories/upsell.factory.ts` | Bancs de test | — |
| `src/components/checkout/upsell/upsell.css`, `templates/types.ts` | Fichiers | La « feuille CSS unique » et les types de props de `04-experience-cliente/composants.md` |
| `src/components/admin/upsell/texts.ts`, `api.ts`, `UpsellTabs.tsx` | Fichiers | Libellés, appels d'API, sous-navigation |
| `src/app/api/admin/upsell/experiments/[id]/[action]/route.ts` | Route | Une route à segment dynamique, liste fermée, pour les six actions du référentiel |
| `CheckoutUpsellSteps.tsx` | Composant | Les deux marches à côté de l'entonnoir (`UPSELL_STAGES`) |
| `isUpsellEnvOn` | Fonction de `config.ts` | — |
| `e2e/upsell-step2.spec.ts`, `e2e/upsell-admin.spec.ts`, `e2e/_helpers/upsell.ts` | Parcours | — |
| `bin/deployer-upsell.sh` | Script | Sur le modèle de `bin/deployer-stock.sh` |

## Écarts relevés

| Sujet | Constat | Traitement |
|---|---|---|
| Arbitrages AR22 à AR26 | Ajoutés au référentiel pendant la rédaction de ce volet | Repris : AR22 et AR24 dans UPS-019, UPS-032, UPS-036 et dans la matrice ; AR23 dans UPS-063 |
| Recette interne | `?upsell=` ne force un bras que sur une expérience servie ; au palier interne aucune ne doit l'être | Décision ML-1 de `12-plans/mise-en-ligne.md` : le brouillon le plus récent. À valider |
| Tests de `wizard-store` | `07-prix-commande/compose-cart.md` les place dans `wizard-store.test.ts` | Fichier nouveau `wizard-store.upsell.test.ts` (QT5) |
| Fichiers touchés absents du référentiel | `src/lib/checkout/shipping-fee.ts`, `repos/lead-repo.ts`, `api/rate-limit-guard.ts`, `src/lib/reset/planner.ts`, `src/lib/chat/db/schema.ts`, `src/lib/db/schema.ts`, `steps/ThankYouStep.tsx`, `KitCommanderSection.tsx`, `drizzle/migrations/meta/_journal.json` | Demandés par les volets 04, 06, 07 et 10 ; ajoutés à l'arborescence |
| Fichiers du référentiel non modifiés | `WizardCartRecap.tsx`, `ActionBarTotal.tsx` : le volet 04 montre qu'ils lisent déjà le total qu'on leur passe | Absents de l'arborescence ; un besoin de les modifier est un écart à signaler |
| `from-order.ts`, `from-cart-abandon.ts`, route de commande, `cron/tick` | Aucun test existant ne les couvre directement | Les tests nouveaux fixent d'abord le comportement actuel ([non-regression.md](non-regression.md) §6) |

## Vérifié par script

- `arborescence.txt` et `taches.yaml` citent exactement les mêmes 202 fichiers ; chaque fichier a un rôle et au moins une tâche (`13-execution-agentique/verifier-plan.py`).
- Les 55 fichiers « à modifier » existent dans l'arbre de travail ; aucun fichier « à créer » n'existe déjà.
- `matrice-tests.csv` : 158 lignes, 6 colonnes partout ; chaque tâche citée existe ; chaque fichier de test cité est créé ou modifié par la tâche citée ; les 36 cas de `cas-de-prix.csv` y sont (lus dans le fichier, pas recopiés à la main).
- Chaque test existant nommé dans [non-regression.md](non-regression.md) existe dans le dépôt.

## Non vérifié

- **Rien n'a été exécuté** : `apps/web/node_modules` n'existe pas dans cet arbre. Aucun test, aucun typecheck, aucun serveur.
- Les tests existants sont constatés par leur fichier, pas par leur résultat. La liste des échecs antérieurs vient du dossier vocal.
- La recette n'a jamais été jouée.
- Les recherches de contrôle (`rg`) n'ont pas été essayées.
- Le canal des journaux émis dans le navigateur, et l'endroit où les journaux du serveur se lisent en production.
