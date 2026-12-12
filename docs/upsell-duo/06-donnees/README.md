# 06 — Données

Noms et décisions : [referentiel.yaml](../00-cadrage/referentiel.yaml) (D02, D06, D07, D21). État du code : [cartographie](../01-recherche/cartographie-existant.md) §2.

## Contenu

| Fichier | Ce qu'il fixe |
|---|---|
| [schema.md](schema.md) | Chaque table et chaque colonne ajoutée : rôle, contraintes, index, clés étrangères, règles de suppression, forme des colonnes `jsonb` |
| [schema.puml](schema.puml) | Diagramme entité-relation (7 tables `upsell_*`, `orders`, `order_items`, `chat_lead`) |
| [dictionnaire.csv](dictionnaire.csv) | Une ligne par colonne : type, nul, défaut, description, exemple |
| [migration-0089_upsell_init.sql](migration-0089_upsell_init.sql) | La migration complète, rejouable |
| [requetes.sql](requetes.sql) | Requêtes de lecture : statistiques par bras, contrôle de répartition, commandes avec upsell, abandons cochés, trafic de l'étape 2 (question Q3) |
| [exemples.json](exemples.json) | Un jeu de données cohérent : offre, présentations, expérience à 4 bras, affectations, commande à 2 lignes |
| [retour-arriere.md](retour-arriere.md) | Revenir à l'ancien code sans toucher à la base ; numérotation 0089 / 0090 |

## Décisions

| N° | Décision | Raison |
|---|---|---|
| DN1 | 7 tables `upsell_*`, 6 colonnes ajoutées à 3 tables existantes. Rien n'est modifié ni supprimé. | D07, G5 |
| DN2 | Les 6 colonnes ajoutées sont nulles ou ont un défaut constant. L'ancien code écrit et lit sans les connaître. | Retour arrière sans migration inverse |
| DN3 | **Remplacée le 10/12/2026 (revue indépendante, I1)** : aucune clé étrangère entre les tables existantes et les tables `upsell_*`, dans aucun sens. `orders.upsell_arm_id` et `order_items.upsell_offer_id` sont de simples colonnes ; l'intégrité est tenue par le code (`schema.md` §4.1). Aucune suppression ni aucun `TRUNCATE … CASCADE` d'un côté ne peut toucher l'autre. |
| DN4 | **Modifiée (I1)** : `upsell_assignment.chat_lead_id` et `.order_id` sont de simples colonnes ; une fiche supprimée laisse sa ligne de mesure (aucun code du site ne supprime une fiche aujourd'hui). Un bras ou une expérience qui a des affectations ne se supprime pas (`RESTRICT`). | La mesure ne garde pas de fiche effacée ; elle ne perd pas un bras par erreur |
| DN5 | Les listes fermées (statuts, gabarits, emplacements, stratégies) sont des `text` avec contrainte `CHECK`, pas des types `enum`. | Ajouter une valeur = une ligne de migration, sans `ALTER TYPE` hors transaction |
| DN6 | Trois règles métier sont tenues par la base, pas seulement par le code : un seul témoin par expérience, une seule expérience en cours par emplacement, une seule affectation par fiche et par expérience. | F1, F2, règle `UNE-SEULE` |
| DN7 | La ligne `upsell_settings` est insérée avec `enabled = false`. Jouer la migration ne change rien au site. | D16 |
| DN8 | La forme de `upsell_offer.lines` et de `upsell_offer.eligibility` est fixée ici (voir schema.md §3). Champs : `compareAtSource`, et les deux prix `unitPriceCents` (sans code) et `unitPriceWithCodeCents` (avec code promo, AR28). | Question Q2, AR19 |
| DN9 | `upsell_assignment.forced` (AR21) : une fiche dont le bras est imposé par `?upsell=<clé de bras>` a sa ligne, marquée, et toutes les statistiques l'excluent. `upsell_decision_log.kind` accepte `alert`. La table des images s'appelle `media` (AR18). `upsell_presentation.source_presentation_id` (colonne du référentiel, oubliée dans la première version de la migration) est ajoutée. | Arbitrages du 10/12, contrôle de cohérence |

## Vérifié

- La migration a été jouée **deux fois de suite** dans un schéma jetable `upsell_verif`, avec des tables factices `orders`, `order_items`, `chat_lead`, `admin_users`, `media` ; puis le schéma a été supprimé. 37 instructions, aucune erreur à la seconde passe.
- Après migration : une ligne `order_items` existante vaut `line_kind = 'main'` ; une commande existante vaut `upsell_cents = 0` ; une insertion « ancien code » (sans les nouvelles colonnes) passe.
- Dix écritures interdites ont été tentées et toutes refusées (second témoin, bras sans présentation, deux expériences en cours, affectation en double, `line_kind` inconnu, part témoin à 3 %, etc.).
- **Rejoué par le contrôle de cohérence après l'ajout de `forced`, de `alert` et de `source_presentation_id`** (même méthode : PGlite, schéma jetable `upsell_verif`, supprimé ensuite) : 37 instructions, deux passes sans erreur ; `forced` est `boolean NOT NULL DEFAULT false` ; le jeu de `exemples.json` s'insère sans colonne inconnue ; 11 écritures interdites refusées sur 11 ; une ligne `kind = 'alert'` et une affectation `forced = true` sont acceptées ; les 9 requêtes de `requetes.sql` s'exécutent et R1 ne compte pas la fiche forcée.
- Les requêtes de [requetes.sql](requetes.sql) ont été exécutées sur ce même schéma avec le jeu de [exemples.json](exemples.json).
- `exemples.json` se charge ; `dictionnaire.csv` a 7 colonnes sur chaque ligne.

## Non vérifié

- **Moteur de vérification.** Le conteneur `femiglow-test-pg` était arrêté (« Exited ») : il n'a pas été démarré. La vérification a tourné sur PGlite 0.4.6 (PostgreSQL 17.5 compilé en WebAssembly, en mémoire, déjà présent dans les dépendances du projet). À rejouer une fois sur le conteneur ou sur une copie de la base avant la mise en ligne.
- Version de PostgreSQL en production : non lue. La migration n'emploie rien de postérieur à PostgreSQL 11.
- Le fichier Drizzle `src/lib/upsell/db/schema.ts` n'est pas écrit ici : il doit décrire exactement ces colonnes. `pnpm db:generate` ne doit produire aucune différence après coup.
- Le plan de purge `src/lib/reset/planner.ts` ne connaît pas les tables `upsell_*` : à compléter (ordre : `upsell_assignment`, puis `upsell_decision_log`, `upsell_arm`, `upsell_experiment`, `upsell_presentation`, `upsell_offer`).
- Taille réelle de `orders` et `chat_lead` : non lue. Les index créés sur ces tables posent un verrou bref ; `lock_timeout = 3s` fait échouer la migration plutôt que d'attendre.
