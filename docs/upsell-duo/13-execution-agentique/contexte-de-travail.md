# Contexte de travail pour un agent — à lire après `regles-agents.md`

## 1. Ce qui fait foi, dans l'ordre

1. `00-cadrage/referentiel.yaml`, et d'abord sa section finale `arbitrages` (AR01 à AR21).
2. `taches.yaml` : fichiers, critères, commande de test de la tâche.
3. Le code déjà écrit par les lots précédents et leurs comptes rendus (`12-plans/comptes-rendus/`). On construit dessus, on ne le réécrit pas.
4. Les volets 04 à 10 du dossier. Ils ont été écrits avant les arbitrages : là où ils s'en écartent, l'arbitrage a raison.
5. `11-qualite-tests/arborescence.txt` pour les noms de fichiers.

## 2. Environnement

| Sujet | Règle |
|---|---|
| Arbre de travail | `/Users/ahmedelazharjebbari/PycharmProjects/Femiglow-upsell`. Ne pas travailler dans `…/Femiglow` (branche vocale) ni dans un autre arbre |
| Branche | `feat/upsell-duo`, partie de `b51660cb` (code servi en production le 10/12/2026). Ni poussée, ni fusionnée, ni déployée par un agent |
| Voies parallèles | Chaque voie d'un lot travaille dans son propre arbre git (`git worktree add ../Femiglow-upsell-<lot><voie> -b upsell/lot<lot>-<voie> feat/upsell-duo`), créé et fusionné par le chef d'orchestre |
| Node | 22 (`.nvmrc`). `source ~/.nvm/nvm.sh && nvm use 22 >/dev/null &&` devant chaque commande `node` ou `pnpm` |
| Dépendances | `pnpm install` une fois, à la racine de l'arbre : il est neuf, `apps/web/node_modules` n'existe pas encore (UPS-002). Idem dans chaque arbre de voie. Aucune dépendance nouvelle sans accord |
| Application | `apps/web` (Next.js 14.2.35, Drizzle 0.45, Zod 3, Zustand 5, Vitest 2, Playwright 1.48). Les commandes se lancent depuis `apps/web` |
| Secrets | Ne jamais lire, afficher ni copier un fichier `.env*`. Next et Playwright les lisent eux-mêmes ; vous, non |
| Fichiers à ne jamais indexer | `apps/web/tsconfig.json` (Next le réécrit), `.claude/`, tout fichier non suivi qui n'est pas le vôtre |
| Compilation | Pas de `next build`. Pas de dossier `.next` touché |

## 3. Base de données de test

| Besoin | Moyen | Commande |
|---|---|---|
| Test d'intégration | **PGlite**, en mémoire, par le banc `src/test/upsell/pglite.ts` (UPS-004) : tables existantes en colonnes seules, puis migration jouée | `pnpm exec vitest run <fichier>.pglite.integration.test.ts` |
| Vérifier la migration sur un vrai PostgreSQL | Conteneur `femiglow-test-pg`, dans un **schéma jetable** créé puis supprimé par le test (`CREATE SCHEMA upsell_verif_<aléa>` … `DROP SCHEMA … CASCADE`) | adresse écrite en clair : `DATABASE_URL=postgres://femiglow:test@127.0.0.1:55432/femiglow_test` |
| Parcours Playwright (lot 4) | Même conteneur, base `femiglow_test`. Migration appliquée par `DATABASE_URL=postgres://femiglow:test@127.0.0.1:55432/femiglow_test node scripts/_migrate-safe.mjs` (adresse en clair, jamais `pnpm db:migrate*`) | voir §4 |

- Le conteneur était **arrêté** le 10/12/2026 (« Exited »). `docker start femiglow-test-pg` est permis : c'est une base de test. S'il ne démarre pas, le noter et s'en tenir à PGlite ; le chef d'orchestre décide.
- L'adresse de la base de test vient du dossier de l'assistant vocal. Elle n'a pas été réessayée pour ce dossier.
- Jamais d'autre adresse de base. Une adresse lue dans un fichier `.env*` est une faute (règle 2).

## 4. Serveur local pour Playwright (lot 4 seulement)

Aucun serveur ne tourne. Lancer le sien, depuis `apps/web`, en arrière-plan, sur **son** port et dans **son** dossier de compilation :

```
CHECKOUT_UPSELL=on DATABASE_URL=postgres://femiglow:test@127.0.0.1:55432/femiglow_test \
  NEXT_DIST_DIR=.next-upsell-e2e pnpm exec next dev -p 3220
```

puis `PLAYWRIGHT_BASE_URL=http://127.0.0.1:3220` et `E2E_DATABASE_URL` à la même adresse de test (les fichiers `e2e/kit-etape2-accuse.spec.ts` et `e2e/checkout-step2-v2.spec.ts` montrent la façon de faire du dépôt).

- Attendre la page dont on a besoin (`/kit`), avec un délai large : la première compilation prend une minute. **Ne pas interroger `/api/health`.**
- Un seul serveur de bout en bout à la fois (port 3220). Un autre agent a besoin d'un serveur : un autre port, un autre `NEXT_DIST_DIR`.
- À la fin : arrêter le processus qui écoute sur 3220 (lui seul, par son numéro ; jamais `pkill next`), `git checkout -- apps/web/tsconfig.json`, supprimer `apps/web/.next-upsell-e2e`.
- Les parcours posent leurs données par `e2e/_helpers/upsell.ts` et les retirent. Aucun numéro de téléphone réel : numéros tirés au hasard, comme dans les parcours existants.

## 5. Tests : la règle

| Moment | Ce qu'on lance |
|---|---|
| Pendant une tâche | Sa commande `test_cible`, et rien d'autre : `pnpm exec vitest run <chemins>` |
| Fin d'une voie | `pnpm typecheck`, `pnpm lint`, puis les `test_cible` de ses tâches une dernière fois |
| UPS-057 | Les dossiers du tunnel existant, en une commande ciblée |
| UPS-059, une seule fois | `pnpm typecheck`, `pnpm lint`, `pnpm exec vitest run` complet, Playwright, validation des migrations |

Échecs antérieurs à ce travail, relevés le 19/11/2026 sur la même base `b51660cb` par le dossier vocal, **non relancés ici** : 21 tests dans 5 fichiers (analyses d'audience, `kit-page-locale`, `rituel-locale`, `event-catalog.checkout`) et 4 erreurs non rattrapées de `AddressStep.tracking.test.tsx`. Si un `test_cible` tombe sur l'un d'eux : le noter, ne pas le corriger. À UPS-059, tout échec hors de cette liste se rejoue **seul** sur `b51660cb` (`git worktree add /tmp/base-b51660cb b51660cb`) pour dire s'il est antérieur.

## 6. Interface

- Rien ne s'affiche quand le service est coupé : pas un nœud, pas une classe.
- Couleurs : `src/styles/tokens.css` fait foi (AR13). Couleurs pleines, pas d'opacité Tailwind sur une couleur de la charte.
- Carte de la cliente : dimensionnée pour 270 px de large. Admin : style de `AdminShell.tsx` (`stone`), pas celui de `CouponsManager.tsx`.
- Arabe : propriétés logiques (`ms-`, `pe-`, `text-start`), montants dans `<bdi dir="ltr">`.

## 7. Commits

`feat(upsell): <ce qui change> [UPS-0nn]`, un par tâche, en français, terminé par :

```
Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>
```

Ni push, ni demande de fusion, ni déploiement.

## 8. À la fin de sa voie

1. `pnpm typecheck` ; `pnpm lint` ; les `test_cible` de ses tâches.
2. Compte rendu dans `12-plans/comptes-rendus/lot-N-voie-X.md` (modèle : `modele-compte-rendu.md`), commit `docs(upsell): compte rendu du lot N, voie X`.
3. Aucun serveur allumé, `tsconfig.json` intact, `git status` sans fichier inattendu.
4. Ne pas changer `etat` dans `taches.yaml` : le chef d'orchestre le fait après le contrôle de lot.
