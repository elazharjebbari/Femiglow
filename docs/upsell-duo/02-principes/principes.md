# 02 — Principes à respecter

Synthèse de [la bibliographie](../01-recherche/bibliographie.md), du playbook du projet (`docs/kolenda/FEMIGLOW-KIT-PLAYBOOK.md`) et de [la cartographie du code](../01-recherche/cartographie-existant.md). Chaque règle a un numéro, une source, et un moyen de la vérifier. La version lisible par une machine est [regles.yaml](regles.yaml) : l'éditeur de l'admin et les tests s'en servent.

**Force de la preuve.** A = étude académique ; B = données d'éditeur ou tests utilisateurs ; C = norme ou avis d'expert ; P = règle déjà adoptée par le projet ; T = contrainte technique constatée dans le code. Les règles notées « à tester » reposent sur une preuve faible ou contradictoire : elles deviennent des variantes d'expérience, pas des certitudes.

## Les sept règles qui passent avant tout

| N° | Règle | Pourquoi |
|---|---|---|
| R1 | **La commande d'un kit ne doit jamais devenir plus difficile.** Aucun écran, aucune étape, aucun champ de plus. Sans coche, le formulaire s'envoie comme aujourd'hui. | Baymard : les offres qui obligent à répondre sont vécues comme agressives (B). Garde-fou D09, précisé par AR03. |
| R2 | **La cliente choisit.** Case décochée par défaut, total visible avant l'envoi, décocher est aussi simple que cocher, aucun message culpabilisant. | Droit européen (art. 22, directive 2011/83) ; droit marocain non vérifié ; un kit non voulu devient un colis refusé (C). |
| R3 | **Rien de faux.** Ni compte à rebours, ni faux stock, ni « X % des clientes » tant que le chiffre n'est pas mesuré chez nous. | Cours Al-Raha (C), playbook (P). |
| R4 | **Le serveur décide du prix.** Le navigateur affiche, le serveur recalcule et signe. | Cartographie §3 (T). |
| R5 | **On juge sur le revenu par fiche, pas sur le taux de prise.** Un encadré très coché qui fait fuir des commandes est perdant. | Kohavi et al. 2020 (C/A). |
| R6 | **Tout se mesure en base, pas seulement par les événements.** Les événements sont rejetés sans consentement. | Cartographie §6.2 (T). |
| R7 | **L'encadré ne crie pas plus fort que le bouton de commande.** | Kolenda « Push Attention on CTAs » ; playbook §2.4 : une seule zone saillante par écran (P). |

## A. Moment et place

| N° | Règle | Source | Vérification |
|---|---|---|---|
| A1 | Proposer **après** l'engagement (étape 1 remplie), dans la même commande et le même paiement. | Élan d'achat, Dhar, Huber, Khan 2007 (A) | L'encadré n'existe qu'à l'étape 2 |
| A2 | Placer l'encadré juste au-dessus du bouton, dans la zone du pouce. | Kolenda « touchable areas » (C, preuve faible) | Maquette mobile 360 px |
| A3 | L'écran de l'étape 2 doit continuer à tenir sans défilement sur un téléphone de 360 × 640 quand le clavier est fermé. Hauteur de l'encadré replié : 76 px au plus. | Cartographie §1.4 (T) | Test Playwright mobile |
| A4 | L'encadré apparaît dès que la ville est choisie, pas seulement quand l'adresse est saisie (l'adresse est facultative). | Cartographie §1.4 (T) | Test de composant |
| A5 | Aucune étape ajoutée à la barre de progression. | Gradient de but, Kivetz et al. 2006 (A) | Revue |

## B. Prix

| N° | Règle | Source | Vérification |
|---|---|---|---|
| B1 | Écrire le supplément, pas le total, dans le titre : « +59 MAD » avec un code promo, « +99 MAD » sans (AR27, AR28). | Allard, Hardisty, Griffin 2019 (A) ; effet plus faible sur le terrain, Köcher 2024 | Contrôle de contenu |
| B2 | Montrer le prix de référence juste à côté : « au lieu de 99 MAD » (199 sans code). C'est le prix qu'elle vient d'accepter pour son kit : il est crédible (AR30). | Thaler 1985 ; Urbany et al. 1988 (A) | Contrôle de contenu : `{{prix_reference}}` présent |
| B3 | Prix de référence plus petit, gris, barré ; prix de l'offre en encre pleine. Chiffres en `tabular-nums`. | Playbook §3.7 (P) | Revue visuelle |
| B4 | Dès la coche, le total change partout où il est affiché à ce moment-là (récapitulatif, barre d'action, bouton en ligne, annonce `aria-live`), via un seul hook `useComposedCart()` (AR15). | Baymard : les frais découverts tard font abandonner (B) ; cartographie §1.3 (T) | Test de composant sur chaque endroit, dans la largeur où il existe |
| B5 | Une fois cochée, montrer l'économie comme un gain à part : « Vous économisez 40 MAD ». | Thaler 1985, séparer les gains (A) | Maquette état coché |
| B6 | Attribuer la remise au 2e kit, pas au lot. Variante à tester : « 2 kits, 80 MAD le kit ». | Janiszewski, Cunha 2004 contre Park et al. 2023 (A, contradictoires) | Expérience |
| B7 | 59 est retenu quand un code promo est appliqué au kit (AR27) ; 99 sans code (AR28). 60 (rond, achat de cœur ; calcul de tête simple) reste une variante éventuelle, à tester et non à débattre. | Wadhwa, Zhang 2015 contre Thomas, Morwitz 2005 (A, contradictoires) | Expérience |
| B8 | Montant ou pourcentage : à 99, la règle ne tranche pas. Départ en montant (« 40 MAD »), cohérent avec le playbook. | González et al. 2016 (A) ; playbook §3.7 (P) | Expérience |
| B9 | Répéter près du prix ce qui ne change pas : même colis, même livraison, payé à la livraison. | Cours Al-Raha (C) ; douleur de payer, Prelec, Loewenstein 1998 (A) | Contrôle de contenu |
| B10 | Le total à deux kits reste sous le seuil rond suivant : 158 MAD sous 200 avec le code, 298 MAD sous 300 sans code. Ne pas créer d'offre qui franchit un seuil rond sans le vouloir. | Li 2024 via Kolenda (A, extrait seulement) | Avertissement de l'éditeur |

## C. Message

| N° | Règle | Source | Vérification |
|---|---|---|---|
| C1 | Donner une raison d'acheter deux fois le même objet : offrir. « Pour maman ou ma sœur ». | Wang, van der Lans 2018 ; Strahilevitz, Myers 1998 (A) | — |
| C2 | Ne pas fermer la porte à « pour moi ». Variante à tester : « pour vous ou pour offrir ». | Bibliographie E4 | Expérience |
| C3 | La remise parle à l'acheteuse, jamais du cadeau lui-même (« un cadeau à moitié prix » dévalue le geste). | Wang, van der Lans 2018 (A) | Contrôle de contenu : mots interdits |
| C4 | « Maman », « sœur », en arabe « والدتكِ », « أختكِ », et en darija « ماماك », « الواليدة », « ختك » sont des hypothèses : aucune étude maghrébine. Le destinataire est une variable d'expérience ; le registre aussi (arabe standard du site contre darija du brief). | Bibliographie E6 (preuve faible) | Expérience |
| C5 | Libellé affirmatif, à la première personne, concret : « J'ajoute un 2e kit ». Jamais de tournure négative. | NN/g 2004 (C) ; Kolenda (C) | Contrôle de contenu |
| C6 | Voix de la maison : phrases courtes, zéro exclamation, zéro emoji, zéro majuscule d'emphase, vouvoiement, pas de « promo », « deal », « offre exclusive ». | Playbook §2.1 (P) | Contrôle de contenu automatique |
| C7 | Titre de 60 caractères au plus, sous-texte de 70 au plus. Deux lignes, pas trois. | Charge cognitive, Sweller 1988 (A) ; A3 | Contrôle de contenu |
| C8 | Une seule offre à la fois. Jamais deux encadrés, jamais de carrousel. | Loi de Hick (A) ; Kolenda « 4 options » (C) | Le moteur ne rend qu'une présentation |
| C9 | Preuve sociale (« 1 cliente sur 4 ajoute un 2e kit ») seulement avec un chiffre mesuré, d'au moins 20 %, daté de moins de 30 jours. | Goldstein et al. 2008 (A) ; R3 | Variable `{{taux_prise}}` refusée sous le seuil |

## D. Forme

| N° | Règle | Source | Vérification |
|---|---|---|---|
| D1 | Un seul trait distinctif pour l'encadré : fond teinté (sable, sauge pâle, rose poudré) **sans** bordure, ou fond ivoire avec bordure ; jamais les deux, pas de couleur vive. L'or poudré est un décor, jamais du texte ; le prix barré n'est jamais en gris-sauge (AR17). | Von Restorff 1933 (A) ; playbook §2.2 (P) | Styles limités à la charte |
| D2 | La carte n'emploie ni grenat ni rouge. La règle vise la carte seulement : le total existant garde son comportement. Couleurs : `src/styles/tokens.css` fait foi, pas les codes du playbook (AR13). | Cartographie §1.4 (T) ; playbook (P) | Liste de couleurs fermée |
| D3 | Toute la carte se touche, pas seulement la case. Hauteur 56 px au moins, case visible de 24 px. | WCAG 2.5.8 ; Material 48 dp (C) | Test d'accessibilité |
| D4 | Contraste 4,5:1 pour le texte, 3:1 pour le contour de la case. Le prix barré gris doit passer. | WCAG 1.4.3, 1.4.11 (C) | Test automatique |
| D5 | L'état coché se voit sans la couleur : coche, libellé qui change, total qui change. | WCAG 1.4.1 (C) | Revue |
| D6 | Animation de 200 à 400 ms à la coche, sur la carte seulement (coche qui se dessine, texte qui change). Le total de la barre change sans animation, comme aujourd'hui (AR14). Aucune animation en boucle. `prefers-reduced-motion` respecté. | Playbook §2.4 (P) | Test |
| D7 | Arabe : case à droite, texte aligné à droite, montants isolés en gauche-à-droite (`<bdi dir="ltr">`), chiffres latins. Le « + » reste devant le nombre. | Material RTL (C) ; cartographie §1.6 (T) | Test de rendu en arabe |
| D8 | C'est une vraie case (`<input type="checkbox">`) avec un libellé lié ; clavier et lecteur d'écran passent ; le changement de total est annoncé une fois. | WCAG 4.1.2 (C) | Test `jest-axe` |
| D9 | L'image, s'il y en a une, montre deux kits ou une main qui offre ; 56 px, coins doux, jamais un visage plein cadre. | Playbook §3.4 (P) | Revue |
| D10 | Le soin du rendu compte : un bloc criard évoque l'arnaque pour un trafic venu de la publicité. | Tractinsky et al. 2000 (A) | Revue |

## E. Commande, confirmation, livraison

| N° | Règle | Source | Vérification |
|---|---|---|---|
| E1 | Le 2e kit est visible partout où l'équipe regarde : fiche du lead, liste, carte Trello, fiche d'abandon. | Besoin ; cartographie §5, §8 (T) | Tests des webhooks |
| E2 | L'appel de confirmation annonce « 2 kits, 158 MAD plus la livraison ». Le retrait du 2e kit à l'appel est relevé : c'est le signal d'une coche regrettée. | Bibliographie I3 (B, faible) | Consigne à l'équipe ; K07 |
| E3 | Le vrai juge est l'argent encaissé. L'effet d'un panier plus gros sur le refus à la livraison est inconnu : le suivre dans Trello dès le premier jour. | Bibliographie I2 (contradictoire) | K08 |
| E4 | La page de remerciement redit le contenu exact, en une seule ligne et seulement s'il y a un 2e kit : « 2 kits · 158 MAD + livraison » (AR16). | R2 | Test de composant |

## F. Expérience et décision

| N° | Règle | Source | Vérification |
|---|---|---|---|
| F1 | Tirage par visiteuse, jamais par période, fait par le serveur à l'entrée de l'étape 2 (AR01). Un bras tiré reste le même pour la même fiche. | Kohavi et al. 2020 (C) | Test du tirage |
| F2 | Toujours un témoin sans encadré, y compris après la bascule. | D08 | Le moteur refuse une expérience sans témoin |
| F3 | Peu de bras, très différents. Trois encadrés et un témoin au plus tant que l'étape 2 reçoit moins de 300 fiches par jour. | Calcul de taille d'échantillon (bibliographie J7) | Avertissement de l'admin |
| F4 | Règle d'arrêt écrite avant le lancement. Pas de décision à l'œil avant 7 jours pleins. | Johari et al. 2017 (A) | AR02 (remplace D11) |
| F5 | Vérifier chaque jour que la répartition observée suit la répartition voulue ; alerte si p < 0,0005. | Fabijan et al. 2019 (A) | Tâche planifiée |
| F6 | Le bandit garde 10 % par bras au moins, et un bras qui casse le garde-fou est mis en pause quel que soit son revenu (alerte à 90 %, pause à 97,5 %, jamais avant 400 fiches mûres : AR03). | Scott 2010 ; Chapelle 2014 (A) | Test du moteur |
| F7 | La bascule automatique se fait sur le revenu commandé, faute de mieux. Elle est confirmée à la main sur le revenu livré (Trello) dans les 14 jours. | Bibliographie J5 | Rappel dans l'admin |
| F8 | Changer le contenu d'un bras en cours d'expérience crée un nouveau bras. Les chiffres d'un bras ne mélangent jamais deux écrans. | Intégrité de la mesure | Le moteur fige la présentation publiée |

## G. Code

| N° | Règle | Vérification |
|---|---|---|
| G1 | Coupé, l'upsell ne laisse aucune trace : même HTML, mêmes requêtes, mêmes événements qu'aujourd'hui. | Test de non-régression « coupé » |
| G2 | Un seul endroit calcule le panier affiché et envoyé : `composeCart()`. Fonction pure, testée à part. | Revue ; tests unitaires |
| G3 | Le moteur d'expérience est pur et déterministe (hasard injecté) : il se teste sans base ni horloge. | Tests unitaires |
| G4 | Aucune offre, aucun texte, aucun prix en dur dans les composants : tout vient de la configuration. | Revue |
| G5 | Les colonnes ajoutées aux tables existantes sont facultatives : l'ancien code tourne sur la nouvelle base, et un retour arrière ne demande aucune migration inverse. | Test de migration |
| G6 | Chaque refus a un code d'erreur nommé et un journal ; l'échec de l'enregistrement d'une coche ne bloque jamais la commande. | Tests des routes |
| G7 | Tests ciblés pendant le développement ; suite complète une fois, avant la fusion. | D20 |

## Ce que la recherche ne dit pas

- Aucune étude ne porte sur notre cas exact (case d'ajout d'une 2e unité, paiement à la livraison, Maroc, mobile).
- Le taux de prise attendu est inconnu : les chiffres publiés vont de 2,4 % à 38 % et viennent de vendeurs d'outils. Hypothèse de travail : 5 à 15 %.
- Les guides Kolenda n'ont pas pu être relus en ligne pour cette recherche (accès refusé) : les règles Kolenda viennent d'extraits et du playbook déjà rédigé pour le projet à partir des PDF.
- Le point juridique marocain sur les options payantes n'a pas été retrouvé. La règle R2 le rend sans objet.
