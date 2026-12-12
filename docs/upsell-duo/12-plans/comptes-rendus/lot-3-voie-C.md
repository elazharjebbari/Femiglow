# Compte rendu — lot 3, voie C — écrans existants (leads, analytique du formulaire) et trois corrections

Date : 2026-12-10. Arbre : `/Users/ahmedelazharjebbari/PycharmProjects/Femiglow-upsell` (partagé). Branche : `feat/upsell-duo`. Premier et dernier commit : `c299d724` → `2ebdbf23`.

## 1. Résultat en trois lignes

La liste des leads montre le panier hors livraison et le 2e kit (commandé ou seulement coché), se filtre sur l'upsell et sur un bras ; la fiche détaille la ligne d'upsell, son offre, son bras, son expérience et la consigne d'appel ; l'analytique du formulaire reçoit deux tuiles et deux marches en dérivation. La bascule automatique d'une expérience lancée se change (CO-29), `cart_snapshot` porte `kind` (CO-31), le journal du total refusé est dans `contracts.ts` (CO-32).
Rien n'a été regardé dans un navigateur ni joué sur un vrai PostgreSQL.
À décider : la lecture du critère « identiques à aujourd'hui » (§5, §8).

## 2. Tâches

| Tâche | État | Commit | Critères vérifiés | Remarque |
|---|---|---|---|---|
| CO-29 | fait | `c299d724` | — | `setAutoSwitch` au dépôt ; `PATCH {autoSwitch}` seul, droit `publish` ; part témoin toujours refusée (409) |
| CO-31 | fait | `cbede06d` | — | test de type (`expectTypeOf`, `@ts-expect-error`), contrôlé par `tsc` |
| CO-32 | fait | `0034d607` | — | `CHECKOUT_ORDER_PRICE_LOG.mismatch`, la route de commande le lit là |
| UPS-053 | fait | `2ebdbf23` | 3 sur 3, le premier avec la réserve du §5 | |

## 3. Commandes lancées (depuis `apps/web`)

| Commande | Résultat |
|---|---|
| `vitest run src/lib/upsell/db/repos/experiments.pglite.integration.test.ts` | 38 réussis, 0 échoué |
| `vitest run src/app/api/admin/upsell/experiments/route.test.ts` | 28 réussis, 0 échoué |
| `vitest run src/lib/upsell/contracts.test.ts src/lib/chat/db/schema.cart-snapshot.test.ts` | 59 réussis, 0 échoué (56 + 3) |
| `vitest run src/app/api/checkout/order/__tests__/order-upsell.unit.test.ts` | 21 réussis, 0 échoué |
| `test_cible` de UPS-053 (9 fichiers), après le dernier commit de code | 87 réussis, 2 `todo` antérieurs, 0 échoué |
| `vitest run` de `gdpr/export/route.test.ts` et `admin-dashboard-legal.test.tsx` (autres appelants de `getLeadById`, `listLeads`) | 16 réussis, 0 échoué |
| `pnpm exec eslint <mes fichiers>` | 0 erreur, 0 avertissement |
| `tsc` restreint à mes fichiers et à leurs appelants (configuration temporaire hors dépôt) | aucune erreur |
| `pnpm typecheck`, `pnpm lint` complets | non lancés (décision du chef d'orchestre) |

La suite complète a-t-elle été lancée ? **non**.

## 4. Ce qui n'a PAS été vérifié

- Aucun navigateur, aucun serveur. Les deux pages des leads n'ont pas de test commité : elles ont été rendues une fois par un test jetable (`renderToStaticMarkup`, requêtes simulées), supprimé ensuite. Textes obtenus : « 158 MAD Duo », « 158 MAD Duo coché », « dont 2e kit : 59.00 MAD · Unités : 2 », ligne d'origine avec ses liens, consigne d'appel, bloc d'abandon.
- Les requêtes des leads ne tournent que sur une fausse base (chaînes Drizzle simulées, clauses `where` ignorées) : la forme SQL réelle de la lecture des lignes d'upsell, des offres, du bras et de l'expérience n'est pas exercée.
- La requête SQL des deux tuiles (`orders`, `order_items`) n'a jamais été exécutée : le test simule sa réponse. À jouer sur la base de test au lot 4.
- Le filtre de bras de la liste (`?arm=`) n'a pas encore d'appelant : aucun lien « voir les commandes » n'existe dans l'atelier à ce jour.
- La liste charge toujours toutes les commandes en mémoire, comme avant ; cinq colonnes de plus par commande, coût non mesuré.
- CO-29 : PGlite seulement.

## 5. Écarts avec le dossier

| Document | Ce qu'il dit | Ce que le code montre | Ce qui a été fait |
|---|---|---|---|
| `taches.yaml` UPS-053, critère 1 | sans donnée d'upsell, les deux écrans sont identiques à aujourd'hui | `leads-liste-et-fiche.md` et `analytique-formulaire.md` gardent la colonne « Panier », le filtre « Upsell » et les deux tuiles même sans upsell | suivi des deux écrans et de la consigne du lot : colonne, filtre et tuiles toujours là ; sans upsell, ni pastille, ni bloc, ni dérivation, ni lien, ni lecture de plus en base (vérifié par test) |
| `analytique-formulaire.md` | pourcentages rapportés à `begin_checkout` | `tableaux-de-bord.md` §1 : « vu » sur `address_step_view`, « coché » sur « vu » | définitions de `tableaux-de-bord.md` |
| `analytique-formulaire.md` | tuiles dans `CheckoutKpiGrid.tsx`, marches dans `CheckoutFunnelStepper.tsx` | ces deux fichiers ne sont pas dans la tâche | tout est dans `CheckoutUpsellSteps.tsx`, posé sous les quatre tuiles |
| `analytique-formulaire.md` | les tuiles suivent les filtres de source | `tableaux-de-bord.md` : période seule, mention affichée | période seule, mention affichée |
| `leads-liste-et-fiche.md` | `?upsell=` ajouté au schéma des filtres | `lead-filters.ts` n'est pas dans la tâche | `upsell` et `arm` sont lus dans la page ; `arm` n'est accepté que sous la forme `uar_…` |
| `leads-liste-et-fiche.md` | droit `upsell:read` pour les liens | aucune fonction « sans exception » n'existe hors de `AdminShell.tsx` (en cours, autre agent) | fiche : `requireUpsell('read')` rattrapé ; analytique : le composant interroge `GET /api/admin/upsell/settings` (403 = pas de lien), ou reçoit `canReadUpsell` de la page |
| `types.ts` (`Lead`, `Order`, `OrderItem`) | — | ne portent ni panier ni colonnes d'upsell, hors de la tâche | types ajoutés dans `leads.ts` ; `rows[].basket` et `upsell` rendus à côté |
| CO-29 | « méthode de dépôt + route » | le schéma du `PATCH` accepte déjà `autoSwitch` | aucun changement de schéma ; `autoSwitch` envoyé avec un autre champ sur une expérience lancée : 409, rien n'est écrit |

## 6. Fichiers touchés hors des listes

| Fichier | Tâche | Pourquoi |
|---|---|---|
| `src/lib/upsell/db/repos/experiments.ts` et son test PGlite | CO-29 | méthode de dépôt demandée |
| `src/app/api/admin/upsell/experiments/[id]/route.ts`, `experiments/route.test.ts` | CO-29 | route demandée |
| `src/lib/chat/db/schema.ts`, `schema.cart-snapshot.test.ts` (créé) | CO-31 | |
| `src/lib/upsell/contracts.ts` (ajout en fin), `contracts.test.ts`, `src/app/api/checkout/order/route.ts` | CO-32 | constante locale retirée de la route |

Tous confiés par le chef d'orchestre. Aucun autre.

## 7. Noms ajoutés

| Nom | Nature | Pourquoi le référentiel ne suffisait pas |
|---|---|---|
| `upsellExperimentsRepo.setAutoSwitch` ; ligne `manual` `action: 'auto_switch'`, `auto_switch: {before, after}` | méthode, journal des décisions | CO-29 ; audit sous l'action existante `upsell.experiment.update` |
| `CHECKOUT_ORDER_PRICE_LOG`, `CheckoutOrderPriceLogName` | constante (`contracts.ts`) | CO-32 |
| `LeadFilters.upsell`, `LeadFilters.arm`, `LEAD_UPSELL_FILTERS`, `LeadUpsellFilter`, `LeadBasket`, `LeadUpsellDetail`, `LeadUpsellOfferRef`, `basketOf` | filtres, types et fonction (`leads.ts`) | formes non décrites |
| `UPSELL_STAGES`, `UpsellStage`, `CheckoutUpsellBlock`, `CheckoutData.upsell`, `countUpsellSessions` | `checkout.ts` | nommés par `tableaux-de-bord.md`, sauf `countUpsellSessions` |
| `CheckoutUpsellBlock.ordersWithUpsellInDb`, `.inService` | deux champs de plus que le dossier | ligne « Commandes avec 2e kit » lue dans `orders` ; cas « en service, aucun événement » |
| `canReadUpsell` | propriété facultative de `CheckoutUpsellSteps` | droit `upsell:read` |

Aucun nom de journal inventé : les pannes de lecture écrivent `upsell.admin.stats_failed` (`screen: 'leads'` ou `'analytics_checkout'`). Aucun libellé ajouté à `texts.ts` ; deux mentions de `tableaux-de-bord.md` §1 sont écrites dans `CheckoutUpsellSteps.tsx`, faute de clé.

## 8. Questions pour le propriétaire

1. Critère 1 de UPS-053 : la colonne « Panier », le filtre « Upsell » et les deux tuiles s'affichent même sans upsell, comme le disent les deux écrans. Faut-il les masquer tant qu'aucune donnée d'upsell n'existe ?
2. Lien de l'analytique : faut-il que la page passe `canReadUpsell` (un fichier de plus à toucher) plutôt que de laisser le composant interroger les réglages à chaque affichage ?
3. Fiche d'une commande du témoin : rien n'est affiché sur son bras. Faut-il une ligne « Témoin » ?
