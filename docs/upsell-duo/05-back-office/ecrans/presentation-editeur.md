# Écran — Éditeur de présentation

Route : `/admin/upsell/presentations/[id]` · Composant : `src/components/admin/upsell/PresentationEditor.tsx` · Droits : `upsell:read` pour voir, `upsell:write` pour enregistrer, `upsell:publish` pour publier.

Spécification complète : [editeur-presentation.md](../editeur-presentation.md). Cette fiche résume l'écran au même format que les autres.

## But

Composer ce que voit la cliente, voir le résultat tel qu'il sera sur son téléphone, et ne publier que ce qui respecte les principes.

## Données affichées

| Zone | Donnée | Source |
|---|---|---|
| En-tête | nom, version, état, offre (lien), « utilisée par » | `GET /api/admin/upsell/presentations/[id]` |
| Colonne gauche | gabarit, blocs de texte FR et AR, image, style | `template`, `content`, `media_id`, `style` |
| Colonne centrale | aperçu téléphone | rendu local (`content.ts`) ; valeurs d'exemple tirées de l'offre ; `POST /api/admin/upsell/preview` avant publication |
| Colonne droite | conformité : erreurs, avertissements, règles respectées | `content-lint.ts` sur `regles.yaml` |
| Pied | « Enregistré à 14:02 » ou « Modifications non enregistrées » | état local |

## Actions

| Action | Route | Droit |
|---|---|---|
| Enregistrer le brouillon (automatique 2 s après la dernière frappe, et bouton) | `PATCH /presentations/[id]` | write |
| Publier | `POST /presentations/[id]/publish` | publish |
| Nouvelle version (depuis une publiée) | `POST /presentations {duplicateFrom, asNewVersion:true}` | write |
| Dupliquer pour créer une variante | `POST /presentations {duplicateFrom}` | write |
| Archiver | `PATCH {status:'archived'}` | publish |
| Supprimer le brouillon | `DELETE` | delete |

## États vides

Présentation neuve : le gabarit choisi est rempli avec les textes de départ de la [proposition finale §2.3](../../03-propositions/proposition-finale.md). L'écran n'est jamais vide : on part d'un encadré conforme et on le modifie.

## États d'erreur

| Cas | Affichage |
|---|---|
| Enregistrement automatique échoué | pied rouge : « Non enregistré. Nouvel essai dans 10 s. » + « Réessayer » ; la saisie n'est jamais perdue (copie locale) |
| 409 `upsell_stale_version` | « Modifiée ailleurs à *heure*. » + « Voir l'autre version » / « Garder la mienne » |
| 422 `upsell_content_lint_failed` à la publication | le panneau de conformité affiche les erreurs renvoyées par le serveur ; rien n'est publié |
| 409 `upsell_presentation_frozen` (PATCH sur une publiée) | « Une présentation publiée ne se modifie pas. Créez une nouvelle version. » |
| Image supprimée de la médiathèque | cadre gris « Image introuvable » dans l'aperçu ; erreur bloquante |
| Aperçu serveur indisponible | « Aperçu du serveur indisponible. L'aperçu affiché est celui du navigateur. » ; la publication reste possible si la conformité passe côté serveur |

## Confirmations

| Action | Texte |
|---|---|
| Publier | « Publier *nom* v*N* ? Une fois publiée, elle ne se modifie plus. Pour la changer, vous créerez une version *N+1*. » Les avertissements restants sont listés sous le texte |
| Changer de gabarit avec des blocs remplis | « Le gabarit *Ligne discrète* n'a pas de bloc *Assurance*. Son texte sera conservé mais non affiché. » |
| Quitter sans enregistrer | confirmation du navigateur (seulement si l'enregistrement automatique a échoué) |

## Mise en page

```
Upsell › Présentations › Maman ou sœur · v3            Brouillon   Offre : Duo maman
┌ Contenu ───────────────────┐ ┌ Aperçu ─────────────────────┐ ┌ Conformité ──────────┐
│ Gabarit                    │ │ [FR|AR] [Décochée|Cochée]   │ │ ✕ 1 erreur           │
│ [Carte][Photo][Duo][Ligne] │ │ [Avec code|Sans] [360|390]  │ │  C6 Exclamation      │
│                            │ │  ┌───────────────────────┐  │ │  Titre (FR)          │
│ Textes   [Français|العربية]│ │  │  Livraison            │  │ │ ▲ 1 avertissement    │
│ Titre            41 / 60   │ │  │  Ville [Casablanca ▾] │  │ │  B9 Assurances       │
│ [Un 2e kit pour maman … ]  │ │  │  Adresse [        ]   │  │ │ ✓ 14 règles          │
│ Prix                       │ │  │ ┌───────────────────┐ │  │ │   respectées  ▸      │
│ [+{{prix}}] [au lieu de…] │ │  │ │☐ Un 2e kit pour … │ │  │ ├──────────────────────┤
│ Assurance        27 / 70   │ │  │ │  +59 MAD ̶9̶9̶ ̶M̶A̶D̶  │ │  │ │ Hauteur repliée      │
│ [Même colis, même …    ]   │ │  │ └───────────────────┘ │  │ │ 74 px sur 76         │
│ Titre coché · Détail coché │ │  │ [Confirmer · 119 MAD ]│ │ │ Contraste 9,1        │
│ Variables : {{prix}} …     │ │  └───────────────────────┘  │ └──────────────────────┘
│ Image  [Choisir…]          │ └─────────────────────────────┘
│ Style  fond ○○○○ bordure … │
└────────────────────────────┘
Enregistré à 14:02            [Dupliquer en variante]  [Enregistrer]  [Publier]
```
