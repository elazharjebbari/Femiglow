# 04 — Contrat des composants de la cliente

Dossier : `apps/web/src/components/checkout/upsell/` ([referentiel.yaml](../00-cadrage/referentiel.yaml) > `arborescence.composants_cliente`). Ce fichier fixe ce que chaque pièce reçoit, rend et émet. Les types de données (`UpsellOffer`, `UpsellPresentation`, corps du `PATCH`) appartiennent à `src/lib/upsell/contracts.ts` et sont décrits dans `06-donnees/` et `07-prix-commande/` : ils sont cités ici, pas redéfinis.

## 1. Découpage

```
UpsellSlot.tsx            seul composant importé par l'étape 2 ; branche tout
├─ use-upsell.ts          état, sélection, enregistrement, exposition, panier composé
├─ UpsellPrice.tsx        un montant : <bdi dir="ltr">, tabular-nums, devise du formulaire
└─ templates/
   ├─ CarteCase.tsx       ┐
   ├─ CartePhoto.tsx      │ composants de rendu purs : des props, du HTML,
   ├─ BasculeDuo.tsx      │ aucun store, aucun réseau, aucun événement
   └─ LigneDiscrete.tsx   ┘
```

| Pièce | Connaît le store | Appelle le réseau | Émet des événements | Testable seule |
|---|---|---|---|---|
| Gabarits | non | non | non | oui : props → HTML |
| `UpsellPrice` | non | non | non | oui |
| `use-upsell` | oui | oui (`PATCH …/upsell`) | oui | oui, store et `fetch` simulés |
| `UpsellSlot` | par le hook | par le hook | par le hook | oui, hook simulé |

Règle de dépendance : un gabarit n'importe que `UpsellPrice` et ses propres types. Il n'importe ni `use-upsell`, ni `useWizardStore`, ni `useWizardTranslation`, ni `useTracking`.

## 2. `UpsellSlot`

```ts
interface UpsellSlotProps {
  placement: 'step2_inline';   // seul emplacement de la v1 (referentiel > emplacements)
  open: boolean;               // AddressStepV2 passe cityKnown
  disabled?: boolean;          // AddressStepV2 passe submitting
}
```

| Responsabilité | Détail |
|---|---|
| Ne rien rendre | `use-upsell` renvoie `status: 'off'` (coupé, témoin, non éligible, rupture connue, pas de réponse du serveur en 1,5 s) → `return null`. Aucun nœud, aucune classe (G1) |
| Ouvrir et replier | Conteneur toujours monté quand il y a une présentation ; replié, `inert`, `aria-hidden` tant que `open` est faux ; ouverture en 240 ms |
| Choisir le gabarit | Table `template → composant`. Gabarit inconnu (présentation plus récente que le code) → `null` + journal `upsell.template_unknown` |
| Résoudre le contenu | Appelle `resolveContent(presentation.content, locale, variables)` de `src/lib/upsell/content.ts` et passe des blocs **déjà résolus** au gabarit |
| Porter l'annonce | Zone `aria-live="polite" aria-atomic="true"`, texte fourni par le hook |
| Se replier après un refus | État `unavailable` : la carte se replie, sans bandeau ; la commande repart sans la ligne (AR10) |
| Barrière d'erreur | Une erreur de rendu d'un gabarit est attrapée : rien n'est affiché, journal `upsell.render_failed`, le formulaire continue (G6) |

Attributs posés sur la racine, pour les tests et le débogage : `data-testid="wizard-upsell"`, `data-upsell-state` (`hidden` · `idle` · `selected` · `unavailable`), `data-upsell-sync` (`idle` · `pending` · `ok` · `failed`), `data-template`, `data-arm`, `data-upsell-viewed`.

## 3. `use-upsell`

```ts
function useUpsell(placement: 'step2_inline'): UpsellView;
function useComposedCart(base?: CartSnapshot | null): CartSnapshot | null;

type UpsellView =
  | { status: 'off' }
  | {
      status: 'ready' | 'unavailable';
      presentation: UpsellPresentation;      // gabarit, contenu, style, média
      selected: boolean;
      sync: 'idle' | 'pending' | 'ok' | 'failed';
      variables: UpsellVariables;            // valeurs des {{…}}, en centimes et en texte brut
      announcement: string;                  // '' au repos
      toggle(next?: boolean): void;
      viewRef: React.RefCallback<HTMLElement>;   // à poser sur la carte, pour l'exposition
      meta: { experimentId: string; armId: string; offerId: string; presentationId: string };
    };
```

| Sujet | Règle |
|---|---|
| Source de l'offre et du bras | Offres et présentations : ce que `KitCommanderSectionBound` a chargé et passé au formulaire (referentiel > `fichiers_existants_touches`). Bras : tiré par le **serveur**, reçu en réponse de `PATCH …/upsell` (action `assign`) envoyé au montage de l'étape 2 (AR01). Sans réponse en 1,5 s : `status: 'off'` |
| Sélection | Rangée à part dans le store (version 4, D05). Jamais dans `cartSnapshot` |
| `toggle()` | Met à jour le store tout de suite (l'écran suit). Émet `upsell_select` ou `upsell_unselect` tout de suite. Programme un seul `PATCH …/upsell` 400 ms après le dernier appel, avec l'état final |
| Échec du `PATCH` | 2 nouveaux essais (1 s, 3 s), puis `sync: 'failed'` et journal `upsell.patch_failed`. Jamais d'exception vers le composant, jamais de bandeau |
| Sortie de page | `pagehide` et `visibilitychange` : le `PATCH` en attente part tout de suite avec `keepalive` |
| Exposition | `IntersectionObserver` sur `viewRef` : seuil 0,5, marge basse = hauteur de `[data-testid="wizard-action-bar"]` si elle est visible + hauteur du clavier. Visible 1 s sans interruption → `upsell_view` une fois par fiche, puis `PATCH` « exposée ». Sans `IntersectionObserver` : exposition comptée à l'ouverture |
| `variables` | Calculées par `composeCart` et l'offre : `prix`, `prix_reference`, `economie`, `total` (hors livraison), `prix_par_kit`, `nb_kits`, plus `ville` et `prenom` lus du store. Recalculées dès qu'un code promo est validé ou retiré (AR28) : `prix` vaut `unitPriceWithCodeCents` quand un code promo est appliqué, `unitPriceCents` sinon ; un crédit de fidélité ne compte pas. Le hook expose `priceCase: 'with_code' \| 'no_code'` et compose l'annonce `annonce.prix_change` quand le cas change, case cochée |
| `announcement` | Composée 400 ms après le dernier `toggle` : texte `annonce.ajout` ou `annonce.retrait` + `addressV2.totalLabel` + total livré. Remise à `''` après 2 s |
| Refus du serveur | L'appelant de la commande signale `upsell_unavailable` (ou `price_mismatch` case cochée) au store ; le hook passe en `status: 'unavailable'`, `selected: false`, journal `upsell.line_refused` ; l'appelant renvoie la commande une seule fois sans la ligne d'upsell (AR10) |
| `useComposedCart` | Renvoie `composeCart(base, selection, offre)`. Sans sélection ou `status: 'off'` : renvoie `base` **par identité** |

### Événements émis (referentiel > `evenements`)

| Événement | Quand | Paramètres |
|---|---|---|
| `upsell_view` | Carte visible à 50 % pendant 1 s, une fois par fiche | `parametres_communs` du référentiel |
| `upsell_select` | Chaque passage à coché | idem |
| `upsell_unselect` | Chaque passage à décoché | idem |
| `upsell_details_open` | Jamais en v1 : aucun gabarit n'a de détail | — |

Les événements passent par `useTracking().emit`, comme les `address_*`. Ils sont rejetés sans consentement : la mesure qui compte est le `PATCH` (D06).

### Journaux nommés

| Nom | Niveau | Quand |
|---|---|---|
| `upsell.patch_failed` | avertissement | 3 essais en échec |
| `upsell.line_refused` | avertissement | Ligne refusée à la commande |
| `upsell.media_failed` | info | Vignette non chargée |
| `upsell.template_unknown` | erreur | Gabarit absent du code |
| `upsell.render_failed` | erreur | Exception dans un gabarit |
| `upsell.hidden_stock` | info | Carte non affichée faute de 2 unités |
| `upsell.content_missing` | erreur | Bloc obligatoire vide pour la langue |

Ces noms ne sont pas dans le référentiel : proposés ici, dans l'esprit de `upsell_*`.

## 4. `UpsellPrice`

```ts
interface UpsellPriceProps {
  cents: number;
  sign?: '+' | null;            // « +59 MAD »
  struck?: boolean;             // rend <s>, avec srPrefix en sr-only
  srPrefix?: string;            // mots du bloc prix_reference : « au lieu de »
  size?: 'offer' | 'reference' | 'inline';
}
```

| Règle | Détail |
|---|---|
| Format | Entier si le montant est un nombre rond de dirhams (« 59 ») ; sinon deux décimales, virgule en fr et ar, point en en (« 64,50 »). **Jamais d'arrondi**. Avec les prix retenus, le prix par kit tombe juste : 158 ÷ 2 = 79, 298 ÷ 2 = 149 |
| Devise | Libellé du formulaire (`t.cartRecap.currency`), plus petit que le nombre (playbook §3.7, point 4). Jamais écrite en dur dans un texte (AR12) ; voir [integration-etape2.md](integration-etape2.md) §2 |
| Sens | `<bdi dir="ltr">` autour du signe, du nombre et de la devise (D7) |
| Chiffres | `tabular-nums`, chiffres latins dans toutes les langues |
| Seul endroit | Aucun gabarit ne formate un montant lui-même. Aucun `toFixed` hors de ce fichier |

Dans un texte, une variable de montant (`{{prix}}`, `{{prix_reference}}`, `{{economie}}`, `{{total}}`, `{{prix_par_kit}}`) est remplacée par un `<UpsellPrice>` ; `{{ville}}`, `{{prenom}}` et `{{nb_kits}}` par du texte dans un `<bdi>`. Les textes arabes n'emploient pas `{{nb_kits}}` : deux kits s'écrivent au duel, « كيتان ». Une offre d'une autre quantité demande donc son propre texte arabe.

## 5. Gabarits

Les quatre ont la même forme de props. Un gabarit ignore les blocs dont il n'a pas l'usage.

```ts
interface UpsellTemplateProps {
  blocks: ResolvedBlocks;        // nœuds React déjà résolus, par nom de bloc (textes.csv, colonne bloc)
  srReferencePrefix: string;     // mots de prix_reference sans le montant
  amounts: { offerCents: number; referenceCents: number | null };
  style: { fond: Fond; bordure: Bordure; accent: Accent };   // regles.yaml > D1-style
  media: { src: string; alt: string } | null;                // carte_photo seulement
  selected: boolean;
  disabled: boolean;
  onToggle(next: boolean): void;
  inputId: string;               // useId() de UpsellSlot
  viewRef?: React.Ref<HTMLElement>;
}
```

| Gabarit | Fichier | Contrôle rendu | Blocs lus |
|---|---|---|---|
| `carte_case` | `templates/CarteCase.tsx` | `input[type=checkbox]` | `titre`, `prix`, `prix_reference`, `assurance`, `titre_coche`, `detail_coche` |
| `carte_photo` | `templates/CartePhoto.tsx` | `input[type=checkbox]` | les mêmes + `media` |
| `bascule_duo` | `templates/BasculeDuo.tsx` | 2 × `input[type=radio]` | `option_legende`, `option_un`, `option_un_detail`, `option_deux`, `option_deux_detail`, `prix`, `prix_reference` |
| `ligne_discrete` | `templates/LigneDiscrete.tsx` | `input[type=checkbox]` | `titre`, `prix`, `prix_reference`, `titre_coche` |

États d'un gabarit : il n'en garde **aucun**. `selected` et `disabled` viennent des props. Seule exception : `CartePhoto` retient que l'image a échoué (`onError`), pour refermer la colonne.

Style : le gabarit pose trois attributs (`data-fond`, `data-bordure`, `data-accent`) ; une feuille CSS unique porte les couleurs et les replis de contraste ([accessibilite.md](accessibilite.md) §3). Aucun code couleur dans un fichier `.tsx`.

## 6. Interdits

| Interdit | Pourquoi | Contrôle |
|---|---|---|
| Un texte en dur dans un composant (y compris « MAD », « + livraison », « au lieu de ») | G4 | Revue ; test : rendre chaque gabarit avec des blocs factices et vérifier qu'aucun autre texte n'apparaît |
| Un prix ou un calcul de prix dans un composant | R4, G2 | Recherche de `toFixed`, `/ 100`, `5900`, `9900` hors `UpsellPrice` et `compose-cart.ts` |
| Écrire dans `cartSnapshot` | D05 ; `WizardShell.tsx:218-230` l'écraserait | Test de `use-upsell` |
| Un `checked` par défaut, une prop `defaultSelected` | D01 | Le type ne l'offre pas |
| Bloquer, retarder ou conditionner l'envoi du formulaire | R1, G6 | Test : `PATCH` en échec, la commande part |
| Une couleur hors des trois attributs de style ; le grenat | D1, D2 | Feuille CSS fermée ; test de contraste |
| Un second encadré, un carrousel | C8 | `UpsellSlot` rend une présentation |
| Un indicateur de chargement, un état « erreur » visible pour l'enregistrement | G6 | — |
| Une animation en boucle, une durée hors 200–400 ms | D6 | Revue de la feuille CSS |
| `dangerouslySetInnerHTML` pour les textes | Les blocs sont du texte + variables, pas du HTML | Revue |
| Un gabarit qui lit le store, la langue ou le réseau | Testabilité | Règle d'import (§1) |

## 7. Tests par pièce (ciblés, D20)

| Fichier de test | Ce qu'il prouve |
|---|---|
| `templates/CarteCase.test.tsx` (un par gabarit) | Rendu des deux états ; clic sur toute la carte ; Espace ; `disabled` ; aucun texte hors blocs ; `jest-axe` ; rendu avec `dir="rtl"` |
| `UpsellPrice.test.tsx` | 5900 → « 59 » ; 9900 → « 99 » ; 6450 → « 64,50 » ; `<bdi dir="ltr">` ; `<s>` + préfixe en `sr-only` |
| `use-upsell.test.tsx` | Un seul `PATCH` pour trois appuis ; essais puis `failed` sans exception ; `upsell_view` une fois ; panier d'origine rendu par identité sans sélection ; `cartSnapshot` jamais écrit |
| `UpsellSlot.test.tsx` | `null` quand `off` ; replié quand `open` est faux ; gabarit inconnu ; barrière d'erreur ; une seule annonce |
| `AddressStepV2.upsell.test.tsx` | Carte présente dès `cityKnown` sans adresse ; total changé dans la barre, le bouton du formulaire et l'annonce ; coupé = arbre identique à aujourd'hui |

## 8. Non vérifié

- La forme exacte de ce que `KitCommanderSectionBound` passera au formulaire (prop, `formContext` ou contexte React) : décidée dans `07-prix-commande/` ou `09-experimentation/`.
- Le nom du champ de sélection dans le store version 4.
- Que `useTracking().emit` accepte un événement émis depuis un hook hors de `use-address-step-tracking.ts` sans autre branchement.
