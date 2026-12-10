# L'éditeur de présentation

Route : `/admin/upsell/presentations/[id]`. C'est la pièce maîtresse de la personnalisation (D18) : une présentation = un gabarit + des blocs de texte par langue avec variables + un média + un style choisi dans la charte.

Fiche d'écran : [ecrans/presentation-editeur.md](ecrans/presentation-editeur.md). Maquette qui fonctionne : [prototypes/admin.html](../prototypes/admin.html), onglet « Présentations ».

## 1. Principe

Trois colonnes, toujours visibles ensemble sur un écran d'ordinateur : **ce que j'écris**, **ce que la cliente voit**, **ce que les principes en disent**. Aucun bouton « Aperçu », aucun bouton « Vérifier » : les deux réagissent à chaque frappe.

| Colonne | Largeur | Contenu |
|---|---|---|
| Contenu | 380 px | gabarit, textes, image, style |
| Aperçu | reste | téléphone, avec ses bascules |
| Conformité | 300 px | erreurs, avertissements, mesures |

Sous 1 100 px de large, la conformité passe sous l'aperçu. Sous 768 px, trois onglets (Contenu, Aperçu, Conformité) avec un compteur d'erreurs sur le troisième.

## 2. Modules

| Module | Fichier | Rôle | Pur |
|---|---|---|---|
| Rendu des textes | `src/lib/upsell/content.ts` | remplace les variables, isole les montants (`<bdi dir="ltr">`) | oui |
| Contrôles | `src/lib/upsell/content-lint.ts` | applique `regles.yaml` ; rend `{id, niveau, bloc, langue, message}[]` | oui |
| Gabarits | `src/components/checkout/upsell/templates/*.tsx` | **les mêmes composants** que sur le site : l'aperçu n'est pas une imitation | — |
| Éditeur | `src/components/admin/upsell/PresentationEditor.tsx` | état du formulaire, enregistrement | — |
| Aperçu | `src/components/admin/upsell/PhonePreview.tsx` | cadre téléphone, bascules | — |
| Conformité | `src/components/admin/upsell/CompliancePanel.tsx` | affichage des résultats | — |

`content.ts` et `content-lint.ts` sont importés tels quels par le navigateur et par le serveur (BO-05). Un test vérifie qu'un même contenu donne le même résultat des deux côtés.

## 3. Choix du gabarit

Quatre cartes radio, chacune avec un mini-dessin et une phrase (`upsell_presentation.template`) :

| Gabarit | Libellé | Phrase | Blocs |
|---|---|---|---|
| `carte_case` | Carte à cocher | Une carte, une case, deux lignes. Le point de départ. | titre, prix, prix de référence, assurance, titre coché, détail coché |
| `carte_photo` | Carte avec photo | La même, avec une vignette de 56 px. | les mêmes + image obligatoire |
| `bascule_duo` | Bascule duo | Deux pastilles « 1 kit » / « 2 kits ». | option 1, option 2 (et leurs détails), prix, prix de référence |
| `ligne_discrete` | Ligne discrète | Une ligne avec case, sans cadre. | titre, prix, prix de référence, titre coché |

Changer de gabarit garde les textes des blocs communs. Les blocs que le nouveau gabarit n'affiche pas sont conservés en base et signalés (« conservé, non affiché »).

L'emplacement (`placement`) est affiché en lecture seule : « Étape 2, avant le bouton » (`step2_inline`, seul emplacement de la v1).

## 4. Blocs de texte par langue

### 4.1 Forme rangée

`upsell_presentation.content` :

```json
{
  "fr": {
    "titre": "Un 2e kit pour maman ou ma sœur",
    "prix": "+{{prix}}",
    "prix_reference": "au lieu de {{prix_reference}}",
    "assurance": "Même colis, même livraison.",
    "titre_coche": "2e kit ajouté · vous économisez {{economie}}",
    "detail_coche": "{{nb_kits}} kits · {{total}} + livraison"
  },
  "ar": { "titre": "…", "prix": "…", "prix_reference": "…", "assurance": "…", "titre_coche": "…", "detail_coche": "…" }
}
```

Clés de blocs (référentiel > `blocs_de_contenu`, AR11) : `titre`, `prix`, `prix_reference`, `assurance`, `titre_coche`, `detail_coche`, `option_un`, `option_deux`. `prix` (le supplément) et `prix_reference` (« au lieu de … », montant barré) sont **deux blocs distincts**. Blocs propres à un gabarit, ajoutés par `04-experience-cliente/` : `option_legende`, `option_un_detail`, `option_deux_detail` (`bascule_duo`), `image_alt` (`carte_photo`). Les mêmes clés servent dans `04-experience-cliente/` et `06-donnees/`.

**Devise (AR12).** Aucun bloc n'écrit la devise. Les variables de prix arrivent déjà formatées par le formateur de prix du formulaire : « 59 MAD » en français, « 59 درهم » en arabe. Un bloc qui contient « MAD », « dirham », « درهم » ou l'ancien sigle du brief en dur est refusé (`AR12-devise`).

### 4.2 Saisie

- Deux onglets de langue : « Français » et « العربية ». L'onglet arabe passe le champ en `dir="rtl"`. Une pastille ambre sur l'onglet tant qu'un bloc obligatoire y est vide (`LANGUES`).
- Bouton « Voir les deux langues » : affiche français et arabe côte à côte, bloc par bloc, pour traduire sans changer d'onglet.
- Chaque champ est une zone de texte d'une ligne (deux pour l'assurance). Entrée ne crée pas de saut de ligne.
- Compteur sous le champ : « 41 / 60 ». Il compte le texte **après remplacement** des variables par les valeurs d'exemple (règle `C7`). Il passe en rouge au-delà de la limite.
- Limites : titre et titre coché 60 ; assurance et détail coché 70 ; prix et prix de référence 40 chacun (limite propre à l'éditeur, pour tenir sur une ligne à 360 px) ; options 14.
- Rappel fixe sous l'onglet arabe : « L'arabe est à faire relire par une personne native avant la mise en ligne. » (Q8). Registre attendu : arabe standard adressé à une femme, comme le site ; le darija est réservé aux bras de test. Les textes arabes n'emploient pas `{{nb_kits}}` : deux kits s'écrivent « كيتان ». Une case « Relu par une personne native » est enregistrée dans `content.ar._relu` (`{par, le}`) ; non cochée, elle produit un avertissement à la publication, pas un blocage.
- L'anglais n'a pas d'onglet : côté commande, l'anglais affiche le français (référentiel, périmètre).

### 4.3 Variables

Sous le champ actif, une rangée de pastilles cliquables. Un clic insère la variable à la position du curseur. Taper `{{` ouvre la même liste en saisie semi-automatique.

| Variable | Libellé de la pastille | Valeur d'exemple, avec code promo | Sans code promo |
|---|---|---|---|
| `{{prix}}` | Supplément | 59 MAD | 99 MAD (AR28) |
| `{{prix_reference}}` | Prix de référence | 99 MAD | 199 MAD (AR19, AR30) |
| `{{economie}}` | Économie | 40 MAD | 100 MAD |
| `{{total}}` | Total hors livraison | 158 MAD | 298 MAD |
| `{{prix_par_kit}}` | Prix par kit | 79 MAD | 149 MAD |
| `{{nb_kits}}` | Nombre de kits | 2 | 2 |
| `{{ville}}` | Ville | Casablanca | Casablanca |
| `{{prenom}}` | Prénom | Salma | Salma |

- Les valeurs de prix viennent de l'offre de la présentation, pas d'une liste fixe : changer l'offre change l'aperçu. Elles sont montrées formatées, devise comprise (« MAD » en français, « درهم » en arabe, AR12) ; le prix par kit n'est jamais arrondi.
- `{{prenom}}` et `{{ville}}` peuvent manquer chez une vraie cliente. L'éditeur montre, sous le champ qui les emploie, la phrase **sans** la valeur (« , un 2e kit pour votre maman » → repli : le bloc s'affiche sans la variable et sans la ponctuation orpheline). Si le repli donne une phrase bancale, c'est à l'auteur de le voir : une bascule « Prénom inconnu » existe dans l'aperçu.
- `{{taux_prise}}` n'est pas proposé tant que la règle `C9-preuve-sociale` n'est pas remplie ; la pastille est grisée avec la raison (« taux mesuré : 11 % sur 30 jours ; il faut 20 % et 200 commandes »).
- Une variable inconnue (`{{remise}}`) est soulignée en rouge dans le champ : erreur `VARIABLES`.
- Dans le champ, les variables sont surlignées (fond `stone-100`, police à chasse fixe) pour se distinguer du texte.

## 5. Image

Seulement pour `carte_photo` (obligatoire) ; masquée pour les autres gabarits.

| Élément | Règle |
|---|---|
| Source | la médiathèque existante (`/admin/media`), par un sélecteur en fenêtre ; pas de téléversement direct ici |
| Rangement | `upsell_presentation.media_id` |
| Contrôle `D9-image` (avertissement) | carrée, 168 px de côté au moins, 40 Ko au plus |
| Texte de remplacement | vide par défaut (image décorative) ; champ facultatif par langue |
| Rendu | 56 px, coins arrondis, à gauche en français, à droite en arabe |
| Rappel | « Deux kits ou une main qui offre. Pas de visage plein cadre. » (D9) |

Sélecteur de médiathèque : réutilisation supposée du composant existant (non lu).

## 6. Style

Liste fermée (`D1-style`, `D2-grenat`). Aucun champ de couleur libre, aucun code hexadécimal.

| Réglage | Choix | Rangé dans `style` |
|---|---|---|
| Fond | ivoire · sable · sauge pâle · rose poudré | `fond` : `ivoire`, `sable`, `sauge_pale`, `rose_poudre` |
| Bordure | aucune · fine · pointillés | `bordure` : `aucune`, `fine`, `pointilles` |
| Accent (case cochée, prix) | sauge profond · or poudré · encre | `accent` : `sauge_profond`, `or_poudre`, `encre` |

- Pastilles rondes avec le nom sous chacune (pas la couleur seule).
- `D1` : « un seul trait distinctif » (AR17). Dès que le fond n'est pas ivoire, la bordure est verrouillée sur « aucune », avec la mention « Fond et bordure ensemble : un seul trait suffit. » ; par l'API, la combinaison est refusée par la règle bloquante `D1-style`.
- Or poudré : décor seulement (filet, anneau de vignette), jamais du texte ; avec cet accent, la case et le texte d'économie passent en encre. Le prix barré n'est jamais en gris-sauge (AR17).
- Couleurs : jetons de `src/styles/tokens.css` (AR13).
- Une combinaison fond × accent dont le contraste est insuffisant (`D4-contraste`) est grisée dans le choix, avec le ratio en info-bulle. On ne peut pas la choisir.
- `ligne_discrete` : fond et bordure verrouillés sur « aucune ».

## 7. Aperçu téléphone

### 7.1 Ce qui est montré

Un cadre de téléphone qui contient **l'étape 2 réduite à l'essentiel** : en-tête de l'étape, champ ville rempli, champ adresse, l'encadré, la barre du bas avec le total et le bouton grenat. L'encadré se juge à côté du bouton (R7), pas seul sur fond blanc.

### 7.2 Bascules

| Bascule | Valeurs | Effet |
|---|---|---|
| Langue | FR · AR | textes, sens d'écriture, place de la case |
| État | Décochée · Cochée | blocs affichés, total de la barre et du bouton |
| Code promo | Avec code · Sans code | valeurs d'exemple des variables (tableau §4.3), total |
| Largeur | 360 · 390 px | largeur réelle du cadre |
| Prénom | Connu · Inconnu | seulement si `{{prenom}}` ou `{{ville}}` est utilisé |

- L'aperçu est **cliquable** : toucher la carte la coche, avec l'animation réelle (D6). La bascule « État » suit.
- Bouton « Tout voir » : planche des huit combinaisons (2 langues × 2 états × 2 largeurs) côte à côte, pour une relecture d'un seul regard avant publication.
- Sous le cadre : « Hauteur repliée : 74 px sur 76 » (mesure réelle du rendu à 360 px, règle `A3-hauteur`).
- Mention fixe : « Valeurs d'exemple. Le total réel dépend de la ville et du code de la cliente. »

### 7.3 Aperçu du serveur

Avant la publication, et sur demande (« Vérifier avec le serveur »), l'éditeur appelle `POST /api/admin/upsell/preview` avec le contenu en cours. Le serveur rend avec le même code et renvoie le HTML et les résultats de conformité. Une différence entre les deux rendus est un défaut à signaler (journal `upsell.admin.preview_mismatch`), pas un cas normal.

## 8. Panneau de conformité

Branché sur [regles.yaml](../02-principes/regles.yaml), sections `contenu` et `forme`.

### 8.1 Lecture

```
✕ 2 erreurs — publication impossible
  C6-exclamation   Titre (FR)     Pas de point d'exclamation.            [Aller au champ]
  C7-longueur-titre Titre (AR)    64 caractères ; 60 au plus.            [Aller au champ]
▲ 1 avertissement
  B9-assurances    Assurance (FR) Citez le colis, la livraison ou le paiement à la livraison.
✓ 17 règles respectées                                                    [Détail ▸]
Mesures : hauteur repliée 74 / 76 px · contraste texte 9,1 · contour de case 3,4
```

- Trois groupes, dans cet ordre : erreurs (bloquant), avertissements, règles respectées (repliées).
- Chaque ligne : identifiant de la règle, bloc et langue, message d'une phrase, lien « Aller au champ » qui place le curseur.
- L'identifiant est un lien vers le principe (`principes.md`, ancre du numéro) : on sait pourquoi.
- Le champ fautif porte un liseré rouge (erreur) ou ambre (avertissement) et le message sous le champ.
- Signes et mots, pas la couleur seule : ✕ « erreur », ▲ « avertissement », ✓ « respectée ».
- Délai : 150 ms après la dernière frappe.

### 8.2 Règles et messages

| Règle | Niveau | Message de l'éditeur |
|---|---|---|
| `C6-exclamation` | bloquant | Pas de point d'exclamation. |
| `C6-emoji` | bloquant | Pas d'emoji ni de pictogramme. |
| `C6-majuscules` | bloquant | Pas de mot entier en majuscules (« *MOT* »). |
| `C6-mots-interdits` | bloquant | Le mot « *mot* » n'est pas dans la voix de la maison. |
| `C5-negatif` | bloquant | Le libellé de la case doit être affirmatif. |
| `C7-longueur-titre` | bloquant | *n* caractères ; 60 au plus. |
| `C7-longueur-sous-texte` | bloquant | *n* caractères ; 70 au plus. |
| `C9-preuve-sociale` | bloquant | Le taux de prise mesuré ne permet pas encore de l'afficher. |
| `R3-rarete` | bloquant | Pas de durée ni de quantité restante. |
| `LANGUES` | bloquant | Le bloc *bloc* est vide en *langue*. |
| `VARIABLES` | bloquant | La variable *{{x}}* n'existe pas. |
| `AR12-devise` | bloquant | N'écrivez pas la devise : elle vient avec le montant. |
| `D1-style`, `D2-grenat` | bloquant | Style hors de la charte. (ne peut arriver que par l'API) |
| `D3-cible` | bloquant | Zone tactile de *n* px ; 56 au moins. |
| `D4-contraste` | bloquant | Contraste de *x* ; 4,5 au moins. |
| `C3-cadeau-remise` | avertissement | Le titre parle à la fois de cadeau et de remise : la remise dévalue le geste. |
| `B1-supplement` | avertissement | Le titre ou le bloc prix n'affiche pas le supplément ({{prix}}). |
| `B2-reference` | avertissement | L'offre a un prix de référence : montrez-le ou montrez l'économie. |
| `B9-assurances` | avertissement | Citez le colis, la livraison ou le paiement à la livraison. |
| `A3-hauteur` | avertissement | Hauteur repliée de *n* px ; 76 au plus (88 avec photo). |
| `D9-image` | avertissement | Image de *n* px, *k* Ko ; carrée, 168 px et 40 Ko au plus. |

`B1-supplement` : dans le gabarit de départ le supplément est dans le bloc `prix`, voisin immédiat du titre. L'éditeur accepte `{{prix}}` dans le titre **ou** dans le bloc prix, comme `regles.yaml`.

### 8.3 Publication

- Une erreur : le bouton « Publier » est désactivé et dit pourquoi (« 2 erreurs à corriger »).
- Des avertissements seulement : publication possible ; ils sont listés dans la confirmation. Ils ne sont pas rangés en base : ils se recalculent à l'affichage.
- Le serveur refait tous les contrôles à `POST …/publish`. En échec : 422 `upsell_content_lint_failed` avec la liste, affichée dans le même panneau.

## 9. Versions et publication

| État | Modifiable | Utilisable comme bras |
|---|---|---|
| Brouillon | oui | non |
| Publiée | non (figée, F8) | oui |
| Archivée | non | non (les bras passés qui la visent restent lisibles) |

- **Enregistrement.** Automatique 2 s après la dernière frappe, et à la sortie d'un champ. `PATCH` porte `updatedAt` lu ; un écart renvoie 409 `upsell_stale_version`.
- **Publier** (`POST …/publish`, droit `publish`). Contrôles serveur, puis `status = 'published'`. Ligne d'audit `upsell.presentation.publish`.
- **Nouvelle version.** Depuis une présentation publiée, « Créer la version *N+1* » duplique la ligne en brouillon : même `offer_id`, même `name`, `version = N + 1` (BO-03). L'ancienne reste publiée et continue de servir ses bras.
- **Historique.** Menu « Versions » dans l'en-tête : v1, v2, v3 avec date, auteur, état, « utilisée par ». Chaque version s'ouvre en lecture seule. « Comparer avec la version précédente » montre les deux aperçus côte à côte et la liste des blocs changés.
- **Remplacer dans une expérience.** Une nouvelle version ne remplace jamais d'elle-même la version servie. Dans une expérience en cours, on ajoute un nouveau bras (F8) ; dans un brouillon d'expérience, on choisit la version voulue.
- **Lignée.** Chaque nouvelle version porte `source_presentation_id` = la version dont elle est issue (référentiel > `versions_de_presentation`) ; une variante dupliquée porte de même sa source. La lignée se lit en remontant ce lien, pas par le nom.

## 10. Dupliquer pour créer une variante

But : passer du bras A au bras C en changeant une phrase, sans tout ressaisir.

1. « Dupliquer en variante » (éditeur ou liste). Fenêtre : nom de la variante (prérempli « *nom* — variante »), offre (la même par défaut ; une autre offre du même type est permise, pour tester 59 contre 60).
2. `POST /api/admin/upsell/presentations {duplicateFrom, name, offerId}` → brouillon, version 1.
3. L'éditeur s'ouvre avec un bandeau : « Variante de *Maman ou sœur* v2. Les blocs modifiés sont marqués. » Un point marque chaque bloc qui diffère de la source ; « Voir l'original » l'affiche sous le champ.
4. Rappel F3 sous le bandeau : « Une variante utile change une seule chose, et la change nettement. »

La variante est indépendante : modifier la source ensuite ne la touche pas.

## 11. Accessibilité et clavier

| Sujet | Règle |
|---|---|
| Champs | chaque champ a un libellé visible ; le compteur est lié par `aria-describedby` |
| Conformité | région `aria-live="polite"` : annonce « 1 erreur, 1 avertissement » quand le compte change, pas à chaque frappe |
| Gabarits, style | groupes de boutons radio, flèches du clavier |
| Raccourcis | `Ctrl/⌘ + S` enregistrer ; `Ctrl/⌘ + Entrée` publier (ouvre la confirmation) |
| Aperçu | l'encadré de l'aperçu est atteignable au clavier, comme sur le site |

## 12. Journaux et erreurs

| Événement | Journal serveur | Audit |
|---|---|---|
| Enregistrement | `upsell.admin.presentation.save` | — |
| Publication | `upsell.admin.presentation.publish` | `upsell.presentation.publish` |
| Refus de conformité | `upsell.admin.presentation.lint_failed` (règles en échec) | — |
| Duplication | `upsell.admin.presentation.duplicate` | `upsell.presentation.create` |
| Archivage, suppression | `upsell.admin.presentation.archive` / `.delete` | idem |

## 13. Tests attendus

| Test | Vérifie |
|---|---|
| `content-lint.test.ts` | chaque règle de `regles.yaml` : un cas qui passe, un cas qui échoue, en français et en arabe |
| `content.test.ts` | remplacement, variable absente, isolement des montants en arabe |
| `PresentationEditor.test.tsx` | une frappe met à jour l'aperçu et la conformité ; « Publier » désactivé avec une erreur ; insertion d'une variable au curseur |
| `PhonePreview.test.tsx` | huit combinaisons rendues ; `dir="rtl"` en arabe |
| route `publish` | 422 avec erreurs ; 409 sur une présentation déjà publiée ; 403 sans `publish` |
| parité | même contenu, mêmes résultats de conformité dans le navigateur et sur le serveur |
