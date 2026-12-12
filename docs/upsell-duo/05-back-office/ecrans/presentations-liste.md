# Écran — Liste des présentations

Route : `/admin/upsell/presentations` · Composant : `src/components/admin/upsell/PresentationsList.tsx` · Droit : `upsell:read`.

## But

Voir « comment c'est montré » : toutes les présentations, avec une vignette de leur rendu, leur version et l'endroit où elles servent.

## Données affichées

Source : `GET /api/admin/upsell/presentations` (table `upsell_presentation`), filtres `offer`, `status`, `template`.

| Colonne | Donnée | Colonne de la base |
|---|---|---|
| Aperçu | vignette du rendu décoché en français, 180 px de large | rendu local de `content.ts` avec les valeurs d'exemple |
| Présentation | nom · v*N* | `name`, `version` |
| Offre | nom, lien | `offer_id` |
| Gabarit | Carte à cocher / Carte avec photo / Bascule duo / Ligne discrète | `template` |
| Emplacement | Étape 2 | `placement` (`step2_inline` seul en v1) |
| Langues | pastilles FR, AR ; AR en ambre si un bloc obligatoire manque (A-UPS-06) | `content` |
| Conformité | « Conforme », « 2 avertissements », « 1 erreur » | `content-lint.ts` exécuté à l'affichage |
| Utilisée par | expérience et bras, ou « — » | `upsell_arm.presentation_id` |
| État | Brouillon / Publiée / Archivée | `status` |

Les versions d'une même présentation (même offre, même nom) sont regroupées : la ligne montre la dernière, un chevron déplie les précédentes.

## Actions

| Action | Route | Droit |
|---|---|---|
| Nouvelle présentation | choisir l'offre puis le gabarit ; `POST /api/admin/upsell/presentations` ; éditeur | write |
| Ouvrir | éditeur (lecture seule si publiée ou archivée) | read |
| Dupliquer pour créer une variante | `POST {duplicateFrom}` ; nouveau nom demandé ; version 1 | write |
| Nouvelle version | `POST {duplicateFrom, asNewVersion:true}` ; `version + 1` ; brouillon | write |
| Archiver | `PATCH {status:'archived'}` | publish si publiée |
| Supprimer (brouillon) | `DELETE` | delete |

## États vides

| Cas | Affichage |
|---|---|
| Aucune offre | « Créez d'abord une offre : une présentation montre une offre. » + lien |
| Aucune présentation | « Aucune présentation. Choisissez un gabarit pour composer la première. » + les quatre gabarits en cartes cliquables |
| Filtre sans résultat | « Aucune présentation ne correspond. » |

## États d'erreur

| Code | Message |
|---|---|
| chargement échoué | « La liste n'a pas pu être chargée. » + « Réessayer » |
| 409 `upsell_presentation_in_use` | « Cette présentation est servie par le bras *B* de *expérience*. Arrêtez ou mettez en pause ce bras d'abord. » |

## Confirmations

| Action | Texte |
|---|---|
| Archiver une présentation publiée | « Archiver *nom* v*N* ? Elle ne pourra plus être choisie comme bras. » |
| Supprimer un brouillon | « Supprimer le brouillon *nom* ? Cette action est définitive. » |

## Mise en page

```
Upsell › Présentations
Vue d'ensemble Offres [Présentations] Expériences Réglages
Offre [Toutes ▾]  État [Tous ▾]  Gabarit [Tous ▾]                [Nouvelle présentation]
┌──────────────┬───────────────────┬───────────┬──────────────┬────────┬────────────┬───────────────┬──────────┐
│ Aperçu       │ Présentation      │ Offre     │ Gabarit      │ Langues│ Conformité │ Utilisée par  │ État     │
├──────────────┼───────────────────┼───────────┼──────────────┼────────┼────────────┼───────────────┼──────────┤
│ ┌──────────┐ │ Maman ou sœur · v2│ Duo maman │ Carte à      │ FR AR  │ Conforme   │ Premier test  │ ● Publiée│
│ │☐ Un 2e … │ │ ▸ 1 version       │           │ cocher       │        │            │ bras A        │          │
│ └──────────┘ │   précédente      │           │              │        │            │               │          │
│ ┌──────────┐ │ Pour vous ou pour │ Duo maman │ Carte à      │ FR AR! │ 1 erreur   │ —             │ Brouillon│
│ │☐ Un 2e … │ │ offrir · v1       │           │ cocher       │        │            │               │          │
│ └──────────┘ │                   │           │              │        │            │               │          │
└──────────────┴───────────────────┴───────────┴──────────────┴────────┴────────────┴───────────────┴──────────┘
```
