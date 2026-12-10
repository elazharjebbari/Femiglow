# Compte rendu — lot 2, voie B — service de l'upsell

Date : 2026-12-10. Arbre : `/Users/ahmedelazharjebbari/PycharmProjects/Femiglow-upsell` (arbre unique, partagé). Branche : `feat/upsell-duo`. Premier et dernier commit : `76188b35` → `895558b2`.

## 1. Résultat en trois lignes

La page peut charger ce qu'elle sert (`loadServedUpsell`), le serveur tire et garde le bras d'une fiche (`assignLead`), la route `PATCH …/upsell` enregistre exposition et coche et réécrit le panier de la fiche, la tâche planifiée décide et journalise, les alertes de l'atelier se calculent. Rien n'est branché côté écran (lots suivants) ; rien n'a tourné sur un vrai PostgreSQL. Quatre points demandent une décision (§8).

## 2. Tâches

| Tâche | État | Commit | Critères vérifiés | Remarque |
|---|---|---|---|---|
| UPS-031 | fait | `76188b35` | 5 sur 5 | porte aussi CO-08 (`UpsellServed` en fin de `contracts.ts`) et CO-14 (`en` vaut `fr`, test compris) |
| UPS-032 | fait | `dac5f6d1` | 7 sur 7 | « simultanés » : appels entrelacés sur PGlite (une connexion) |
| UPS-033 | fait | `9d0bb315` | 4 sur 4 | AR09 tenu dans `upsertWizardLead` |
| UPS-034 | fait | `8a4342f8` | 4 sur 4 | CO-12 tenu : clé (jour, code, bras) |
| UPS-035 | fait | `895558b2` | 3 sur 3 | sortie sans texte : codes, gravité, valeurs |

## 3. Commandes lancées (depuis `apps/web`, après le dernier commit)

| Commande | Résultat |
|---|---|
| `vitest run src/lib/upsell/serve.pglite.integration.test.ts` | 19 réussis, 0 échoué |
| `vitest run src/lib/upsell/assignment.pglite.integration.test.ts` | 27 réussis, 0 échoué |
| `vitest run` des 5 fichiers de UPS-033 (route, `lead-upsell`, `rate-limit-guard`, `address/draft`, `lead/sync`) | 69 réussis, 0 échoué |
| `vitest run src/lib/upsell/experiment/tick.pglite.integration.test.ts src/app/api/cron/tick/route.test.ts` | 24 réussis, 0 échoué |
| `vitest run src/lib/upsell/admin/alerts.test.ts` | 27 réussis, 0 échoué |
| `vitest run src/lib/upsell/eligibility.test.ts src/lib/upsell/contracts.test.ts src/lib/upsell/experiment` | 234 réussis, 0 échoué |
| `vitest run` des 7 autres fichiers de test qui importent `lead-repo` | 36 réussis, 16 sautés (`live-db`, sans base), 0 échoué |
| `pnpm exec eslint <mes 19 fichiers>` | aucun message |
| `tsc` restreint à mes fichiers (configuration temporaire hors dépôt) | aucune erreur |
| `pnpm typecheck`, `pnpm lint` complets | non lancés (décision du chef d'orchestre) |

La suite complète a-t-elle été lancée ? **non**.

## 4. Ce qui n'a PAS été vérifié

- Un vrai PostgreSQL et la vraie simultanéité : PGlite n'a qu'une connexion. L'unicité de l'affectation et la réservation horaire reposent sur l'index unique et sur un `UPDATE … WHERE` atomique.
- Le pilote `neon-http` : `tick.ts` lit dans une transaction (CO-22).
- `SET LOCAL statement_timeout` : accepté par PGlite, mais aucune requête lente n'a été provoquée ; le journal `upsell.tick.timeout` (étapes `stats`, `apply`) n'est pas couvert par un test. L'écriture n'a pas de délai propre : les dépôts ouvrent leurs propres transactions.
- Le cookie `fg_aid` dans une vraie requête du navigateur (lu par `req.cookies`, testé avec un en-tête fabriqué).
- L'adresse d'une image : `media.original_url` d'un média `ready`, sans passer par les variantes optimisées.
- Aucun canal d'envoi d'alerte hors admin n'existe : `notify` ne fait rien par défaut, la ligne `alert` du journal fait foi.
- Aucun navigateur, aucun serveur local.

## 5. Écarts avec le dossier

| Document | Ce qu'il dit | Ce que le code montre | Ce qui a été fait |
|---|---|---|---|
| `moteur.md` §2 | graine = `fg_aid`, puis identifiant anonyme, puis fiche ; écrite dans `anonymous_id` | CO-11 : graine cryptographique | graine tirée par `randomUUID` ; `anonymous_id` garde l'identifiant de la visiteuse (cookie, sinon corps), qui sert à la reprise du bras (étape 8) |
| `moteur.md` §4 | une fiche d'un bras arrêté par la bascule « garde son encadré » ; un bras `stopped` n'est vu de personne | `declareWinner` met les autres bras à `stopped` | la présentation d'un bras `stopped` n'est pas servie ; un bras `paused` reste servi aux fiches qui l'ont déjà |
| `moteur.md` §3 | `AssignOutcome` `forced` sans expérience ni affectation | la route doit rendre `experimentId` | même forme pour les quatre statuts |
| `tache-planifiee.md` §4 | actions appliquées dans une transaction | les dépôts ouvrent chacun la leur | bascule : une transaction ; dernier encadré en pause : deux (poids, puis pause de l'expérience) |
| `tache-planifiee.md` §6 | `upsell.tick.skipped` en debug | critère : coupé = aucun journal | aucun journal quand le service est coupé ou sans expérience |
| `regle-arret-bascule.md` §3 | `decide` laisse la part du témoin quand le dernier encadré est mis en pause (somme ≠ 10 000) | `applyArmChanges` exige 10 000 | témoin à 10 000, puis expérience en pause (CO-10) |
| `regle-arret-bascule.md` §4 | attendu par période entre deux lignes `weights` | les lignes `pause_arm`, `winner`, `rollback` portent aussi des poids | toute ligne portant des poids ouvre une période ; avant la première, parts de départ |
| `arborescence.txt` | route : actions `assign, expose, select, unselect` | CO-06 | `assign` et `state` |
| `interface-proactive.md` §3 | A-UPS-09 « depuis 7 jours » | la date où l'effectif est atteint n'est rangée nulle part | 7 jours après `started_at + min_days`, effectif atteint, blocage `certainty` |
| `chat/db/schema.ts` | `abandon.md` §2 : `kind?` sur les lignes du panier de la fiche | le type de la colonne ne le porte pas | non touché (hors de mes fichiers) ; la colonne est un `jsonb`, la ligne est bien rangée avec `kind` |

## 6. Fichiers touchés hors des listes

| Fichier | Tâche | Pourquoi |
|---|---|---|
| `src/lib/upsell/contracts.ts` (ajouts en fin de fichier) | UPS-031 | CO-08 |
| `src/lib/upsell/eligibility.ts`, `eligibility.test.ts` | UPS-031 | CO-14 |

Tous deux confiés par le chef d'orchestre. Aucun autre.

## 7. Noms ajoutés

| Nom | Nature | Pourquoi le référentiel ne suffisait pas |
|---|---|---|
| `upsellServedSchema`, `upsellServedArmSchema`, `UpsellServed`, `UpsellServedArm` | schéma et types (`contracts.ts`) | CO-08 |
| `UPSELL_SERVE_LOG` : `upsell.serve.failed`, `upsell.serve.presentation_skipped` | journaux (`contracts.ts`) | le critère demande « null et journal », aucun nom n'existait |
| `readUpsellServiceState`, `readForcedArmKey`, `resolveUpsellExperiment`, `loadArmMaterials`, `readUpsellStock`, `toPublicOffer` | fonctions de `serve.ts` | partagées avec `assignment.ts` et la route |
| `recordUpsellState`, `toStateSkipReason` ; raisons internes `forced_off`, `storage_error` | `assignment.ts` | `?upsell=off` et la panne n'avaient pas de raison ; rendues `upsell_off` et `storage_error` par la route |
| `patchUpsell`, `composeLeadUpsellCart`, `stripLeadUpsellLines`, `isPromoCodeApplied`, `LeadCartSnapshot` | `lead-repo.ts` | `patchUpsell` est nommé par `abandon.md` ; les autres non |
| `upsell_state: 120` | plafond de débit | valeur non fixée par le dossier |
| `UPSELL_TICK_RESERVE_MS` (55 min), `UPSELL_TICK_MAX_EXPERIMENTS` (5), `UPSELL_TICK_STATEMENT_TIMEOUT_MS`, `tickSeed`, `expectedDrawnByArm`, `budgetExceeded`, `UpsellTickNotice` | `tick.ts` | valeurs du dossier, sans nom |
| `upsellTick` | champ de la réponse de `/api/cron/tick` | le dossier dit « ajouté à la réponse » sans nom |
| `computeUpsellAlerts` (nommé par le dossier), `countUpsellAlerts`, `UpsellAdminAlert`, codes `A-UPS-01` … `A-UPS-09` | `admin/alerts.ts` | forme de l'état d'entrée non décrite |
| `detail.type = 'delivery_check'` (ligne `manual`) | convention lue par A-UPS-08 | le dossier cite « ligne manual delivery_check » sans dire le champ |

## 8. Questions pour le propriétaire

1. CO-12 dit « une alerte par jour et par code » ; `regle-arret-bascule.md` dit « par bras et par jour ». Retenu : par jour, par code **et par bras**. À confirmer.
2. Plafond de débit de `PATCH …/upsell` : 120 appels par adresse et par 10 minutes. Convient-il ?
3. Une cliente d'un bras arrêté après une bascule ne retrouve pas son encadré (elle voit le formulaire sans carte). Est-ce voulu ?
4. Canal des alertes hors admin : aucun n'existe. Lequel (courriel, autre), ou le bandeau de l'atelier suffit-il pour le premier test ?
