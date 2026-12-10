# 04 — Accessibilité

Règles visées : D3, D4, D5, D7, D8 de [principes.md](../02-principes/principes.md) ; WCAG 2.2 niveau AA (1.3.1, 1.4.1, 1.4.3, 1.4.11, 2.1.1, 2.4.7, 2.5.8, 4.1.2, 4.1.3). Données : [contrastes.csv](contrastes.csv).

## 1. Clavier

| Touche | Sur `carte_case`, `carte_photo`, `ligne_discrete` | Sur `bascule_duo` |
|---|---|---|
| Tab | Entre sur la case, après le champ adresse | Entre sur le bouton radio choisi |
| Maj + Tab | Revient au champ adresse | idem |
| Espace | Coche ou décoche | Choisit le bouton qui a le focus |
| Flèches | — | Passe de « 1 kit » à « 2 kits » et choisit (comportement natif du groupe) |
| Entrée | Rien : ni coche, ni envoi du formulaire | Rien |

- Un seul arrêt de tabulation par gabarit. La carte n'a ni lien ni bouton à l'intérieur.
- Carte repliée (ville non choisie) : conteneur `inert`, aucun arrêt de tabulation.
- Pendant l'envoi : `disabled`, la case sort de l'ordre de tabulation ; le focus reste sur le bouton de confirmation.
- Refus de la ligne (état E19) : aucun bandeau, aucun déplacement de focus à gérer ; la commande repart seule sans le 2e kit et l'écran passe au remerciement (AR10).
- Focus visible : anneau encre de 2 px décalé de 2 px autour de la carte. Contraste de l'anneau sur les quatre fonds : 9,85 à 13,48.

## 2. Lecteur d'écran

### Structure

```html
<!-- carte_case, carte_photo -->
<label class="upsell-card" for="ups-…">
  <input id="ups-…" type="checkbox" aria-describedby="ups-…-sub" />
  <span class="upsell-box" aria-hidden="true">…coche dessinée…</span>
  <span class="upsell-title">Un 2e kit pour maman ou ma sœur</span>
  <span class="upsell-price">
    <bdi dir="ltr">+59 MAD</bdi>
    <s><span class="sr-only">au lieu de </span><bdi dir="ltr">99 MAD</bdi></s>
  </span>
  <span id="ups-…-sub" class="upsell-sub">Même colis, même livraison.</span>
</label>
<p class="sr-only" aria-live="polite" aria-atomic="true"></p>
```

| Élément | Règle |
|---|---|
| Rôle | Vraie case native. Aucun `role`, aucun `aria-checked` écrit à la main (D8) |
| Nom accessible | Le contenu du `<label>` : titre + prix + prix de référence. Pas d'`aria-label` : le nom lu contient le texte vu (2.5.3) |
| Description | Le sous-texte, par `aria-describedby` |
| Prix barré | `<s>` avec les mots du bloc `prix_reference` en `sr-only` : « au lieu de 99 MAD ». Même procédé que `ActionBarTotal.tsx:56` |
| Vignette | `alt=""` (décor). Le bloc `image_alt` ne sert que si l'image porte une information que le titre ne dit pas |
| Case dessinée, coche, filet | `aria-hidden="true"` |
| `bascule_duo` | `<fieldset>` + `<legend class="sr-only">` (bloc `option_legende`) + deux `<input type="radio" name="ups-…">` chacun dans son `<label>` |

Lecture attendue (VoiceOver, français, **non testée**) : « Un 2e kit pour maman ou ma sœur, plus 59 MAD, au lieu de 99 MAD. Même colis, même livraison. Case à cocher, non cochée. »

### Annonces (4.1.3)

| Moment | Texte annoncé | Fréquence |
|---|---|---|
| Coche | `annonce.ajout` + libellé existant `addressV2.totalLabel` + total livré : « 2e kit ajouté. Total à la réception : 178 MAD. » | Une fois |
| Décoche | `annonce.retrait` + idem : « 2e kit retiré. Total à la réception : 119 MAD. » | Une fois |
| Appuis rapprochés | Seul l'état final est annoncé, 400 ms après le dernier appui | Une fois |
| Apparition de la carte | Rien | — |
| Code promo saisi ou retiré, case cochée (E16b) | `annonce.prix_change` + libellé du total + total livré : « Prix du 2e kit mis à jour. Total à la réception : 318 MAD. » La case reste cochée | Une fois |
| Code promo saisi ou retiré, case non cochée | Rien | — |
| Enregistrement, échec d'enregistrement | Rien | — |
| Ligne refusée (E19) | Rien pendant le renvoi. Au remerciement, `merci.indisponible` est dans l'en-tête `role="status"` : lue avec le titre (AR10) | Une fois |
| Rechargement avec case cochée | Rien | — |

- La zone `aria-live="polite" aria-atomic="true"` appartient à `UpsellSlot`. Elle est toujours dans le DOM, vide au repos, présente à toutes les largeurs.
- Le texte de la carte qui change (`titre` → `titre_coche`) n'est **pas** dans une zone vivante : sinon la coche serait annoncée deux fois.
- La zone existante de `AddressStepV2.tsx:412-416` est figée sur le montant du moment où le bouton est apparu ([integration-etape2.md](integration-etape2.md) §2, écart 4).
- Registre : la carte est en arabe standard adressé à une femme, comme `addressV2.totalLabel` (« المجموع عند الاستلام ») et tout le formulaire. Seuls les bras de test `titre.darija` et `titre.walida` sont en darija. Relecture native toujours requise.

### État sans la couleur (D5, 1.4.1)

Coché se reconnaît à trois signes qui ne sont pas une couleur : la coche dessinée, le texte remplacé, le total changé. `bascule_duo` : rond plein et contour épaissi.

## 3. Contraste

### Méthode

Formule WCAG 2.x (luminance relative, rapport `(L1 + 0,05) / (L2 + 0,05)`), calculée par script sur les jetons de `apps/web/src/styles/tokens.css`, qui font foi (AR13 ; correspondance des noms plus bas). Les couleurs en transparence (encre à 70 %) sont d'abord composées sur le fond. Les 12 combinaisons fond × accent de `regles.yaml` > `D1-style` sont toutes dans [contrastes.csv](contrastes.csv).

### Résultats

Seuils : 4,5 pour le texte, 3,0 pour la case et l'anneau de focus.

| Fond | Titre (encre) | Sous-texte, prix barré | Accent `sauge_profond` | Accent `or_poudre` brut | Accent `encre` |
|---|---|---|---|---|---|
| `ivoire` `#FBF8F1` | 13,48 | 5,24 (encre 70 %) | 5,44 | **2,12** | 13,48 |
| `sable` `#F5EFE3` | 12,48 | 5,07 (encre 70 %) | 5,04 | **1,97** | 12,48 |
| `sauge_pale` `#E0EDE0` | 11,82 | 4,95 (encre 70 %) | 4,77 | **1,86** | 11,82 |
| `rose_poudre` `#F2CECC` | 9,85 | 5,84 (encre **80 %**) | **3,97** | **1,55** | 9,85 |

Coche ivoire sur case remplie : 5,44 (`sauge_profond`), 13,48 (`encre`), **2,12** (`or_poudre`).

### Quatre constats, quatre décisions

| Constat (calculé) | Décision |
|---|---|
| `or_poudre` échoue partout : texte (≤ 2,12), contour de case (≤ 2,12), coche (2,12) | `or_poudre` est un accent de **décor**, jamais du texte (AR17) : filet de 2 px et anneau de vignette. La case passe en encre à 60 % pour le contour (3,45 à 3,92) et en encre pleine pour le remplissage ; le texte d'économie passe en encre. Repli fait par le gabarit, colonne `repli_applique` du CSV |
| Encre à 70 % sur `rose_poudre` : 4,499, sous le seuil | Sur `rose_poudre`, le sous-texte et le prix barré passent à 80 % (5,84) |
| `sauge_profond` sur `rose_poudre` : 3,97. Suffit pour la case (≥ 3), pas pour un texte | Sur `rose_poudre`, le texte d'économie passe en encre (9,85) ; la case reste en `sauge_profond` |
| `gris_sauge` (`--color-border`, encre à 20 %) comme prix barré : 1,44 à 1,47. C'est le rôle que l'annexe A du playbook donne à `.prix-barre` | Refusé pour tout texte (AR17). Le prix barré est en encre à 70 % (D4 : « le prix barré gris doit passer »). `gris_sauge` reste la couleur de la bordure fine, qui est un décor : la carte se reconnaît sans elle |

Avec ces replis, **les 12 combinaisons sont conformes**. Sans eux, 6 sur 12 échouent : les 4 en `or_poudre`, et les 2 autres sur `rose_poudre`. Les colonnes `bordure_gris_sauge_decorative` et `prix_barre_gris_sauge_refuse` du CSV portent le contraste de `--color-border` composé sur le fond.

Autres valeurs calculées :

| Élément | Rapport |
|---|---|
| Survol avec fond assombri de 4 % : sous-texte | 4,61 (`sauge_pale`) à 5,43 : marge trop faible, d'où « le fond ne change pas au survol » |
| Fonds de la charte contre le blanc du formulaire | 1,06 à 1,45 : le fond seul ne délimite pas la carte ; la case (≥ 3,45) le fait |

### Écart entre la charte et le code

Les codes du playbook ne sont **pas** ceux de `apps/web/src/styles/tokens.css`. **Les jetons du code font foi (AR13)** ; les noms de style du dossier (`ivoire`, `sable`…) désignent les jetons de la colonne de droite :

| Playbook | Code en production |
|---|---|
| ivoire `#F7F4EE` | `--color-creme` `#FBF8F1` |
| sable `#EFE9DD` | `--color-creme-warm` `#F5EFE3` |
| sauge très pâle `#E8EDE3` | `--color-sauge-soft` `#E0EDE0` |
| sauge profond `#4A5D4A` | `--color-sauge-dark` `#4F6D52` |
| encre `#2A2E2A` | `--color-encre` `#2C2A28` |
| rose poudré `#E8D5D0` | `--color-petale` `#F2CECC` (proche, pas identique) |
| or poudré `#B8956B` | `--color-champagne` `#C8A876` |
| — (le playbook n'a pas de grenat ; son pop chaud est terracotta `#C28A6E`) | `--color-action` `#8E3F3B` |

Les calculs de ce fichier et de [contrastes.csv](contrastes.csv) portent sur les jetons du code (recalcul du contrôle de cohérence, après AR13 ; le premier calcul portait sur les codes du playbook). `gris_sauge` n'a pas de jeton propre : la bordure fine prend `--color-border` (encre à 20 %). La règle D2 (pas de grenat, `--color-action`) vise la carte seulement ; le total existant garde son comportement (AR13).

## 4. Zones tactiles (D3, 2.5.8)

| Élément | Taille | Seuil |
|---|---|---|
| Carte entière (`<label>`) | 270 × 76 px au plus étroit ; jamais moins de 56 px de haut | 24 × 24 (AA), 44 × 44 (AAA), 56 (D3) |
| Case visible | 24 × 24 px | 24 (D3) |
| Pastille de `bascule_duo` | 131 × 74 px au plus étroit | idem |
| `ligne_discrete` | toute la largeur × 56 px | idem |
| Écart avec la cible voisine (bouton du formulaire) | 12 px + 4 px | pas de chevauchement |

La carte n'est jamais collée au bouton grenat : un appui raté sur la carte ne confirme pas la commande.

## 5. RTL

| Point | Règle | Vérifié |
|---|---|---|
| Direction | Héritée de `WizardShell.tsx:351` ; aucun `dir` posé par la carte, sauf sur les montants | lu |
| Montants | `<bdi dir="ltr">` par `UpsellPrice` ; chiffres latins ; « + » devant | maquette |
| Mise en page | Propriétés logiques seulement | maquette |
| Ordre de lecture | Case, titre, prix, prix de référence, sous-texte : même ordre DOM dans les deux sens | maquette |
| Ponctuation | « ، » et « · » viennent des textes | — |
| Ville et prénom dans un texte arabe | `{{ville}}` rend `cityNameAr` quand il existe ; `{{prenom}}` est isolé par `<bdi>` (un prénom saisi en lettres latines dans une phrase arabe) | décidé |
| Darija | Tous les textes arabes de [textes.csv](textes.csv) sont à relire par une personne native (Q8) | non fait |

## 6. Tests à écrire (lot 11)

| Test | Outil |
|---|---|
| Aucune violation sur les 4 gabarits × 2 états × 2 langues | `jest-axe` |
| Les 12 combinaisons de style recalculées à partir des jetons réellement employés | test unitaire sur `content-lint.ts` (`D4-contraste`) |
| Espace coche, Entrée n'envoie pas le formulaire | Testing Library |
| Une seule annonce après trois appuis rapides | Testing Library, minuteries simulées |
| Hauteur ≤ 76 px (88 pour `carte_photo`) à 360 px, fr et ar, page et panneau | Playwright `chromium-mobile` |

## 7. Non vérifié

- Aucun lecteur d'écran réel (VoiceOver, TalkBack) : les lectures citées sont attendues, pas constatées.
- Aucun agrandissement du texte à 200 % : la carte grandit en hauteur, le plafond de 76 px ne tient plus ; c'est voulu, non testé.
- Le mode contrastes élevés de Windows (la case dessinée doit garder un contour : `forced-colors` à prévoir).
