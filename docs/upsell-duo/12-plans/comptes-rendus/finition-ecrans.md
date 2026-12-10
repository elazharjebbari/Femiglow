# Compte rendu — finition écrans (avant le lot 4) — CO-36, CO-38, CO-39, CO-37, pages de CO-33, une ligne de CO-35

Date : 2026-12-10. Arbre : `/Users/ahmedelazharjebbari/PycharmProjects/Femiglow-upsell` (partagé). Branche : `feat/upsell-duo`. Premier et dernier commit de code : `5e6676f8` → `13bdfc6e`.

## 1. Résultat en trois lignes

Service coupé et aucune donnée d'upsell : la liste des leads, la fiche et l'onglet Checkout de l'analytique rendent l'arbre du commit de production `b51660cb`, nœud pour nœud (cinq références relevées sur ce commit). Les pages de l'atelier ne journalisent plus de refus pour afficher ou griser ; la carte et l'aperçu partagent un seul rendu de bloc ; l'offre de départ vise la variante de `le-kit` lue en base ; la vue d'ensemble lit le moteur ; l'assistant propose le premier test à quatre bras et fait choisir l'image du bras B.
Rien n'a été regardé dans un navigateur ni joué sur un vrai PostgreSQL.
Trois points demandent une décision (§8).

## 2. Tâches

| Décision | État | Commit | Remarque |
|---|---|---|---|
| CO-33, pages | fait | `5e6676f8` | 9 pages de l'atelier, l'onglet Checkout de l'analytique ; la fiche d'un lead est passée à `canUpsell` dans le commit de CO-36 (même fichier) |
| CO-36 | fait | `1e1bf6d7` | tests de page ajoutés pour la liste et la fiche des leads, et pour le tableau de bord Checkout |
| CO-38 | fait | `b1101a94` | `render-block.tsx` ; `use-upsell.ts` ré-exporte `useComposedCart` |
| CO-39 | fait | `82a0dde7` | lecture commune `src/lib/upsell/admin/offer-variants.ts`, variante marquée `isKit` |
| CO-35, une ligne (demande du chef d'orchestre en cours de route) | fait | `165b8632` | `/kit` passe `locale` à `loadServedUpsell` |
| CO-37 | fait | `13bdfc6e` | codé sur `engine` de `b88d01b8` (CO-34 était commité) ; ajout du chef d'orchestre sur l'image du bras B compris |

## 3. Commandes lancées (depuis `apps/web`, après le dernier commit, un dossier ou un fichier à la fois)

| Commande | Résultat |
|---|---|
| `vitest run src/components/admin/upsell` | 238 réussis, 0 échoué (7 fichiers) |
| `vitest run src/app/admin/upsell/__tests__` | 15 réussis |
| `vitest run src/app/admin/leads` | 9 réussis |
| `vitest run src/components/admin/analytics/checkout` | 32 réussis (8 fichiers) |
| `vitest run src/components/checkout/upsell` | 237 réussis (8 fichiers) |
| `vitest run src/lib/upsell/admin` | 152 réussis (4 fichiers) |
| `vitest run src/lib/db/queries/leads.test.ts`, puis `leads.union.test.ts` | 26, puis 14 réussis |
| `vitest run src/lib/analytics/queries/checkout.test.ts` | 28 réussis |
| `vitest run src/components/sections/KitCommanderSection.upsell.test.tsx` | 42 réussis |
| `vitest run src/components/checkout/wizard/steps/AddressStepV2.upsell.test.tsx` (graphe d'imports compris) | 31 réussis |
| `vitest run` de `gdpr/export/route.test.ts` et `admin-dashboard-legal.test.tsx` (autres appelants de `listLeads`, `getLeadById`) | 8 et 8 réussis |
| `pnpm exec eslint <mes fichiers>` | 0 erreur, 0 avertissement |
| `tsc` restreint à mes fichiers et à leurs tests (configurations temporaires hors dépôt, `noUnusedLocals`) | aucune erreur dans mes fichiers |
| `pnpm typecheck`, `pnpm lint` complets | non lancés (décision du chef d'orchestre) |

Total : 840 tests réussis, 0 échoué. La suite complète a-t-elle été lancée ? **non**.

## 4. Ce qui n'a PAS été vérifié

- Aucun navigateur, aucun serveur. Les références `b51660cb` sont du HTML rendu sous Vitest (`renderToStaticMarkup` pour les pages serveur, jsdom pour le tableau de bord), avec `AdminShell` doublé : la coquille elle-même n'est pas comparée.
- Dans les tests de page des leads, `listLeads` et `getLeadById` sont doublés. Le calcul de `upsellVisible` est testé à part, sur la fausse base de `leads.test.ts` (chaînes Drizzle simulées). L'enchaînement requête réelle → page n'est joué nulle part.
- La requête SQL des commandes de l'analytique (avec la sous-requête ajoutée `any_upsell`) a été exécutée une fois sur PGlite, base vide, par un test jetable supprimé : elle s'analyse et rend `any_upsell: false`. Le cas « une commande avec upsell hors période » n'a pas été joué en base (la clé étrangère du banc a refusé ma ligne d'essai) ; il n'est couvert que par la fausse base. PGlite rend `{ rows }` là où le code lit un tableau : le format de postgres-js n'a pas été vérifié ici, comme au lot 3.
- `readOfferVariants` : la lecture réelle (jointure `products`, tri) n'est vérifiée que par le compilateur et par une chaîne simulée.
- Assistant : le tiroir de la médiathèque et l'éditeur de présentation sont doublés dans les tests ; `DraftSettings` est le vrai composant. Le parcours complet étape 2 → 5 avec les routes réelles n'a pas été joué. La publication de B et C par l'étape 4 n'a tourné que contre des doublures de l'API.
- Vue d'ensemble : les valeurs du moteur viennent de doublures de la forme `UpsellExperimentEngine` ; la route `stats` réelle n'a pas été appelée.
- Les dix autres fichiers de test qui rendent `AdminShell` n'ont pas été relancés (je n'ai pas touché `AdminShell`).

## 5. Écarts avec le dossier

| Document | Ce qu'il dit | Ce que le code montre | Ce qui a été fait |
|---|---|---|---|
| CO-36 | « aucune donnée d'upsell en base » | la donnée peut être une commande, une fiche ou un événement | leads : commande avec `upsell_cents > 0` ou un bras (témoin compris), ou fiche avec `upsell_state` ; analytique : commande avec upsell ou bras, toutes périodes, ou événement `upsell_*` sur la période |
| CO-36 | « service en marche » | deux interrupteurs | variable serveur puis réglage de l'admin ; le réglage n'est lu que s'il reste à décider (aucune donnée) : une lecture de plus au maximum, aucune quand la variable coupe |
| CO-36 | écrans identiques | la fiche d'un lead n'a pas de notion de service | la fiche sans trace d'upsell rend toujours l'arbre d'avant, service en marche ou non |
| CO-36 | — | les filtres `?upsell=` et `?arm=` existent dans l'URL | sans rien à montrer, ils sont ignorés par `listLeads` et ne sont plus remis dans les liens |
| Tests du lot 3 | bloc `upsell` rendu à zéro sans donnée ; filtre « Upsell » qui ne retient rien en mémoire | contraire à CO-36 | 5 tests de `checkout.test.ts` et 1 de `leads.test.ts` réécrits sur la nouvelle règle, avec un commentaire ; aucun retiré |
| CO-33 | la garde d'entrée garde `requireUpsell` | la mise en place guidée refuse aussi l'entrée sans `write` | `read` et ce `write` restent journalisés ; tout le reste passe par `canUpsell` |
| CO-39 | variante de `le-kit` lue en base | l'ancien défaut était la première variante publiée | kit introuvable : aucune variante proposée, le champ est à choisir (rien n'est deviné) |
| CO-37 | « alertes A-UPS complètes » | `engine` ne porte ni le trafic de l'étape 2 ni les ventes sur 7 jours | A-UPS-03, 07 et 09 s'ouvrent, 01b se ferme sur la probabilité du moment ; A-UPS-04 et A-UPS-05b ne peuvent toujours pas s'ouvrir dans la vue d'ensemble |
| CO-37 | bras en tête | BO-09 : rien avant les seuils | affiché seulement quand le moteur dit `thresholdsMet` ET que les comptes de la page passent ; jamais le mot « gagnant » |
| `premier-test.yaml` | nom « Premier test : encadré 2e kit, trois variantes » | le lot 3 a retenu « Premier test duo » | nom du lot 3 gardé ; clé, bras, libellés, parts (2 500) et configuration du fichier |
| `premier-test.yaml` | sans image : rien de prévu | CO-35 refuse de publier B sans image | témoin, A et C à un tiers (3 334, 3 333, 3 333), comme le fichier le fait quand il retire un bras |
| wizard.md | une présentation par assistant | B et C sont deux présentations de plus | retrouvées en base par leur nom (`carte-photo-maman`, `carte-case-ouverte`) : toujours aucun état propre |
| Étape 3 de l'assistant | relecture en quatre cases avant de publier | B et C ont les textes de A (C : le titre seul change) | l'étape 4 les publie sans repasser par les quatre cases ; l'écran le dit avant l'appui |

## 6. Fichiers touchés hors des listes

| Fichier | Décision | Pourquoi |
|---|---|---|
| `src/app/admin/analytics/checkout/page.tsx` | CO-33 | la page lit `canUpsell('read')` et le passe au tableau de bord ; sans cela le composant interrogeait les réglages, donc `requireUpsell`, à chaque affichage |
| `src/components/admin/upsell/ExperimentDetail.tsx` | CO-37 | un mot : `export` devant `DraftSettings`, pour que l'assistant monte ce formulaire |
| `src/components/sections/KitCommanderSectionBound.tsx` et son test | CO-35 | confié par le chef d'orchestre en cours de route |
| `src/components/admin/upsell/texts.ts` | CO-37 | 18 libellés ajoutés en fin de `UPSELL_ADMIN_EXTRA_TEXTS`, rien de renommé |

`guard.ts`, `serve.ts`, les routes `stats` et `publish`, `tick.ts`, la page de détail d'une expérience et `api.ts` n'ont pas été touchés.

## 7. Noms ajoutés

| Nom | Nature | Pourquoi |
|---|---|---|
| `LeadListResult.upsellVisible` | champ | dire à la page s'il y a quelque chose à montrer |
| `CheckoutDashboardProps.canReadUpsell` | propriété | CO-33 |
| `render-block.tsx` : `renderBlock`, `referencePrefix` | module de `src/components/checkout/upsell/` | CO-38 |
| `src/lib/upsell/admin/offer-variants.ts` : `readOfferVariants`, `toOfferVariantOptions`, `OfferVariantRow` | module | CO-39 ; la lecture existait en double dans deux pages |
| `OfferVariantOption.isKit`, `defaultOfferSku` | champ, fonction | CO-39 |
| `UPSELL_FIRST_TEST.variants`, `firstTestVariantContent`, `findFirstTestVariant`, `UpsellFirstTestVariantKey` | constantes et fonctions de l'assistant | bras B et C du fichier |
| `buildFirstTestExperiment({ presentations: { a, b, c } })` | signature changée (`presentationId` remplacé) | quatre bras |
| `upsell.plus.vue.tete.*` (2), `upsell.plus.assistant.b.*` (6), `upsell.plus.assistant.experience.*` (9), `upsell.plus.assistant.controle.image` | libellés | absents du CSV |
| dossiers `reference-b51660cb/` (5 fichiers HTML) | références de test | arbre rendu sur le commit de production |

Aucun nom de journal, de table, de route ni d'événement ajouté.

## 8. Questions pour le propriétaire

1. Les présentations des bras B et C sont publiées par l'étape 4 sans la relecture en quatre cases de l'étape 3. Faut-il la leur imposer aussi ?
2. Sans image pour B, le test part à trois bras d'un tiers. Est-ce le repli voulu, ou faut-il interdire de continuer tant que l'image manque ?
3. A-UPS-04 (pas de trafic) et A-UPS-05b (stock bas) demandent le trafic de l'étape 2 et les ventes sur 7 jours, que la route `stats` ne rend pas. Faut-il les ajouter à la route ?
