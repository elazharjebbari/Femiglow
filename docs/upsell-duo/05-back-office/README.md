# 05 — Back-office : l'atelier Upsell

Noms, routes, colonnes : [referentiel.yaml](../00-cadrage/referentiel.yaml). Règles : [principes.md](../02-principes/principes.md), [regles.yaml](../02-principes/regles.yaml). Maquette cliquable : [prototypes/admin.html](../prototypes/admin.html).

## Contenu

| Fichier | Contenu |
|---|---|
| [navigation.md](navigation.md), [navigation.puml](navigation.puml) | Arborescence `/admin/upsell/*`, entrée de menu, fil d'Ariane, liens entre objets |
| [ecrans/](ecrans/) | Un fichier par écran : but, données et leur source, actions, états vides, erreurs, confirmations, droits, mise en page |
| [editeur-presentation.md](editeur-presentation.md) | L'éditeur de présentation : gabarit, blocs par langue, variables, image, style, aperçu, conformité, versions, duplication |
| [wizard.md](wizard.md), [wizard.puml](wizard.puml) | Mise en place guidée en 5 étapes |
| [experience-pilotage.md](experience-pilotage.md) | Lecture des résultats d'une expérience, boutons, confirmations, journal, rappel livraison |
| [roles.md](roles.md), [matrice-droits.csv](matrice-droits.csv) | Ressource `upsell` par rôle, action requise par route |
| [textes-interface.csv](textes-interface.csv) | Tous les libellés de l'admin (clé, écran, texte) |
| [interface-proactive.md](interface-proactive.md) | Ce que l'admin signale de lui-même, où, comment |

## Les dix écrans

| Écran | Route | Fichier |
|---|---|---|
| Vue d'ensemble | `/admin/upsell` | [vue-ensemble.md](ecrans/vue-ensemble.md) |
| Offres | `/admin/upsell/offers` | [offres-liste.md](ecrans/offres-liste.md) |
| Offre | `/admin/upsell/offers/[id]` | [offre-edition.md](ecrans/offre-edition.md) |
| Présentations | `/admin/upsell/presentations` | [presentations-liste.md](ecrans/presentations-liste.md) |
| Éditeur de présentation | `/admin/upsell/presentations/[id]` | [presentation-editeur.md](ecrans/presentation-editeur.md) |
| Expériences | `/admin/upsell/experiments` | [experiences-liste.md](ecrans/experiences-liste.md) |
| Expérience | `/admin/upsell/experiments/[id]` | [experience-detail.md](ecrans/experience-detail.md) |
| Réglages | `/admin/upsell/settings` | [reglages.md](ecrans/reglages.md) |
| Leads (existant, complété) | `/admin/leads`, `/admin/leads/[id]` | [leads-liste-et-fiche.md](ecrans/leads-liste-et-fiche.md) |
| Analytique du formulaire (existant, complété) | `/admin/analytics/checkout` | [analytique-formulaire.md](ecrans/analytique-formulaire.md) |

La mise en place guidée (`/admin/upsell/setup`) est décrite dans [wizard.md](wizard.md).

## Décisions prises ici

| N° | Décision |
|---|---|
| BO-01 | Style : celui de la coquille existante (`AdminShell.tsx`) : fond `stone-50`, cartes blanches à bordure `stone-200`, bouton principal `stone-900`, pastilles arrondies. Pas la palette `encre/sauge` de `CouponsManager.tsx`, qui est une exception dans l'admin. |
| BO-02 | Une entrée de menu « Upsell » (clé `upsell`), placée après « Coupons ». Sous-navigation par onglets dans la page, pas dans le menu latéral. |
| BO-03 | Une présentation publiée ne se modifie plus. « Modifier » crée un brouillon de la version suivante (nouvelle ligne `upsell_presentation`, même `name`, `version + 1`). Conséquence de F8. |
| BO-04 | La création passe par `POST` qui crée un brouillon, puis redirige vers `[id]`. Pas de page `/new`. La duplication est un `POST` avec `duplicateFrom`. |
| BO-05 | L'aperçu et le contrôle de conformité tournent dans le navigateur avec les mêmes fonctions pures que le serveur (`content.ts`, `content-lint.ts`). Le serveur refait le contrôle à la publication : c'est lui qui décide. |
| BO-06 | L'assistant n'a pas d'état propre : chaque étape enregistre un brouillon (offre, présentation, expérience). Il se reprend là où il s'est arrêté. |
| BO-07 | Toute action qui change ce que voit une cliente demande `upsell:publish`. Seule la suppression définitive demande `upsell:delete`. |
| BO-08 | Une expérience ne se supprime pas : elle s'arrête. Ses chiffres et son journal restent. |
| BO-09 | Aucun chiffre sans son dénominateur, aucun « gagnant » affiché avant les seuils (7 jours pleins, 400 fiches mûres par bras : AR02). |
| BO-10 | Les alertes portent un code `A-UPS-01` à `A-UPS-09` et s'affichent d'abord dans l'admin (bandeau, pastille de menu) ; le canal d'envoi hors admin est celui fixé par `09-experimentation/`. |
| BO-11 | Le rappel « livraison à 14 jours » se calcule depuis `upsell_decision_log` (`kind = winner`) et se clôt par une ligne `kind = manual`. Aucune colonne ajoutée. |

## Noms ajoutés au référentiel (à valider)

| Nom | Où | Rôle |
|---|---|---|
| `upsell` | `AdminShell.active`, `NavItem.key`, `RbacResource` | Entrée de menu et ressource de droits (la ressource est déjà dans D17) |
| `?upsell=with\|checked` | `/admin/leads` | Filtre de la liste des leads |
| `&arm=uar_…` | `/admin/leads` | Filtre posé par le lien « voir les commandes » d'un bras |
| `duplicateFrom`, `asNewVersion` | corps de `POST /api/admin/upsell/presentations` | Duplication en variante, nouvelle version |
| Clés de blocs `titre`, `prix`, `prix_reference`, `assurance`, `titre_coche`, `detail_coche`, `option_un`, `option_deux` | `upsell_presentation.content.<langue>` | Blocs de texte du référentiel ; `prix` et `prix_reference` sont deux blocs distincts (AR11) |
| `_relu` `{par, le}` | `upsell_presentation.content.ar` | Arabe marqué comme relu par une personne native |
| Clés de style `fond`, `bordure`, `accent` | `upsell_presentation.style` | Reprises de `regles.yaml` > `D1-style` |
| `UPSELL_STAGES` | `src/lib/analytics/queries/checkout.ts` | Les deux marches ajoutées, à part de `CHECKOUT_STAGES` |
| `requireUpsell(action)` | `src/lib/upsell/admin/guard.ts` | Garde des routes |
| `computeUpsellAlerts()` dans `admin/alerts.ts` | `src/lib/upsell/` | Calcul des alertes (fichier absent de l'arborescence du référentiel) |
| Composants `Overview`, `OffersList`, `OfferForm`, `PresentationsList`, `PresentationEditor`, `PhonePreview`, `CompliancePanel`, `ExperimentsList`, `ExperimentDetail`, `SetupWizard`, `SettingsForm` | `src/components/admin/upsell/` | Un composant par écran |
| `arms[]` | corps de `PATCH /api/admin/upsell/experiments/[id]` | Les bras se modifient avec l'expérience (pas de route propre), brouillon seulement |
| Codes d'erreur d'API | voir [roles.md](roles.md) §4 | `upsell_forbidden`, `upsell_not_found`, `upsell_stale_version`, `upsell_content_lint_failed`, `upsell_presentation_frozen`, `upsell_offer_in_use`, `upsell_presentation_in_use`, `upsell_experiment_conflict`, `upsell_experiment_invalid`, `upsell_bad_transition` |
| `A-UPS-01` … `A-UPS-09` (plus `01b`, `05b`, `06b`) | [interface-proactive.md](interface-proactive.md) | Codes d'alerte |
| `detail.type` du journal | `upsell_decision_log.detail` | `delivery_check`, `start`, `pause`, `resume`, `stop`, `settings`, `ack` pour les lignes `kind = manual` |
| Actions d'audit | `audit_events` | `upsell.offer.*`, `upsell.presentation.*`, `upsell.experiment.*`, `upsell.settings.update` |

## Écarts relevés

| Sujet | Écart | Traitement |
|---|---|---|
| `B1-supplement` (`regles.yaml`) | la règle vise « le titre », mais les textes de départ de la proposition finale mettent `{{prix}}` dans le bloc prix | l'éditeur accepte le titre **ou** le bloc prix, comme `regles.yaml` |
| `{{taux_prise}}` | cité par `regles.yaml` (`C9`, `VARIABLES`), absent de `variables_de_texte` du référentiel | traité comme variable conditionnelle, grisée tant que `C9` n'est pas remplie |
| `upsell_presentation.version` | une seule colonne, pas de table de versions ni de lien entre versions | lignée par la colonne `source_presentation_id` (référentiel ; présente dans la migration) |
| Journal : accusé de lecture, vérification de livraison | `kind` n'a pas de valeur dédiée | lignes `kind = manual` avec `detail.type` |
| Rupture de stock | le référentiel ne dit pas si l'encadré est servi quand le produit est en rupture | tranché : rupture connue au rendu = carte absente (référentiel > `rupture_de_stock`, AR10 ; `07-prix-commande/stock.md` §4) |
| Style de l'admin | `CouponsManager.tsx` emploie `encre/sauge/creme`, le reste de l'admin `stone` | `stone` retenu (BO-01) |
| Menu | `AdminShell.tsx` porte 19 entrées en dur ; `defaults.ts` (`navDefault`) en porte une liste différente et plus courte | les deux sont à compléter |

## Non vérifié

- La palette exacte de la charte cliente (ivoire, sable, sauge pâle, rose poudre) : les valeurs hexadécimales de la maquette sont approchées, à reprendre des jetons du projet.
- Le sélecteur de la médiathèque existant (`/admin/media`) n'a pas été lu : sa réutilisation dans l'éditeur est supposée.
- La façon dont `hasPermission` lit le rôle (`src/lib/legal/permissions.ts`) n'a été lue que par son appel dans `src/lib/coupons/permissions.ts`.
- Le canal des alertes hors admin (e-mail, autre) n'est pas fixé par le référentiel.
- La méthode de calcul de l'intervalle et de la probabilité d'être le meilleur appartient à `09-experimentation/` ; ce dossier fixe seulement leur affichage.
- Les diagrammes `.puml` n'ont pas pu être rendus ici.
- La maquette a été contrôlée par script : syntaxe (`node --check`), puis 69 vérifications sous jsdom (toutes les vues, saisie dans l'éditeur, conformité, bascules, publication, actions d'expérience, assistant, filtre des leads), sans erreur de script. Elle n'a pas été ouverte dans un navigateur réel : la mise en page, la mesure de hauteur de l'encadré et le rendu de l'arabe restent à regarder à l'œil.
- Les couleurs de la charte cliente dans la maquette sont approchées ; l'or poudré y est foncé pour passer le contraste de 3.
