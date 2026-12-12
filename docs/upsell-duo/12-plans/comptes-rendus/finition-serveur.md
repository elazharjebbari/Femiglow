# Compte rendu — finition avant le lot 4 — serveur (CO-33, CO-34, CO-35)

Date : 2026-12-10. Arbre : `/Users/ahmedelazharjebbari/PycharmProjects/Femiglow-upsell` (partagé). Branche : `feat/upsell-duo`. Premier et dernier commit : `b74783ad` → `81275e6c`.

## 1. Résultat en trois lignes

`canUpsell(action)` lit les droits sans journal ; la lecture des chiffres d'une expérience vit dans un seul module, `experiment/readings.ts`, que la tâche planifiée, la route de statistiques et la page de détail utilisent ; la route rend `engine` (par bras : probabilité, écart au témoin et intervalle à 95 %, garde-fou ; bras en tête, blocages, alertes) ; la route `publish` refuse une `carte_photo` sans image servable ; `serve.ts` sert le bloc `image_alt` avant le texte de la médiathèque.
Rien n'a été regardé dans un navigateur ni joué sur un vrai PostgreSQL (PGlite seulement).
Deux points demandent une décision : la langue du texte alternatif (§5, §8.1) et l'image du bras B du premier test (§8.2).

## 2. Tâches

| Décision | État | Commit | Remarque |
|---|---|---|---|
| CO-33 | fait | `b74783ad` | `canUpsell` exportée en premier, pour débloquer la voie des écrans |
| CO-34 | fait | `b88d01b8` | la page de détail est passée à `canUpsell` dans ce commit (elle était réécrite) |
| CO-35 | fait | `81275e6c` | texte alternatif par langue : incomplet tant que la page ne passe pas sa langue (§5) |

## 3. Commandes lancées (depuis `apps/web`, un fichier à la fois, relancées après le dernier commit)

| Commande | Résultat |
|---|---|
| `vitest run src/lib/upsell/admin/guard.test.ts` | 99 réussis, 0 échoué |
| `vitest run src/lib/upsell/experiment/decide.test.ts` | 60 réussis, 0 échoué |
| `vitest run src/lib/upsell/experiment/readings.pglite.integration.test.ts` (créé) | 8 réussis, 0 échoué |
| `vitest run src/lib/upsell/experiment/tick.pglite.integration.test.ts` | 17 réussis, 0 échoué |
| `vitest run src/app/api/admin/upsell/stats/route.test.ts` | 10 réussis, 0 échoué |
| `vitest run src/components/admin/upsell/ExperimentDetail.test.tsx` | 50 réussis, 0 échoué |
| `vitest run src/app/api/admin/upsell/presentations/route.test.ts` | 31 réussis, 0 échoué |
| `vitest run src/lib/upsell/serve.pglite.integration.test.ts` | 26 réussis, 0 échoué |
| `vitest run src/lib/upsell/stats/queries.pglite.integration.test.ts` (non modifié, lu par la lecture commune) | 15 réussis, 0 échoué |
| `vitest run src/components/admin/upsell/PresentationEditor.test.tsx` (non modifié, appelle `publish`) | 46 réussis, 0 échoué |
| `pnpm exec eslint <mes 17 fichiers>` | 0 erreur, 0 avertissement |
| `tsc` restreint à mes fichiers (configuration temporaire hors dépôt) | aucune erreur dans mes fichiers ; 3 erreurs dans `src/test/axe.ts` et `vitest.setup.ts`, dues à la configuration restreinte (déclarations de `jest-axe` hors de la liste) |
| `pnpm typecheck`, `pnpm lint` complets | non lancés (décision du chef d'orchestre) |

Total : 362 tests dans 10 fichiers, 0 échec. La suite complète a-t-elle été lancée ? **non**.

## 4. Ce qui n'a PAS été vérifié

- Aucun navigateur, aucun serveur. La page de détail n'a pas été affichée : le remplacement du premier jeu du moteur par celui de la route est prouvé sous jsdom seulement.
- PGlite seulement. `SET LOCAL statement_timeout` de la lecture commune n'a pas été joué sur le conteneur de test ni sur postgres-js (CO-22 reste à vérifier au lot 4).
- Coût : la route de statistiques calcule maintenant `decide` (10 000 tirages) à chaque appel, y compris quand l'écran change de découpe ; à la première ouverture du détail le calcul tourne deux fois (page, puis route). Non mesuré.
- `tsc` complet non lancé : un autre fichier du dépôt qui construirait un `DecideOutput` à la main sans `gapInterval95Mad` casserait le typecheck. La recherche dans `src` n'en trouve aucun.
- La page de détail n'a que des lectures simulées dans son test ; la lecture réelle est couverte par le test PGlite du module et par celui de la route.
- Le rendu du refus `D9-image` dans l'éditeur n'a pas de test : l'éditeur affiche déjà les règles reçues du serveur, et il bloque lui-même avant d'appeler la route.
- CO-35, texte alternatif : aucun test ne passe par la vraie page `/kit` (§5).

## 5. Écarts avec le dossier ou la consigne

| Sujet | Ce qui était demandé | Ce que le code montre | Ce qui a été fait |
|---|---|---|---|
| CO-35, `image_alt` | le bloc de la présentation l'emporte, dans `serve.ts` | le bloc existe par langue (`content.fr`, `content.ar`) ; la présentation servie ne porte qu'un `media.alt`, et `loadServedUpsell` ne connaît pas la langue de la page ; son appelant (`KitCommanderSectionBound.tsx`) n'est pas dans ma liste | `LoadServedUpsellContext.locale` (facultatif) ajouté ; ordre : bloc de la langue de la page, puis de l'autre langue, puis médiathèque. **L'appelant ne passe pas encore `locale`** : une page arabe reçoit donc le bloc français quand il existe |
| CO-35, `image_alt` | — | un bloc peut porter une variable (`{{prix}}`) ; le gabarit écrit `media.alt` tel quel | un bloc vide ou qui porte `{{` ne compte pas (repli sur l'autre langue, puis la médiathèque) |
| CO-35, « sans image » | refuser une `carte_photo` sans image | une image choisie peut être supprimée ou pas prête : `serve.ts` ne la servirait pas | refus dans les deux cas (aucune image, ou image que la page ne servirait pas), par la même lecture que `serve.ts` (`readUpsellMedia`). Dimensions et poids restent contrôlés par l'éditeur seul |
| CO-35, code du refus | « 422, code `upsell_*` existant de validation » | deux codes 422 `upsell_*` existent : `upsell_content_lint_failed`, `upsell_experiment_invalid` | `upsell_content_lint_failed`, avec une règle `D9-image` (`bloc: 'image'`, bloquante) dans `details.issues` : c'est le code que l'éditeur sait déjà afficher. `D9-image` n'entre pas dans `content-lint` (CO-15) |
| CO-34, où est l'intervalle | la page ne rejoue plus de tirages | `decide` ne rendait que l'intervalle à 90 % du revenu de chaque bras | `decide` rend un diagnostic de plus, `gapInterval95Mad`, lu sur ses propres tirages de revenu (aucun appel de plus au générateur : les sorties existantes ne changent pas). Plus personne ne rejoue de tirages |
| CO-34, filtres | — | la route accepte période, langue, appareil, maturité | `engine` porte toujours sur l'expérience entière : une découpe ne se juge pas |
| CO-34, page | « la page LIT ces valeurs » | sans premier jeu, l'écran afficherait « avant les seuils » le temps du premier appel | la page lit un premier jeu par la même fonction que la route (`loadExperimentEngine`) ; le composant le remplace par `engine` de chaque réponse de la route. `router.refresh()` est gardé |
| CO-34, lecture de l'admin | — | la page lisait hors transaction, sans délai | l'admin lit maintenant comme la tâche : transaction, `statement_timeout` de 3 s |
| CO-34, `api.ts` | types en fin de fichier, sans rien renommer | `StatsResult` est déclarée plus haut | `engine` ajouté par fusion de déclaration en fin de fichier, facultatif dans le type (la route le rend toujours) |
| CO-33 | « sans journal » | une matrice illisible écrivait `upsell.admin.rbac_unreadable` | gardé dans `canUpsell` : c'est une panne, pas un refus. Aucun `upsell.admin.forbidden` |
| CO-33, test existant | — | `guard.test.ts` exigeait un seul export | attendu mis à jour : `['canUpsell', 'requireUpsell']` |
| Composant | — | `gapInterval90Mad` | renommé `gapInterval95Mad` (types du composant = alias de ceux du module) ; aucun libellé de l'écran ne citait « 90 % » |

## 6. Fichiers touchés

| Fichier | Décision |
|---|---|
| `src/lib/upsell/admin/guard.ts`, `guard.test.ts` | CO-33 |
| `src/lib/upsell/experiment/readings.ts` (créé), `readings.pglite.integration.test.ts` (créé) | CO-34 |
| `src/lib/upsell/experiment/tick.ts`, `decide.ts`, `decide.test.ts` | CO-34 |
| `src/app/api/admin/upsell/stats/route.ts`, `route.test.ts` | CO-34 |
| `src/app/admin/upsell/experiments/[id]/page.tsx` | CO-34 (et CO-33 pour cette page) |
| `src/components/admin/upsell/ExperimentDetail.tsx`, `ExperimentDetail.test.tsx`, `api.ts` (fin de fichier) | CO-34 |
| `src/app/api/admin/upsell/presentations/[id]/publish/route.ts`, `presentations/route.test.ts` | CO-35 |
| `src/lib/upsell/serve.ts`, `serve.pglite.integration.test.ts` | CO-35 |

`decide.ts` n'était pas nommé par la consigne : il reçoit un diagnostic de plus (§5). Aucun fichier de la voie des écrans n'a été touché. `contracts.ts` et `texts.ts` : non modifiés.

## 7. Noms ajoutés

| Nom | Nature | Pourquoi |
|---|---|---|
| `canUpsell` | fonction (`guard.ts`) | CO-33 |
| `experiment/readings.ts` | module, absent de l'arborescence du référentiel | CO-34 |
| `readExperimentReadings`, `buildDecideInput`, `experimentEngineView`, `loadExperimentEngine`, `ExperimentReadings` | fonctions et type du module | lecture commune |
| `UpsellExperimentEngine`, `UpsellExperimentEngineArm`, `UpsellEngineGuardrailState` | types de `engine` | forme reprise de la page de détail ; `alerts[].code` est typé par `UpsellAlertCode` |
| `UPSELL_READINGS_STATEMENT_TIMEOUT_MS`, `UPSELL_DEFAULT_GUARDRAIL_DROP_BP` | constantes | `UPSELL_TICK_STATEMENT_TIMEOUT_MS` garde son nom et sa valeur |
| `tickSeed`, `expectedDrawnByArm` | déplacées dans `readings.ts`, toujours exportées par `tick.ts` | une seule définition |
| `diagnostics.gapInterval95Mad` | champ de `DecideOutput` | CO-34 |
| `StatsEngine`, `StatsEngineArm`, `StatsResult.engine` | types (`api.ts`) | CO-34 |
| `screen: 'stats_engine'` | champ du journal existant `upsell.admin.stats_failed` | panne du moteur dans la route |
| `readUpsellMedia` (ancien `readMedia`, privé), `resolveUpsellImageAlt`, `LoadServedUpsellContext.locale` | exports de `serve.ts` | CO-35 |
| `D9-image` dans `details.issues` de `publish` | identifiant déjà affiché par l'éditeur | CO-35 |

Aucun nom de journal ni code d'erreur inventé.

## 8. Questions pour le chef d'orchestre

1. Texte alternatif par langue : `KitCommanderSectionBound.tsx` doit passer `locale` à `loadServedUpsell` (une ligne, la langue y est déjà connue) pour qu'une page arabe reçoive son bloc arabe. Qui le fait ?
2. Premier test (`premier-test.yaml`) : le bras B est une `carte_photo` dont l'image reste « à choisir dans l'admin ». Depuis CO-35 le serveur refuse de la publier sans image prête : la mise en place guidée (CO-37) doit faire choisir cette image, ou proposer le test sans B.
3. Coût de `engine` à chaque appel de la route (§4) : faut-il un paramètre pour ne pas le calculer quand l'écran change seulement de découpe ?
