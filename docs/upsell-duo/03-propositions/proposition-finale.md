# 03 — Proposition retenue : « l'encadré vivant » et « l'atelier Upsell »

Noms, prix et décisions : [referentiel.yaml](../00-cadrage/referentiel.yaml). Règles : [principes.md](../02-principes/principes.md).

## 1. En une phrase

À l'étape 2 de `/kit`, une carte discrète propose un 2e kit pour une proche, à 59 MAD avec un code promo et 99 MAD sans ; un appui l'ajoute à la même commande, le total change partout, l'équipe le voit dans la fiche et sur la carte Trello ; dans l'admin, un atelier permet de créer d'autres offres et d'autres écrans, de les mettre en concurrence, et de laisser le système garder le meilleur.

## 2. Côté cliente

### 2.1 Ce qu'elle voit

| Moment | Écran |
|---|---|
| Entrée à l'étape 2 | Rien de visible : le serveur tire le bras de la fiche (AR01). Sans réponse en 1,5 s, pas de carte |
| Étape 2, ville choisie | La carte apparaît sous le bloc adresse, au-dessus du bouton. Deux lignes : « Un 2e kit pour maman ou ma sœur » · « +59 MAD » avec « 99 MAD » barré · « Même colis, même livraison. » |
| Elle touche la carte | La coche se dessine (300 ms). La carte devient : « 2e kit ajouté · vous économisez 40 MAD » · « 2 kits · 158 MAD + livraison ». Le total change partout où il est affiché à ce moment-là (récapitulatif, barre d'action, bouton en ligne), sans animation : seule la carte s'anime (AR14, AR15). Un lecteur d'écran annonce le nouveau total une fois. |
| Elle retouche la carte | Retour à l'état de départ, sans message. |
| Elle confirme | Une seule commande. Le remerciement ajoute une seule ligne : « 2 kits · 158 MAD + livraison » (AR16). Si le 2e kit n'est plus vendable à cet instant, la commande part avec un kit, sans rien demander : « 1 kit. Le 2e n'était plus disponible. » (AR10) |
| Elle abandonne | La fiche garde « 2e kit coché » et le panier à 158 MAD. |
| Elle ne touche à rien | Tout se passe comme aujourd'hui. |

### 2.2 Ce qui rend la carte « vivante »

- **Elle répond.** L'état coché n'est pas une case noircie : c'est un autre texte, qui confirme et qui chiffre le gain (B5).
- **Elle s'adapte.** Les textes sont des gabarits avec variables : `{{prix}}`, `{{economie}}`, `{{total}}`, `{{prix_par_kit}}`, `{{ville}}`, `{{prenom}}`. « Fatima, un 2e kit pour votre maman » est une variante possible, pas un développement.
- **Elle change de forme sans code.** Quatre gabarits dès la version 1 : `carte_case` (départ), `carte_photo` (avec vignette), `bascule_duo` (les deux pastilles de la proposition B, placées au même endroit), `ligne_discrete` (une ligne, pour mesurer ce que vaut le cadre).
- **Elle reste à sa place.** 76 px repliée, aucune couleur vive, jamais le grenat du bouton (R7, D2).

### 2.3 Les textes de départ

| Bloc | Français | Arabe (`/ar/kit`), registre du site |
|---|---|---|
| Titre | Un 2e kit pour maman ou ma sœur | كيت ثانٍ لوالدتكِ أو لأختكِ |
| Prix (`prix`) | +`{{prix}}` → « +59 MAD » | +`{{prix}}` → « +59 درهم » |
| Prix de référence (`prix_reference`, bloc distinct : AR11) | au lieu de `{{prix_reference}}` → « au lieu de 99 MAD » | بدل `{{prix_reference}}` → « بدل 99 درهم » |
| Assurance | Même colis, même livraison. | في نفس الطلب، بنفس التوصيل. |
| Titre coché | 2e kit ajouté · vous économisez `{{economie}}` (40 MAD) | أُضيف الكيت الثاني · وفّرتِ `{{economie}}` (40 درهم) |
| Détail coché | `{{nb_kits}}` kits · `{{total}}` + livraison (2 kits · 158 MAD) | كيتان · `{{total}}` + التوصيل (كيتان · 158 درهم) : duel, sans `{{nb_kits}}` |

Les textes n'écrivent jamais la devise : les variables de prix arrivent déjà formatées avec la devise du formulaire, « MAD » en français, « درهم » en arabe (AR12, question Q13). Les montants d'exemple sont ceux du cas « avec code » ; sans code promo, les mêmes textes rendent « +99 MAD », « au lieu de 199 MAD », économie 100 MAD, total 298 MAD (AR28, AR30). L'arabe suit le registre du site existant : arabe standard adressé à une femme (« والدتكِ », « الطلب », « الدفع عند الاستلام »), pas le darija. La phrase du brief (« زيدي كيت تاني لماماك ولا ختك ») devient un bras de test `titre.darija`. Relecture native toujours requise avant la mise en ligne (Q8). Prix : 59 MAD retenu (AR27).

### 2.4 Premières variantes à mettre en concurrence

| Bras | Gabarit | Ce qu'il teste |
|---|---|---|
| Témoin | — | Rien n'est affiché |
| A | `carte_case` | Le brief : « pour maman ou ma sœur », +59 MAD |
| B | `carte_photo` | La même, avec la vignette de deux kits |
| C | `carte_case` | Destinataire ouvert : « Un 2e kit, pour vous ou pour offrir » |

Ensuite seulement : un bras « darija » (le titre du brief contre le texte standard), 59 contre 60, prix par kit, `bascule_duo`. Pas plus de trois encadrés à la fois (F3).

## 3. Côté commande

| Sujet | Règle retenue |
|---|---|
| Forme | Une ligne de plus dans la même commande : même SKU, `line_kind = 'upsell'`, nom « Kit duo », 59 MAD avec un code promo ou 99 MAD sans, prix de référence = prix net du kit que la cliente paie, 99 ou 199 MAD (D02, AR19, AR27, AR28) |
| Prix | Deux prix portés par l'offre : 99 MAD sans code, 59 MAD quand un code promo valide est appliqué (AR28, qui remplace D03). Le serveur choisit d'après le code réellement validé ; un crédit de fidélité ne compte pas comme un code ; saisir ou retirer un code à l'étape 2 met la carte à jour aussitôt. GLOW99 retire 100 MAD sur le kit principal, rien sur la ligne d'upsell (remise plafonnée au total des lignes principales, AR06) |
| Contrôle | Devis signé par le serveur pour la ligne d'upsell ; recalcul à la commande ; écart refusé (D04) |
| Livraison | Inchangée |
| Stock | Deux unités sorties du même SKU. 2e kit invendable à la commande : le serveur réserve d'abord les lignes principales et répond 409 `upsell_unavailable` ; la commande d'un kit repart seule (AR10) |
| Doublon | Même téléphone, même kit, moins de 30 minutes : même commande, avec ou sans 2e kit (D15 ; l'empreinte ne compte plus que les lignes principales, AR07) |
| Carte Trello | `quantity: 2`, `product_name: "Pack FemiGlow + Kit duo"`, `total_price` à jour, note « upsell:duo-maman +59 MAD », `product_variant` gardé de la ligne principale. Aucun champ nouveau (D13, AR08) |
| Abandon | Le panier de la fiche est réécrit à chaque coche et décoche ; un retour à l'étape 1 n'efface pas le choix (D14, AR09) |
| Pixels | La valeur d'achat est le total du serveur, 2e kit compris ; `num_items` compte les unités (D12) ; les 3 paramètres ajoutés à `purchase` ne partent pas dans `custom_data` de Meta (AR20) |

## 4. Côté admin : l'atelier Upsell

| Écran | Ce qu'on y fait |
|---|---|
| Vue d'ensemble | Lire d'un coup : revenu par fiche contre le témoin, taux de prise, garde-fou, bras en tête et sa probabilité d'être le meilleur, alertes |
| Offres | Créer « quoi et combien » : produit, quantité, prix, prix de référence, libellé pour le CRM, conditions (langue, appareil, ville, présence d'un code) |
| Présentations | Composer « comment c'est montré » : gabarit, textes par langue avec variables, image, style dans la charte. Aperçu téléphone en direct, en français et en arabe, coché et décoché. Contrôles de conformité aux principes avant publication |
| Expériences | Choisir les bras, la stratégie de trafic, la part témoin, la règle d'arrêt. Lancer, mettre en pause, arrêter, déclarer un gagnant, revenir en arrière. Journal de toutes les décisions, humaines et automatiques |
| Mise en place | Assistant en 5 étapes pour la première offre : offre, présentation, aperçu, expérience, lancement |
| Réglages | Interrupteur général, part témoin par défaut, seuil du garde-fou |
| Leads (existant, complété) | Colonne « Panier » avec le montant et une pastille « Duo » ; filtre « avec upsell » ; dans la fiche, la ligne d'upsell avec son offre et son bras ; sur un abandon, « 2e kit coché » |
| Analytique du formulaire (existant, complété) | Deux marches de plus dans l'entonnoir : « encadré vu » et « encadré coché » ; panier moyen et unités par commande |

### 4.1 Les trois stratégies de trafic

| Stratégie | Fonctionnement | Quand la choisir |
|---|---|---|
| Parts fixes | Chaque bras garde sa part jusqu'à l'arrêt | **Le premier test (AR23)** : parts fixes et décision à la main, parce qu'il sert aussi à vérifier la mesure ; ou quand on veut une lecture simple |
| Essai puis bascule (`test_and_roll`) | Parts égales pendant une durée ou un nombre de fiches fixés à l'avance, puis tout le trafic (moins le témoin) au meilleur | **Stratégie par défaut (AR04), sauf le premier test.** Trafic modeste ; décision lisible. À la fin de l'essai, le meilleur revenu par fiche attendu est retenu sans seuil de probabilité, garde-fou respecté (AR22) |
| Bandit | Chaque heure, la part de chaque bras suit sa probabilité d'être le meilleur, avec 10 % au moins par bras | Beaucoup de variantes à écarter vite, au-delà de 400 fiches par jour : en dessous, la simulation ne lui trouve aucun avantage et l'admin l'indique (AR04) |

### 4.2 La bascule automatique

Le système déclare un gagnant, en parts fixes et en bandit, quand toutes les conditions sont réunies (AR02, AR22) : 7 jours pleins, 400 fiches mûres par bras (fiche mûre = affectée depuis 60 minutes au moins), probabilité d'être le meilleur sur le revenu par fiche d'au moins 95 % **ou** perte attendue d'au plus 1 % du revenu par fiche, garde-fou respecté. Le gagnant reçoit tout le trafic sauf la part témoin ; l'expérience passe à `completed` et continue d'être servie jusqu'à ce qu'une autre la remplace (AR05). La décision est journalisée, une alerte part, un bouton l'annule ; annuler coupe la bascule automatique.

Garde-fou sur le taux de commande (AR03) : alerte quand la probabilité d'une baisse de plus de 1,5 point dépasse 90 % ; pause du bras à 97,5 %, jamais avant 400 fiches mûres, quel que soit son revenu. Un écart de 1,5 point n'est pas mesurable avec certitude à notre trafic : le garde-fou protège des fortes baisses, pas des petites.

Limite assumée : la décision se prend sur le revenu **commandé**. Le site ne sait pas ce qui est livré. L'admin rappelle, 14 jours après une bascule, de comparer dans Trello le taux de livraison des commandes à 2 kits.

## 5. Pourquoi cette proposition coche les cases

| Demande | Réponse |
|---|---|
| Augmenter le panier sans dépenser plus en publicité | 2e kit à 59 MAD dans le même colis (99 MAD sans code) ; à 10 % de prise, +5,90 MAD par commande avec code |
| Interface convaincante et très simple | Deux lignes, un appui, un état coché qui chiffre le gain ; 60 règles numérotées, dont une trentaine vérifiées par la machine |
| Tous les appareils, français et arabe | Carte pleine largeur, zone tactile de 56 px, arabe de droite à gauche avec montants isolés |
| Une seule commande vers le CRM | Ligne de plus dans la même commande ; charge utile inchangée dans sa forme |
| Statistiques et visibilité | Mesure en base par fiche, vue d'ensemble, entonnoir complété |
| Événements pour l'analytique | 4 événements internes, 3 paramètres ajoutés à l'achat |
| Voir les commandes avec upsell dans les leads | Colonne, pastille, filtre, détail dans la fiche |
| Plusieurs types d'offres, 100 % par configuration | Offres à lignes libres (même produit ou autre produit), sans code |
| Tests à plusieurs bras, stratégies de trafic | N bras, trois stratégies |
| Bascule automatique sur le meilleur | Règle écrite, garde-fou, journal, annulation |
| Personnalisation riche du texte et du visuel | Gabarits × blocs par langue × variables × image × style |
| Code évolutif, testable, robuste | Panier dérivé par une fonction pure, moteur d'expérience pur, coupe-circuit, colonnes facultatives |

## 6. Ce qui vient après la version 1

| Version | Ajout |
|---|---|
| 1.1 | Emplacement `thank_you` : ajouter un 2e kit à la commande depuis le remerciement, pendant quelques minutes, sans écran imposé |
| 1.1 | Retour du statut de livraison depuis le CRM, pour décider sur le revenu encaissé |
| 1.2 | Offre d'un autre produit en service (le type existe dès la version 1, il faut un produit) |
| Plus tard | Brancher les tests de l'étape 2 et de l'accusé sur le même moteur |

## 7. Ce qui reste à trancher par vous

Voir [questions-ouvertes.md](../00-cadrage/questions-ouvertes.md) : chacune a une réponse par défaut.
