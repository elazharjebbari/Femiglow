# 00 — Questions pour vous

Chaque question a une réponse par défaut : sans avis contraire, c'est elle qui s'applique.

| N° | Question | Réponse par défaut | Pourquoi elle compte |
|---|---|---|---|
| Q1 | Prix du 2e kit : 59 ou 60 ? Le brief écrit les deux. | **TRANCHÉE (AR27) : 59 MAD** quand un code promo est appliqué au kit (99 + 59 = 158, économie 40). 60 peut devenir une variante de test | Total affiché, textes |
| Q2 | Le 2e kit garde-t-il son prix réduit pour une cliente sans code (kit à 199 MAD) ? | **TRANCHÉE (AR28) : non. Sans code promo, le 2e kit est à 99 MAD** (199 + 99 = 298, référence 199, économie 100). L'offre porte deux prix ; le serveur choisit d'après le code réellement validé ; un crédit de fidélité ne compte pas comme un code | Un 2e kit à 59 MAD à côté d'un premier à 199 MAD aurait été une très forte remise |
| Q3 | Combien de fiches arrivent à l'étape 2 par jour ? | Lu en base avant de lancer (requête fournie dans `09-experimentation/`) | Durée du test, nombre de bras raisonnable |
| Q4 | Le drapeau « lead compté comme achat » de Meta est-il actif en production ? | À lire par vous sur le serveur. S'il l'est, Meta ne verra pas la valeur du 2e kit ; le dossier propose alors un événement de valeur complémentaire | Apprentissage des campagnes Meta |
| Q5 | Que fait Baiti d'une commande `quantity: 2` avec deux noms d'articles ? | Essai sur une commande de test avant la mise en ligne (étape du plan) | Carte Trello lisible par l'équipe |
| Q6 | Une cliente qui a commandé 1 kit revient dans la demi-heure et coche le duo : nouvelle commande, ou la même ? | La même (règle du doublon). L'ajout après commande est prévu en version 1.1 | Évite deux colis pour la même personne |
| Q7 | L'équipe de confirmation peut-elle noter dans Trello « 2e kit retiré à l'appel » ? | Oui, par une étiquette | Seul moyen de mesurer les coches regrettées |
| Q8 | Qui relit l'arabe ? | Une personne native, avant la mise en ligne | Les textes arabes sont alignés sur le registre du site (arabe standard adressé à une femme) ; deux titres en darija servent de bras de test. Tous restent une proposition |
| Q9 | Bascule automatique : en service dès le premier test ? | Non pour le premier test (parts fixes, décision à la main) ; oui ensuite | Le premier test sert aussi à vérifier la mesure |
| Q10 | Part témoin gardée après une bascule | 10 % | Coût : 10 % des fiches ne voient pas l'offre ; gain : on sait toujours ce qu'elle rapporte |
| Q11 | Image de la vignette `carte_photo` : laquelle ? | Deux kits côte à côte, tirée de la galerie existante | Bras B du premier test |
| Q12 | L'upsell doit-il exister sur l'ancienne étape 2 et sur `/commander` ? | Non en version 1 | Périmètre |
| Q13 | Devise affichée dans la carte : celle du brief ou celle du formulaire actuel ? | **TRANCHÉE (AR29) : « MAD »** en français et en anglais, « درهم » en arabe, comme le formulaire | Cohérence visuelle |
| Q14 | Meta, Google : le « lead compté comme achat » se règle à trois endroits (serveur, navigateur, GTM). Lesquels sont actifs en production ? | À relever par vous ; le volet `08-suivi-analytique/valeur-achat-pixels.md` décrit quoi faire dans chaque cas | Si actif, la valeur du 2e kit n'atteint pas les plateformes sans un événement complémentaire |
| Q15 | Seuils de décision : la simulation propose d'assouplir la règle du gagnant et de durcir la pause automatique | Valeurs proposées par la simulation (arbitrages AR02 et AR03) | Avec la règle d'origine, 28 à 43 % des essais seulement aboutissaient en 60 jours, et un bras sain était mis en pause une fois sur trois |
| Q16 | Coupon d'accueil automatique et cumul code + crédit : quel prix pour le 2e kit ? | **Tranchée le 10/12/2026** : un code est appliqué s'il est saisi ou s'il vient du lien d'accès ; alors le 2e kit est à 59 MAD, crédit ou non. Pas de coupon automatique en service (AR31) | Cas de prix P25 et P35 |
