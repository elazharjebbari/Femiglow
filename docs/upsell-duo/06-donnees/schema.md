# Schéma de données de l'upsell

Fait foi pour les noms : [referentiel.yaml](../00-cadrage/referentiel.yaml). Migration : [migration-0089_upsell_init.sql](migration-0089_upsell_init.sql). Toutes les colonnes : [dictionnaire.csv](dictionnaire.csv).

Légende : **[lu]** constaté dans le code de production ; **[décidé]** fixé par ce dossier.

## 1. Vue d'ensemble

| Table | Rôle | Lignes attendues |
|---|---|---|
| `upsell_settings` | Interrupteur général et réglages par défaut | 1 (`id = 'default'`) |
| `upsell_offer` | « Quoi et combien » : lignes ajoutées, prix, libellé CRM | quelques-unes |
| `upsell_presentation` | « Comment c'est montré » : gabarit, textes, style, image | quelques dizaines |
| `upsell_experiment` | Mise en concurrence de présentations | quelques-unes par an |
| `upsell_arm` | Un bras d'une expérience (dont le témoin) | 2 à 5 par expérience |
| `upsell_assignment` | Une ligne par fiche entrée à l'étape 2 et par expérience : bras, exposition, coche, commande | une par fiche |
| `upsell_decision_log` | Journal des décisions, humaines et automatiques | une par décision |

Colonnes ajoutées aux tables existantes :

| Table | Colonne | Type | Défaut | Rôle |
|---|---|---|---|---|
| `order_items` | `line_kind` | `text NOT NULL` | `'main'` | `main` ou `upsell` (D02) |
| `order_items` | `upsell_offer_id` | `text NULL` | — | Offre à l'origine de la ligne |
| `order_items` | `compare_at_unit_price_cents` | `integer NULL` | — | Prix de référence affiché à la cliente au moment de la commande |
| `orders` | `upsell_cents` | `integer NOT NULL` | `0` | Somme des lignes d'upsell (D21) |
| `orders` | `upsell_arm_id` | `text NULL` | — | Bras de la fiche, témoin compris (D21) |
| `chat_lead` | `upsell_state` | `jsonb NULL` | — | État courant de l'upsell sur la fiche (D06, D14) |

## 2. Tables

### 2.1 `upsell_settings`

Une seule ligne. La contrainte `CHECK (id = 'default')` interdit d'en créer une seconde.

| Colonne | Pourquoi |
|---|---|
| `enabled` | Interrupteur de l'admin (D16). `false` à la migration. S'ajoute à la variable serveur `CHECKOUT_UPSELL` : l'upsell est servi seulement si les deux l'autorisent |
| `holdout_default_pct` | Part témoin proposée à la création d'une expérience (D08). `CHECK` 5 à 50 |
| `guardrail_drop_bp` | Baisse tolérée du taux de commande, en points de base : 150 = 1,5 point (D09). `CHECK` 0 à 10000 |
| `updated_by` | Identifiant du compte d'admin. Simple colonne, sans clé étrangère (revue I1, §4) : un compte supprimé laisse son identifiant |

### 2.2 `upsell_offer`

| Colonne | Pourquoi |
|---|---|
| `key` | Identifiant lisible, unique, figé après la première commande. Il part dans la note du CRM : `upsell:duo-maman +59 MAD` (D13). `CHECK` : minuscules, chiffres, tirets, 2 à 40 caractères |
| `type` | `extra_unit` ou `other_product` (D19). Sert à l'admin et à l'éligibilité ; le calcul du prix est le même |
| `status` | `draft`, `active`, `archived`. Seule une offre `active` peut être vendue |
| `lines` | Tableau `jsonb` des lignes ajoutées à la commande (forme au §3.1) |
| `eligibility` | Conditions `jsonb` (forme au §3.2) |
| `crm_label` | Nom de la ligne dans la commande et sur la carte Trello : « Kit duo » (D02, D13). 1 à 60 caractères |
| `max_per_order` | Nombre maximal d'exemplaires de l'offre dans une commande. 1 en version 1. `CHECK` 1 à 5 |

Suppression : interdite dès qu'une présentation la vise (`RESTRICT`). Une offre déjà vendue s'archive : le dépôt des offres refuse de la supprimer (`upsell_offer_in_use`, raison `sold`). `order_items.upsell_offer_id` est une simple colonne (revue I1, §4) : si l'offre disparaît tout de même (purge), la ligne reste telle quelle, avec son identifiant d'offre, son nom et son prix.

Index : `upsell_offer_key_uniq` (unique sur `key`), `upsell_offer_status_idx` (`status`, `updated_at`).

### 2.3 `upsell_presentation`

| Colonne | Pourquoi |
|---|---|
| `offer_id` | L'offre montrée. `RESTRICT` |
| `template` | `carte_case`, `carte_photo`, `bascule_duo`, `ligne_discrete` |
| `placement` | `step2_inline` en version 1 ; `after_confirm` et `thank_you` déjà admis par la contrainte pour la version 1.1 |
| `content` | Blocs de texte par langue, avec variables (D18). Forme détaillée dans `05-back-office/` |
| `style` | Fond, bordure, accent choisis dans la liste fermée de la charte (règle D1-style) |
| `media_id` | Image de la vignette. Identifiant dans `media` **[lu : la table s'appelle `media`, pas `media_assets`]**. Simple colonne, sans clé étrangère (revue I1, §4) : l'image est vérifiée par le code à l'écriture et à la publication ; une image supprimée ensuite n'est simplement pas servie (carte sans vignette) |
| `status` | `draft`, `published`, `archived` |
| `version` | Incrémentée à chaque publication. Une présentation publiée ne se modifie plus (F8) : la corriger crée une nouvelle ligne |
| `source_presentation_id` | Version dont celle-ci est issue (référentiel > `versions_de_presentation`) : modifier une présentation publiée crée une nouvelle ligne, `version + 1`, liée à la précédente. Nul pour une première version. Clé vers `upsell_presentation`, `SET NULL` |
| `published_at` | Date de publication |

Suppression : interdite si un bras la vise (`RESTRICT`).

### 2.4 `upsell_experiment`

| Colonne | Pourquoi |
|---|---|
| `key` | Clé stable du tirage. Ne change jamais après le lancement **[lu : même règle que `kit-step2-v2`, `step2-variant.ts:13`]** |
| `status` | `draft`, `running`, `paused`, `completed` |
| `placement` | Emplacement concerné |
| `strategy` | `fixed`, `test_and_roll`, `thompson` (D10) |
| `strategy_config` | Paramètres de la stratégie (`jsonb`) ; détail dans `09-experimentation/` |
| `holdout_pct` | Part témoin, 5 à 50 (D08) |
| `auto_switch` | Bascule automatique autorisée. `false` par défaut (question Q9) |
| `min_days`, `min_per_arm` | Seuils de la bascule : 7 jours pleins, 400 fiches mûres par bras (AR02, qui remplace D11) |
| `started_at`, `ended_at` | Bornes ; `CHECK ended_at >= started_at` |
| `winner_arm_id` | Bras gagnant. Clé vers `upsell_arm`, `SET NULL`. Ajoutée après la création de `upsell_arm` (référence croisée) |
| `weights_updated_at` | Dernier recalcul des poids par la tâche planifiée (au plus une fois par heure) |

Index : `upsell_experiment_key_uniq` ; **`upsell_experiment_running_uniq`** : unique sur `placement` pour `status = 'running'` — la base refuse une seconde expérience en cours au même emplacement (règle `UNE-SEULE`).

Suppression : aucune route d'admin ne supprime une expérience (référentiel). En base, elle est refusée dès qu'une affectation existe.

### 2.5 `upsell_arm`

| Colonne | Pourquoi |
|---|---|
| `experiment_id` | `CASCADE` : un brouillon d'expérience supprimé emporte ses bras |
| `key` | Clé courte, unique dans l'expérience (`temoin`, `a`, `b`, `c`). Elle part dans les événements (`upsell_arm`) |
| `is_control`, `presentation_id` | `CHECK` : le témoin n'a pas de présentation, les autres en ont une |
| `base_weight_bp` | Poids voulu à la création, en points de base (somme 10000) |
| `weight_bp` | Poids en service, recalculé par le bandit ou la bascule. Égal à `base_weight_bp` en parts fixes |
| `status` | `active`, `paused`, `winner`, `stopped` |

Index : `upsell_arm_experiment_key_uniq` ; **`upsell_arm_control_uniq`** : un seul témoin par expérience (F2) ; `upsell_arm_presentation_idx`.

La somme des poids à 10000 n'est pas tenue par la base (elle porterait sur plusieurs lignes) : elle est contrôlée par le code au lancement et à chaque recalcul.

### 2.6 `upsell_assignment`

Cœur de la mesure (D06). Une ligne est créée quand une fiche **entre à l'étape 2** avec une expérience en cours, témoin compris. Les statistiques se lisent ici ; elles ne dépendent pas du consentement aux cookies.

| Colonne | Écrite quand | Par |
|---|---|---|
| `experiment_id`, `arm_id`, `chat_lead_id`, `anonymous_id`, `locale`, `device`, `assigned_at` | Premier appel `PATCH …/upsell` de la fiche | Route publique |
| `exposed_at` | L'encadré a été visible (50 %, 1 s). Jamais écrasée | Route publique |
| `selected_at` | Première coche. Jamais écrasée | Route publique |
| `unselected_at` | Dernière décoche | Route publique |
| `selected_final` | État courant de la case ; figé à la commande sur ce que la commande contient réellement | Route publique, puis route de commande |
| `order_id`, `order_net_cents` | Commande créée. `order_net_cents` = total commandé **hors livraison**, remise déduite, 2e kit compris | Route de commande |
| `upsell_cents` | Montant de la ligne d'upsell dans la commande ; 0 sinon | Route de commande |
| `forced` | Vrai quand le bras a été imposé pour la recette par `?upsell=<clé de bras>` (AR21). Faux par défaut. Les lignes forcées sont **exclues de toutes les statistiques** (`WHERE NOT forced`) et du contrôle de répartition | Route publique, à l'affectation |

Contraintes : `order_id` et `order_net_cents` sont nuls ensemble ou remplis ensemble ; `locale` ∈ `fr`, `ar`, `en` (langue d'affichage) ; `device` ∈ `mobile`, `tablet`, `desktop` ou nul.

Index : **`upsell_assignment_lead_experiment_uniq`** (`chat_lead_id`, `experiment_id`) : une fiche garde son bras (F1), et la première écriture gagne (`ON CONFLICT DO NOTHING`) ; `upsell_assignment_experiment_arm_idx` (`experiment_id`, `arm_id`, `assigned_at`) pour les statistiques ; `upsell_assignment_assigned_at_idx` ; index partiels sur `order_id` et `anonymous_id`.

Suppression : `chat_lead_id` et `order_id` sont de simples colonnes, sans clé étrangère (revue I1, §4). Une fiche ou une commande supprimée laisse la ligne de mesure telle quelle (aucun code du site ne supprime une fiche ni une commande aujourd'hui) ; les purges de test suppriment la ligne elles-mêmes. Il n'y a plus de `SET NULL` sur `order_id`, qui heurtait la contrainte de paire (revue M5).

### 2.7 `upsell_decision_log`

| Colonne | Pourquoi |
|---|---|
| `kind` | `weights` (recalcul), `pause_arm` (garde-fou), `winner` (bascule), `manual` (action d'un admin), `rollback` (annulation), `alert` (alerte envoyée, pour ne pas la renvoyer ; référentiel > `noms_ajoutes`) |
| `detail` | Ce qui a été décidé et sur quels chiffres (`jsonb`) |
| `actor` | Identifiant d'admin ou `system`. Pas de clé étrangère : le journal survit à la suppression d'un compte |

Index : (`experiment_id`, `at` décroissant). Suppression : avec l'expérience (`CASCADE`).

## 3. Forme des colonnes `jsonb`

### 3.1 `upsell_offer.lines`

```json
[
  {
    "sku": "FEMI-KIT-100",
    "variantId": "pvar_0c01jxc1yn4kjp3b",
    "quantity": 1,
    "unitPriceCents": 9900,
    "unitPriceWithCodeCents": 5900,
    "compareAtUnitPriceCents": 9900,
    "compareAtSource": "main_net"
  }
]
```

| Champ | Règle |
|---|---|
| `sku` | Variante existante (règle `SKU-EXISTE`). Pour `extra_unit`, c'est le SKU du kit |
| `variantId` | Facultatif ; sert à l'indicateur de stock |
| `quantity` | Entier ≥ 1. 1 en version 1 |
| `unitPriceCents` | > 0 (règle `PRIX-COHERENT`). Prix **sans code promo** : 9900 (AR28) |
| `unitPriceWithCodeCents` | Prix **avec un code promo valide** appliqué à la commande : 5900 (AR27). Nul = même prix que `unitPriceCents`. Entre 1 et `unitPriceCents`. Un crédit de fidélité ne compte pas comme un code ; le serveur choisit à la commande d'après le code réellement validé |
| `compareAtUnitPriceCents` | Nul, ou strictement supérieur à `unitPriceCents` |
| `compareAtSource` | **[décidé, ajouté au référentiel]** `fixed` : le prix de référence affiché est `compareAtUnitPriceCents`. `main_net` : c'est le prix net que la cliente paie pour le kit principal (99 MAD avec GLOW99, 199 MAD sans code) ; `compareAtUnitPriceCents` sert alors d'exemple dans l'aperçu de l'admin. Réponse par défaut à la question Q2 (AR19). Offre de départ : `main_net` |

### 3.2 `upsell_offer.eligibility`

```json
{ "locales": ["fr", "ar"], "devices": [], "coupon": "any", "cities": { "mode": "all", "slugs": [] }, "mainSkus": [] }
```

Une clé absente ou une liste vide veut dire « pas de condition ». `coupon` ∈ `any`, `with`, `without`. `cities.mode` ∈ `all`, `include`, `exclude`. `mainSkus` : le panier principal doit contenir un de ces SKU ; pour `extra_unit`, la condition implicite est « le panier contient le SKU de la ligne d'offre ».

### 3.3 `chat_lead.upsell_state`

```json
{ "experimentId": "uex_…", "armId": "uar_…", "offerId": "uof_…", "presentationId": "upr_…", "exposed": true, "selected": true, "upsellCents": 5900 }
```

Forme du référentiel, sans ajout. `offerId` et `presentationId` sont nuls pour le témoin. Colonne de confort : elle évite une jointure dans la liste des leads et dans le webhook d'abandon. La mesure, elle, se lit dans `upsell_assignment`.

### 3.4 `chat_lead.cart_snapshot` (colonne existante)

Aucune migration : la colonne est déjà un `jsonb` **[lu, `chat/db/schema.ts:601-614`]**. Une ligne d'upsell y porte un champ de plus, `"kind": "upsell"`. Les lignes sans `kind` sont des lignes principales. Détail : [10-crm-abandon/abandon.md](../10-crm-abandon/abandon.md).

## 4. Clés étrangères et suppressions, en un tableau

| De | Vers | À la suppression de la cible |
|---|---|---|
| `upsell_presentation.offer_id` | `upsell_offer.id` | `RESTRICT` |
| `upsell_arm.experiment_id` | `upsell_experiment.id` | `CASCADE` |
| `upsell_arm.presentation_id` | `upsell_presentation.id` | `RESTRICT` |
| `upsell_experiment.winner_arm_id` | `upsell_arm.id` | `SET NULL` |
| `upsell_assignment.experiment_id` | `upsell_experiment.id` | `RESTRICT` |
| `upsell_assignment.arm_id` | `upsell_arm.id` | `RESTRICT` |
| `upsell_decision_log.experiment_id` | `upsell_experiment.id` | `CASCADE` |

Toutes les clés étrangères relient **deux tables `upsell_*`** : huit, pas une de plus.

### 4.1 Aucune clé entre les tables existantes et les tables `upsell_*` (revue indépendante, constat I1)

Décision du 10/12/2026. `TRUNCATE … CASCADE` vide toute table qui référence une table vidée, quelle que soit la règle `ON DELETE`. Avec des clés entre les deux mondes, l'outil de réinitialisation (`src/lib/reset/phases/wipe-db.ts`) vidait `orders` et `order_items` par ricochet en purgeant `upsell_arm`, `upsell_offer` ou `media`. Les colonnes ci-dessous sont donc de **simples colonnes** ; l'intégrité est tenue par le code.

| Colonne | Désigne | Qui tient l'intégrité |
|---|---|---|
| `orders.upsell_arm_id` | `upsell_arm.id` | Écrit par la commande d'après l'affectation de la fiche. Un bras supprimé laisse son identifiant ; les écrans des leads l'affichent sans nom |
| `order_items.upsell_offer_id` | `upsell_offer.id` | Écrit par la commande d'après l'offre lue en base. Une offre vendue ne se supprime pas (dépôt des offres) |
| `upsell_presentation.media_id` | `media.id` | Routes d'admin : image vérifiée à l'écriture et à la publication. Image absente au rendu : pas de vignette |
| `upsell_assignment.chat_lead_id` | `chat_lead.id` | Écrit par le tirage, après lecture de la fiche |
| `upsell_assignment.order_id` | `orders.id` | Écrit par la route de commande, juste après la création de la commande |
| `upsell_settings.updated_by`, `upsell_offer.created_by`, `upsell_presentation.created_by`, `upsell_experiment.created_by` | `admin_users.id` | Identifiant de la session d'admin |

Prouvé sur PGlite (`src/lib/upsell/db/migration.pglite.integration.test.ts`) et rejoué à la main sur PostgreSQL 18.6 dans un schéma jetable de la base de test : `TRUNCATE media CASCADE`, `TRUNCATE upsell_arm CASCADE` et la purge des six tables de l'upsell laissent `orders`, `order_items` et `chat_lead` intactes ; `TRUNCATE orders, order_items, chat_lead CASCADE` ne vide aucune table de l'upsell.

Pour les bases de test où la forme antérieure de la migration a été jouée, la migration se termine par neuf `ALTER TABLE … DROP CONSTRAINT IF EXISTS …` ; rejouée, elle retire les neuf clés sans toucher aux données.

`orders.chat_lead_id` n'a pas de clé étrangère aujourd'hui **[lu, `db/schema.ts:87`]** : ce n'est pas changé.

## 5. Index ajoutés aux tables existantes

| Index | Sert à |
|---|---|
| `order_items_upsell_idx` (`order_id`) pour `line_kind = 'upsell'` | Fiche du lead : retrouver la ligne d'upsell |
| `orders_upsell_idx` (`created_at`) pour `upsell_cents > 0` | Filtre « avec upsell » de la liste des leads |
| `orders_upsell_arm_idx` (`upsell_arm_id`, `created_at`) | Statistiques par bras lues sur les commandes |
| `chat_lead_upsell_selected_idx` (`created_at`) pour `upsell_state->>'selected' = 'true'` | Abandons avec 2e kit coché |

## 6. Qui écrit quoi

| Écriture | Fichier prévu | Échec |
|---|---|---|
| Affectation, exposition, coche, `upsell_state`, `cart_snapshot` | `src/app/api/checkout/lead/[leadId]/upsell/route.ts` → `src/lib/upsell/db/repos/assignments.ts` | Répond 200 `applied: false`, journal `upsell.state.failed`. La commande n'est jamais bloquée |
| `order_items.line_kind`, `upsell_offer_id`, `compare_at_unit_price_cents`, `orders.upsell_cents`, `orders.upsell_arm_id` | `src/lib/checkout/repos/order-repo.ts`, dans la même écriture que la commande | Échec = échec de la commande (comme aujourd'hui) |
| `upsell_assignment.order_id`, `order_net_cents`, `upsell_cents`, `selected_final` | `src/app/api/checkout/order/route.ts`, après la commande | Non bloquant, journal `checkout.order.upsell_link_failed`. Rattrapage : requête R8 de [requetes.sql](requetes.sql) |

## 7. Écarts relevés

| Sujet | Référentiel ou consigne | Code réel | Retenu |
|---|---|---|---|
| Table des images | « `media_assets` (ou équivalent) » | La table s'appelle `media` (`db/schema.ts:365`) | `media` (AR18) |
| Colonnes de `upsell_assignment` | La liste ne cite pas `experiment_id` | Nécessaire à l'unicité « par fiche et par expérience » | Ajoutée, avec `id`, `updated_at` et `forced` (AR21) |
| Colonnes techniques | Non listées | — | `id`, `created_at`, `updated_at`, `created_by` ajoutées aux tables de configuration ; `published_at` à `upsell_presentation` |
| `compareAtSource` | Absent | — | Ajouté dans `lines` (question Q2) |
