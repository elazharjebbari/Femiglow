# 03 — Back-office : trois propositions

Le besoin côté admin : créer plusieurs types d'offres sans développeur ; personnaliser en profondeur le texte et le visuel ; tester plusieurs écrans en parallèle avec des stratégies de répartition ; laisser le système basculer seul sur le meilleur ; voir les performances ; repérer les commandes avec upsell dans les leads.

## Proposition 1 — « Les champs du composant »

Ajouter des champs au composant CMS `kit-checkout`, là où se règlent déjà les trois tests du tunnel : interrupteur, part de visiteuses, prix, textes français et arabe.

| | |
|---|---|
| **Forces** | Aucun écran à écrire, aucune table, aucun droit nouveau. Livrable en deux ou trois jours. L'équipe connaît déjà l'écran. Historique et publication fournis par le CMS. |
| **Faiblesses** | Deux bras seulement. Aucune statistique : la mesure se fait par requête SQL à la main, comme pour l'accusé. Pas de bascule automatique. Une seule offre, un seul gabarit. Changer la part réattribue des visiteuses. Types de champs limités (nombre, liste) : pas d'aperçu, pas de média. |
| **Pertinence** | Répond à « tester l'encadré contre rien », pas au besoin exprimé. |
| **Améliorations** | N'en garder que le coupe-circuit : un interrupteur simple, hors de l'écran d'upsell, que l'on trouve même en cas de panne. |

## Proposition 2 — « L'atelier Upsell »

Une rubrique dédiée `/admin/upsell`, avec ses tables. Quatre objets : **l'offre** (quoi, à quel prix), **la présentation** (comment c'est montré), **l'expérience** (quels écrans se partagent le trafic, selon quelle règle), **les résultats**.

```
Upsell
├─ Vue d'ensemble      revenu par fiche, taux de prise, garde-fou, bras en tête, alertes
├─ Offres              2e kit à 59 MAD · huile cuticule à 39 MAD · …
├─ Présentations       éditeur à gauche, aperçu téléphone à droite (FR / AR, coché / décoché)
├─ Expériences         bras, stratégie de trafic, règle d'arrêt, journal des décisions
├─ Mise en place       assistant en 5 étapes pour la première offre
└─ Réglages            interrupteur, part témoin, seuil du garde-fou
```

| | |
|---|---|
| **Forces** | Couvre tout le besoin : N offres, N présentations, N bras, trois stratégies, bascule automatique, journal. Aperçu fidèle avant publication. Contrôles de conformité aux principes dans l'éditeur. Statistiques lues en base, indépendantes du consentement. Modèle de données propre à l'upsell : retour arrière simple. |
| **Faiblesses** | Le plus gros des trois à construire : 6 tables, une quinzaine de routes, 8 écrans. Un moteur d'expérience de plus dans le projet, à côté des trois tirages existants. Demande une ressource de droits et une entrée de menu (fichiers partagés avec d'autres branches). |
| **Pertinence** | Très forte. C'est la seule qui permet d'améliorer l'upsell sans développeur, ce qui est le but. |
| **Améliorations** | Écrire le moteur d'expérience sans rien de propre à l'upsell dans ses calculs, pour pouvoir le réutiliser. Mettre un assistant de mise en place. Garder un interrupteur de secours hors de la rubrique. |

## Proposition 3 — « La plateforme d'expériences »

Construire un outil d'expérimentation pour tout le site sur les tables `experiments*` déjà présentes : l'upsell en devient le premier utilisateur, puis les tests de l'étape 2, de l'accusé et du mode d'ouverture y migrent.

| | |
|---|---|
| **Forces** | Une seule façon de tester sur tout le site. Réutilise des tables existantes. Règle le défaut actuel : le bras de l'étape 2 n'est écrit nulle part en base. |
| **Faiblesses** | Périmètre deux à trois fois plus grand ; l'upsell attend que la plateforme soit prête. Migrer trois tests en service sur le tunnel de commande est risqué pendant que la publicité tourne. Les tables existantes n'ont ni prix, ni présentation, ni statistiques : il faut quand même des tables d'upsell à côté. Un outil générique donne un éditeur générique : l'inverse de la personnalisation fine demandée. |
| **Pertinence** | Bonne idée d'architecture, mauvais moment. |
| **Améliorations** | En garder la discipline : un moteur pur, sans dépendance à l'upsell, que l'on pourra brancher plus tard sur d'autres tests. |

## Comparaison

| Critère | Poids | 1 — Champs | 2 — Atelier | 3 — Plateforme |
|---|---|---|---|---|
| Couvre le besoin (offres, N bras, bascule, personnalisation) | 25 | 1 | 5 | 4 |
| Visibilité des performances | 15 | 1 | 5 | 4 |
| Simple à utiliser pour l'équipe | 15 | 4 | 4 | 2 |
| Délai et risque faibles | 20 | 5 | 3 | 1 |
| Maintenable, évolutif | 15 | 2 | 4 | 5 |
| Fiabilité de la mesure | 10 | 2 | 5 | 4 |
| **Total sur 100** | | **50** | **86** | **65** |

**La proposition 2 est retenue**, avec deux emprunts : le coupe-circuit simple de la proposition 1, et le moteur d'expérience indépendant de la proposition 3.
