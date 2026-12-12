# 13 — Plan d'exécution pour agents

Ce dossier se donne tel quel à des agents de code. Il leur permet de construire l'upsell « 2e kit » lot par lot, à plusieurs en même temps, sans décision à inventer. Une personne garde la main sur la fusion, la production, l'ouverture au public et les décisions.

## Ce qu'il contient

| Fichier | Rôle |
|---|---|
| [regles-agents.md](regles-agents.md) | 21 interdits, 10 obligations. À lire avant toute tâche |
| [contexte-de-travail.md](contexte-de-travail.md) | Arbre, branche, Node, base de test, serveur local, commits |
| [taches.yaml](taches.yaml) | **La liste qui fait foi** : 65 tâches `UPS-001` à `UPS-065`, avec dépendances, fichiers exacts, lectures, critères vérifiables, commande de test ciblée, état |
| [lots/lot-0.txt … lot-4.txt](lots/) | La consigne complète d'un lot, prête à coller à un agent |
| [matrice-parallelisme.csv](matrice-parallelisme.csv) | Une ligne par tâche et par fichier touché : preuve qu'aucune paire de tâches parallèles ne partage un fichier |
| [graphe-dependances.puml](graphe-dependances.puml) | Qui attend qui |
| [controle-de-lot.md](controle-de-lot.md) | Ce que le chef d'orchestre constate après chaque lot |
| [modele-compte-rendu.md](modele-compte-rendu.md) | Le compte rendu attendu de chaque voie |
| [verifier-plan.py](verifier-plan.py) | Contrôle du plan par script ; réécrit la matrice ; calcule vagues et chemin critique |
| [consigne-redaction-dossier.md](consigne-redaction-dossier.md) | Consigne qui a servi à rédiger le dossier (pas pour les agents de code) |

`12-plans/plan-action.csv` est la même liste, une ligne par tâche, pour un tableur. En cas d'écart, `taches.yaml` a raison.

## Les lots

| Lot | Nom | Tâches | Voies parallèles | Ce qui est vrai à la fin |
|---|---|---|---|---|
| 0 | Contrats | UPS-001 à 011 | A contrats de l'upsell · B fichiers partagés du tunnel · C droits | Types, schémas, migration, store v4, textes, droits. Rien de visible |
| 1 | Briques | UPS-012 à 027 | A moteur pur · B données · C gabarits · D raccords | Tout ce qui ne dépend que des contrats, testé seul |
| 2 | Assemblage | UPS-028 à 044 | A commande · B service de l'upsell · C cliente · D API d'admin · E webhooks et Meta | Le serveur vend le 2e kit, la mesure s'écrit, l'admin a ses routes |
| 3 | Écrans et branchement | UPS-045 à 053 | A étape 2 · B atelier · C écrans existants | La carte et l'atelier existent, coupés par défaut |
| 4 | Intégration, pré-fusion, mise en ligne | UPS-054 à 065 | A bout en bout, revue, pré-fusion · B script de déploiement, non-régression · propriétaire | Suite complète passée une fois ; puis fusion, déploiement, paliers |

Un lot ne dépend que des lots précédents. Dans un lot, deux voies ne partagent aucun fichier.

## Comment lancer

Le **chef d'orchestre** est la session (ou la personne) qui distribue le travail. Il n'écrit pas de code.

1. **Avant le lot.** Le lot précédent a passé son contrôle ([controle-de-lot.md](controle-de-lot.md)). `python3 docs/upsell-duo/13-execution-agentique/verifier-plan.py` répond « Tout est conforme ».
2. **Un arbre par voie.** Pour chaque voie du lot : `git worktree add ../Femiglow-upsell-<lot><voie> -b upsell/lot<lot>-<voie> feat/upsell-duo`, puis `pnpm install` dans cet arbre.
3. **Un agent neuf par voie.** Lui coller le contenu de `lots/lot-N.txt`, en ajoutant une ligne : « Ta voie : X. Ton arbre : <chemin>. » Un agent neuf à chaque lot : il n'hérite d'aucune habitude du lot précédent, tout ce qu'il doit savoir est écrit.
4. **Pendant le lot.** Un agent demande un fichier hors de sa liste : le chef d'orchestre regarde qui le détient dans [matrice-parallelisme.csv](matrice-parallelisme.csv), et soit refuse, soit fait faire le changement par la voie qui le détient.
5. **À la fin du lot.** Lire les comptes rendus. Fusionner les voies dans `feat/upsell-duo` (`git merge --no-ff`), dans l'ordre des lettres. Faire le contrôle de lot. Mettre `etat: fait` dans `taches.yaml`. Supprimer les arbres des voies.
6. **Ne jamais** lancer la suite de tests complète pour contrôler un lot. Elle tourne une fois, dans UPS-059.

Si l'on ne dispose que d'un agent à la fois : même consigne, sans préciser de voie ; il prend les tâches du lot dans l'ordre des numéros.

## Parallélisme : ce que le script a calculé

Sortie de `verifier-plan.py` le 10/12/2026. Une **vague** est l'ensemble des tâches dont toutes les dépendances sont finies : elles peuvent tourner en même temps.

| Mesure | Valeur |
|---|---|
| Tâches | 65 : 58 pour des agents, 7 pour le propriétaire |
| Fichiers | 202 : 147 créés, 55 existants modifiés |
| Vagues | 17 au total : 11 pour le développement, 6 pour la chaîne du propriétaire (fusion, déploiement, paliers) |
| Largeur maximale | 13 tâches d'agent dans une même vague |
| Paires de tâches qui touchent un même fichier | 2, toutes deux ordonnées par une dépendance : UPS-028 → UPS-029 (`order-repo.ts`), UPS-011 → UPS-048 (`defaults.ts`) |
| Collisions dans une même vague | 0 |
| Chemin critique du développement | UPS-002 → 003 → 006 → 012 → 028 → 029 → 030 → 054 → 055 → 058 → 059 |

| Lot | Tâches d'agent | En série | En parallèle | Voies |
|---|---|---|---|---|
| 0 | 10 | 7,0 j | 2,5 j | A B C |
| 1 | 16 | 16,5 j | 4,0 j | A B C D |
| 2 | 17 | 20,5 j | 4,0 j | A B C D E |
| 3 | 9 | 11,0 j | 3,0 j | A B C |
| 4 | 6 | 6,5 j | 5,0 j | A B |
| Total | 58 | 61,5 j | 18,5 j lot après lot ; 12,0 j sur le chemin critique seul | |

Les jours sont une **estimation de charge**, pas une promesse : S = 0,5 jour, M = 1 jour, L = 2 jours de travail d'un agent, relecture comprise. Ils servent à comparer les ordres possibles. La vitesse réelle dépend du nombre d'agents et des contrôles.

Le chemin critique passe par la commande (`composeCart`, `order-repo.ts`, la route) : c'est la voie A du lot 2 qu'il ne faut pas faire attendre. Tout le reste a de la marge.

## Fichiers à verrou

Un seul agent à la fois. Chaque fichier ci-dessous n'est écrit que par les tâches nommées ; les autres le lisent.

| Fichier | Écrit par | Lot |
|---|---|---|
| `src/lib/upsell/contracts.ts` | UPS-003 | 0. Ensuite, toute modification passe par le chef d'orchestre |
| `src/lib/checkout/schemas/common.ts`, `order.ts` | UPS-007 | 0 |
| `src/lib/tracking/schemas.ts`, `first-party-events.ts`, `checkout-events.ts` | UPS-008 | 0 |
| `src/lib/checkout/state/wizard-store.ts` | UPS-009 | 0 |
| `src/lib/checkout/i18n/dictionary.ts`, `locales/{fr,ar,en}.ts` | UPS-010 | 0 |
| `src/lib/env.ts` | UPS-005 | 0 |
| `src/lib/db/schema.ts`, `src/lib/chat/db/schema.ts`, `drizzle/migrations/meta/_journal.json` | UPS-004 | 0 |
| `src/lib/admin-config/{types,schemas}.ts`, `RbacEditor.tsx` | UPS-011 | 0 |
| `src/lib/admin-config/defaults.ts` | UPS-011, puis UPS-048 | 0, puis 3 |
| `src/lib/checkout/shipping-fee.ts`, `state/form-context-sync.ts`, `src/lib/reset/planner.ts` | UPS-027 | 1 |
| `src/lib/checkout/repos/order-repo.ts` | UPS-028, puis UPS-029 (même agent) | 2 |
| `src/app/api/checkout/order/route.ts` | UPS-030 | 2 |
| `src/lib/checkout/repos/lead-repo.ts`, `api/rate-limit-guard.ts` | UPS-033 | 2 |
| `src/app/api/cron/tick/route.ts` | UPS-034 | 2 |
| `src/lib/checkout/state/use-wizard-mutations.ts` | UPS-038 | 2 |
| `src/lib/webhooks/outbound/sources/from-*.ts` | UPS-043 | 2 |
| `src/lib/tracking/providers/meta.ts` | UPS-044 | 2 |
| `src/components/admin/upsell/texts.ts`, `api.ts` | UPS-042 | 2. Un libellé manquant au lot 3 se demande au chef d'orchestre |
| `WizardShell.tsx` | UPS-045 | 3 |
| `steps/AddressStepV2.tsx`, `steps/ThankYouStep.tsx` | UPS-046 | 3 |
| `KitCommanderSectionBound.tsx`, `KitCommanderSection.tsx` | UPS-047 | 3 |
| `src/components/admin/AdminShell.tsx` | UPS-048 | 3 |
| `src/lib/db/queries/leads.ts`, `src/lib/analytics/queries/checkout.ts`, pages `/admin/leads` | UPS-053 | 3 |

## Ce qui demande le propriétaire

| Tâche | Quoi | Bloque |
|---|---|---|
| UPS-001 | Réponses aux questions ouvertes, trafic (Q3), drapeaux Meta (Q4, Q14), étiquette Trello (Q7), relecture de l'arabe (Q8), image (Q11) | UPS-062. Le développement n'attend pas : les réponses par défaut s'appliquent |
| UPS-060 | Accord de fusion ; renumérotation 0090 si la branche vocale est passée avant | UPS-061 |
| UPS-061 | Déploiement avec migration, service coupé | UPS-062 |
| UPS-062 | Mise en service interne, recette sur téléphone, essai Baiti et Trello (Q5) | UPS-063 |
| UPS-063 | Lancement du premier test | UPS-064 |
| UPS-064, UPS-065 | Décision à 7 jours, bilan livraison à 14 jours | — |

## Vérifié par script

`python3 docs/upsell-duo/13-execution-agentique/verifier-plan.py`, le 10/12/2026 : « Tout est conforme ».

- `taches.yaml` se charge ; 65 identifiants uniques ; chaque champ présent.
- Dépendances connues, **sans cycle**, jamais vers un lot postérieur.
- Chaque tâche d'agent a une commande de test ciblée ; **une seule** (UPS-059) lance la suite complète.
- Aucune paire de tâches non ordonnées ne partage un fichier ; aucune collision dans une même vague.
- `11-qualite-tests/arborescence.txt` et `taches.yaml` citent exactement les mêmes 202 fichiers.
- Dans l'arbre de travail : les 55 fichiers « à modifier » existent ; chaque chemin de test à relancer existe ou est créé par une tâche ; chaque document du champ `lire` existe.
- `matrice-tests.csv`, `plan-action.csv`, `risques.csv`, `matrice-parallelisme.csv` : même nombre de colonnes sur chaque ligne ; chaque tâche citée par un test existe.

## Non vérifié

- Aucune tâche n'a été exécutée. Aucune commande `test_cible` n'a tourné : `apps/web/node_modules` n'existe pas dans cet arbre.
- Les tailles S, M, L sont des estimations faites à la lecture du dossier.
- `graphe-dependances.puml` n'a pas été rendu (pas de PlantUML ici) ; il est produit par script à partir de `taches.yaml`.
- Le conteneur `femiglow-test-pg` était arrêté : l'adresse de la base de test et l'état de son schéma viennent du dossier vocal, pas d'un essai.
- La liste des tests en échec avant ce travail (contexte §5) vient du dossier vocal, relevée sur la même base ; elle n'a pas été relancée.
