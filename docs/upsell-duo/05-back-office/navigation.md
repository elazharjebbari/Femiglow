# Navigation de l'atelier Upsell

## 1. Entrée de menu

| Élément | Valeur | Fichier touché |
|---|---|---|
| Libellé | Upsell | `src/components/admin/AdminShell.tsx` (tableau `NAV`, constaté lignes 29-48) |
| Clé | `upsell` (ajoutée à l'union `active`) | idem |
| Lien | `/admin/upsell` | idem |
| Place | après « Coupons », avant « Audit » | idem |
| Configuration de navigation | `{ key: 'upsell', label: 'Upsell', href: '/admin/upsell', icon: 'layers', position: 10 }` ; « Réglages » passe en position 11 | `src/lib/admin-config/defaults.ts` |
| Tests à mettre à jour | `AdminShell.nav.test.tsx`, `nav-config.test.ts` | constaté dans la cartographie §8.3 |
| Pastille | un point ambre à droite du libellé quand une alerte `A-UPS-*` est ouverte | voir [interface-proactive.md](interface-proactive.md) |

L'entrée est visible pour tout rôle qui a `upsell:read`. Sans ce droit, l'entrée est masquée et les pages renvoient vers `/admin`.

## 2. Arborescence

```
/admin/upsell                         Vue d'ensemble
├── /offers                           Offres (liste)
│   └── /offers/[id]                  Offre (édition)
├── /presentations                    Présentations (liste)
│   └── /presentations/[id]           Éditeur de présentation
├── /experiments                      Expériences (liste)
│   └── /experiments/[id]             Expérience (réglage en brouillon, pilotage ensuite)
├── /setup                            Mise en place guidée (5 étapes)
└── /settings                         Réglages

Écrans existants complétés
/admin/leads · /admin/leads/[id]      colonne « Panier », pastille « Duo », filtre, ligne d'upsell
/admin/analytics/checkout             deux marches de plus, panier moyen, unités par commande
```

## 3. Sous-navigation

Une barre d'onglets en haut de chaque page de l'atelier, sous le titre :

`Vue d'ensemble · Offres · Présentations · Expériences · Réglages` — et, à droite, le bouton « Mise en place guidée ».

- L'onglet actif est souligné (`border-b-2 border-stone-900`).
- « Réglages » n'apparaît qu'avec `upsell:publish`.
- Le bouton « Mise en place guidée » est mis en avant tant qu'aucune expérience n'a jamais été lancée ; ensuite il devient un lien discret.
- Sur téléphone, la barre défile horizontalement.

## 4. Fil d'Ariane

| Page | Fil |
|---|---|
| `/admin/upsell` | Upsell |
| `/admin/upsell/offers` | Upsell › Offres |
| `/admin/upsell/offers/[id]` | Upsell › Offres › *nom de l'offre* |
| `/admin/upsell/presentations` | Upsell › Présentations |
| `/admin/upsell/presentations/[id]` | Upsell › Présentations › *nom* · v*N* |
| `/admin/upsell/experiments` | Upsell › Expériences |
| `/admin/upsell/experiments/[id]` | Upsell › Expériences › *nom* |
| `/admin/upsell/setup` | Upsell › Mise en place guidée › Étape *n* sur 5 |
| `/admin/upsell/settings` | Upsell › Réglages |

Chaque maillon sauf le dernier est un lien. Le fil remplace le lien « ← Retour » des pages existantes.

## 5. Liens entre objets

Relations (référentiel, `tables`) : une **offre** a plusieurs **présentations** (`upsell_presentation.offer_id`) ; une **expérience** a plusieurs **bras** ; un bras vise une présentation (`upsell_arm.presentation_id`, nul pour le témoin).

| Depuis | Lien | Vers |
|---|---|---|
| Ligne d'une offre | « 3 présentations » | `/admin/upsell/presentations?offer=uof_…` |
| Fiche d'une offre | bloc « Présentations de cette offre » | éditeur de chaque présentation |
| Fiche d'une offre | bloc « Expériences qui l'utilisent » | chaque expérience |
| Ligne d'une présentation | nom de l'offre | fiche de l'offre |
| Ligne d'une présentation | « utilisée par : *expérience* (bras A) » | expérience |
| Éditeur de présentation | en-tête : offre | fiche de l'offre |
| Bras d'une expérience | nom de la présentation · v*N* | éditeur (lecture seule si publiée) |
| Bras d'une expérience | « voir les commandes » | `/admin/leads?upsell=with&arm=uar_…` |
| Vue d'ensemble | carte « Expérience en cours » | expérience |
| Vue d'ensemble | une alerte | l'objet concerné |
| Fiche d'un lead | ligne d'upsell : offre, bras | fiche de l'offre, expérience |
| Analytique du formulaire | marches « encadré vu », « encadré coché » | vue d'ensemble de l'atelier |
| Journal d'une expérience | ligne « poids » ou « gagnant » | détail déplié sur place |

Règle : on peut toujours remonter d'un chiffre à l'objet qui l'a produit, et d'un objet à ceux qui en dépendent. Un objet dont dépend autre chose affiche cette dépendance avant toute action destructive.

## 6. Paramètres d'URL

| Page | Paramètres | Effet |
|---|---|---|
| `/admin/upsell` | `period=7\|14\|30\|all` | période des chiffres |
| `/admin/upsell/offers` | `status=draft\|active\|archived` | filtre |
| `/admin/upsell/presentations` | `offer=uof_…`, `status=…`, `template=…` | filtres |
| `/admin/upsell/experiments` | `status=…` | filtre |
| `/admin/upsell/experiments/[id]` | `period`, `locale=fr\|ar`, `device=mobile\|desktop`, `tab=resultats\|reglage\|journal` | découpe des chiffres, onglet |
| `/admin/upsell/setup` | `step=1…5`, `offer`, `presentation`, `experiment` | reprise de l'assistant |
| `/admin/leads` | `upsell=with\|checked`, `arm=uar_…` | filtre ajouté |

Tout filtre vit dans l'URL : un écran se partage par son lien, comme `/admin/leads` aujourd'hui (constaté : formulaire `GET`).
