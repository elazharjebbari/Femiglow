# 04 — Insertion dans l'étape 2

Fichiers **relus dans l'arbre de travail** (`apps/web/src/components/checkout/wizard/`) : `steps/AddressStepV2.tsx` (503 l.), `WizardShell.tsx` (417 l.), `WizardCartRecap.tsx` (271 l.), `ActionBarTotal.tsx` (63 l.), `StepActionBar.tsx` (98 l.), `steps/use-address-form.ts` (299 l.), `steps/ThankYouStep.tsx` (257 l.), plus `InlineConfirmButton.tsx`, `ConfirmOrderButton.tsx`, `lib/checkout/shipping-fee.ts`, `lib/checkout/address/use-keyboard-field-space.ts`, `use-address-reveal.ts`. Les numéros de ligne de la [cartographie](../01-recherche/cartographie-existant.md) §1 sont exacts dans cet arbre.

Légende : **[lu]** constaté dans le code ; **[décidé]** choix de ce dossier ; **[à mesurer]** non vérifié.

## 1. Point d'insertion

**[décidé]** Un seul ajout dans `AddressStepV2.tsx`, entre la ligne 408 (fin du bloc adresse) et la ligne 410 (commentaire du bouton du formulaire) :

```tsx
        </div>                       {/* :408 — fin de wizard-address-reveal */}

        <UpsellSlot placement="step2_inline" open={cityKnown} disabled={submitting} />

        {/* Le bouton apparaît sans changement de focus : on l'annonce. … */}   {/* :410 */}
```

| Point | Règle |
|---|---|
| Parent | Le `<form>` de la ligne 323 (`space-y-3`) : 12 px au-dessus et au-dessous, sans classe de plus |
| Condition d'ouverture | `cityKnown` (`:232`), la même que la ligne Livraison (`:366`) et que le total de la barre (`:473`). **Pas `revealed`** : règle A4 |
| Toujours monté | Comme le bloc adresse (`:383-392`) : conteneur replié, `inert` et `aria-hidden` tant que `open` est faux. `UpsellSlot` rend `null` seulement s'il n'y a rien à montrer (coupé, témoin, non éligible) |
| Champ du formulaire | La case n'a **pas de `name`** et n'est pas enregistrée dans `react-hook-form` : `city`, `addressLine1`, `notes` restent les seuls champs (`use-address-form.ts:80-88`). Le schéma Zod de l'adresse n'est pas touché |
| Touche Entrée | Sur la case, Entrée est neutralisée (`preventDefault`) : elle ne doit ni envoyer le formulaire ni cocher. Espace coche. **[à mesurer]** : comportement d'Entrée sur une case dans un formulaire selon les navigateurs |
| Envoi | `disabled={submitting}` : la carte se fige pendant les trois appels de la confirmation |

Ordre de lecture et de tabulation après insertion : ville → adresse → **carte** → bouton du formulaire (mobile) → note → code → bouton de la barre.

Rien d'autre ne bouge dans le formulaire. `use-address-form.ts` n'est pas modifié : il ne connaît ni le panier ni le total **[lu]**.

## 2. Les quatre endroits où le total change

Règle (AR15) : le total change partout où il est affiché à ce moment-là (récapitulatif, barre d'action, bouton en ligne, annonce `aria-live`), via un seul hook `useComposedCart()`, et sans animation (AR14).

Le brief dit « quatre endroits ». **[lu]** Les voici, avec ce qui les alimente aujourd'hui :

| # | Endroit | Fichier:lignes | Source actuelle | Visible quand |
|---|---|---|---|---|
| 1 | Récapitulatif en tête | `WizardShell.tsx:340` (`cartForRecap = initialCart ?? storedCart`), rendu `:357-391` ; calcul `WizardCartRecap.tsx:102-116` | Panier du **serveur** d'abord | ≥ 640 px seulement à l'étape 2 (`:361`, `max-sm:hidden`) |
| 2 | Total de la barre d'action | `AddressStepV2.tsx:236-255` → `ActionBarTotal` `:473-483` | `cart` du store (`:116`) | `cityKnown` ; barre visible (voir §3) |
| 3 | Bouton du formulaire, 2e ligne | `AddressStepV2.tsx:421` (`inlineCtaSub(formatAmount(totalCents))`) | idem | < 1024 px, adresse valide (`:272-273`) |
| 4 | Annonce pour lecteur d'écran | `AddressStepV2.tsx:412-416` | idem | < 1024 px (`sr-only lg:hidden`), adresse valide |

**[décidé]** Un seul changement de source, pas quatre :

```ts
// AddressStepV2.tsx:116        const cart = useWizardStore((s) => s.cartSnapshot);
// devient                      const cart = useComposedCart();
// WizardShell.tsx:340          const cartForRecap = initialCart ?? storedCart ?? null;
// devient                      const cartForRecap = useComposedCart(initialCart ?? storedCart ?? null);
```

`useComposedCart()` (dans `use-upsell.ts`) renvoie `composeCart(panierServeur, selection, offre)` (D05, G2). Sans sélection, il renvoie le panier d'origine **par identité** : aucun rendu de plus, aucun écart quand l'upsell est coupé (G1). Les lignes 236-255 et tout `WizardCartRecap` restent tels quels : ils lisent déjà `totalCents`, `compareAtTotalCents` et la somme des quantités (`WizardCartRecap.tsx:102`, libellé « 2 × Pack FemiGlow » déjà prévu).

Le store n'est jamais réécrit avec le panier composé : `WizardShell.tsx:218-230` l'écraserait au rendu suivant **[lu]**.

Trois autres lecteurs du panier doivent suivre, hors de l'écran (détail dans `07-prix-commande/` et `08-suivi-analytique/`) : `use-wizard-mutations.ts:545-572` (lignes et `expectedTotalCents` de la commande), `:594-614` (lignes de l'événement `purchase`), et la carte elle-même (`{{total}}`).

### Écarts avec la proposition et la cartographie

| # | Constat **[lu]** | Conséquence |
|---|---|---|
| 1 | Le bouton de la barre (`ConfirmOrderButton`) ne porte **aucun montant** : son libellé est « Confirmer ma commande ». La maquette de `cliente-trois-propositions.md` écrit « Confirmer ma commande · 119 MAD ». Le montant est au-dessus (`ActionBarTotal`) et dans le bouton **du formulaire** | « Le total du bouton » veut dire la 2e ligne du bouton du formulaire. Aucun libellé de bouton n'est changé |
| 2 | Sur un téléphone (< 640 px), le récapitulatif est masqué à l'étape 2. Et la barre s'efface quand le bouton du formulaire est à l'écran (`:469`, `StepActionBar.tsx:58`) | Sur mobile, le total n'est visible qu'à **un** endroit à la fois (barre, ou bouton du formulaire), plus la carte. « Aux quatre endroits » est vrai sur tablette ; sur mobile c'est « partout où un total est affiché ». Le test B4 doit vérifier chaque endroit dans la largeur où il existe |
| 3 | L'annonce n° 4 n'existe pas sur bureau (`lg:hidden` sur un élément `sr-only` = `display: none`) et n'existe que si l'adresse est valide. Elle annonce l'apparition du bouton, pas le total | Elle ne peut pas porter l'annonce de la coche. `UpsellSlot` a sa propre zone `aria-live`, présente à toutes les largeurs ([accessibilite.md](accessibilite.md) §2) |
| 4 | Cette même zone contient le montant : quand le total change, son texte change et le lecteur d'écran relit « Confirmer ma commande. 178 MAD à la réception… » | Double annonce sur mobile. **[décidé]** Le texte de la zone n° 4 garde le montant du moment où le bouton est apparu (valeur mémorisée dans une `ref`). 3 lignes dans `AddressStepV2.tsx`, un cas de plus dans `AddressStepV2.test.tsx` |
| 5 | `ActionBarTotal.tsx:28-29` et `:45` passent le total en `text-action` (grenat) quand la remise atteint 30 %. Le commentaire `AddressStepV2.tsx:77` dit pourtant « le grenat est réservé au bouton » | Avec GLOW99, le total est **déjà** grenat aujourd'hui. Tranché par AR13 : la règle D2 (pas de grenat) vise la carte seulement ; le total existant garde son comportement. Rien à changer |
| 6 | `ActionBarTotal.tsx:21` : « Le prix ne s'anime pas (p. 33) » | Tranché par AR14 : le total change sans animation, comme aujourd'hui ; seule la carte s'anime ([gabarits.md](gabarits.md) §2.5) |
| 7 | Les textes du formulaire disent **« MAD »** en français et en anglais (`locales/fr.ts:184`, `t.cartRecap.currency`), « درهم » en arabe. Le brief emploie un autre sigle | Tranché par AR12 : `UpsellPrice` prend le formateur de prix et le libellé du formulaire (`t.cartRecap.currency`) : la carte dit « +59 MAD » en français, « درهم » en arabe. Aucun texte n'écrit la devise en dur ; les exemples du dossier écrivent « MAD ». Le « DH » du brief reste la question Q13 |
| 8 | `ThankYouStep.tsx` n'affiche aujourd'hui **ni produit, ni quantité, ni montant** | E4 demande un ajout, pas une modification (§6) |
| 9 | Le prix barré du total vient de `checkoutReferenceCents` (`shipping-fee.ts:51-67`) : avec un code, c'est « le total sans le code » | Avec le 2e kit coché et GLOW99 : total 178. **[décidé, repris par `07-prix-commande/compose-cart.md`, règle G-7]** `composeCart` ajoute au prix de référence du panier celui de la ligne d'upsell : barré 318 (199 + 99 + 20). Depuis AR28 c'est aussi le total qu'elle paierait sans code (199 + 99 + 20) : l'écart affiché, 140 MAD, est la somme des deux remises annoncées (100 + 40) |

## 3. Clavier mobile et barre fixe

**[lu]**
- La barre est `fixed` en bas en mode page (mobile), `sticky bottom-0` dans le panneau, dans le flux à partir de 1024 px (`StepActionBar.tsx:89-91`).
- Elle remonte avec le clavier (`:84`) et se compacte (`compact={keyboardOpen}`, réassurance masquée `AddressStepV2.tsx:495`).
- Elle est masquée clavier ouvert pendant la recherche de ville seulement (`hideWithKeyboard={phase === 'city'}`).
- Au focus d'un champ, `useKeyboardFieldSpace` remonte le champ sous l'en-tête ; les champs gardent 256 px libres dessous (`scroll-mb-64`, `:75`).
- Choisir une ville dans la liste donne le focus au champ adresse dans le même geste (`:199-203`).

Conséquences pour la carte :

| Situation | Ce qui se passe | Décision |
|---|---|---|
| Ville choisie dans la liste | La carte s'ouvre sous le champ adresse, **clavier ouvert**. Entre le champ et la barre compacte, il reste de la place (estimation : 640 − 300 de clavier − 70 de barre − 80 de champ ≈ 190 px pour 76 px de carte) **[à mesurer]** | Rien à faire. La carte n'a jamais le focus à l'ouverture : le curseur reste dans l'adresse |
| Appui sur la carte, clavier ouvert | Le champ adresse perd le focus, le clavier se ferme, la page se redresse | La coche est prise sur `click` de la case native : pas de gestionnaire `touchstart`. La case ne prend pas le focus au toucher (pas de clavier rouvert). `onLineBlur` enregistre l'adresse comme aujourd'hui |
| Adresse valide | Le bouton du formulaire apparaît **sous** la carte (`:417-427`) ; la barre s'efface quand il est à l'écran | La carte ne se déplace pas : tout ce qui apparaît est en dessous d'elle |
| Carte cachée derrière la barre fixe | Un élément sous une barre `fixed` est « dans la fenêtre » pour `IntersectionObserver` | L'exposition (`upsell_view`) se mesure avec une marge basse égale à la hauteur de la barre visible plus le clavier ([composants.md](composants.md) §3). Sinon on compterait des vues que personne n'a eues |
| Espace réservé sous le formulaire | `StepActionBar.tsx:70` insère un bloc de la hauteur de la barre | La carte, dans le formulaire, est toujours au-dessus de ce bloc : jamais recouverte en fin de défilement |

## 4. « Tient sans défilement » à 360 × 640 (A3)

Estimation à partir des classes, clavier fermé, mode page, accusé replié, adresse ouverte. **Aucune mesure.**

| Bloc | Hauteur estimée |
|---|---|
| `StepProgressLine` | 28 px |
| Accusé replié | 18 px |
| Champ ville (libellé + 48 px) | 72 px |
| Ligne Livraison | 18 px |
| Champ adresse | 72 px |
| **Carte `carte_case`** | **76 px** |
| Écarts (`space-y-4` × 2, `space-y-3` × 3) | 68 px |
| Barre d'action (total, bouton, réassurance, marges) | ≈ 158 px |
| **Total** | **≈ 510 px** |

Il resterait ≈ 130 px sur 640, moins ce que prend l'en-tête du site au-dessus du formulaire. Avec `carte_photo` (81 px depuis `91b15de4`, 86 px auparavant) : 5 px de moins. **[à mesurer]** par le test Playwright `chromium-mobile` du lot 11, en mode page et en mode panneau, en français et en arabe. Dans la maquette, à 360 × 640 et sans l'en-tête du site, la carte entière est visible au-dessus de la barre une fois la ville choisie ; cela ne remplace pas la mesure. Si la mesure échoue, l'ordre des renoncements est : réassurance de la barre masquée quand la carte est ouverte, puis `ligne_discrete` imposée sous 600 px de haut.

**Mesuré le 10/12/2026** (lot 4, `12-plans/captures/mesures-a3.json`) :

- **Mode page** : la carte entière tient au-dessus de la barre dès la ville choisie, dans les quatre gabarits, en français et en arabe, une fois `carte_photo` ramenée de 86 à **81 px** (`91b15de4` : en arabe, 86 px dépassaient de 3,2 px ; 81 px laissent 1,8 px en arabe, 9,6 px en français). Aucun renoncement en mode page.
- **Mode panneau** : la carte s'ouvrait sous la barre d'action (93 px cachés en français avec `carte_case`, 106 px en arabe avec `carte_photo`). Corrigé par une feuille à part, **`src/components/checkout/upsell/upsell-panel.css`** (`930cc737`), chargée avec la carte ; chacune de ses règles exige la carte OUVERTE dans le panneau (`:has()` sur `wizard-upsell` en état `idle` ou `selected`), sans quoi le panneau est celui d'aujourd'hui (service coupé, témoin, carte repliée, navigateur sans `:has()`). Aucun composant du formulaire n'est modifié, rien ne s'anime, rien ne défile :
  - à toute hauteur (moins de 640 px de large) : les 40 px vides sous la barre collante et 24 px de marge haute du corps du panneau sont repris ;
  - sous 690 px de haut : écart au-dessus de la ligne d'avancement à 8 px, haut de la barre à 8 px, et **réassurance de la barre masquée** quand la carte est ouverte dans le panneau. C'est le **premier renoncement** de la liste ci-dessus, appliqué au panneau seulement ; le second (`ligne_discrete` imposée sous 600 px) n'a pas été nécessaire.
  - Les quatre gabarits sont mesurés dans le navigateur en français et en arabe à 360 × 640 : la carte est entière au-dessus de la barre sans défilement.

## 5. Panneau (`BottomSheet`) contre page

| Sujet | Page | Panneau | Pour la carte |
|---|---|---|---|
| Largeur utile à 360 px | 270 px | 312 px | Dimensionnée pour 270 ([gabarits.md](gabarits.md) §1) |
| Fond derrière la carte | Blanc (`bg-white`, `KitCommanderSection.tsx:436`) | Fond du panneau | Les quatre fonds de la charte se détachent peu du blanc (1,06 à 1,45) : la carte se reconnaît à sa case, pas à son fond |
| Barre d'action | `fixed`, remonte avec le clavier | `sticky`, le panneau se relève lui-même | Marge basse de la mesure d'exposition calculée dans les deux cas à partir de `[data-testid="wizard-action-bar"]` |
| Conteneur qui défile | La fenêtre | Le corps du panneau | La racine de l'`IntersectionObserver` reste la fenêtre : le panneau est dans la fenêtre. Pas de lecture de `useIsWizardInPanel` dans `UpsellSlot` |
| Récapitulatif | Dans le flux | Épinglé (`pinned`), mais masqué < 640 px à l'étape 2 | Aucun effet |
| Direction | `dir` posé par `WizardShell.tsx:351` | `dir` transmis au panneau (`KitCommanderSection.tsx:472`) | `UpsellSlot` hérite de `dir` : aucun attribut à poser |
| Instance | Une seule instance du formulaire montée à la fois | idem | Un seul `UpsellSlot` dans le DOM. La sélection est dans le store : passer de la page au panneau la conserve |

`/commander` utilise la même coquille sans `step2Variant` : il rend l'ancienne `AddressStep`, où `UpsellSlot` n'est pas inséré. Hors périmètre v1, donc rien à faire **[lu : `WizardShell.tsx:276`, `:286`]**.

## 6. Page de remerciement (E4)

**[lu]** `ThankYouStep.tsx` : en-tête `role="status"` (`:124-134`), référence (`:136-148`), code de fidélité (`:151-158`), carte e-mail, « Nouvelle commande ». Le récapitulatif de `WizardShell` reste affiché au-dessus, mobile compris (`compactAddress` est faux hors de l'étape adresse).

**[décidé]**

| Ajout | Où | Texte |
|---|---|---|
| Une ligne dans l'en-tête, sous le sous-titre (`:133`) | `ThankYouStep.tsx` | `merci.contenu` : « 2 kits · 158 MAD + livraison » (AR16). Graisse 500, encre. Dans la zone `role="status"` : lue avec le titre |
| La même ligne, autre texte, quand le 2e kit a été retiré par le serveur à la commande | `ThankYouStep.tsx` | `merci.indisponible` : « 1 kit. Le 2e n'était plus disponible. » (AR10) |
| Récapitulatif | Aucun code : `cartForRecap` composé (§2) | « 2 × Pack FemiGlow », total livré |

- La ligne n'existe **que si la commande porte une ligne d'upsell**, ou si le 2e kit demandé a été refusé (`upsell_unavailable`). Sans 2e kit demandé, le remerciement est identique à aujourd'hui (G1).
- Les montants viennent du panier composé au moment de la commande. La sélection reste dans le store jusqu'à `reset()` (« Nouvelle commande », `wizard-store.ts:371`) ou `restartAfterPurchase()` : elle n'est pas vidée à l'arrivée sur `thank_you`, sinon le récapitulatif reviendrait à « 1 × ».
- Aucune offre, aucun bouton d'ajout sur cette page : l'emplacement `thank_you` est en version 1.1.
- Les surcharges françaises du titre (`KitCommanderSection.tsx:374`) ne sont pas touchées.

## 7. Ce que l'écran attend du serveur

Demandes adressées à `07-prix-commande/`, pour que l'écran décrit ici soit vrai :

| Besoin de l'écran | Demande |
|---|---|
| Un refus de la ligne d'upsell ne doit pas ressembler à un refus de la commande | Un code distinct : `upsell_unavailable` (HTTP 409, [erreurs.csv](../07-prix-commande/erreurs.csv)). Le navigateur retire la ligne et renvoie la commande une fois, sans rien demander ([parcours.md](parcours.md) P6, AR10) |
| L'échec de `PATCH …/upsell` est silencieux | À la commande, le serveur écrit lui-même `exposed` et `selected` sur `upsell_assignment` à partir du corps reçu : la mesure (D06) ne dépend pas du `PATCH` |
| Le prix barré du total | Voir écart n° 9 |
| `{{prix_reference}}` sans code | 199 MAD (le prix net que la cliente paie pour son kit) : `compareAtSource = main_net` (AR19, AR30) |
| Prix du 2e kit selon le code | L'offre passée au formulaire porte les deux prix (99 sans code, 59 avec) et un devis signé qui porte les deux ; la carte affiche celui du cas en cours dès qu'un code promo est validé ou retiré (AR28) |

## 8. Non vérifié

- Aucun rendu, aucun test, aucun téléphone. Toutes les hauteurs sont estimées.
- `LeadCaptureStep.tsx`, `AddressStep.tsx`, `CityAutocomplete`, `BottomSheet.tsx` (hors lignes citées) n'ont pas été relus.
- Le comportement de `IntersectionObserver` avec `rootMargin` négative dans les navigateurs intégrés d'Instagram et de Facebook.
- Le libellé de devise réellement servi en production (les fichiers de langue ont été lus, pas la page).
