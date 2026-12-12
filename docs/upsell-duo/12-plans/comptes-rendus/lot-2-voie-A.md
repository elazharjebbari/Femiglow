# Compte rendu — lot 2, voie A — la commande

Date : 2026-12-10. Arbre : `/Users/ahmedelazharjebbari/PycharmProjects/Femiglow-upsell`. Branche : `feat/upsell-duo`. Premier et dernier commit : `a3160357` → `910359bb`.

## 1. Résultat en trois lignes

Le serveur chiffre la ligne d'upsell au prix de l'offre en base (5900 avec un code promo validé, 9900 sinon), plafonne la remise aux lignes principales, écrit la ligne et le bras avec la commande, reconnaît un doublon sur les lignes principales seulement et refuse le 2e kit seul (409 `upsell_unavailable`) sans jamais perdre la commande d'un kit. Une demande d'aujourd'hui reçoit les mêmes lignes, le même total, la même réponse et la même charge utile du CRM qu'avant.
Non vérifié : typecheck et lint complets, vrai PostgreSQL, navigateur. Trois points demandent une décision (§8).

## 2. Tâches

| Tâche | État | Commit | Critères vérifiés | Remarque |
|---|---|---|---|---|
| UPS-028 | fait | `a3160357` | 5 sur 5 | 33 des 36 cas du fichier joués ici, sur le vrai SQL, avec le même total que `composeCart` |
| UPS-029 | fait | `3b396aa8`, `bf06dd03` (types du test) | 4 sur 4 | P26, P27 (doublon) et P28 (stock) : les 3 cas restants. Les 8 cas existants du fichier de doublon ne sont pas modifiés |
| UPS-030 | fait | `910359bb` | 4 sur 4 | Plus le raccord demandé par le chef d'orchestre : webhook de la route à la charge utile, direct et file durable |

## 3. Commandes lancées

Un fichier à la fois, après le dernier commit.

| Commande (`pnpm exec vitest run …`) | Résultat |
|---|---|
| `src/lib/checkout/repos/order-upsell.pglite.integration.test.ts` | 48 réussis, 0 échoué |
| `src/lib/checkout/repos/order-upsell-stock.pglite.integration.test.ts` | 15 réussis, 0 échoué |
| `src/lib/checkout/repos/order-duplicate.pglite.integration.test.ts` | 15 réussis (8 d'avant + 7), 0 échoué |
| `src/lib/checkout/repos/stock-repo.pglite.integration.test.ts` | 13 réussis, 0 échoué |
| `src/lib/checkout/repos/__tests__/pure.test.ts` | 13 réussis, 0 échoué |
| `src/lib/coupons/pricing-integration.test.ts` | 23 réussis, 0 échoué |
| `src/app/api/checkout/order/__tests__/order-upsell.unit.test.ts` | 21 réussis, 0 échoué |
| `src/app/api/checkout/order/__tests__/order-confirmation-volet.unit.test.ts` | 9 réussis, 0 échoué |
| `src/lib/checkout/api/idempotency-middleware.errors.test.ts` | 3 réussis, 0 échoué |
| `src/app/api/checkout/order/__tests__/order-confirmation-email.integration.test.ts` | 4 sautés : ce fichier existant exige une base réelle, il se saute seul sans elle |
| `src/lib/webhooks/outbound/sources/from-order.upsell.test.ts` (voie E, relancé après le raccord) | 10 réussis |
| `src/lib/leads/outbox/register-handlers.pglite.integration.test.ts` (relancé après le raccord) | 2 réussis |
| `tsc` restreint à mes fichiers (configuration temporaire hors dépôt) | 0 erreur |
| `pnpm exec eslint <mes fichiers>` | 0 erreur |
| `pnpm typecheck`, `pnpm lint` | non lancés (décision du chef d'orchestre) |

La suite complète a-t-elle été lancée ? **non**.

## 4. Ce qui n'a PAS été vérifié

- Rien n'a tourné sur un vrai PostgreSQL ni dans un navigateur : tout est sur PGlite. Le banc crée les tables existantes sans leurs valeurs par défaut ; les tests de doublon de la route posent donc `orders.created_at` à la main.
- Idempotence : dans le test de la route, `withIdempotency` exécute directement. Le tableau « cocher ou décocher entre deux essais » d'`idempotence-doublons.md` §3 n'est pas rejoué avec la vraie table d'idempotence.
- Deux commandes simultanées qui se disputent la dernière unité : non testé (mécanique de réservation inchangée).
- L'e-mail de confirmation à deux kits est vérifié sur l'appel (`itemsCount: 2`), pas dans le fichier d'intégration existant, qui se saute sans base réelle.
- `eligibility.ts` (voie B) et `lead-repo.ts` (voie B) étaient en cours de modification pendant mes tests : mes tests passent avec leur état du moment.

## 5. Écarts avec le dossier

| Document | Ce qu'il dit | Ce que le code montre | Ce qui a été fait |
|---|---|---|---|
| `cas-de-prix.csv` P35 | Code promo + crédit de fidélité dans la même commande | La demande ne porte qu'un `couponCode` et `resolveRedeemableCode` n'en résout qu'un : le cumul n'existe pas | P35 joué comme un code promo de 120 MAD : la règle « un code promo est appliqué → 5900 » passe, le cumul lui-même n'est pas testable |
| `regles-de-prix.md` §6 | Structure (6) avant disponibilité (7), prix des lignes principales (8) ensuite | La quantité de l'offre n'est connue qu'une fois l'offre trouvée | `upsell_without_main` et `upsell_duplicate` d'abord ; `upsell_quantity` après la lecture de l'offre. Un refus 409 n'est levé qu'après le calcul des lignes principales, pour porter `expectedTotalWithoutUpsellCents` (exemple de `contrat-api.yaml`) |
| `devis-offre.md` §5, étape 7 d'`regles-de-prix.md` | « éligibilité » rejugée à la commande | Langue, appareil et ville ne sont pas fiables à la commande | Rejugés : bras témoin, SKU du panier principal, condition de code promo. Langue, appareil, ville : non rejugés (jugés quand la carte est servie) ; stock : par la réservation |
| `06-donnees/schema.md` | `orders.upsell_arm_id` : bras de la fiche, témoin compris | — | Toute commande lit donc les interrupteurs puis l'affectation de la fiche (deux lectures quand le service est en marche, une quand l'admin a coupé, aucune avec `CHECKOUT_UPSELL=off`). Une panne se lit « coupé » |
| `contrat-api.yaml` / CO-02 | `upsellCents` et `itemsCount` dans la réponse | Critère : réponse identique pour un corps d'aujourd'hui | Les deux champs ne sont posés que si la demande parle d'upsell (ligne ou champ `upsell`) ou si la commande rendue porte un 2e kit. Absents = 0 et pas de 2e kit |
| `webhook-commande.md` §7, consigne du chef d'orchestre | Le handler de la file « relit les lignes et l'offre » | La route connaît déjà les lignes écrites et la clé de l'offre | Le message de la file porte `items[].lineKind` et `upsell` ; le handler les transmet, sans relecture en base. Un message déjà en file reste valide |
| `taches.yaml` UPS-030 | Fiche du témoin : critère de la route | Le contrôle a besoin de l'affectation en base | Le contrôle est dans `order-repo.ts` ; le test de la route le prouve avec le vrai dépôt (pas un simulacre) |
| `erreurs.csv` | Journal `checkout.order.price_mismatch` | Absent du code et de `contracts.ts` | Émis par la route seulement quand la demande portait un 2e kit, constante locale (voir §7) |

Choix à connaître : une expérience arrêtée après l'affectation n'empêche pas la fiche qui a vu la carte de commander son 2e kit (les interrupteurs et l'état de l'offre font foi). Une offre à plusieurs lignes peut être commandée en partie : aucune règle ne l'interdit et aucun code d'erreur n'existe pour cela.

## 6. Fichiers touchés hors des listes

| Fichier | Tâche | Pourquoi |
|---|---|---|
| `src/lib/leads/outbox/handlers/order-webhook.ts` | UPS-030 | Raccord autorisé par le chef d'orchestre : transmettre `lineKind` et `upsell` au constructeur du webhook par la file durable |

`contracts.ts` n'a pas été touché (d'autres voies y écrivaient au même moment).

## 7. Noms ajoutés

| Nom | Nature | Pourquoi le référentiel ne suffisait pas |
|---|---|---|
| `UpsellUnavailableError` | classe (`order-repo.ts`) | Nommée par `sequence-commande.puml` |
| `UpsellInvalidInputError` | classe (`order-repo.ts`) | Aucun nom prévu pour le refus 400 de structure |
| `OrderUpsellSummary`, `OrderRowOut.upsell` | type, champ rendu par `createOrder` | La route a besoin de la clé de l'offre pour la note du CRM, sans relire la base |
| `details.expectedTotalWithoutUpsellCents` | champ du 409 | Présent dans l'exemple de `contrat-api.yaml`, absent du référentiel |
| `PriceMismatchError.details.upsellCents` | champ facultatif | Règle P3 ; absent quand la demande n'a pas de ligne d'upsell |
| `upsellCents`, `itemsCount` sur le résultat de `findRecentDuplicate` | champs | La réponse d'un doublon dit ce que la commande existante contient |
| `CreateOrderInput.items[].kind`, `CreateOrderInput.upsell` | champs d'entrée du dépôt | Mêmes noms que la demande |
| `checkout.order.price_mismatch` | journal, constante locale de la route | Dans `erreurs.csv`, pas dans `contracts.ts` : à y déplacer |
| `OrderWebhookEffectPayload.items[].lineKind`, `.upsell` | champs du message de la file | Mêmes noms que `OrderWebhookContext` (voie E) |

## 8. Questions pour le propriétaire

1. Code promo et crédit de fidélité ensemble (P35, AR31) : le formulaire ne sait envoyer qu'un code. Faut-il construire le cumul, ou retirer ce cas ?
2. Langue, appareil et ville ne sont pas rejugés à la commande (risque de faux refus, donc de 2e kit perdu). Est-ce accepté ?
3. Expérience arrêtée pendant la session : la fiche déjà affectée peut encore commander son 2e kit tant que l'offre est active et le service en marche. Est-ce voulu, ou l'arrêt doit-il couper aussi ces commandes ?
