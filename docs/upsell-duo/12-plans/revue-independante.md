# Revue indépendante — upsell « 2e kit », branche `feat/upsell-duo` contre `b51660cb`

Date : 10/12/2026. Relecture en lecture seule. Commit lu : `d146765e` (la branche a avancé de trois commits pendant la lecture : `cb8efcfd` → `529c7bda` → `d94ee1c5` → `d146765e`). Arbre de travail non propre au moment de la revue : `CartePhoto.test.tsx`, `upsell.css`, `tsconfig.json` modifiés et non commités.

## Verdict

**Déployable service coupé : OUI SOUS CONDITIONS.**

Aucun chemin trouvé où le code neuf, service coupé, change le prix, le corps de commande, la charge utile du CRM ou l'événement d'achat d'une commande d'aujourd'hui. Trois conditions avant de lancer `bin/deployer-upsell.sh` :

1. **B1** — garder les fichiers statiques de l'ancien build à la bascule (une ligne dans le script), sinon une cliente en cours de formulaire au moment de la bascule peut perdre sa commande.
2. **B2** — poser `CHECKOUT_UPSELL=off` sur le serveur avant `installer` : aujourd'hui une seule barrière (`upsell_settings.enabled`) tient le service fermé, et la variable absente vaut « ouvert ».
3. **B3** — figer le commit : pousser la branche (elle n'existe pas sur `origin`), arbre propre, build refait sur ce commit.

À traiter avant d'ouvrir le service : I1 à I6.

### Ce qui a été fait

- Lu en entier : le diff de tous les fichiers existants du tunnel (dépôt de commande, route de commande, store, mutations, schémas, frais, dépôt des fiches, coquille, étape 2, remerciement, section /kit, pages, sources de webhooks, suivi, Meta, cron, schémas de base), puis `serve.ts`, `assignment.ts`, `compose-cart.ts`, `offer-quote.ts`, `config.ts`, la route `PATCH …/upsell`, le dépôt des réglages, une partie de `client.ts` et de `assignments.ts`.
- Délégué à deux relecteurs, puis recoupé sur les points graves : routes et pages d'admin ; migration et script de déploiement.
- Tests lancés (5 fichiers, 150 tests, tous verts) : `order-upsell.pglite.integration`, `order-duplicate.pglite.integration`, `order-upsell.unit`, `wizard-store.upsell`, `providers/meta`.
- **Non lu ligne à ligne** : `use-upsell.ts` (769 lignes), les gabarits de carte, les composants d'admin, `experiment/{decide,thompson,readings}.ts`, `stats/queries.ts`. Ces fichiers ne sont chargés ou exécutés que service ouvert.
- **Non vérifié** : version de PostgreSQL et volumétrie en production, commit réellement servi, variables de l'unité systemd, comportement réel du CRM.

---

## BLOQUANT — à corriger avant de déployer

### B1 — La bascule supprime les fichiers statiques de l'ancien build

- **Où** : `bin/deployer-upsell.sh:428-430` (`rm -rf .next-prev; mv .next .next-prev; mv .next-build .next`).
- **Scénario** : une cliente a ouvert `/kit` avant la bascule et remplit l'étape 1. Dans le code en production, l'étape 2 est un morceau chargé à la demande (`b51660cb:src/components/checkout/wizard/WizardShell.tsx:62-77`, `lazy(() => import(…AddressStepV2))`, de même `ThankYouStep`). Après la bascule, l'ancien `static/` n'est plus servi : le morceau répond 404, l'étape 2 ne s'affiche pas. La fiche est créée, la commande ne l'est pas. 113 commits changent presque toutes les empreintes de fichiers.
- **Preuve** : lecture du script et de `WizardShell.tsx` de `b51660cb`. Non reproduit. Je n'ai pas vérifié si une barrière d'erreur recharge la page dans ce cas.
- **Nuance** : même mécanique que `bin/deployer-accuse.sh:188-190` ; le risque existait aux déploiements précédents. Il est plus large ici.
- **Correction** : avant la ligne 428, `cp -an .next/static/. .next-build/static/` (noms à empreinte, pas de collision), et déployer à l'heure creuse.

### B2 — Une seule barrière tient le service fermé ; la variable absente ou mal écrite vaut « ouvert »

- **Où** : `apps/web/src/lib/upsell/config.ts:60-67` ; `apps/web/src/lib/env.ts` (`CHECKOUT_UPSELL: z.string().optional()`) ; le script ne pose jamais la variable (`grep CHECKOUT_UPSELL bin/deployer-upsell.sh` : aucune écriture).
- **Scénario 1** : après le déploiement, le service n'est fermé que par `upsell_settings.enabled = false`. Tout compte d'admin peut l'ouvrir (voir I2). Le « coupe-circuit » annoncé n'est pas enclenché.
- **Scénario 2** : pour couper en urgence, quelqu'un écrit `CHECKOUT_UPSELL=disabled` ou `offf` : lu « ouvert », avec un seul `console.warn`.
- **Coût de la variable absente, service coupé (vérifié)** : une lecture de `upsell_settings` par rendu de `/kit` (`serve.ts:264`, délai 1 500 ms), deux par commande (`order-repo.ts` `readUpsellLeadContext`, `order/route.ts` `linkOrderToUpsellAssignment`), une par renvoi de l'étape 1 (`lead-repo.ts` `recomposeCartOnResend`), une par passage du cron. Avec `CHECKOUT_UPSELL=off` : zéro requête. Dans tous les cas un échec de cette lecture est attrapé et lu « coupé » ; le test « tables de l'upsell absentes : la commande d'un kit passe » est vert.
- **Correction** : écrire `CHECKOUT_UPSELL=off` dans l'environnement du serveur avant `installer`, le retirer à l'ouverture. Et lire une valeur inconnue comme `off`.

### B3 — Le commit à déployer n'est pas figé

- **Constat** : `origin/feat/upsell-duo` n'existe pas (rapport du relecteur : `git ls-remote` vide) ; le `git fetch` de `deployer-upsell.sh:192` échouerait sous `set -e` sans message clair. Trois commits sont arrivés pendant la revue ; trois fichiers suivis sont modifiés sans être commités (dont `apps/web/tsconfig.json`).
- **Correction** : commiter ou écarter ces modifications, pousser, recompiler, et noter le commit déployé. Le script refuse déjà un arbre sale et un build plus vieux que le dernier commit.

---

## IMPORTANT — avant d'ouvrir le service

### I1 — L'outil de réinitialisation peut vider `orders` et `order_items` dès la migration

- **Où** : `apps/web/src/lib/reset/phases/wipe-db.ts:62` (`TRUNCATE … RESTART IDENTITY CASCADE`) ; `drizzle/migrations/0089_upsell_init.sql:87, 165, 293, 310` ; `apps/web/src/lib/reset/planner.ts:17-25`.
- **Scénario** : la migration ajoute `orders.upsell_arm_id → upsell_arm`, `order_items.upsell_offer_id → upsell_offer`, `upsell_arm.presentation_id → upsell_presentation`, `upsell_presentation.media_id → media`. `TRUNCATE … CASCADE` vide toute table qui référence une table vidée, quelle que soit la règle `ON DELETE`. Une réinitialisation du domaine `commerce` (qui liste maintenant `upsell_arm` et `upsell_offer`) ou du domaine `content` (qui liste `media`) vide donc `orders` et `order_items`, même placées dans `preserve`. Avant la migration, une réinitialisation du contenu ne touchait pas aux commandes.
- **Ce risque existe dès le déploiement, service coupé**, mais demande un geste d'admin sur l'outil.
- **Preuve** : lecture du code et des clés étrangères ; règle de PostgreSQL connue ; **non exécuté**. Je n'ai trouvé aucune garde « production » dans `src/app/api/admin/reset/**` ni `src/lib/reset/` (recherche rapide, non exhaustive).
- **Correction** : refuser la réinitialisation quand une table préservée serait entraînée par cascade, ou supprimer dans l'ordre sans `CASCADE`. À défaut, retirer les deux clés étrangères de `orders` et `order_items` (colonnes de confort, D21).

### I2 — Les droits « upsell » ne filtrent rien : tout admin connecté est `superadmin`

- **Où** : `apps/web/src/lib/legal/permissions.ts:29, 37-56` ; `apps/web/src/lib/upsell/admin/guard.ts:53-54`.
- **Preuve** : `DEFAULT_ROLE = 'superadmin'` ; la lecture de `admin_users.role` est dans un `try` dont le `catch` rend `superadmin` ; le schéma Drizzle de `admin_users` n'a pas de colonne `role` et aucune migration du dépôt ne l'ajoute (rapport du relecteur, non revérifié en production).
- **Scénario** : n'importe quel compte d'admin ouvre le service, démarre une expérience, change un prix d'offre, supprime. Une panne de lecture du rôle ouvre aussi.
- **Nuance** : modèle hérité (coupons, pages légales), pas créé par la branche.
- **Correction** : pour l'upsell, rôle inconnu ou lecture en échec = `viewer` ; ou acter par écrit que tous les admins ont tous les droits.

### I3 — `forcedArmKey` : un bras se force depuis le navigateur, sans secret, y compris sur une fiche du témoin

- **Où** : `contracts.ts:470` (champ du `PATCH`), `assignment.ts` étape 5, `db/repos/assignments.ts:173-177` (`onConflictDoUpdate … set { armId, forced: true }`).
- **Scénario** : les clés de bras sont dans la page (`served.arms[].key`). Un `PATCH …/upsell {action:'assign', forcedArmKey:'<clé>'}` réécrit le bras d'une fiche déjà affectée au témoin, puis la ligne d'upsell est acceptée à la commande. AR01 (« une fiche du témoin ne peut pas commander de ligne d'upsell ») ne tient donc pas. Même effet pour toute visiteuse arrivée par un lien `?upsell=<clé>`, par exemple un lien de recette recopié dans une publicité.
- **Conséquence** : pas de perte de prix (le prix reste celui de l'offre). La fiche est marquée `forced` et sort des statistiques : biais silencieux. `orders.upsell_arm_id` porte tout de même le bras forcé (supposé : un tableau lu sur `orders` sans jointure les compterait).
- **Brouillon** : service ouvert et aucune expérience servie, `?upsell=<clé>` sert un bras d'un brouillon à n'importe qui (`serve.ts` `resolveUpsellExperiment`), et la commande l'accepte si l'offre est `active`.
- **Correction** : n'accepter le forçage que pour une session d'admin ou avec un jeton signé ; ne jamais réécrire une affectation non forcée.

### I4 — Sans affectation écrite, une ligne d'upsell est acceptée sur simple devis ou sur le bras de la demande

- **Où** : `order-repo.ts` `resolveUpsellOffer`, branche `else` (devis d'offre, puis `ref`).
- **Scénario** : toute page servie porte les devis signés de toutes les offres, pour toutes les visiteuses. Une requête fabriquée, sur une fiche sans affectation, obtient le 2e kit avec un devis valide, ou en nommant un bras non témoin de l'expérience servie. Un devis d'une offre encore `active` mais sortie de toute expérience est accepté pendant 6 h.
- **Conséquence** : prix toujours celui de l'offre en base. Commande avec 2e kit hors mesure (`upsell_arm_id` nul). Rejouer un devis ne fixe aucun prix (vérifié : `upsellUnitPriceCents(line, promoCodeApplied)` seul décide).
- **Correction** : exiger une affectation écrite sur la fiche, ou accepter ce cas par écrit.

### I5 — Garde-fous de prix absents côté serveur

- **Constat** (rapport du relecteur admin) : une offre accepte tout prix entier > 0, sans plancher ni plafond de remise ; `eligibility`, `maxPerOrder` et le libellé CRM restent modifiables sur une offre servie.
- **Scénario** : une faute de frappe (59 au lieu de 5900 centimes) vend le 2e kit à 0,59 MAD. La commande ne compare le prix à rien d'autre que l'offre.
- **Correction** : plancher configurable, et confirmation pour un prix inférieur à un seuil.

### I6 — Un prix d'offre modifié en cours de visite retire le 2e kit sans le dire clairement

- **Où** : `use-wizard-mutations.ts` (`isUpsellLineRefusal` inclut `price_mismatch`).
- **Scénario** : l'admin change le prix pendant qu'une cliente a coché. La commande répond 422, le navigateur renvoie la commande d'un kit sans rien demander ; le remerciement dit « Le 2e n'était plus disponible », ce qui est faux. La cliente ne paie jamais plus que l'affiché.
- **Note** : D04 dit que le devis signé fixe le prix pendant 6 h ; le code ne le fait pas (le devis ne sert qu'à retrouver l'offre). Écart au référentiel, à acter ou corriger.

### I7 — Contrôle de même origine des routes d'admin : à essayer avant l'ouverture

- **Où** : `apps/web/src/lib/legal/csrf.ts:31-48` (supposé, rapport du relecteur) : `Origin` doit égaler exactement `NEXT_PUBLIC_SITE_URL`. L'admin est servi sur `admin.femiglow-maroc.com`.
- **Risque** : toutes les écritures de l'atelier répondent 403. Sans effet sur les clientes. À vérifier en recette sur l'hôte réel.

---

## MINEUR

- **M1 — Migration, verrous.** Une seule transaction, `lock_timeout = 3s`, pas de `statement_timeout`. Colonnes ajoutées avec défaut constant (métadonnées seulement à partir de PostgreSQL 11). Mais quatre `CHECK` et deux clés étrangères sans `NOT VALID`, et quatre index non concurrents sur `orders`, `order_items`, `chat_lead` : parcours complets sous verrou exclusif. `CREATE TABLE upsell_assignment` (ligne 189) prend déjà un verrou d'écriture sur `chat_lead` et `orders`, gardé jusqu'au `COMMIT`. Pendant ce temps, les commandes attendent. Durée non mesurée (volumétrie inconnue) ; sans doute quelques secondes. Correction : afficher les volumes dans `verifier`, ajouter `SET LOCAL statement_timeout = '20s'`.
- **M2 — Ancien code sur nouvelle base : compatible** (vérifié par le relecteur sur `b51660cb:order-repo.ts:446-470`, listes de colonnes explicites ; défauts `0` et `'main'`). Le retour arrière n'a pas besoin de migration inverse. Il n'y en a pas : la seule restauration est le `pg_dump`, qui perdrait les commandes prises depuis.
- **M3 — Ordre des opérations obligatoire.** `/admin/leads` (`queries/leads.ts` `listLeads`, `getLeadById`), `findRecentDuplicate` et toute lecture de `chat_lead` nomment les nouvelles colonnes sans repli. Le script migre avant d'installer et `installer` refuse si la migration manque : correct. Ne jamais installer ce build à la main sans la migration.
- **M4 — Empreinte du journal écrite hors transaction** (`scripts/_migrate-safe.mjs:131-136`) : une coupure entre le `COMMIT` et l'écriture fait dire « rien n'est appliqué » à tort. Rejouer est sans danger (tout est en `IF NOT EXISTS`).
- **M5 — `upsell_assignment_order_pair_check` (0089:213) contredit `ON DELETE SET NULL` sur `order_id` (0089:222)** : supprimer à la main une commande liée échouerait. Raisonné, non exécuté.
- **M6 — Store version 4 : sans effet** (vérifié). v3 → v4 ajoute `upsell: null`, garde `leadId`, étape et brouillons. Ancien JavaScript sur état v4 (retour arrière) : `migrateWizardState` de `b51660cb` rend l'état tel quel. Ancien onglet vers nouveau serveur : corps accepté, réponse inchangée (les clés `upsellCents` et `itemsCount` ne sont ajoutées que si la demande parle d'upsell). Nouvel onglet vers ancien serveur : `kind` et `upsell` sont retirés par Zod (objets non stricts), la ligne est comptée au prix du kit, 422, puis le navigateur renvoie la commande d'un kit, qui passe ; le `PATCH` répond 404 et la carte ne s'affiche pas.
- **M7 — Liste blanche `custom_data` de Meta : sans effet aujourd'hui** (vérifié). Les quatre émetteurs de `purchase` et `purchase_server` (formulaire /kit, `CheckoutFlow`, `MerciClient`, Stripe) n'envoient que des clés de la liste. Le « lead compté comme achat » part sous `generate_lead` et n'est pas filtré. Toute clé ajoutée plus tard à `purchase` sera retirée en silence tant qu'elle n'est pas dans `META_CUSTOM_DATA_KEYS`.
- **M8 — `num_items` de Meta compte les unités, plus les lignes.** Identique pour une ligne de quantité 1. Change pour une commande d'une ligne en quantité 2 ou plus (cas de `/commander`).
- **M9 — `quantity` du webhook d'abandon de l'étape 1** : lue dans le panier au lieu de `1` en dur. Identique pour un kit ; un panier de quantité 2 annonce maintenant 2. `product_sku` de `cart.abandoned` dédoublonné : ne change que pour deux lignes du même SKU.
- **M10 — `BottomSheet.tsx:237`** : correctif d'hydratation sans rapport avec l'upsell, livré avec. Il change le rendu de `/kit` pour toutes (l'hydratation réussit au lieu de repasser en rendu client). Constante du fichier, aucune donnée externe. À surveiller au premier quart d'heure.
- **M11 — Cron.** Service coupé, `runUpsellTick` sort sans rien lire (variable) ou après une lecture (réglage). Service ouvert : au plus 12 s (budget 8 s + marge 4 s), pris sur les 50 s de la boucle des webhooks ; une erreur est attrapée. Un passage abandonné au délai continue en arrière-plan.
- **M12 — Poids du navigateur.** `wizard-store.ts`, `WizardShell`, `AddressStepV2`, `ThankYouStep` importent `lib/upsell/client.ts` et `contracts.ts` (887 lignes de schémas) pour toutes les visiteuses, service coupé compris. La carte et sa feuille de style ne sont chargées qu'à la demande. Poids non mesuré.
- **M13 — Admin** (rapport du relecteur) : `PATCH` d'offre et de présentation en deux écritures non atomiques (`offers/[id]/route.ts:97-128`) ; ligne d'audit écrite après le `COMMIT` ; verrou optimiste facultatif ; deux pages (`presentations/page.tsx`, `presentations/[id]/page.tsx`) ne s'appuient que sur la garde du gabarit ; `AdminShell` lit les expériences à chaque page d'admin ; une matrice de droits enregistrée par le nouvel éditeur retombe sur les valeurs par défaut après un retour arrière.
- **M14 — `/tmp/essai-8019.log`** (`deployer-upsell.sh:366`) : nom fixe, lisible par tous. Hérité.

---

## Vérifié sans constat

- **Commande sans ligne d'upsell** : `mainItems` est la liste reçue ; prix, devis signé, plafond de remise (`Math.min(valueCents, computedTotal)`, les lignes d'upsell ne sont ajoutées qu'après), réservation, écriture et validation du stock identiques. Seuls ajouts : `upsell_cents = 0`, `upsell_arm_id = null`, `line_kind = 'main'`.
- **Empreinte de doublon** : calculée sur les lignes principales des deux côtés ; identique pour un panier sans upsell.
- **Refus 409 et 422** : jamais mémorisés par l'idempotence (`idempotency-middleware.ts:80, 119`) ; le renvoi part avec une clé neuve. Pas de boucle, pas de doublon trouvé.
- **Stock** : principales d'abord ; une ligne d'upsell qui manque libère tout et répond 409 ; même variante réservée deux fois sans conflit.
- **59 sans code** : impossible. Le prix avec code exige `promoCoupon !== null`, c'est-à-dire un code promo revalidé par le serveur ; un crédit de fidélité ne compte pas. Le prix envoyé par le navigateur n'est jamais lu.
- **Route `PATCH …/upsell`** : limite de 120 par minute, `leadId` non devinable, schéma strict, aucun prix accepté ; le panier écrit est recomposé depuis le panier de la fiche et l'offre en base ; fiche commandée figée. Réponse : bras, état de la case, total du panier.
- **CRM** : aucun champ nouveau ; la mention d'upsell passe par `note` (limite 2 000). Sans upsell, charge utile identique.
- **Événements `upsell_*`** : schémas stricts, identifiants et nombres seulement, jamais relayés aux régies.
- **Journaux** : `leadId`, identifiants, montants ; ni téléphone ni nom.
- **Script** : `pg_dump` vérifié avant toute écriture ; un seul fichier de migration attendu ; essai sur le port 8019 avant bascule ; retour automatique à `.next-prev` si le contrôle échoue 30 s ; aucun `rm -rf` sur une variable ou un motif ; `installer` refuse si `enabled` n'est pas faux ; conflit de numéro 0089 avec `feat/assistant-vocal` bloqué (sortie 8).
- **Ascendance** : `feat/kit-etape2-accuse` égale `b51660cb` et est contenue dans la branche. `fix/tiktok-tracking` (1 commit) et `feat/assistant-vocal` ne le sont pas, et ne sont pas non plus dans `b51660cb`.
- **Routes d'admin** : les 19 gestionnaires appellent la garde (session, droit, même origine) avant tout accès à la base ; chaque écriture laisse une ligne d'audit ; SQL paramétré ; pas de `dangerouslySetInnerHTML` dans les composants de l'upsell.
- **Semis de la migration** : seulement `upsell_settings ('default', false, 10, 150)`.

---

## Suites données (11/12/2026)

Corrections faites sur `feat/upsell-duo` après ce rapport, constat par constat. Un commit par point ; tests ciblés seulement (la suite complète reste à lancer, UPS-059).

### Bloquants

| Constat | Suite | Commit |
|---|---|---|
| B1 — fichiers statiques de l'ancienne version perdus à la bascule | **Corrigé** : copie sans écrasement de `.next/static` dans la nouvelle compilation avant la bascule, et dans la version remise au retour arrière ; l'ancienne reste entière dans `.next-prev`. | `6a83666e` |
| B2 — une seule barrière, variable absente = ouvert | **Corrigé** : coupe-circuit fermé par défaut (CO-41, remplace CO-03) ; ouvert seulement pour `on`, `true`, `1`, `yes` ; absente, vide ou inconnue = coupé, sans aucune requête sur `upsell_*` (prouvé sur PGlite). `verifier` dit si la variable est posée. | `75b270a8` |
| B3 — commit à déployer non figé | **Non corrigé ici** : pousser la branche, recompiler sur un arbre propre et noter le commit déployé sont des gestes du propriétaire (règle 6 des agents). Le script refuse déjà un arbre sale et un build plus vieux que le dernier commit. | — |

### Importants

| Constat | Suite | Commit |
|---|---|---|
| I1 — la réinitialisation pouvait vider `orders` par cascade | **Corrigé** : aucune clé étrangère entre tables existantes et tables `upsell_*`, dans aucun sens (neuf clés retirées, intégrité tenue par le code) ; migration rejouable, rejouée sur la base de test du poste le 11/12. | `7a1b6539` |
| I2 — tout admin connecté est `superadmin` | **Non corrigé** : modèle antérieur à l'upsell (coupons, pages légales, CO-09), qui demande une colonne `role` et une décision du propriétaire. Écrit dans `mise-en-ligne.md` §1 ter : à lever ou accepter par écrit avant d'ouvrir l'atelier à un autre compte. La variable `CHECKOUT_UPSELL` reste une barrière qu'aucun compte d'admin ne lève. | `62514116` (document) |
| I3 — bras forcé depuis le navigateur | **Corrigé** : forçage par lien de recette signé `?upsell=<clé>&k=<jeton>` (HMAC par le secret du devis), comparé en temps constant ; un forçage ne réécrit jamais une fiche tirée au sort ; brouillon servi seulement par lien signé ; bouton « Copier le lien de recette » dans l'atelier. Parcours de bout en bout adaptés. | `7a6c17c3`, `26f3615c`, `4d6e5d1f` (parcours `e2e/upsell-step2.spec.ts`) |
| I4 — ligne acceptée sans affectation | **Corrigé** : une ligne d'upsell exige une affectation écrite à un bras non témoin dont la présentation porte l'offre ; sinon `upsell_unavailable` et la commande d'un kit passe. | `148bfd6f` |
| I5 — pas de plancher de prix | **Corrigé** : prix d'offre entiers d'au moins 100 centimes, prix avec code jamais au-dessus du prix sans code, à l'écriture et à la lecture. La confirmation pour un prix sous un seuil n'est pas faite. | `66e8f1f7` |
| I6 — prix modifié en cours de visite | **Corrigé dans le sens de D04** : un devis signé encore valide (6 h) de l'offre du bras fixe le prix, même si l'offre a changé ; offre désactivée ou archivée : ligne retirée (`upsell_unavailable`) ; devis expiré, absent ou d'une autre offre : prix de l'offre en base. DP3 et le cas P15 de `cas-de-prix.csv` sont mis à jour (P15 : 201, 193 MAD). Reste : devis expiré ET prix changé donne encore 422 puis la commande d'un kit, avec « Le 2e n'était plus disponible » (cas rare, texte non changé). | `22674118` |
| I7 — contrôle de même origine sur l'hôte de l'admin | **Non corrigé**, mais **confirmé sur le poste** : sans `NEXT_PUBLIC_SITE_URL` égal à l'origine servie, toute écriture de l'atelier répond 403 (valeur par défaut `http://localhost:3000`), et l'atelier l'annonce à tort comme « Votre rôle ne permet pas cette action. ». Essai sur `admin.femiglow-maroc.com` décrit dans `mise-en-ligne.md` §1 ter, au palier P1. | `62514116` et le commit de cette section (document) |

### Mineurs

| Constat | Suite | Commit |
|---|---|---|
| M1 — verrous de la migration | Non corrigé : ajouter `statement_timeout` et afficher les volumes dans `verifier` demande la volumétrie de production, inconnue ici ; la migration a changé de forme avec I1 (moins de clés, donc moins de parcours sous verrou). À trancher avec le propriétaire avant le déploiement. | — |
| M2 — ancien code sur nouvelle base | Rien à corriger (compatible, vérifié). | — |
| M3 — ordre migration puis installation | Rien à corriger : le script l'impose ; ne jamais installer ce build à la main sans la migration. | — |
| M4 — empreinte du journal hors transaction | Non corrigé : `scripts/_migrate-safe.mjs` est l'outil commun antérieur à l'upsell ; rejouer est sans danger (tout est en `IF NOT EXISTS`). | — |
| M5 — `CHECK` de paire contre `ON DELETE SET NULL` | Sans objet depuis I1 : `upsell_assignment.order_id` n'a plus de clé étrangère ni de `SET NULL` ; supprimer une commande à la main ne touche plus l'affectation. | `7a1b6539` |
| M6, M7, M8, M9 | Rien à corriger (vérifiés sans effet, ou changement voulu par D12, D13, D14, AR20). | — |
| M10 — correctif d'hydratation de `BottomSheet` livré avec | Gardé ; à surveiller au premier quart d'heure. | — |
| M11 — tâche planifiée | Rien à corriger ; service coupé, plus aucune lecture depuis B2. | — |
| M12 — poids des schémas dans le navigateur | Non corrigé : demande de déplacer les imports de `contracts.ts` hors du chemin de toutes les visiteuses, et une mesure du poids ; pas « quelques lignes sans risque ». | — |
| M13 — admin : écritures non atomiques, audit après `COMMIT`, deux pages sans garde propre, lecture des expériences à chaque page, matrice de droits | Non corrigé : plusieurs fichiers d'admin, à reprendre dans une tâche dédiée ; sans effet sur les clientes. | — |
| M14 — journal de l'essai à nom fixe | **Corrigé** : nom aléatoire par `mktemp` (0600), nommé dans le message d'échec, supprimé après un essai réussi. | `65eec5c3` |

### Autres suites de la même passe

- `carte_photo` à 81 px au lieu de 86 (`91b15de4`) et feuille `upsell-panel.css` pour le panneau (`930cc737`) : `gabarits.md` et `integration-etape2.md` mis à jour (`62514116`).
- Test des durées de la carte aligné sur le fondu simple de 120 ms, sans recouvrement (`5f1b74b4`).
