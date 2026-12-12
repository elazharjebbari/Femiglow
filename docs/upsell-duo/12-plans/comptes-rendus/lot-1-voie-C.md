# Compte rendu — lot 1, voie C — gabarits de la cliente

Date : 2026-12-10. Arbre : `/Users/ahmedelazharjebbari/PycharmProjects/Femiglow-upsell` (partagé). Branche : `feat/upsell-duo`. Premier et dernier commit : `3d3a7698` → `b7ed4220`.

## 1. Résultat en trois lignes

`UpsellPrice`, la feuille `upsell.css` et les quatre gabarits sont écrits, testés seuls (rendu, deux états, clavier, RTL, `jest-axe`) ; rien ne les importe encore, donc rien n'est visible.
À 270 px, `carte_case` dépasse le plafond dans le cas « sans code » : 95 px au lieu de 76, avec les textes de départ.
À décider : raccourcir `titre_coche.depart` en français, ou accepter 95 px sous 275 px de large (§5, §8).

## 2. Tâches

| Tâche | État | Commit | Critères vérifiés | Remarque |
|---|---|---|---|---|
| UPS-024 | fait | `3d3a7698` | 3 sur 3 | |
| UPS-025 | fait | `38eae7f6` | 4 sur 4 | hauteur constante à la coche : vérifiée par la structure, et mesurée dans Chromium |
| UPS-026 | fait | `b7ed4220` | 3 sur 3 | zone tactile 56 px |

## 3. Commandes lancées (depuis `apps/web`, après le dernier commit)

| Commande | Résultat |
|---|---|
| `pnpm exec vitest run src/components/checkout/upsell/UpsellPrice.test.tsx` | 38 réussis, 0 échoué |
| `pnpm exec vitest run …/templates/CarteCase.test.tsx …/templates/CartePhoto.test.tsx` | 67 réussis, 0 échoué |
| `pnpm exec vitest run …/templates/BasculeDuo.test.tsx …/templates/LigneDiscrete.test.tsx` | 50 réussis, 0 échoué |
| `pnpm exec eslint src/components/checkout/upsell` | 0 erreur, 0 avertissement |
| Commandes L1b, I3, I11 du contrôle de lot | ne rendent rien |
| `tsc` restreint à mes fichiers (configuration temporaire hors dépôt) | aucune erreur dans mes fichiers |
| `pnpm typecheck`, `pnpm lint` complets | non lancés (décision du chef d'orchestre) |

La suite complète a-t-elle été lancée ? **non**.

Mesure hors tests : les quatre gabarits rendus en page statique, ouverts dans Chromium sans interface (écran de 360 px, carte de 270 px, police Inter du dépôt, textes de départ).

| Gabarit | fr, avec code | fr, sans code | ar, avec code | Plafond |
|---|---|---|---|---|
| `carte_case` | 76 | **95** (76 à partir de 275 px) | 76 | 76 |
| `carte_photo` | 86 | 86 | 86 | 88 |
| `bascule_duo` | 75 | 75 | 74 | 76 |
| `ligne_discrete` | 56 | 56 | 56 | 76 |

Coché et décoché : même hauteur partout.

## 4. Ce qui n'a PAS été vérifié

- L'arabe avec la police du site (Cairo) : mesuré avec la police de repli du Mac. Aucune relecture native.
- Aucun lecteur d'écran réel. Le sous-texte est lu comme description par un élément `aria-hidden` référencé : vérifié dans jsdom seulement.
- Le contraste n'est pas calculé par `jest-axe` (jsdom ne met pas en page) ; les couleurs suivent `contrastes.csv`.
- Le chargement de `upsell.css` par Next (importée par `UpsellPrice.tsx`) : aucun serveur lancé.
- La maquette `cliente.html`, ouverte dans le même Chromium, mesure elle aussi 95 px à 270 px : le « mesuré 76 » de `gabarits.md` ne se reproduit pas.

## 5. Écarts avec le dossier

| Document | Ce qu'il dit | Ce que le code montre | Ce qui a été fait |
|---|---|---|---|
| `gabarits.md` §3, §4 | écart de colonne 10 px, marges de côté 12 px | à 270 px le titre coché passe à 3 lignes | 8 px et 9 px : le cas « avec code » tient en 76 px ; « sans code » non |
| `gabarits.md` §2.4 | appui : 120 ms | `qualite-code.md` I12 : durées de 200 à 400 ms | 200 ms |
| `gabarits.md` §6 | « · » entre le libellé et le prix de `ligne_discrete` | §2.6 : la ponctuation vient des textes | aucun signe dans le code : un espace |
| `composants.md` §5 | props sans devise ; `viewRef: Ref` | le gabarit écrit lui-même le prix de référence | prop `priceFormat` ; `viewRef` en fonction de rappel |
| `accessibilite.md` §2 | sous-texte dans le libellé et en `aria-describedby` | il serait lu deux fois | sous-texte caché du nom, lu une fois comme description |
| `prototypes/cliente.html` | `bascule_duo` : écart de 6 px dans la ligne de prix | « +99 MAD 199 MAD » dépasse de 2 px | 4 px |

## 6. Fichiers touchés hors des listes

Aucun.

## 7. Noms ajoutés

| Nom | Nature | Pourquoi le référentiel ne suffisait pas |
|---|---|---|
| `UpsellPriceFormat`, prop `format` / `priceFormat` | type, props | la devise vient du formulaire : il faut la passer |
| `formatUpsellAmount` | fonction | même formateur pour l'annonce `aria-live` du lot 2 |
| `onMediaError` | prop facultative | le gabarit ne journalise pas ; l'appelant doit savoir que l'image a échoué |
| `UpsellTemplateAmounts`, `UpsellTemplateMedia` | types | forme des props |
| classes `upsell-*`, `is-selected`, `is-checked`, `is-disabled`, attribut `data-media` | CSS | feuille de la carte |

## 8. Questions pour le propriétaire

1. `titre_coche.depart` en français (« 2e kit ajouté · vous économisez 100 MAD ») fait 3 lignes à 270 px sans code promo. Le raccourcir, ou accepter 95 px sur les écrans de 360 px ?
2. Un montant qui ne tombe pas sur un centime entier n'est pas affiché (jamais d'arrondi). Est-ce le comportement voulu pour une offre de trois kits ?
