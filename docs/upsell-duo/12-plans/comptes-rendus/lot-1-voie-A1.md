# Compte rendu — lot 1, voie A, première moitié — panier composé, devis, éligibilité, contenu, conformité

Date : 2026-12-10. Arbre : `/Users/ahmedelazharjebbari/PycharmProjects/Femiglow-upsell` (arbre unique, partagé). Branche : `feat/upsell-duo`. Premier et dernier commit : `aaf3044d` → `d4a3d6ba`.

## 1. Résultat en trois lignes

`composeCart`, le devis signé d'offre, l'éligibilité, la résolution du contenu et le contrôle de conformité sont écrits, purs, testés ; les 36 cas de prix passent.
Rien n'est branché : aucun composant, aucune route ne les appelle encore (lots 2 et 3). Le typecheck et le lint complets n'ont pas été lancés (décision du chef d'orchestre).
Trois points demandent un avis : le prix barré de la ligne d'upsell dans le panier composé, le 4e argument de `resolveUpsellReference`, les règles de forme non traitées par le contrôle (§5, §8).

## 2. Tâches

| Tâche | État | Commit | Critères vérifiés | Remarque |
|---|---|---|---|---|
| UPS-012 | fait | `aaf3044d` | 4 sur 4 | 22 cas « 201 » sur la formule du critère ; les 14 autres cas vérifiés par ce que `composeCart` peut en dire (§3) |
| UPS-013 | fait | `7b8e565b` | 4 sur 4 | |
| UPS-014 | fait | `2de9f760` | 4 sur 4 | « Navigateur et serveur » vérifié par les imports du fichier, pas par une compilation Next |
| UPS-015 | fait | `d4a3d6ba` | 4 sur 4 | 17 règles sur 22 de `regles.yaml` (contenu et forme) ; 4 règles de mesure non traitées, `D2` couverte par la liste fermée (§5) |

## 3. Commandes lancées

Toutes relancées après le dernier commit.

| Commande | Résultat | Extrait |
|---|---|---|
| `pnpm exec vitest run src/lib/upsell/compose-cart.test.ts` | 90 réussis, 0 échoué | 36 cas couverts : 22 en 201 (formule = `expected_envoye_cents`), 5 en 422 (calcul = `attendu_calcule_cents`), 9 renvois sans 2e kit, P18, P19, P20, P26, P27 |
| `pnpm exec vitest run src/lib/upsell/offer-quote.test.ts src/lib/upsell/eligibility.test.ts src/lib/checkout/price-quote.test.ts` | 55 réussis, 0 échoué | 23 + 23 + 9 (existant, inchangé) |
| `pnpm exec vitest run src/lib/upsell/content.test.ts` | 31 réussis, 0 échoué | |
| `pnpm exec vitest run src/lib/upsell/content-lint.test.ts` | 190 réussis, 0 échoué | dont 102 textes de départ (fr, ar, en) |
| `pnpm exec vitest run src/lib/upsell/__fixtures__/fixtures.test.ts` | 23 réussis, 0 échoué | un fichier ajouté dans ce dossier |
| `pnpm exec eslint <mes 10 fichiers>` | 0 erreur, 0 avertissement | |
| `tsc` limité à mes 10 fichiers (configuration temporaire hors dépôt, qui étend `tsconfig.json`) | 0 erreur | suit leurs imports : 24 fichiers de `src/` |
| Commandes L1c et I3 sur mes fichiers | sortie vide | ni horloge, ni hasard, ni `toFixed`, ni division par 100 |
| `pnpm typecheck`, `pnpm lint` | non lancés | décision du chef d'orchestre |

La suite complète a-t-elle été lancée ? **non**.

## 4. Ce qui n'a PAS été vérifié

- `pnpm typecheck` et `pnpm lint` complets. Une première tentative de `tsc` sur tout le projet a été refusée par le système de permissions ; non contournée.
- Le test de contrat « `order-repo.ts` et `composeCart` donnent le même total » : `order-repo.ts` n'a pas encore sa branche upsell (lot 2).
- `content.ts`, `content-lint.ts` et `compose-cart.ts` importés par un composant dans une compilation Next : non essayé.
- `PRICE_QUOTE_SECRET` : jamais lu ; les tests posent un secret factice.
- L'arabe des messages et des motifs de rareté du contrôle : écrit sans relecture native.
- Les motifs de rareté et de mots interdits sont des listes : un texte trompeur formulé autrement passe.

## 5. Écarts avec le dossier

| Document | Ce qu'il dit | Ce que le code montre | Ce qui a été fait |
|---|---|---|---|
| `compose-cart.md` G-6 | La ligne d'upsell porte `compareAtPriceCents` = prix de référence résolu | En `main_net`, la référence dépend de la remise, que `composeCart` (3 arguments) ne reçoit pas ; dans le navigateur le panier ne porte pas `discountCents` | Référence posée en `fixed` toujours, en `main_net` seulement si le panier porte `discountCents` (cas du serveur). Sinon aucun prix barré sur la ligne, plutôt qu'un prix barré trop haut (199 au lieu de 99). La carte passe par `resolveUpsellReference` |
| `compose-cart.md` §2 | `resolveUpsellReference(composed, line, creditCents)` | Carte non cochée : `composed` ne dit pas quel prix (59 ou 99) comparer | 4e argument facultatif `promoCodeApplied`. Omis : prix de la ligne composée, sinon prix sans code |
| `compose-cart.md` G-7 | Référence du total = référence du panier + Σ références des lignes d'upsell | Une ligne sans référence | Elle compte pour son prix |
| `composants.md` §5 | `ResolvedBlocks` : nœuds React | `src/lib/upsell` n'importe pas React (D1) | `resolveContent` rend des segments (texte, montant en centimes, valeur) ; le composant les assemble |
| `composants.md` §2 | `resolveContent(content, locale, variables)` | Les blocs obligatoires dépendent du gabarit | 4e argument facultatif `template` |
| `editeur-presentation.md` §4.3 | Prénom ou ville absents : variable et ponctuation orpheline retirées | Rien pour un montant indisponible (`economie` nulle) | La proposition (entre « · ») qui porte un montant ou un taux indisponible est retirée ; bloc entièrement vide : `empty: true` |
| `regles.yaml` forme | `D3-cible`, `D4-contraste`, `A3-hauteur`, `D9-image` | Demandent une mesure du rendu ou de l'image | Non traitées par `content-lint.ts`. `D2-grenat` : couverte par la liste fermée du style |
| `editeur-presentation.md` §4.2 | Limites 40 (prix) et 14 (options) ; avertissement « non relu » | Aucun identifiant de règle | Non traitées : pas de nom inventé |
| `regles.yaml` C6 | « gratuit* » admis dans une expression qui ne contient pas le mot | — | Admis seulement si le bloc parle de livraison |
| `schema.md` §3.2 | Éligibilité par ville | Ville inconnue à l'entrée de l'étape 2 | `citySlug` indéfini : condition non évaluée ; nul : refusé par `include`, admis par `exclude` |
| `referentiel.yaml` périmètre | L'anglais affiche le français | Offre d'exemple : `locales: ["fr","ar"]` | Éligibilité littérale : une fiche `en` n'est pas servie |

## 6. Fichiers touchés hors des listes

Aucun. `contracts.ts` n'a pas été modifié.

## 7. Noms ajoutés

| Nom | Nature | Pourquoi le référentiel ne suffisait pas |
|---|---|---|
| `upsellUnitPriceCents` | fonction (`compose-cart.ts`) | Règle unique du choix entre les deux prix (AR28), à réutiliser par `order-repo.ts` |
| `upsellQuoteMatchesOffer`, `UPSELL_QUOTE_TTL_MS`, `UpsellQuoteInput` | fonction, constante, type (`offer-quote.ts`) | Étape 5 de `devis-offre.md` : devis écarté si ses prix diffèrent de l'offre |
| `checkUpsellEligibility`, `UpsellStockState`, `UpsellEligibilityContext`, `UpsellEligibilityOffer`, `UpsellEligibilityResult`, `UpsellEligibilityCondition` | fonction et types (`eligibility.ts`) | Le dossier nomme le fichier, pas la fonction |
| `resolveContent` (nom du dossier), `resolveBlock`, `resolvedBlockToText`, `extractVariableNames`, `upsellContentLocale`, `UPSELL_REQUIRED_BLOCKS`, types `UpsellContentSegment`, `UpsellResolvedBlock(s)`, `UpsellResolvedContent` | fonctions, constante, types (`content.ts`) | Blocs obligatoires : `gabarits.md` §7 |
| `lintPresentation` (nom du dossier), `lintBlockText`, `hasBlockingLintIssue`, `UPSELL_LINT_RULES`, `UpsellLintIssue`, `UpsellLintOptions`, seuils `UPSELL_TAKE_RATE_MIN_*`, `UPSELL_TITLE_MAX_LENGTH`, `UPSELL_SUBTEXT_MAX_LENGTH` | fonctions, constantes, types (`content-lint.ts`) | Identifiants de règles : ceux de `regles.yaml` |
| `__fixtures__/textes-depart.json` | jeu de test | Copie de `textes.csv`, conformité vérifiée par le test |

## 8. Questions pour le propriétaire

1. Dans le récapitulatif, la ligne du 2e kit doit-elle porter un prix barré ? Si oui, le navigateur doit donner la remise à `composeCart` (panier avec `discountCents`, ou 4e argument).
2. Une fiche en anglais doit-elle voir l'offre (en français) ? Aujourd'hui non, si l'offre liste `fr` et `ar`.
3. Les règles de forme mesurées (`D3`, `D4`, `A3`, `D9`) : dans quel lot, et par quelle pièce (aperçu de l'éditeur) ?
