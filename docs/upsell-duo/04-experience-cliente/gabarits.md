# 04 — Les quatre gabarits

Noms : [referentiel.yaml](../00-cadrage/referentiel.yaml) > `gabarits`. Règles : [principes.md](../02-principes/principes.md) A3, B1–B5, D1–D10. Maquette : [prototypes/cliente.html](../prototypes/cliente.html).

Les hauteurs de ce fichier sont calculées à partir des tailles ci-dessous, puis **mesurées dans la maquette** (Chrome sans interface, police de repli du système, français, arabe et anglais). Elles ne sont pas mesurées sur le composant réel : le test Playwright du lot 11 fait foi.

## 1. Largeur réelle de la carte

La carte prend 100 % de la colonne du formulaire. Cette colonne est plus étroite que l'écran. Largeurs **lues dans le code** (`Container.tsx:33` `px-5 sm:px-8 lg:px-12`, `KitCommanderSection.tsx:436` `p-6 sm:p-8 lg:p-10`, `:476` `px-6 … sm:p-8`, `BottomSheet.tsx:292` `md:max-w-2xl`) :

| Écran | Mode page | Mode panneau |
|---|---|---|
| 360 px | **270 px** (360 − 2×20 de marge − 2×24 de carte − 2×1 de bordure) | 312 px (360 − 2×24) |
| 390 px | 300 px | 342 px |
| Tablette 768 px | 606 px (672 − 2×32 − 2) | 608 px |
| Bureau ≥ 1024 px | 590 px (672 − 2×40 − 2) | 608 px |

**Décision.** Tout est dimensionné pour 270 px. La consigne « 360 » veut donc dire « 270 px de large utile ». Les largeurs du panneau n'ont pas été recoupées avec une bordure éventuelle du `BottomSheet`.

## 2. Ce qui est commun aux quatre

### 2.1 Couleurs (jetons de `src/styles/tokens.css`, qui font foi : AR13)

| Rôle | Jeton | Valeur |
|---|---|---|
| Fond de la carte | `ivoire` · `sable` · `sauge_pale` · `rose_poudre` | `#FBF8F1` · `#F5EFE3` · `#E0EDE0` · `#F2CECC` (`--color-creme`, `-creme-warm`, `-sauge-soft`, `-petale`) |
| Titre, prix de l'offre | `encre` | `#2C2A28` (`--color-encre`) |
| Sous-texte, prix barré | `encre` à 70 % (80 % sur `rose_poudre`) | — |
| Accent (case, coche, économie) | `sauge_profond` · `or_poudre` · `encre` | `#4F6D52` · `#C8A876` · `#2C2A28` (`--color-sauge-dark`, `-champagne`, `-encre`) |
| Bordure fine ou pointillée | `gris_sauge` | `--color-border` (encre à 20 %) |
| Coche | `ivoire` sur la case remplie | `#FBF8F1` |
| Anneau de focus | `encre` | `#2C2A28` |

Interdits dans la carte : grenat (`--color-action`), rouge, terracotta, toute couleur hors de cette liste (D2 ; le total existant garde son comportement, AR13). Le prix barré n'est **jamais** en `gris_sauge` (AR17) : contraste 1,44 à 1,47 (voir [accessibilite.md](accessibilite.md)).

**Un seul trait distinctif (D1).** Deux familles de style, pas plus :

| Famille | Fond | Bordure |
|---|---|---|
| Fond teinté | `sable`, `sauge_pale` ou `rose_poudre` | `aucune` |
| Trait | `ivoire` | `fine` (1 px plein) ou `pointilles` (1 px, tirets 4/3) |

`ivoire` + `aucune` n'est accepté que pour `ligne_discrete`. Un fond teinté avec bordure est refusé par l'éditeur : `regles.yaml` > `D1-style` porte cette exclusion (AR17).

**Accent `or_poudre`.** Il ne passe ni comme texte (1,55 à 2,12) ni comme contour de case (< 3). Il sert seulement de décor : filet de 2 px au bord de début de la carte, anneau de la vignette. Avec cet accent, la case et le texte d'économie passent en encre. Sur `rose_poudre`, le texte d'économie passe aussi en encre avec l'accent `sauge_profond` (3,97). Le repli est automatique, dans le gabarit.

**Style de départ.** Fond `sable`, bordure `aucune`, accent `sauge_profond`. `sauge_pale` est déconseillé tant que l'accusé « C'est noté » (carte verte, `LeadAckNotice.tsx:60`) est affiché sur le même écran : deux cartes vertes se confondent.

### 2.2 Typographie (playbook §2.3)

Police du corps : Inter, repli `system-ui`. Arabe : police du formulaire en RTL (`rtl:font-body`). Aucun titre en Cormorant dans la carte : c'est un contrôle de formulaire, pas un titre de section. Tous les montants en `tabular-nums`.

| Élément | Taille / interligne | Graisse | Couleur |
|---|---|---|---|
| Titre | 15 / 19 px | 600 | encre |
| Prix de l'offre « +59 MAD » | 16 / 20 px ; devise à 12,5 px | 600 | encre |
| Prix de référence barré | 12,5 / 16 px | 400 | encre 70 % |
| Sous-texte (assurance, détail coché) | 12,5 / 16 px | 400 | encre 70 % |
| Économie dans le titre coché | 15 / 19 px | 600 | accent si contraste ≥ 4,5, sinon encre |

Aucune majuscule d'emphase, aucun italique. Le playbook demande 15 px au moins pour le corps : le sous-texte à 12,5 px suit la ligne « micro-copie » (13–14 px) du même tableau, réduite de 0,5 px pour tenir en une ligne à 272 px. Écart assumé.

### 2.3 Zone tactile et case

- Toute la carte est le libellé de la case : un appui n'importe où coche (D3).
- Hauteur minimale 56 px, quelle que soit la largeur.
- Case visible : 24 × 24 px, rayon 6 px, contour 1,5 px. Cochée : remplie de la couleur d'accent, coche ivoire de 2 px.
- La vraie case (`<input type="checkbox">`) est posée sur la case dessinée, même taille, opacité 0. Elle garde le focus et l'état.
- Distance au bouton de commande : 12 px au moins (`space-y-3` du formulaire) + `pt-1`.

### 2.4 États visuels

| État | Rendu |
|---|---|
| Repos | Décrit par gabarit ci-dessous |
| Survol (souris) | Contour de la case en encre, 2 px. **Le fond ne change pas** : assombri de 4 %, le sous-texte tombe à 4,61 sur `sauge_pale`, trop près du seuil |
| Appui | Carte à l'échelle 0,99 pendant 120 ms |
| Focus clavier | Anneau encre de 2 px, décalé de 2 px, autour de la carte entière |
| Coché | Case remplie, coche dessinée, textes remplacés. Fond et bordure inchangés |
| Envoi de la commande | Carte figée (`disabled`), opacité 0,7 |

L'état coché ne change **pas la hauteur** de la carte : aucun saut de mise en page à la coche.

### 2.5 Animation (D6)

| Moment | Animation | Durée | Courbe |
|---|---|---|---|
| Apparition de la carte | Ouverture en hauteur (`grid-template-rows` 0fr → 1fr) et fondu, comme le champ adresse (`AddressStepV2.tsx:388`) | 240 ms | ease-out |
| Coche | Remplissage de la case 200 ms, puis tracé de la coche (`stroke-dashoffset`) | 300 ms au total | ease-out |
| Textes de la carte | L'ancien texte sort en fondu, le nouveau entre avec 4 px de glissement | 240 ms | ease-out |
| Total (barre, bouton, récapitulatif) | Aucune : le montant change d'un coup, comme aujourd'hui (`ActionBarTotal.tsx:21`, AR14) | 0 ms | — |
| Décoche | Mêmes animations de la carte, sens inverse | 200 ms | ease-out |

Rien ne boucle. Rien ne pulse. Avec `prefers-reduced-motion: reduce`, toutes ces durées valent 0 : les états changent d'un coup (`motion-reduce:transition-none`, comme le reste de l'étape).

Tranché par AR14 : seule la carte s'anime (coche, changement de texte). Le total ne s'anime pas : `ActionBarTotal.tsx:21` dit « Le prix ne s'anime pas (Kolenda, Pricing p. 33) » et reste vrai. Le changement de total est signalé par la carte (texte coché, `{{total}}`) et par l'annonce au lecteur d'écran (B4).

### 2.6 RTL (D7)

- Mise en page par propriétés logiques (`padding-inline`, `margin-inline-start`, `text-align: start`). Aucun `left` / `right`.
- La case est au début de ligne : à gauche en français, à droite en arabe. La colonne du prix est en fin de ligne.
- Chaque montant est rendu par `UpsellPrice` dans `<bdi dir="ltr">` : « +59 درهم » ne se retourne pas, le « + » reste devant le nombre, les chiffres restent latins.
- Le filet `or_poudre` est au bord de début (`border-inline-start`).
- La coche dessinée n'est pas retournée.
- `bascule_duo` : « 1 kit » au début de ligne (à droite en arabe), « 2 kits » ensuite.
- Le point médian « · » et la virgule arabe « ، » sont dans les textes, pas dans le code.
- Registre : arabe standard adressé à une femme, comme tout le site (`locales/ar.ts`). Deux kits s'écrivent au duel, « كيتان » : les textes arabes n'emploient pas `{{nb_kits}}`. Une offre d'une autre quantité demande son propre texte.
- Les textes arabes relus sont un peu plus longs que le darija d'origine (titre de départ : 27 caractères ; détail par kit : 38) : les hauteurs mesurées plus haut l'ont été avant ce changement et sont à remesurer.

## 3. `carte_case` (gabarit de départ)

```
┌───────────────────────────────────────────────┐
│ ☐  Un 2e kit pour maman               +59 MAD │
│    ou ma sœur                          9̶9̶ ̶M̶A̶D̶ │
│    Même colis, même livraison.                │
└───────────────────────────────────────────────┘
```

Grille : `24px 1fr auto`, écart de colonne 10 px. Marge intérieure 10 px (haut, bas) et 12 px (côtés), **bordure de 1 px comprise** (transparente hors style « trait ») : la hauteur ne change pas d'un style à l'autre. Rayon 12 px.

| Zone | Contenu | Bloc de texte |
|---|---|---|
| Colonne 1 | Case, alignée sur la première ligne du titre | — |
| Colonne 2, rangée 1 | Titre, 2 lignes au plus | `titre` → `titre_coche` |
| Colonne 3, rangée 1 | Prix de l'offre, et dessous le prix de référence barré | `prix`, `prix_reference` |
| Colonnes 2–3, rangée 2 | Sous-texte, 1 ligne | `assurance` → `detail_coche` |

| Largeur utile | Disposition | Hauteur |
|---|---|---|
| 270 px (360, page) | Titre sur 2 lignes (colonne de 147 px ≈ 19 caractères par ligne), prix empilés | 10 + 38 + 2 + 16 + 10 = **76 px** ; mesuré 76 (fr, ar, en, les 10 titres) |
| 300–342 px | Idem | 76 px ; mesuré 76 à 300 |
| ≥ 480 px (tablette, bureau) | Titre sur 1 ligne ; prix barré et prix de l'offre côte à côte, 10 px d'écart, barré d'abord (playbook §3.7, points 1 et 2) | 10 + 24 (la case commande la rangée) + 2 + 16 + 10 = **62 px** ; mesuré 62 |

Limite : au-delà de 40 caractères rendus, le titre peut passer à 3 lignes à 270 px, soit 95 px. L'éditeur avertit (`A3-hauteur`). Les titres de [textes.csv](textes.csv) font 35 caractères au plus.

État coché : `titre_coche` remplace `titre`, `detail_coche` remplace `assurance`. La colonne du prix reste : la cliente voit toujours ce que coûte le 2e kit.

## 4. `carte_photo`

```
┌───────────────────────────────────────────────┐
│ ☐  Un 2e kit pour maman              ┌──────┐ │
│    ou ma sœur                        │ deux │ │
│    +59 MAD 9̶9̶ ̶M̶A̶D̶                    │ kits │ │
│    Même colis, même livraison.       └──────┘ │
└───────────────────────────────────────────────┘
```

Grille : `24px 1fr 56px`, écart 10 px. Marge intérieure 6 px (haut, bas), 12 px (côtés), bordure de 1 px comprise. **Depuis la mesure du 10/12/2026 (`91b15de4`), à toutes les largeurs** : marges du haut et du bas de 3 px plus la bordure (4 px en tout au lieu de 6), écart entre les rangées de 1 px (au lieu de 2), soit une carte de **81 px** au lieu de 86. Raison : en arabe à 360 × 640, l'étape 2 dépassait de 3,2 px la place disponible avec 86 px (410,3 pour 407,1) ; avec 81 px, 405,3 pour 407,1 en arabe et 400,1 pour 409,7 en français. Vignette (56 px), zone tactile, corps de texte et couleurs inchangés.

| Zone | Contenu |
|---|---|
| Colonne 1 | Case |
| Colonne 2, rangée 1 | Titre (2 lignes au plus), puis rangée du prix : prix de l'offre et prix barré sur la même ligne, 8 px d'écart |
| Colonne 3, rangée 1 | Vignette 56 × 56 px, rayon 10 px, `object-fit: cover`, anneau de 1 px `gris_sauge` (ou `or_poudre` si c'est l'accent) |
| Colonnes 2–3, rangée 2 | Sous-texte, 1 ligne |

| Largeur utile | Hauteur |
|---|---|
| 270 px | 4 + (38 + 18 = 56, hauteur de la vignette) + 1 + 16 + 4 = **81 px**, bordure comprise (plafond 88) ; mesuré 81 dans le navigateur. Ancienne valeur, 86 px : trop haute en arabe à 360 × 640 |
| ≥ 480 px | Titre sur 1 ligne : 4 + 56 (la vignette commande) + 1 + 16 + 4 = 81 px (86 avant `91b15de4`) |

Vignette (D9, `regles.yaml` > `D9-image`) : carrée, 168 px de côté à la source, 40 Ko au plus, deux kits ou une main qui offre, jamais un visage plein cadre. `alt=""` par défaut : le titre dit déjà ce que montre l'image. `loading="lazy"` interdit ici : l'image doit être là quand la carte s'ouvre ; elle est préchargée dès l'entrée à l'étape 2. Si l'image ne charge pas, la colonne se referme et le gabarit se comporte comme `carte_case` (journal `upsell.media_failed`).

Marge de 7 px à 270 px (81 pour un plafond de 88) ; un titre de plus de 36 caractères rendus passe pourtant à 3 lignes et dépasse 88 px.

## 5. `bascule_duo`

```
┌──────────────────────┐ ┌──────────────────────┐
│ ◉ 1 kit              │ │ ○ 2 kits             │
│   Ma commande        │ │   +59 MAD 9̶9̶ ̶M̶A̶D̶     │
│                      │ │   79 MAD le kit   │
└──────────────────────┘ └──────────────────────┘
```

Deux pastilles de même largeur (131 px chacune à 270 px), 8 px d'écart. Chaque pastille : marge intérieure 8 px, rayon 12 px, contour dessiné en ombre intérieure (il ne prend pas de hauteur). Sous 640 px, les rangées 2 et 3 prennent toute la largeur de la pastille (115 px) ; alignées sous le titre, elles n'ont que 83 px et « 79 MAD le kit » passe à la ligne (constaté dans la maquette : 114 px de haut). À partir de 640 px, elles s'alignent sous le titre.

| Rangée | Pastille « 1 kit » | Pastille « 2 kits » | Taille |
|---|---|---|---|
| 1 | Rond de 24 px + `option_un` | Rond de 24 px + `option_deux` | 15 / 24 px, 600 |
| 2 | `option_un_detail` | `prix` + `prix_reference` barré | 15 / 17 px (prix), 12,5 px (barré, détail) |
| 3 | — | `option_deux_detail` | 12 / 15 px |

Hauteur : 8 + 24 + 1 + 17 + 1 + 15 + 8 = **74 px** à toutes les largeurs ; mesuré 74 à 75. Les deux pastilles ont la même hauteur (`align-items: stretch`).

- C'est un groupe de deux boutons radio (`<fieldset>` + deux `<input type="radio">`), pas une case. « 1 kit » est choisi par défaut : rien n'est précoché (D01).
- Pastille choisie : rond rempli de la couleur d'accent, contour de la pastille de 1,5 px en accent (ou encre si l'accent est `or_poudre`). Pastille non choisie : contour 1 px `gris_sauge`. Le fond est le même pour les deux : l'état se lit au rond et au contour, pas à la couleur (D5).
- Pas de `titre` : le destinataire (« pour maman ») n'a pas de place. C'est ce que ce gabarit mesure contre `carte_case`.
- `{{prix_par_kit}}` est exact : 158 ÷ 2 = 79 MAD avec le code, 298 ÷ 2 = 149 MAD sans. Le moteur de contenu n'arrondit jamais un prix par kit ([composants.md](composants.md) §4).
- État « 2 kits » choisi : pas de texte de remplacement. Le total change partout où il est affiché (AR15), sans animation, et l'annonce est faite, comme pour les autres gabarits.

Risque connu (proposition B) : la cliente peut croire qu'elle doit choisir. Le groupe n'est pas obligatoire et ne bloque jamais l'envoi.

## 6. `ligne_discrete`

```
 ☐  J'ajoute un 2e kit · +59 MAD  9̶9̶ ̶M̶A̶D̶
```

Pas de cadre, pas de fond (style forcé : `ivoire`, `aucune`). Une rangée : case de 24 px, puis `titre` (texte de départ : `ligne.depart`), « · », `prix`, prix de référence barré. Texte à 14 / 20 px, graisse 500 pour le libellé, 600 pour le prix.

| Largeur utile | Hauteur |
|---|---|
| 270 px | Zone tactile 56 px, mesuré 56 ; le texte tient en 1 ligne jusqu'à 33 caractères rendus, 2 lignes au-delà (40 px de texte, toujours dans les 56 px) |
| ≥ 300 px | 56 px, 1 ligne |

État coché : `titre_coche` (texte de départ : `ligne_coche.depart`) remplace `titre` + prix. Pas de sous-texte d'assurance : l'avertissement `B9-assurances` est attendu pour ce gabarit et ne bloque pas.

## 7. Récapitulatif

| | `carte_case` | `carte_photo` | `bascule_duo` | `ligne_discrete` |
|---|---|---|---|---|
| Contrôle | case | case | 2 radios | case |
| Blocs obligatoires | titre, prix, assurance, titre_coche, detail_coche | les mêmes + média | option_un, option_deux, option_un_detail, option_deux_detail, option_legende, prix | titre, prix, titre_coche |
| Bloc facultatif | prix_reference | prix_reference, image_alt | prix_reference | prix_reference |
| Hauteur à 270 px (mesurée dans la maquette ; `carte_photo` : dans le navigateur, après `91b15de4`) | 76 | 81 | 74–75 | 56 |
| Plafond (A3) | 76 | 88 | 76 | 76 |
| Hauteur ≥ 480 px (mesurée dans la maquette ; `carte_photo` : calculée après `91b15de4`) | 62 | 81 | 74–75 | 56 |
| Styles permis | les deux familles | les deux familles | les deux familles | `ivoire` + `aucune` |
| Détail dépliable (`upsell_details_open`) | non | non | non | non |

Aucun gabarit de la version 1 n'a de détail dépliable. L'événement `upsell_details_open` du référentiel reste déclaré mais n'est émis par aucun des quatre.

## 8. Ce qui n'a pas été vérifié

- Les hauteurs sur le composant réel, avec les polices du site (Inter et la police arabe du formulaire). La maquette a été mesurée avec les polices de repli du Mac : un autre jeu de polices peut faire passer un titre de 2 à 3 lignes.
- Une règle utile pour l'implémentation, trouvée à la mesure : la devise est plus petite que le nombre ; sans `line-height: 0` sur elle, chaque ligne qui contient un montant gagne 1 px et la carte fait 80 px au lieu de 76.
- L'effet de l'encadré sur le « tient sans défilement » à 360 × 640 : estimé dans [integration-etape2.md](integration-etape2.md) §4, à mesurer.
