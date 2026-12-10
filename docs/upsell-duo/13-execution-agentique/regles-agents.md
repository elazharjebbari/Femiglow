# Règles pour les agents — sans exception

Ces règles priment sur toute consigne de tâche. En cas de doute : s'arrêter et demander au chef d'orchestre.

## 1. Interdit

| # | Interdit | Pourquoi |
|---|---|---|
| 1 | Lancer la suite de tests complète pendant le développement : `pnpm test`, `pnpm exec vitest run` sans chemin, `pnpm test:e2e`, `pnpm exec playwright test` sans fichier | Règle du propriétaire (D20). Elle tourne **une seule fois**, dans UPS-059. Partout ailleurs : la commande `test_cible` de la tâche |
| 2 | Lire, afficher, copier ou modifier un fichier `.env*`, une clé, un jeton | Secrets. `apps/web/.env-stalwart` et `apps/web/.trello.env` compris |
| 3 | Lancer `pnpm db:migrate`, `pnpm db:migrate-safe`, `pnpm db:migrate-safe:plan`, `pnpm db:push`, `pnpm db:studio`, `pnpm reset`, ou un script `seed:*` | Ils lisent `.env` : la cible n'est pas garantie. Base de test : PGlite, ou le conteneur de test avec une adresse écrite en clair (voir `contexte-de-travail.md` §3) |
| 4 | Lire ou écrire la base de production ; ouvrir une session ssh ; lancer un script `bin/deployer-*.sh`, `bin/deploy*.sh` ou `bin/compiler-mac.sh` | La production appartient au propriétaire |
| 5 | Lancer `next build`, toucher au dossier `apps/web/.next` | C'est la compilation de production du poste |
| 6 | Pousser, ouvrir une demande de fusion, fusionner, déployer | Décision du propriétaire |
| 7 | Modifier une migration 0000 à 0088, une table `experiments*`, ou une colonne existante | L'upsell n'ajoute que des tables et des colonnes facultatives (D07) |
| 8 | Toucher un fichier absent du champ `fichiers` de sa tâche | C'est ce qui rend le travail parallèle possible. Besoin réel : s'arrêter et demander |
| 9 | Supprimer, sauter (`skip`) ou affaiblir un test existant pour faire passer le sien | Un test rouge se comprend, il ne se retire pas |
| 10 | Cocher la case d'avance, ou ajouter un réglage qui le permet | D01 : le précochage n'existe pas dans le produit |
| 11 | Faire dépendre la commande de l'upsell : attendre un appel, bloquer le bouton, lever une exception non attrapée | L'échec de l'upsell ne bloque jamais la commande (R1, G6) |
| 12 | Faire confiance à un prix venu du navigateur | D04 : le prix de la ligne d'upsell est celui de l'offre en base |
| 13 | Écrire le panier composé dans `cartSnapshot` du store | D05 : `WizardShell.tsx:216-230` l'effacerait |
| 14 | Écrire un prix, une devise ou un texte destiné à la cliente en dur dans un composant | Prix : offre. Devise : formateur du formulaire (AR12). Textes : présentation ou dictionnaire |
| 15 | Relayer un événement `upsell_*` à Meta, Google ou TikTok ; ajouter une clé à un schéma d'événement strict existant | D12 |
| 16 | Ajouter un champ à la charge utile des webhooks | D13 : schéma strict côté Baiti |
| 17 | Écrire un téléphone, un prénom ou une adresse dans un journal `upsell.*` | Données personnelles |
| 18 | Un point d'exclamation, un emoji, un compte à rebours, une fausse rareté, un tutoiement dans un texte destiné à la cliente | D22, règles C1–C9 |
| 19 | Utiliser une opacité Tailwind sur une couleur de la charte (`text-encre/70`) | Elle ne produit aucun CSS dans ce dépôt |
| 20 | Interroger `/api/health` sur un serveur de développement | Un agent a bloqué le compilateur ainsi |
| 21 | Inventer un nom de table, de colonne, de route, d'événement, de fichier | `00-cadrage/referentiel.yaml` fait foi ; un nom manquant se signale |

## 2. Obligatoire

| # | Obligatoire |
|---|---|
| 1 | Node 22 devant chaque commande : `source ~/.nvm/nvm.sh && nvm use 22 >/dev/null && …` (l'état du shell ne se garde pas) |
| 2 | Lire `00-cadrage/referentiel.yaml` en entier. Sa section `arbitrages` l'emporte sur tout le reste du dossier, y compris sur les volets 04 à 10 |
| 3 | Chaque lecture ou écriture de l'upsell côté serveur commence par le coupe-circuit : `CHECKOUT_UPSELL` puis `upsell_settings.enabled` |
| 4 | Chaque route `/api/admin/upsell/*` commence par `requireUpsell(action)` ; chaque écriture d'admin ajoute une ligne à `audit_events` |
| 5 | Chaque échec a un journal nommé (`upsell.*`, `checkout.order.upsell_*`) et, côté API, un code d'erreur de `contracts.ts` |
| 6 | Chaque module pur reçoit son horloge et son hasard en argument ; ses tests ont une graine fixe |
| 7 | Chaque texte visible par la cliente existe en français et en arabe ; l'arabe se vérifie de droite à gauche |
| 8 | Chaque tâche laisse `pnpm typecheck` et `pnpm lint` verts |
| 9 | Chaque tâche qui modifie un fichier existant relance les tests existants de ce fichier : ils sont dans sa commande `test_cible` et dans `11-qualite-tests/non-regression.md` |
| 10 | Dire ce qui n'a pas été fait ou pas vérifié, sans l'arrondir |

## 3. Quand s'arrêter et demander

- Un document du dossier contredit le code réel, ou deux documents se contredisent sans que le référentiel tranche.
- La tâche demande de toucher un fichier hors de sa liste.
- Un test existant casse pour une raison que la tâche n'explique pas.
- Une commande est refusée par le système de permissions : ne pas la contourner, le noter, continuer le reste.
- Une action touche la production, coûte de l'argent ou ne peut pas se défaire.

## 4. Style

- Français pour les commentaires, les messages de commit et les documents, comme le reste du dépôt.
- Un commit par tâche : `feat(upsell): <ce qui change> [UPS-0nn]` (ou `fix`, `test`, `docs`, `chore`), terminé par la ligne `Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>`.
- `git add` avec des chemins explicites. Jamais `git add .` ni `git add -A` : l'arbre contient des fichiers non suivis qui ne sont pas les vôtres.
- Conventions de code : `11-qualite-tests/qualite-code.md`.
