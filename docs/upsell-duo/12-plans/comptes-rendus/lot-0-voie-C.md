# Compte rendu — lot 0, voie C — droits de l'admin (UPS-011) et textes fixes (UPS-010, prise à la voie B)

Date : 2026-12-10. Arbre : `/Users/ahmedelazharjebbari/PycharmProjects/Femiglow-upsell` (arbre unique, partagé). Branche : `feat/upsell-duo`. Premier et dernier commit : `1da0346b` → `2018c884`.

## 1. Résultat en trois lignes

La ressource de droits `upsell` existe, avec sa garde `requireUpsell(action)` ; la section `upsell` du dictionnaire porte les six textes fixes en français, arabe et anglais. Rien n'est visible : aucune entrée de menu, aucune route, aucun composant ne lit encore ces textes ; seule la matrice des droits de `/admin/settings` gagne une colonne « Upsell ». Trois points demandent une décision du chef d'orchestre : codes et noms de journaux à rebrancher sur `contracts.ts`, rôle par défaut `superadmin` hérité de l'existant, noms des clés du dictionnaire.

## 2. Tâches

| Tâche | État | Commit | Critères vérifiés | Remarque |
|---|---|---|---|---|
| UPS-011 | fait | `1da0346b` | 3 sur 3 | Critère 2 tenu par la garde ET par le schéma (voir §5) |
| UPS-010 | fait | `2018c884` | 3 sur 3 | Le test relit `textes.csv` et compare les 18 textes |

## 3. Commandes lancées

Depuis `apps/web`, Node 22. Les deux commandes `test_cible` ont été relancées après le dernier commit de code.

| Commande | Résultat | Extrait |
|---|---|---|
| `pnpm exec vitest run src/lib/upsell/admin/guard.test.ts src/lib/admin-config/defaults-legal.test.ts src/lib/admin-config/nav-config.test.ts src/lib/admin-config/resolve.nav.test.ts` | 82 réussis, 0 échoué (4 fichiers) | `guard.test.ts` : 58 ; `defaults-legal` : 11 ; `nav-config` : 9 ; `resolve.nav` : 4 |
| `pnpm exec vitest run src/lib/checkout/i18n/dictionary.upsell.test.ts src/lib/checkout/i18n/dictionary.test.ts` | 38 réussis, 0 échoué (2 fichiers) | `dictionary.upsell.test.ts` : 35 ; `dictionary.test.ts` : 3 |
| `pnpm typecheck` | vert (code de sortie 0) | lancé après les deux commits, arbre partagé compris |
| `pnpm lint` | vert (code de sortie 0, 0 erreur) | avertissements antérieurs seulement (`<img>`, dépendances de hooks), aucun dans mes fichiers |
| `pnpm exec eslint` sur mes dix fichiers | aucune remarque | |

La suite complète a-t-elle été lancée ? **non** (attendu).

## 4. Ce qui n'a PAS été vérifié

- Aucun navigateur ouvert : la colonne « Upsell » de la matrice (`/admin/settings`, éditeur des droits) n'a pas été regardée à l'écran, et `RbacEditor.tsx` n'a pas de test de rendu (il n'en avait pas).
- Les textes arabes n'ont pas été regardés de droite à gauche dans une page : aucun composant ne les affiche encore. Leur relecture native relève du dossier (`textes.csv`, colonne `relecture_native_requise`) ; `annonce.prix_change` en arabe y est noté « ajouté hors du fichier relu ».
- La garde n'a été essayée qu'avec des doublures (session, rôle, configuration). Aucun essai sur une base : ni la lecture réelle de `app_config`, ni le cache `unstable_cache` de `getSection`, ni une vraie session.
- Aucune matrice réellement enregistrée en production n'a été lue : on ne sait pas s'il en existe une.
- Les tests des routes de coupons et des autres consommateurs de `rbacSchema` n'ont pas été relancés (hors `test_cible`) ; `pnpm typecheck` les couvre pour les types seulement.
- Les quatre « à constater » du lot (migration, corps de commande, store v3 → v4) relèvent des voies A et B : non regardés ici. « Rien n'est visible » : vérifié par test pour le menu seulement.

## 5. Écarts avec le dossier

| Document | Ce qu'il dit | Ce que le code montre | Ce qui a été fait |
|---|---|---|---|
| `05-back-office/roles.md` §4 | garde « sur le modèle de `coupons/permissions.ts` » | `hasPermission` ne lit que `rbacDefault`, jamais la matrice enregistrée : le critère « matrice enregistrée sans la clé » ne pouvait pas être tenu ainsi | `requireUpsell` lit la matrice enregistrée par `getSection('rbac')`. Les gardes `legal` et `coupons` restent sur les valeurs par défaut (non touchées) |
| `roles.md` §7 (« non vérifié ») | une matrice enregistrée n'a pas la clé `upsell` | `rbacSchema` exige que `superadmin` ait tout sur chaque ressource : une matrice enregistrée avant l'upsell devenait invalide et la section entière retombait sur les défauts (donc `admin` recevait `read, write, publish`, à l'inverse du critère) ; l'éditeur ne pouvait pas la réparer, `superadmin` y étant verrouillé | `rbacSchema` complète `superadmin.upsell` quand la clé manque ; les autres rôles reçoivent `[]`. La garde laisse de toute façon passer `superadmin` et refuse les autres, matrice validée ou brute |
| `roles.md` §4 | `HttpError('forbidden', 'upsell_forbidden')` | `ErrorCode` n'a pas de code `upsell_forbidden` et `http-error.ts` n'est pas dans mes fichiers | code HTTP `forbidden` (403), message `upsell_forbidden`, et `details: { code: 'upsell_forbidden', role, action }` |
| `qualite-code.md` §4 | noms de journaux et codes : constantes de `contracts.ts` | `contracts.ts` (UPS-003) n'existait pas pendant ma tâche | deux constantes locales dans `guard.ts` (`UPSELL_FORBIDDEN_CODE`, `UPSELL_ADMIN_FORBIDDEN_LOG`), à rebrancher sur `contracts.ts` |
| `qualite-code.md` §4 | `upsell.admin.forbidden` émis par les routes, avec la route | la garde ne connaît pas la route | la garde journalise elle-même ; second argument facultatif `requireUpsell(action, route?)` pour le journal |
| `roles.md` §7 | `defaults.ts` : quatre lignes `upsell` **et** entrée de navigation | critère 3 de la tâche : pas d'entrée de menu ici | entrée de navigation non ajoutée (lot 3) ; un test le constate |
| `legal/permissions.ts` (existant) | — | `getAdminRole` rend `superadmin` si la colonne `role` manque, si le rôle est vide ou si la base ne répond pas | repris tel quel : dans ces cas la garde laisse passer. À savoir avant d'ouvrir les routes |
| tâche UPS-010 | « section upsell du dictionnaire » | le dossier ne nomme pas les clés de la section | clés nommées selon la convention du fichier (voir §7), chacune rattachée à sa clé de `textes.csv` en commentaire |
| `textes.csv`, `merci.contenu` (ar) | « كيتان · {{total}} + التوصيل » : pas de `{{nb_kits}}` | — | repris tel quel : en arabe le nombre de kits n'est pas rendu (duel) ; juste tant que l'offre ajoute un seul kit |
| `textes.csv`, `merci.indisponible` (fr) | apostrophe droite (`n'était`) | le dictionnaire français écrit ailleurs l'apostrophe courbe | apostrophe droite gardée (« sans réécriture ») |

## 6. Fichiers touchés hors des listes

| Fichier | Tâche | Pourquoi |
|---|---|---|

Aucun. Le test d'UPS-010 **lit** `docs/upsell-duo/04-experience-cliente/textes.csv` (lecture seule) : si ce fichier bouge ou change, le test le dit.

## 7. Noms ajoutés

| Nom | Nature | Pourquoi le référentiel ne suffisait pas |
|---|---|---|
| `upsell.announceAdded`, `announceRemoved`, `announcePriceChanged`, `thankYouContent(kits, total)`, `thankYouUnavailable`, `recapDuoLine(price)` | clés du dictionnaire | le dossier donne les clés de `textes.csv` (`annonce.ajout`…), pas celles du code |
| `UPSELL_FORBIDDEN_CODE`, `UPSELL_ADMIN_FORBIDDEN_LOG` | constantes de `guard.ts` | valeurs du dossier ; constantes locales en attendant `contracts.ts` |
| `upsell.admin.rbac_unreadable` | journal (erreur) | matrice illisible : cas absent de la liste des journaux ; la garde refuse alors tout rôle sauf `superadmin` |
| `completeSuperadminUpsell`, `rbacObjectSchema` | internes à `schemas.ts` | voir §5, ligne 2 |

## 8. Questions pour le propriétaire

1. Aucune pour le propriétaire. Pour le chef d'orchestre : faut-il rebrancher `guard.ts` sur les constantes de `contracts.ts` dans une tâche du lot 1, et garder ou retirer le journal `upsell.admin.rbac_unreadable` ?
