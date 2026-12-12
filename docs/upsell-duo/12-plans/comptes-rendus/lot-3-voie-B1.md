# Compte rendu — lot 3, voie B1 — atelier : coquille, vue d'ensemble, offres, réglages, mise en place guidée

Date : 2026-12-10. Arbre : `/Users/ahmedelazharjebbari/PycharmProjects/Femiglow-upsell`. Branche : `feat/upsell-duo`. Commits : `bdfdcb62` → `13e64679`.

## 1. Résultat en trois lignes

L'atelier se parcourt de la vue d'ensemble aux réglages et à la mise en place guidée ; l'entrée « Upsell » du menu n'apparaît qu'avec `upsell: read`. Rien n'a été regardé dans un navigateur : composants testés sous jsdom, pages serveur jamais exécutées. Trois points demandent une décision (§8).

## 2. Tâches

| Tâche | État | Commit | Critères vérifiés | Remarque |
|---|---|---|---|---|
| UPS-048 | fait | `bdfdcb62`, correctif `b49e4f95` | 3 sur 3 par test de composant ; « pages renvoyées vers /admin » : écrit, non exécuté | pas d'intervalle ni de « bras en tête » : la route des chiffres ne les rend pas |
| UPS-049 | fait | `96adfeab` | 3 sur 3 | |
| UPS-052 | fait | `13e64679` | 3 sur 3 | `OfferForm` et `PresentationEditor` repris tels quels ; UPS-051 n'était pas commitée : l'étape 4 a son formulaire court et un lien vers l'écran de l'expérience |

## 3. Commandes lancées (depuis `apps/web`, après le dernier commit)

| Commande | Résultat |
|---|---|
| `vitest run` de UPS-048 (6 fichiers) | 69 réussis, 0 échoué |
| `vitest run` de UPS-049 (2 fichiers) | 45 réussis, 0 échoué |
| `vitest run SetupWizard.test.tsx texts.test.ts` | 47 réussis, 0 échoué |
| 3 tests existants qui rendent `AdminShell` (coupons, tableau de bord, audit) | 19 réussis, 0 échoué |
| `tsc` restreint à mes 22 fichiers (configuration temporaire hors dépôt) | 0 erreur |
| `pnpm exec eslint <mes fichiers>` | 0 erreur |

`pnpm typecheck` et `pnpm lint` complets : non lancés (décision du chef d'orchestre). Suite complète : **non**.

## 4. Ce qui n'a PAS été vérifié

- Aucun rendu dans un navigateur, aucun serveur lancé.
- Les cinq pages serveur et la coquille (`layout.tsx`) : gardes et redirections écrites, jamais exécutées. Les lectures en base des pages (variantes, stock) non plus.
- Dans `AdminShell`, la lecture automatique du droit et de la pastille (composant serveur asynchrone) ne tourne pas sous jsdom : seul le chemin par la prop `upsellNav` est testé. Les dix autres fichiers de test qui rendent `AdminShell` n'ont pas été relancés.
- La requête `products.status = 'published'` et l'appel à `unstable_cache` n'ont été vérifiés que par le compilateur.

## 5. Écarts avec le dossier

| Document | Ce qu'il dit | Ce que le code montre | Ce qui a été fait |
|---|---|---|---|
| navigation.md §1 | entrée ajoutée au tableau `NAV` | 118 pages rendent `AdminShell` sans rôle | entrée hors `NAV`, affichée par la prop `upsellNav` ou par un composant serveur qui lit le rôle et la matrice enregistrée ; échec de lecture : pas d'entrée |
| interface-proactive.md §6 | pastille = compte des alertes | pas de chargeur d'état des alertes | pastille calculée sur le journal des décisions seul (A-UPS-01, 01b, 02, 07, 08), gardée 60 s |
| vue-ensemble.md | écart avec intervalle, bras en tête, probabilité | `GET /stats` ne rend ni variance, ni diagnostics, ni trafic, ni ventes 7 jours | pas d'intervalle, pas de ligne « en tête » ; A-UPS-03, 04, 05b, 09 ne s'ouvrent pas dans la vue d'ensemble |
| texts.ts « ajoute en fin de fichier » | — | `texts.test.ts` refuse toute clé hors CSV | objet séparé `UPSELL_ADMIN_EXTRA_TEXTS` et `upsellExtraText`, en fin de fichier ; repris par les voies B2 et B3, dont les clés en attente sont parties dans mes commits |
| offre-edition.md | `lines[].name` ; variante du kit verrouillée | `UpsellOfferLine` n'a pas de nom ; aucun moyen de savoir quel SKU est « le kit » | le libellé CRM tient lieu de nom ; variante choisie parmi les produits publiés, verrouillée seulement quand l'offre est servie |
| offres-liste.md | « Nouvelle offre » = `POST` puis `/offers/[id]` | le `POST` exige une offre complète | `/admin/upsell/offers/new` : le brouillon est écrit au premier enregistrement |
| navigation.md §3 contre roles.md §5 et reglages.md | onglet « Réglages » avec `publish` seulement / visible avec `read` | — | visible avec `read`, lecture seule sans `publish` |
| wizard.md contre premier-test.yaml | `premier-test-duo`, témoin + A / `duo-premier-test`, quatre bras | l'assistant ne crée qu'une présentation | clé et configuration du fichier, nom « Premier test duo », témoin et A à 50 % ; B et C s'ajoutent dans l'écran de l'expérience |
| wizard.md §3 et §5 | durée estimée ; journal `upsell.admin.setup.step_failed` | pas de route de trafic ni de journal côté navigateur | « Trafic non lu : durée inconnue. » ; journal non écrit |
| maquette (« 09:02 ») | heure du Maroc = UTC+1 | la base de fuseaux de Node (2026e) rend UTC+0 en décembre 2026 | heure rendue par `Intl`, non figée dans les tests |

## 6. Fichiers touchés hors des listes

| Fichier | Tâche | Pourquoi |
|---|---|---|
| `src/components/admin/upsell/texts.ts` | UPS-049, UPS-052 | libellés manquants, permis par la consigne du chef d'orchestre |

## 7. Noms ajoutés

| Nom | Nature | Pourquoi |
|---|---|---|
| `upsellNav` (`AdminShellUpsellNav`) | prop de `AdminShell` | dire le droit et l'alerte sans lecture |
| `UPSELL_ADMIN_EXTRA_TEXTS`, `upsellExtraText`, `UpsellExtraTextKey`, 86 clés `upsell.plus.{commun,offres,offre,reglages,assistant}.*` | textes | absents du CSV |
| `/admin/upsell/offers/new` | segment d'URL | création sans brouillon vide |
| `upsell.vue.derniere_visite` | clé du stockage du navigateur | « depuis votre dernière visite » |
| `UpsellConfirm`, `UpsellBreadcrumb`, `formatUpsell*`, `UPSELL_ADMIN_ROOT` (dans `UpsellTabs.tsx`) | composants et formats communs | partagés par les écrans de l'atelier |
| `UPSELL_FIRST_TEST`, `buildFirstTestExperiment`, `upsellSetupHref` | constantes et fonctions de l'assistant | le premier test, vérifié contre le fichier YAML par le test |

## 8. Questions pour le propriétaire

1. Quel SKU est « le kit », pour verrouiller la variante d'une offre « unité supplémentaire » ?
2. Faut-il une route qui rende l'état complet des alertes (diagnostics, trafic, ventes sur 7 jours), pour l'intervalle, le bras en tête et les alertes A-UPS-03, 04, 05b, 09 ?
3. `requireUpsell` sert aussi à savoir quels boutons montrer : un rôle sans `write` ou `publish` écrit `upsell.admin.forbidden` au journal à chaque page de l'atelier. Garder, ou ajouter une lecture muette des droits ?
