# Déboguer l'upsell

Quatre sources, de la plus rapide à la plus sûre : l'écran (attributs `data-*` et store), les journaux `upsell.*`, la base (requêtes de `06-donnees/requetes.sql`), le forçage `?upsell=<bras>`.

Rappel : un agent ne lit ni la base ni les journaux de production. Ces gestes sont pour le propriétaire en production, et pour tout le monde en local ou sur la base de test.

## 1. Partir du symptôme

| Symptôme | Regarder d'abord | Causes probables |
|---|---|---|
| La carte n'apparaît pas | `data-testid="wizard-upsell"` absent du DOM ? Requête R9 (état du dispositif) | Coupé (variable ou admin) · pas d'expérience servie · fiche tirée au témoin · offre non éligible (langue, appareil, code) · rupture connue (`upsell.hidden_stock`) · affectation sans réponse en 1,5 s (AR24) · ville pas encore choisie (`data-upsell-state="hidden"`) |
| La carte apparaît, vide ou sans texte | Journal `upsell.content_missing`, `upsell.template_unknown` | Bloc obligatoire vide pour la langue · gabarit plus récent que le code en ligne |
| La carte a disparu d'un coup | Journal `upsell.render_failed` ; réponse du `PATCH` | Exception dans un gabarit · `applied: false` (`upsell_off`, `experiment_not_running`, `offer_unavailable`) → `clearUpsell()` |
| Le total ne bouge pas à la coche | Store : `upsell.selected` ; `data-upsell-state` | `selection.offerId` ≠ offre servie (`offer_mismatch`) · devise différente · SKU de l'offre absent du panier (`ineligible_cart`) : champ `reason` de `composeCart` |
| Le total affiché n'est pas celui de la commande | Réponse de `POST /api/checkout/order` | 422 `price_mismatch` : prix de l'offre changé pendant la session ; `details.expectedTotalCents` et `computedTotalCents` disent l'écart |
| Remerciement « 1 kit » alors que la case était cochée | Journal `checkout.order.upsell_unavailable` | 409 puis renvoi sans le 2e kit : `details.reason` = `stock`, `offer_inactive`, `off`, `not_eligible`, `sku_unknown` |
| La coche n'est pas dans l'admin | `data-upsell-sync` ; journal `upsell.patch_failed`, `upsell.state.skipped` | `PATCH` en échec (réseau) · fiche pas encore écrite (`lead_not_found`) · fiche figée (`lead_frozen`). La commande, elle, écrit la sélection |
| Commande à 2 kits absente des statistiques | Requête R7 (contre-vérification par les commandes) | Lien de mesure non écrit (`checkout.order.upsell_link_failed`) → rattrapage R8 · fiche forcée (`forced`) : exclue exprès |
| Répartition des bras bizarre | Requête R3 ; alerte `srm` | Poids changés en cours de route · reprise du bras d'une visite précédente · robots |
| La bascule ne se fait pas | `/admin/upsell/experiments/[id]`, onglet journal ; `upsell.tick.skipped` | `auto_switch` à faux · moins de 7 jours ou de 400 fiches mûres · garde-fou en alerte · tâche planifiée non appelée |
| Carte Trello sans « Kit duo » | Charge utile envoyée (`/admin/webhooks`) | `crm_label` égal au nom du produit (dédoublonné) · ancienne version en ligne |
| Meta ne voit pas la valeur | `08-suivi-analytique/valeur-achat-pixels.md` | « Lead compté comme achat » actif (Q4, Q14) |

## 2. L'écran

Sur l'élément racine de la carte (`[data-testid="wizard-upsell"]`) :

| Attribut | Valeurs | Sens |
|---|---|---|
| `data-upsell-state` | `hidden` · `idle` · `selected` · `unavailable` | Repliée (ville pas choisie) · ouverte décochée · cochée · ligne refusée |
| `data-upsell-sync` | `idle` · `pending` · `ok` · `failed` | Enregistrement de la coche : rien à envoyer · en attente (400 ms) ou en cours · fait · 3 essais en échec |
| `data-template` | `carte_case` · `carte_photo` · `bascule_duo` · `ligne_discrete` | Gabarit rendu |
| `data-arm` | `uar_…` | Bras de la fiche |
| `data-upsell-viewed` | `true` · absent | `upsell_view` déjà émis |

Élément absent du DOM = `status: 'off'` : coupé, témoin, non éligible ou rupture. Sur le remerciement : `[data-testid="wizard-thankyou-upsell"]` n'existe que si la commande porte un 2e kit.

### Le store

Dans la console du navigateur (clé constatée dans `wizard-store.ts`) :

```js
JSON.parse(localStorage.getItem('femiglow.wizard.v1'))
// → { state: { …, upsell: { experimentId, armId, offerId, presentationId, exposed, selected } | null }, version: 4 }
```

| Ce qu'on lit | Sens |
|---|---|
| `version: 3` | Ancien code, ou état pas encore migré |
| `upsell: null` | Pas d'affectation : coupé, témoin non encore répondu, ou remise à zéro après commande |
| `upsell.selected: true` mais total inchangé | Voir `composeCart` : `offerId` de la sélection ≠ offre servie |
| `cartSnapshot.items` avec une ligne `kind: 'upsell'` | **Anomalie** : le panier du store ne doit jamais porter le 2e kit (D05) |

Repartir de zéro : `localStorage.removeItem('femiglow.wizard.v1')`, recharger.

### Le réseau

| Appel | À lire |
|---|---|
| `PATCH /api/checkout/lead/<id>/upsell` | Toujours 200. `applied: false` + `reason` dit pourquoi rien n'a été écrit |
| `POST /api/checkout/order` | Corps : `items[]` avec `kind: 'upsell'`, `upsell { experimentId, armId }`, `expectedTotalCents`. Réponse : `upsellCents`, `itemsCount` |
| Deuxième `POST /api/checkout/order` juste après un 409 | Normal : relance unique sans le 2e kit (AR10) |

## 3. Forcer un bras : `?upsell=<clé de bras>`

| Adresse | Effet |
|---|---|
| `/kit?upsell=a` (ou `b`, `c`… : la clé du bras) | La carte de ce bras, quel que soit le tirage |
| `/kit?upsell=temoin` | Aucune carte, comme une fiche du témoin |
| `/kit?upsell=off` | Aucune carte, sans affectation |
| `/ar/kit?upsell=a` | Idem en arabe |

- Ignoré quand le service est coupé (AR21).
- La fiche est marquée `forced` : exclue des statistiques. La commande, elle, est réelle.
- Sans expérience servie mais avec un brouillon (palier interne) : le bras du brouillon le plus récent (`12-plans/mise-en-ligne.md`, décision ML-1).
- Se combine avec le forçage existant de l'étape 2 : `?step2=v2` (`src/lib/checkout/step2-variant.ts`).

## 4. Les journaux

Liste complète et niveaux : [qualite-code.md](qualite-code.md) §4. Recherche par préfixe :

| On cherche | Préfixe |
|---|---|
| Tout l'upsell côté fiche | `upsell.state.` , `upsell.assignment.` |
| Tout l'upsell côté commande | `checkout.order.upsell_` |
| La tâche planifiée | `upsell.tick.` ; et le champ `upsellTick` de `cron.tick.completed` |
| Un refus dans l'admin | `upsell.admin.` |
| Une alerte partie ou non | `upsell.alert.` |

Suivre une fiche de bout en bout : chercher son `leadId`. Il est dans `upsell.assignment.created`, `upsell.state.*`, `checkout.order.created`, `checkout.order.upsell_*`.

Ce que les journaux ne contiennent jamais : téléphone, prénom, adresse. Si l'un d'eux y apparaît, c'est une faute à corriger.

## 5. La base

Requêtes de [06-donnees/requetes.sql](../06-donnees/requetes.sql), en lecture seule (sauf R8, commentée).

| Requête | Question |
|---|---|
| R9 | Le dispositif est-il en marche ? Interrupteur, expérience en cours, poids des bras |
| R1 | Chiffres par bras (K01 à K06) |
| R2 | Les mêmes, par jour : voir une dérive |
| R3 | La répartition suit-elle les parts ? |
| R4 | Dernières commandes avec upsell |
| R5 | Abandons avec la case restée cochée |
| R6 | Trafic de l'étape 2 (question Q3) |
| R7 | Les montants recopiés sur les commandes concordent-ils avec les affectations ? |
| R8 | Rattrapage des écarts de R7 (**écriture**, à lancer par le propriétaire seulement) |
| R10 | Unités vendues par jour et par nature de ligne |

Une fiche précise :

```sql
SELECT id, upsell_state, cart_snapshot FROM chat_lead WHERE id = '<leadId>';
SELECT * FROM upsell_assignment WHERE chat_lead_id = '<leadId>';
SELECT o.id, o.total_cents, o.discount_cents, o.upsell_cents, o.upsell_arm_id,
       i.sku, i.quantity, i.unit_price_cents, i.line_kind, i.upsell_offer_id
FROM orders o JOIN order_items i ON i.order_id = o.id WHERE o.chat_lead_id = '<leadId>';
```

Les noms de colonnes de `orders` et `order_items` existants (`total_cents`, `discount_cents`, `unit_price_cents`, `chat_lead_id`) sont repris du dossier `06-donnees/` et `07-prix-commande/` ; à ajuster si le schéma dit autre chose.

Une décision du système :

```sql
SELECT at, kind, actor, detail FROM upsell_decision_log
WHERE experiment_id = '<uex_…>' ORDER BY at DESC LIMIT 20;
```

## 6. En local

| Besoin | Geste |
|---|---|
| Rejouer un cas de prix | `pnpm exec vitest run src/lib/upsell/compose-cart.test.ts -t "P09"` |
| Rejouer une décision du moteur | Copier `detail` de la ligne `upsell_decision_log` dans un cas de `decide.test.ts` : `decide()` est pure, mêmes entrées, même sortie |
| Rejouer un tirage | `allocate(cléExpérience, graine, bras)` : même graine, même bras |
| Voir la carte sans base | Les tests de gabarit ; ou l'aperçu de l'éditeur (`/admin/upsell/presentations/[id]`) |
| Voir le tunnel entier | Serveur local à soi (`13-execution-agentique/contexte-de-travail.md` §4), `/kit?upsell=<clé>` |

### En développement seulement : les deux délais de 1 500 ms sautent pendant une compilation

Constaté au lot 4 (parcours dans un vrai navigateur, `next dev`), deux fois.

| Sujet | Ce qu'il faut savoir |
|---|---|
| Les délais | Lecture de l'upsell par la page : `UPSELL_SERVE_TIMEOUT_MS` (`src/lib/upsell/serve.ts`). Tirage du bras : `UPSELL_ASSIGN_TIMEOUT_MS` (`src/lib/upsell/client.ts`, `config.ts`). 1 500 ms chacun (AR01, AR24) |
| Pourquoi ils sautent | `next dev` compile une route à sa première demande. Cette compilation (plusieurs secondes, davantage si un autre processus compile sur le même poste) est comptée dans le délai |
| Ce qu'on voit | Aucune carte, fiche hors expérience : le comportement prévu pour un délai dépassé. Journal du serveur `upsell.serve.failed` avec `step=timeout` pour la page ; côté tirage, pas de réponse du `PATCH …/upsell` à temps |
| Le geste | Réveiller les routes avant de juger : ouvrir `/kit` une fois, laisser partir un premier `PATCH /api/checkout/lead/<id>/upsell`, puis recharger. Les parcours de `e2e/upsell-step2.spec.ts` font ainsi |
| Ce qu'on ne fait pas | Allonger les délais, même en développement seulement : la valeur de production (1 500 ms) ne change pas, et un délai plus long en local cacherait une vraie lenteur |
| En production | Les routes sont compilées d'avance : ce cas-là n'existe pas. Un `upsell.serve.failed step=timeout` en production signale une vraie lenteur (base, réseau) et se surveille par ce journal |

Un test de composant qui échoue sur un délai pendant qu'un serveur `next dev` compile sur le même poste (vu sur `AddressStepV2.upsell.test.tsx`) : le relancer seul avant de conclure.

## 7. Non vérifié

- Tout ce fichier décrit un code qui n'est pas écrit.
- Où les journaux du serveur se lisent en production (fichier, `journalctl`) : non lu.
- Les requêtes d'une fiche précise (§5) n'ont pas été exécutées.
