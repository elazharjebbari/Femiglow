# 04 — Expérience de la cliente

Ce que la cliente voit, touche et entend quand l'encadré « 2e kit » est en service à l'étape 2 de `/kit`. Noms et prix : [referentiel.yaml](../00-cadrage/referentiel.yaml). Règles : [principes.md](../02-principes/principes.md).

## Contenu

| Fichier | Ce qu'il fixe |
|---|---|
| [parcours.md](parcours.md) · [parcours.puml](parcours.puml) | Quand la carte apparaît ; les huit parcours (ne coche pas, coche, décoche, abandonne, erreur réseau, ligne refusée, service coupé, code promo saisi ou retiré) |
| [etats-ecran.csv](etats-ecran.csv) | 29 états : ce que l'on voit, ce qui est annoncé, ce qui est envoyé, le total affiché |
| [gabarits.md](gabarits.md) | Les 4 gabarits : grille, tailles, couleurs, zone tactile, animation, RTL |
| [textes.csv](textes.csv) | 34 clés × 3 langues, colonne `registre` : textes de départ, 11 variantes de titre par langue (dont le bras darija), état coché, annonces, remerciement |
| [integration-etape2.md](integration-etape2.md) | Point d'insertion dans `AddressStepV2.tsx`, les 4 endroits du total, clavier, panneau, remerciement, écarts avec la cartographie |
| [accessibilite.md](accessibilite.md) · [contrastes.csv](contrastes.csv) | Clavier, lecteur d'écran, contraste des 12 combinaisons de style, zones tactiles, RTL |
| [composants.md](composants.md) | Contrat de `UpsellSlot`, `use-upsell`, `UpsellPrice` et des gabarits ; interdits ; tests par pièce |
| [../prototypes/cliente.html](../prototypes/cliente.html) | Maquette cliquable autonome : 4 gabarits, 3 langues, 4 largeurs, 2 scénarios de prix, styles, remerciement, panneau des règles |

## Décisions prises ici

| # | Décision | Où |
|---|---|---|
| 1 | La carte s'ouvre sur `cityKnown`, la même condition que la ligne Livraison et le total. Une fois ouverte, elle ne se referme plus pendant la visite | parcours §1 |
| 2 | Tout est dimensionné pour **270 px** : c'est la largeur réelle du formulaire sur un écran de 360 px en mode page | gabarits §1 |
| 3 | L'état coché ne change pas la hauteur de la carte | gabarits §2.4 |
| 4 | Deux blocs distincts (AR11), `prix` (« +59 MAD ») et `prix_reference` (« au lieu de 99 MAD ») : le montant de référence est barré, ses mots sont lus par le lecteur d'écran | textes.csv, gabarits §3 |
| 5 | Couleurs : `src/styles/tokens.css` fait foi (AR13). `or_poudre` est un accent de décor : il échoue au contraste comme texte et comme contour. Repli automatique en encre. Sous-texte à 80 % sur `rose_poudre`. Prix barré jamais en `gris_sauge` | accessibilite §3 |
| 6 | Un fond teinté **ou** un trait fin, jamais les deux ; `sauge_pale` déconseillé à côté de l'accusé vert | gabarits §2.1 |
| 7 | Une seule source pour les totaux : `useComposedCart()` remplace deux lectures du panier (`AddressStepV2.tsx:116`, `WizardShell.tsx:340`) | integration §2 |
| 8 | L'enregistrement de la coche est invisible : un seul `PATCH` 400 ms après le dernier appui, 2 nouveaux essais, puis un journal. Jamais de roue, jamais de bandeau | parcours P5, composants §3 |
| 9 | Ligne d'upsell refusée à la commande (AR10) : le navigateur retire la ligne et renvoie la commande une fois, sans rien demander ; le remerciement dit « 1 kit. Le 2e n'était plus disponible. » | parcours P6 |
| 10 | Rupture connue pour 2 unités : la carte ne s'affiche pas. Jamais de carte grisée | etats E20 |
| 11 | Remerciement : une ligne « 2 kits · 158 MAD + livraison » dans l'en-tête, seulement si la commande porte le 2e kit (AR16) | integration §6 |
| 16 | Le total change sans animation ; seule la carte s'anime (AR14) | gabarits §2.5 |
| 17 | Le bras est tiré par le serveur à l'entrée de l'étape 2 ; sans réponse en 1,5 s, pas de carte (AR01) | parcours §1 |
| 12 | Entrée ne fait rien sur la case ; Espace coche | accessibilite §1 |
| 13 | `bascule_duo` est un groupe de deux boutons radio, « 1 kit » choisi d'avance ; le prix par kit n'est jamais arrondi (79) | gabarits §5 |
| 14 | Aucun gabarit de la v1 n'a de détail dépliable : `upsell_details_open` n'est émis nulle part | gabarits §7 |
| 15 | L'exposition se mesure en retranchant la barre fixe et le clavier | integration §3, composants §3 |

## Noms ajoutés au référentiel

| Nom | Nature |
|---|---|
| `useComposedCart` | Second export de `use-upsell.ts` |
| `titre`, `prix`, `prix_reference`, `assurance`, `titre_coche`, `detail_coche`, `option_un`, `option_deux` | Blocs de `upsell_presentation.content` du référentiel (`prix_reference` : AR11) |
| `option_legende`, `option_un_detail`, `option_deux_detail`, `image_alt` | Blocs ajoutés, propres à `bascule_duo` et `carte_photo` ; à faire entrer au référentiel |
| `annonce.ajout`, `annonce.retrait`, `merci.indisponible`, `merci.contenu`, `recap.ligne_duo` | Textes fixes, à ranger dans le dictionnaire du formulaire (section `upsell`) |
| `upsell_unavailable` | Code de refus de la ligne d'upsell (409), défini dans `07-prix-commande/erreurs.csv` |
| `upsell.patch_failed`, `upsell.line_refused`, `upsell.media_failed`, `upsell.template_unknown`, `upsell.render_failed`, `upsell.hidden_stock`, `upsell.content_missing` | Journaux |
| `data-upsell-state`, `data-upsell-sync`, `data-upsell-viewed`, `data-testid="wizard-upsell"`, `data-testid="wizard-thankyou-upsell"` | Attributs de test |

## Contradictions relevées

| # | Constat | Détail |
|---|---|---|
| 1 | Le formulaire écrit « MAD » en français et en anglais ; le brief emploie un autre sigle | Tranché par AR12 : la devise du formulaire (« MAD », « درهم »), jamais en dur dans un texte |
| 2 | Les codes couleur du playbook ne sont pas ceux de `tokens.css` ; le playbook n'a pas de grenat | Tranché par AR13 : `tokens.css` fait foi ; contrastes recalculés (accessibilite §3) |
| 3 | Le total de la barre passe déjà en grenat quand la remise atteint 30 % : « grenat réservé au bouton » (D2) est faux pour le total | Tranché par AR13 : D2 vise la carte seulement |
| 4 | « Le prix ne s'anime pas » (`ActionBarTotal.tsx:21`) contre « le total glisse » (D6) | Tranché par AR14 : le total ne s'anime pas |
| 5 | Le bouton de la barre ne porte pas de montant ; la maquette des trois propositions en montre un | integration §2, écart 1 |
| 6 | Sur mobile, le total n'est visible qu'à un endroit à la fois : « aux quatre endroits » n'est vrai que sur tablette | Tranché par AR15 : partout où il est affiché à ce moment-là |
| 7 | L'annonce existante n'existe ni sur bureau ni sans adresse, et relirait le total à chaque coche | integration §2, écarts 3 et 4 |
| 8 | `regles.yaml` > `B1-supplement` exige `{{prix}}` dans le **titre** ; le titre de départ de la proposition ne l'a pas (le prix est dans son propre bloc). La règle porte sur « le bloc titre ou le bloc prix » | textes.csv : avertissements attendus sur les titres sans `{{prix}}` pris isolément |
| 9 | `regles.yaml` > `D1-style` n'interdisait pas « fond teinté + bordure », que D1 interdit | Corrigé dans `regles.yaml` (AR17) |
| 10 | `ThankYouStep.tsx` n'affiche aucun contenu de commande aujourd'hui : E4 est un ajout | AR16 : une seule ligne ajoutée |
| 11 | Le prix barré du total (`checkoutReferenceCents`) n'inclut pas le prix de référence du 2e kit | integration §2, écart 9 |

## Registre de l'arabe

Les textes arabes sont alignés sur le site existant (`apps/web/src/lib/checkout/i18n/locales/ar.ts`, `apps/web/messages/ar.json`) : arabe standard adressé à une femme, pas le darija. Colonne `registre` de `textes.csv`. Deux titres restent en darija et servent de bras de test : `titre.darija` (la phrase exacte du brief) et `titre.walida`. Deux kits s'écrivent au duel (« كيتان ») : aucun texte arabe n'emploie `{{nb_kits}}`. **Relecture native toujours requise avant la mise en ligne (Q8).**

## Prix (AR27, AR28, AR30)

Avec un code promo : +59 MAD, 99 barré, économie 40, total 158, 79 MAD le kit. Sans code : +99 MAD, 199 barré, économie 100, total 298, 149 MAD le kit. Aucun texte ne suppose 59 : tout passe par les variables. Code saisi ou retiré à l'étape 2 : parcours P8, états E16 et E16b, annonce `annonce.prix_change`.

## Vérifié par script

- `textes.csv` : 102 lignes, 11 colonnes partout (colonne `registre` ajoutée) ; chaque texte passé aux règles `contenu` de `regles.yaml` (exclamation, emoji, majuscules, mots interdits lus dans le fichier, tournure négative, longueurs avec « MAD », variables permises) : **0 erreur bloquante**. Titre le plus long : 35 caractères rendus.
- `etats-ecran.csv` : 28 lignes, 10 colonnes partout.
- `contrastes.csv` : formule WCAG sur les jetons de `tokens.css` (AR13 ; recalculé par le contrôle de cohérence, le script reproduit d'abord à l'identique l'ancien tableau sur les codes du playbook), 12 combinaisons, toutes conformes avec les replis.
- `prototypes/cliente.html` : aucune référence externe ; syntaxe du script contrôlée ; chargé hors ligne dans Chrome sans interface avec un scénario automatique (ville, 4 gabarits × 3 langues × 4 largeurs, 10 titres, coche, décoche, adresse, scénario sans code, styles, confirmation, remerciement, remise à zéro) : **0 erreur de script**. Hauteurs mesurées reportées dans gabarits.md.

## Non vérifié

- Aucun rendu du vrai composant, aucun test, aucun téléphone, aucun lecteur d'écran.
- L'arabe (standard, et les deux bras en darija) : proposition à faire relire par une personne native (Q8), y compris l'ordre « nombre, devise » des montants isolés de gauche à droite.
- `parcours.puml` n'a pas été rendu (pas de PlantUML ici) ; blocs `if` / `endif` et accolades comptés par script.
- Le corps exact de `PATCH …/upsell` et les codes de refus sont fixés par `07-prix-commande/` ; la forme de ce que la page passe au formulaire reste à écrire au développement.
- Le stock lu côté navigateur permet-il de savoir qu'il reste moins de 2 unités (état E20) : `GET /api/checkout/stock/[variantId]` n'a pas été relu.
