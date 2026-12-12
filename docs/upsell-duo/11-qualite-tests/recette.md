# Recette manuelle sur téléphone, avant l'ouverture

Tâche UPS-062, palier P1 de `12-plans/mise-en-ligne.md` : le service est en marche, l'expérience du premier test est **en brouillon**, la carte ne se voit qu'avec `?upsell=<clé de bras>`.

Faite par le propriétaire, sur de **vrais téléphones**. Un agent ne la fait pas à sa place : il n'a pas de téléphone, et une fiche saisie sur le site réel part au CRM.

## 1. Avant de commencer

| # | À préparer |
|---|---|
| 1 | Un téléphone Android (Chrome) et, si possible, un iPhone (Safari). Un petit écran (360 px de large) dans le lot |
| 2 | Le numéro du propriétaire, pour toutes les commandes. Prévenir l'équipe d'appel : commandes de recette, à annuler |
| 3 | Dans `/admin/upsell` : offre `duo-maman` active, présentations des bras A, B, C publiées, expérience en brouillon, interrupteur en marche |
| 4 | Les clés des bras (colonne « clé » de l'expérience) : ci-dessous `a`, `b`, `c`, `temoin` |
| 5 | Un code qui marche (GLOW99) et un lien sans code |
| 6 | Navigation privée, ou effacer les données du site entre deux passes : le formulaire se souvient |

## 2. Grille

Résultat : **OK**, **gêne** (on ouvre quand même), **bloquant** (on n'ouvre pas). Noter le téléphone et l'heure.

### A. Français, avec code, mode page — `/kit?upsell=a` avec GLOW99

| # | Geste | Attendu | Résultat |
|---|---|---|---|
| A1 | Étape 1 : prénom, téléphone, valider | Étape 2. Aucune carte tant que la ville n'est pas choisie | |
| A2 | Choisir la ville | La carte s'ouvre sous l'adresse, décochée. Elle ne pousse pas le bouton hors de l'écran. Le clavier ne la cache pas | |
| A3 | Lire la carte | Titre, « +59 » et la devise du formulaire, « au lieu de 99 » barré, ligne d'assurance. Ni point d'exclamation, ni emoji | |
| A4 | Lire le total | 99 + livraison, comme sans upsell | |
| A5 | Toucher la carte (n'importe où) | Cochée d'un geste. Texte « 2e kit ajouté ». La carte ne change pas de hauteur | |
| A6 | Lire le total | 158 + livraison, partout où un total est affiché (barre, ou bouton du formulaire) | |
| A7 | Décocher, recocher | Total qui suit à chaque fois. Aucun saut de page | |
| A8 | Saisir l'adresse, confirmer, case cochée | Remerciement avec la ligne « 2 kits · 158 + livraison » | |
| A9 | Dans l'admin, fiche du lead | Pastille « Duo », 2 lignes, « Kit duo » à 59, total juste | |

### B. Français, sans code, mode page — `/kit?upsell=a` sans code

| # | Geste | Attendu | Résultat |
|---|---|---|---|
| B1 | Ville choisie | Carte : « +99 » (prix sans code promo, AR28), « au lieu de 199 » barré : le prix du kit affiché (AR19) | |
| B2 | Cocher | Total = 199 + 99 = 298 + livraison ; économie annoncée 100 | |
| B3 | Commander | Remerciement « 2 kits · 298 + livraison » ; fiche de l'admin : « Kit duo » à 99 | |
| B4 | Case cochée, saisir GLOW99 | La case reste cochée. La carte passe à « vous économisez 40 », « 2 kits · 158 » ; le total baisse aussitôt | |
| B5 | Case cochée, retirer le code | La case reste cochée. Retour à 298 + livraison, sans message d'erreur | |
| B6 | Avec un crédit de fidélité seul (pas de code promo) | Le 2e kit reste à 99 | |

### C. Arabe, avec code — `/ar/kit?upsell=a`

| # | Geste | Attendu | Résultat |
|---|---|---|---|
| C1 | Ville choisie | Carte de droite à gauche : case à droite, texte aligné à droite. Montants lisibles (« 59 درهم »), chiffres dans le bon ordre | |
| C2 | Lire les textes | Arabe standard adressé à une femme, du même registre que le reste du formulaire (relu, Q8). « كيتان » pour deux kits. Rien en français ni en darija dans la carte | |
| C3 | Cocher, commander | Total juste ; remerciement en arabe avec la ligne des 2 kits | |
| C4 | Petit écran (360 px) | Aucun texte coupé, aucun défilement horizontal | |

### D. Arabe, sans code — `/ar/kit?upsell=a` sans code

| # | Geste | Attendu | Résultat |
|---|---|---|---|
| D1 | Ville, coche | « +99 درهم », prix de référence 199 ; total 298 + livraison | |

### E. Mode panneau (le formulaire ouvert en feuille du bas)

| # | Geste | Attendu | Résultat |
|---|---|---|---|
| E1 | Ouvrir le formulaire par un bouton « Commander » du haut de page, `?upsell=a` | Même parcours que A dans le panneau | |
| E2 | Cocher, fermer le panneau, le rouvrir | La case est restée cochée, le total aussi | |
| E3 | Clavier ouvert dans l'adresse | La carte et le bouton restent atteignables | |

### F. Les autres bras

| # | Adresse | Attendu | Résultat |
|---|---|---|---|
| F1 | `/kit?upsell=b` | Carte avec la vignette (2 kits). L'image se charge ; la carte tient en largeur | |
| F2 | `/kit?upsell=c` | Carte au titre « destinataire ouvert » | |
| F3 | `/kit?upsell=temoin` | **Aucune carte.** Formulaire identique à celui d'avant | |
| F4 | `/kit` sans paramètre | **Aucune carte** (expérience en brouillon) | |
| F5 | `/kit?upsell=off` | Aucune carte | |

### G. Cas qui ne doivent pas casser

| # | Geste | Attendu | Résultat |
|---|---|---|---|
| G1 | Cocher, puis passer en mode avion deux secondes, puis revenir et commander | La commande passe, avec le 2e kit | |
| G2 | Cocher, revenir à l'étape 1 (modifier le téléphone), revenir à l'étape 2 | La case est toujours cochée | |
| G3 | Cocher, fermer l'onglet. Attendre le délai d'abandon | Carte Trello d'abandon : 2 kits, 158 (si la coche a précédé l'envoi ; limite connue AR09 sinon) | |
| G4 | Commander 1 kit. Dans la demi-heure, recommencer et cocher | Même commande renvoyée : pas de second colis (Q6) | |
| G5 | Pendant qu'un onglet a la case cochée, couper l'interrupteur dans l'admin, puis confirmer | Commande d'un kit. Remerciement : « 1 kit. Le 2e n'était plus disponible. » Rallumer l'interrupteur | |
| G6 | Navigateur intégré d'Instagram ou de Facebook (ouvrir le lien depuis un message) | Parcours A complet | |

### H. Essai Baiti et Trello (question Q5)

| # | À regarder sur la carte Trello de la commande A8 | Attendu | Résultat |
|---|---|---|---|
| H1 | Quantité | 2 | |
| H2 | Produit | « Pack FemiGlow + Kit duo » | |
| H3 | Montant | Total de la commande, 2e kit compris | |
| H4 | Note | Finit par `upsell:duo-maman +59 MAD` | |
| H5 | Variante du produit | Toujours présente (AR08) | |
| H6 | La carte est-elle lisible par l'équipe sans explication ? | Oui, ou la consigne d'appel suffit (`10-crm-abandon/confirmation-telephonique.md`) | |
| H7 | Commande F3 (témoin) | Carte identique à celles d'avant | |
| H8 | Étiquette « 2e kit retiré » | Existe sur le tableau (Q7) | |

Si H1 à H4 ne sont pas bons : **bloquant**. On n'ouvre pas le palier P2 avant d'avoir compris ce que Baiti fait de la charge utile (`10-crm-abandon/webhook-commande.md` §8).

### I. Admin

| # | Geste | Attendu | Résultat |
|---|---|---|---|
| I1 | `/admin/upsell` | Vue d'ensemble : expérience en brouillon, aucun chiffre de recette (fiches forcées exclues) | |
| I2 | Éditeur d'une présentation publiée | Lecture seule ; « Modifier » crée une version | |
| I3 | Écrire « Offre limitée ! » dans un brouillon | Le contrôle de conformité refuse la publication, et dit pourquoi | |
| I4 | `/admin/leads?upsell=with` | Les commandes de recette à 2 kits | |

### J. Facultatif, si un lecteur d'écran est disponible (TalkBack ou VoiceOver)

| # | Geste | Attendu | Résultat |
|---|---|---|---|
| J1 | Arriver sur la carte | Lue comme une case à cocher, avec son titre et son prix ; « au lieu de 99 » dit en mots | |
| J2 | Cocher | Une seule annonce : l'ajout et le nouveau total | |

## 3. Après la recette

| # | Geste |
|---|---|
| 1 | Annuler dans Trello toutes les commandes de recette |
| 2 | Vérifier le stock : remettre les unités sorties si besoin (`/admin`, écran de stock) |
| 3 | Vérifier que R1 ne compte aucune fiche de recette (elles sont `forced`) |
| 4 | Décision écrite : on ouvre le palier P2, ou la liste de ce qui bloque |

## 4. Non vérifié

- Cette grille n'a jamais été jouée : la carte n'existe pas encore.
- Les montants supposent le kit à 199 et GLOW99 à −100 (valeurs du script de données ; les valeurs de production n'ont pas été lues) et la livraison de la ville choisie.
- Le libellé exact de la devise à l'écran dépend de la réponse à Q13.
- G3 dépend du délai réel du webhook d'abandon en production, non lu.
