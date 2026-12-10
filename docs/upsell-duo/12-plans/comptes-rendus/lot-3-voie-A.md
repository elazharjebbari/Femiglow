# Compte rendu — lot 3, voie A — l'étape 2 (coquille, carte, remerciement, page /kit)

Date : 2026-12-10. Arbre : `/Users/ahmedelazharjebbari/PycharmProjects/Femiglow-upsell` (partagé). Branche : `feat/upsell-duo`. Premier et dernier commit : `aa160f28` → `0a710893` (cinq compléments demandés par le chef d'orchestre : §9, qui remplace ce que les §4, §5 et §8 disent des mêmes points).

## 1. Résultat en trois lignes

La carte du 2e kit est branchée dans le tunnel de `/kit` : la page charge l'expérience servie, la coquille la fournit au formulaire, la carte s'ouvre à la ville sous le bloc adresse, le total suit dans le récapitulatif, la barre et le bouton du formulaire, le remerciement gagne une ligne seulement s'il y a un 2e kit (ou s'il a été refusé). Service coupé ou hors expérience : coquille, étape 2 et remerciement rendent l'arbre d'avant la tâche, nœud pour nœud, sans appel de plus.
Rien n'a tourné dans un navigateur : la hauteur à 360 × 640 (A3) n'est pas mesurée. Le brouillon de recette (`/kit?upsell=<clé>`, palier P1) est branché depuis le complément 1 (§9).

## 2. Tâches

| Tâche | État | Commit | Critères vérifiés | Remarque |
|---|---|---|---|---|
| UPS-045 | fait | `aa160f28` | 3 sur 3 | plus : sélection effacée quand le panier du serveur change de produit |
| UPS-046 | fait | `25f5273a` | 4 sur 4 | tests de non-régression écrits en premier, références relevées sur `833a6713` |
| UPS-047 | fait | `389b7d9c` | 3 sur 3 | `?upsell=<clé>` sur un brouillon : attend que la page passe `upsellQuery` |

## 3. Commandes lancées (depuis `apps/web`, un fichier à la fois, après le dernier commit)

| Commande | Résultat |
|---|---|
| `test_cible` de UPS-045 (5 fichiers) | 62 réussis, 0 échoué (`WizardShell.upsell` 16, `WizardCartRecap` 11 + 3 + 12, `KitCommanderSection.sheet` 20) |
| `test_cible` de UPS-046 (8 fichiers) | 137 réussis, 0 échoué (`AddressStepV2.upsell` 23, `ThankYouStep.upsell` 14, `AddressStepV2` 38 + 18 + 9, `ThankYouStep` 16 + 12, `StepActionBar` 7) |
| `test_cible` de UPS-047 (4 fichiers) | 77 réussis, 0 échoué (`KitCommanderSection.upsell` 36, `.sheet` 20, `kit-checkout-config` 16, `kit-checkout-exposure` 5) |
| `UpsellSlot.test.tsx`, `use-upsell.test.tsx` (code branché, non modifié) | 29 + 43 réussis, 0 échoué |
| `pnpm exec eslint` sur mes 10 fichiers | 0 erreur, 0 avertissement |
| `tsc` restreint à mes 10 fichiers et aux deux gabarits de page (configuration temporaire hors dépôt) | aucune erreur |
| `pnpm typecheck`, `pnpm lint` complets | non lancés (décision du chef d'orchestre) |

Total distinct : 256 tests du tunnel et de l'upsell, 0 échec. La suite complète a-t-elle été lancée ? **non**.

Comment « identique à aujourd'hui » est prouvé : les trois fichiers de test sérialisent l'arbre rendu (chaque élément, tous ses attributs, chaque texte) et le comparent à une référence écrite dans le test. Les références ont été relevées en faisant tourner ces tests sur le code d'avant la tâche (`833a6713`), puis figées ; le code de relevé a été retiré.

## 4. Ce qui n'a PAS été vérifié

- Aucun navigateur, aucun serveur. **A3 (l'étape 2 tient sans défilement à 360 × 640) n'est pas mesuré** : jsdom n'a pas de mise en page. À mesurer par le parcours Playwright du lot 4, page et panneau, français et arabe.
- Le rendu arabe n'a pas été regardé (texte, devise et `<bdi dir="ltr">` contrôlés dans jsdom seulement).
- La vraie route `PATCH …/upsell` et la vraie base : `fetch` et `loadServedUpsell` sont doublés.
- `KitCommanderSectionBound` est testé comme une fonction (ses lectures serveur doublées), pas rendu par Next.
- Le poids du paquet : `use-upsell.ts` importe `UpsellPrice.tsx`, qui importe `upsell.css`. Dès que la coquille importe `useComposedCart`, cette feuille de style entre dans le paquet de `/kit`, service coupé compris. Aucun nœud ni classe dans la page, mais « pas un octet de plus » n'est pas tenu, et je n'ai pas compilé pour voir si cela ajoute une requête.
- La zone d'annonce du bouton du formulaire avec un lecteur d'écran réel.

## 5. Écarts avec le dossier

| Document | Ce qu'il dit | Ce que le code montre | Ce qui a été fait |
|---|---|---|---|
| UPS-047, AR21 | la page lit `?upsell=` | `KitCommanderSectionBound` est rendu par `KitPageLayoutV1/V2` avec `locale` seulement ; un composant serveur imbriqué n'a pas accès aux paramètres de l'URL, et ces fichiers ne sont pas dans ma liste | prop `upsellQuery` ajoutée au composant serveur (testée) ; `?upsell=off` et `?upsell=<clé d'un bras servi>` sont lus dans le navigateur par `KitCommanderSection` (le serveur reste juge au tirage). **Le brouillon de recette (ML-1) reste inaccessible tant que les deux pages `kit/page.tsx`, `kit-layout/types.ts` et les deux gabarits ne passent pas `searchParams.upsell`** |
| CO-27 | `upsellCents` et `itemsCount` de la réponse sont gardés dans la session de `client.ts` | `client.ts` ne les garde pas ; seul le refus de la ligne y est | le remerciement lit le panier composé (sélection du store) et le refus. Cas non couvert : commande reconnue comme doublon d'une commande à un kit (`upsellCents` à 0) alors que la case est cochée : la ligne dirait « 2 kits » |
| `integration-etape2.md` §1 | `<UpsellSlot>` toujours monté | monté, il pose des écouteurs et des hooks même service coupé | monté seulement si la page sert l'upsell (`UpsellServedContext` non nul) ; une fois servi, il reste monté et replié comme prévu |
| `integration-etape2.md` §2, écart n° 9 | 2e kit coché avec GLOW99 : total 178, barré 318 | `checkoutReferenceCents` barre « le total sans le code » : 278 ; `composeCart` ne pose pas de référence `main_net` dans le navigateur | laissé à 278 : l'écart affiché (100) est celui que la ligne « GLOW99 » annonce. Obtenir 318 demande de toucher `shipping-fee.ts` |
| `integration-etape2.md` §2, écart n° 4 | l'annonce du bouton garde le montant de son apparition | figer le montant entier changerait aussi le cas sans upsell (changement de ville) | seule la part du 2e kit est figée ; sans 2e kit le texte est celui d'aujourd'hui |
| `compose-cart.md` §5 | sélection effacée si la page n'apporte plus le même bras ou la même offre | la consigne demande aussi « quand le panier du serveur change de produit » | les deux : `shouldResetUpsellSelection` reçoit `null` quand les SKU principaux du panier servi diffèrent de ceux du store |
| `non-regression.md` | `WizardCartRecap.tsx` non modifié | il plafonne la remise au total du panier, pas aux lignes principales (AR06) | non touché. Écart visible seulement si un crédit dépasse le prix du kit avec le 2e kit coché : le récapitulatif afficherait moins que la barre et que le serveur |

## 6. Fichiers touchés hors des listes

Aucun.

## 7. Noms ajoutés

| Nom | Nature | Pourquoi le référentiel ne suffisait pas |
|---|---|---|
| `upsell` | prop de `WizardShell` et de `KitCommanderSection` | nommée par `arborescence.txt` (« prop upsell »), sans type : `UpsellServed \| null` |
| `upsellQuery` | prop de `KitCommanderSectionBound` | valeur brute de `?upsell=`, à passer par la page |
| `resolveUpsellForVisit`, `UPSELL_QUERY_PARAM`, `UPSELL_QUERY_OFF` | fonction et constantes de `KitCommanderSection.tsx` | `config.ts` porte les mêmes valeurs mais lit les variables du serveur : non importable dans le navigateur (un test vérifie l'égalité) |
| `wizard-thankyou-upsell`, `data-upsell-line` (`content`, `unavailable`) | repères de test du remerciement | aucun n'était prévu |
| `step: 'page'` | champ du journal `upsell.serve.failed` | distingue l'échec vu par la page de ceux de `serve.ts` |

## 8. Questions pour le propriétaire

1. Qui passe `searchParams.upsell` jusqu'à `KitCommanderSectionBound` (`upsellQuery`) ? Cinq fichiers hors de ma liste. Sans cela, la recette du palier P1 sur un brouillon est impossible.
2. CO-27 : faut-il garder `upsellCents` et `itemsCount` dans la session de `client.ts` (voie de `use-wizard-mutations`) pour que le remerciement ne dise jamais « 2 kits » sur un doublon à un kit ?
3. Prix barré du total avec code et 2e kit : 278 (aujourd'hui) ou 318 (dossier) ?
4. La feuille `upsell.css` entre dans le paquet de `/kit` même service coupé. Acceptable, ou faut-il sortir `formatUpsellAmount` de `UpsellPrice.tsx` ?

## 9. Compléments après les réponses du chef d'orchestre

| # | Complément | Commit | Ce qui a été fait |
|---|---|---|---|
| 1 | `?upsell=<clé>` sur un brouillon | `5df06a2e` | Constat : les deux `kit/page.tsx` lisaient déjà `searchParams` (`resolveUrlCouponSeed`, `?layout`) et `cookies()` : rendues à la demande avant ce travail. Les 5 fichiers passent donc `searchParams.upsell` (une seule valeur, sinon rien) jusqu'à `upsellQuery`. Rien d'autre n'y change |
| 4 | Non servi = aucune trace | `5e0ffe6f` | `UpsellSlot` chargé par `next/dynamic` (`ssr: false`), monté seulement si la page sert l'upsell ; un chargement en échec rend « pas de carte » et un journal. Test du graphe d'imports statiques : ni `UpsellSlot`, ni gabarit, ni `use-upsell.ts`, ni `upsell.css` depuis `AddressStepV2`, `ThankYouStep`, `WizardShell`, `KitCommanderSection` |
| 3 | Prix barré 318 | `d30a31cd` | `checkoutReferenceCents` reçoit `withoutCodeTotalCents` (facultatif) ; barre de l'étape 2 et récapitulatif barrent 199 + 99 + frais. Sans 2e kit : inchangé (tests existants verts) |
| 5 | Remise du récapitulatif | `9518ba50` | `WizardCartRecap` plafonne la remise aux lignes principales dès qu'une ligne d'upsell est comptée ; sinon, comme avant |
| 2 | CO-27 | `0a710893` | La session garde `order { upsellCents, itemsCount }` ; le remerciement n'affiche la ligne que si le serveur a compté un 2e kit ; un doublon à un kit, case cochée, affiche un kit, récapitulatif compris (`composeLiveCart` ne compose plus) |

Tests relancés un fichier à la fois après `0a710893` : **500 réussis, 0 échoué** sur 25 fichiers (les trois `test_cible`, plus `shipping-fee`, `WizardCartRecap.shipping` et `.credit`, `use-wizard-mutations` ×3, `use-applied-coupon`, `wizard-client.idempotency`, `use-upsell`, `UpsellSlot`, `page.contract`). eslint sur les fichiers touchés : 0 erreur, 1 avertissement antérieur (`use-wizard-mutations.ts`, dépendances `leadDraft`). `tsc` restreint : aucune erreur.

Écarts et fichiers hors liste de ces compléments :

| Sujet | Détail |
|---|---|
| Fichier créé hors liste | `src/components/checkout/upsell/use-composed-cart.ts`. Nécessaire au complément 4 : `use-upsell.ts` importe `UpsellPrice.tsx`, donc `upsell.css` ; tant que la coquille et l'étape 2 y prenaient `useComposedCart`, la feuille restait dans le graphe. Le nouveau fichier porte le même hook (même règle `composeLiveCart`), sans la carte. `use-upsell.ts` n'est pas modifié et garde sa copie de `useComposedCart`, désormais sans appelant hors de ses tests : à remplacer par un ré-export |
| Fichier modifié hors liste | `src/lib/checkout/state/use-wizard-mutations.ts` : un appel, `recordUpsellOrderResult`, après la réponse de la commande et seulement si la page sert l'upsell. Sans lui, la session ne reçoit jamais la réponse. 4 cas ajoutés à `use-wizard-mutations.upsell.test.tsx` |
| Chemin | `client.ts` est dans `src/lib/upsell/`, pas dans `src/components/checkout/upsell/` |
| `WizardCartRecap.tsx` | En plus du plafond : prop facultative `withoutCodeTotalCents`, pour que le récapitulatif et la barre barrent le même prix |
| Remerciement après rechargement | La session est en mémoire : page rechargée sur le remerciement, la ligne « 2 kits » n'est plus affichée (le récapitulatif, lui, reste à « 2 × ») |
| Tirage | La carte étant chargée à la demande, la demande de tirage part après le chargement de son module, pas au montage de l'étape 2 |

Noms ajoutés : `UpsellOrderOutcome`, `recordUpsellOrderResult`, champ `order` de la session ; `withoutCodeTotalCents` ; option `promoCodeApplied` de `useComposedCart` ; `upsellQuery` dans `KitPageLayoutProps`.

Non vérifié, en plus du §4 : le découpage réel des paquets par Next (le test porte sur le graphe d'imports, pas sur une compilation) ; l'échec de chargement du module de la carte (code écrit, non simulé).
