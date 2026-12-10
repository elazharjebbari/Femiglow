# Droits : la ressource `upsell`

Décision D17 : ressource de droits `upsell`, actions `read`, `write`, `publish`, `delete`. Matrice complète par route : [matrice-droits.csv](matrice-droits.csv).

## 1. Constaté dans le code

- Matrice `rôle → ressource → actions` : `src/lib/admin-config/types.ts` (`RbacAction`, `RbacResource`, `RbacMatrix`), valeurs par défaut dans `defaults.ts` (`rbacDefault`).
- Quatre rôles existent : `superadmin`, `admin`, `editor`, `viewer`.
- Ressources actuelles : `components`, `seo`, `products`, `media`, `users`, `app-config`, `legal`, `content-studio`, `coupons`.
- Modèle de contrôle : `src/lib/coupons/permissions.ts`, qui appelle `hasPermission(role, 'coupons', action)`.
- La matrice est modifiable dans l'admin (`RbacEditor.tsx`) : les valeurs ci-dessous sont des **défauts**.

## 2. Droits par rôle (défaut)

| Rôle | read | write | publish | delete | Même profil que |
|---|---|---|---|---|---|
| `superadmin` | oui | oui | oui | oui | `coupons` |
| `admin` | oui | oui | oui | non | `coupons` |
| `editor` | oui | oui | non | non | `coupons` |
| `viewer` | oui | non | non | non | `coupons` |

Ligne à ajouter à chaque rôle de `rbacDefault` :

```ts
upsell: ['read', 'write', 'publish', 'delete'],   // superadmin
upsell: ['read', 'write', 'publish'],             // admin
upsell: ['read', 'write'],                        // editor
upsell: ['read'],                                 // viewer
```

## 3. Ce que couvre chaque action

| Action | Sens | Exemples |
|---|---|---|
| `read` | voir tout l'atelier, les chiffres, le journal ; exporter le journal | toutes les routes `GET`, `POST /preview` |
| `write` | créer et modifier des **brouillons** : rien de ce qui est fait avec `write` seul n'est visible par une cliente | créer une offre, composer une présentation, régler une expérience en brouillon, dupliquer |
| `publish` | tout ce qui change ce que voit une cliente (BO-07) | activer ou archiver une offre active, publier une présentation, lancer, mettre en pause, reprendre, arrêter, déclarer gagnant, revenir en arrière, mettre un bras en pause, modifier les réglages |
| `delete` | supprimer définitivement un brouillon | `DELETE` d'une offre ou d'une présentation jamais utilisée |

Conséquences :

- Un `editor` prépare tout (offre, présentation, expérience en brouillon) et s'arrête avant la publication. L'assistant le lui dit à l'étape 3.
- Mettre en pause est un geste d'urgence, mais il change ce que voient les clientes : `publish`. Un `editor` qui voit un problème prévient un `admin` ; l'écran affiche « Votre rôle ne permet pas de mettre en pause. Prévenez un administrateur. »
- `delete` ne supprime jamais un objet qui a servi : une offre avec commandes, une présentation visée par un bras, sont **archivées**, pas supprimées (409 `upsell_offer_in_use`, `upsell_presentation_in_use`). Il n'existe pas de route de suppression d'expérience (BO-08).
- `POST /preview` ne demande que `read` : il ne range rien.

## 4. Garde et codes d'erreur

Fichier : `src/lib/upsell/admin/guard.ts` (référentiel), sur le modèle de `src/lib/coupons/permissions.ts`.

```ts
// signature visée
export async function requireUpsell(action: RbacAction): Promise<AdminSession>
// lève HttpError('unauthorized') sans session, HttpError('forbidden', 'upsell_forbidden') sans le droit
```

| HTTP | Code | Cas | Journal |
|---|---|---|---|
| 401 | `unauthorized` | pas de session (comportement existant) | — |
| 403 | `upsell_forbidden` | rôle sans le droit demandé | `upsell.admin.forbidden` (rôle, action, route) |
| 404 | `upsell_not_found` | identifiant inconnu | — |
| 409 | `upsell_stale_version` | l'objet a changé depuis sa lecture | `upsell.admin.stale` |
| 409 | `upsell_presentation_frozen` | modification d'une présentation publiée | — |
| 409 | `upsell_offer_in_use` · `upsell_presentation_in_use` | suppression, archivage ou changement de prix d'un objet servi | — |
| 409 | `upsell_experiment_conflict` | une autre expérience est en cours sur l'emplacement (`UNE-SEULE`) | `upsell.admin.experiment.conflict` |
| 409 | `upsell_bad_transition` | action impossible dans l'état actuel | — |
| 422 | `upsell_content_lint_failed` | règles bloquantes en échec à la publication (liste jointe) | `upsell.admin.presentation.lint_failed` |
| 422 | `upsell_experiment_invalid` | `F2-temoin`, `F8-fige`, parts, seuils | `upsell.admin.experiment.invalid` |

Ces codes ne sont pas dans le référentiel : proposés ici.

## 5. Côté interface

| Règle | Détail |
|---|---|
| Un bouton interdit est masqué, pas grisé | sauf « Publier », « Lancer » et « Mettre en pause », qui restent visibles et désactivés avec la raison : l'`editor` doit savoir que l'étape existe |
| Le serveur décide | masquer un bouton n'est pas un contrôle ; chaque route vérifie le droit |
| Menu | l'entrée « Upsell » est masquée sans `read` |
| Onglet « Réglages » | visible avec `read` en lecture seule ; modifiable avec `publish` |
| Écrans existants | `/admin/leads` et `/admin/analytics/checkout` gardent leurs gardes actuelles ; les liens vers l'atelier ne s'affichent qu'avec `upsell:read` |

## 6. Traçabilité

Toute action `write`, `publish` ou `delete` écrit dans `audit_events` (`logAuditEvent`, existant) : acteur, action (`upsell.offer.create`, `upsell.presentation.publish`, `upsell.experiment.start`, `upsell.settings.update`, …), identifiant de l'objet, avant et après pour les champs changés. Les actions sur une expérience lancée écrivent **en plus** dans `upsell_decision_log`.

## 7. Fichiers touchés

| Fichier | Changement |
|---|---|
| `src/lib/admin-config/types.ts` | `'upsell'` ajouté à `RbacResource` |
| `src/lib/admin-config/schemas.ts` | idem dans le schéma |
| `src/lib/admin-config/defaults.ts` | quatre lignes `upsell` ; entrée de navigation |
| `src/components/admin/settings/RbacEditor.tsx` | libellé « Upsell » de la ressource |
| `src/lib/upsell/admin/guard.ts` | nouveau |

Attention (cartographie) : ces quatre fichiers existants diffèrent entre la production et la branche `feat/assistant-vocal`. Les relire à `b51660cb` avant de les modifier.

Une matrice déjà enregistrée en base (`app_config`, section `rbac`) n'a pas la clé `upsell`. La garde doit traiter une ressource absente comme « aucun droit » pour tous sauf `superadmin`, et la mise en service doit ajouter la clé (étape du plan). **Non vérifié** : comment `hasPermission` traite aujourd'hui une ressource absente de la matrice enregistrée.

## 8. Tests attendus

| Test | Vérifie |
|---|---|
| `guard.test.ts` | chaque rôle × chaque action |
| un test par route | 401 sans session, 403 avec `viewer` sur une écriture, 403 avec `editor` sur `publish` et `start` |
| matrice enregistrée sans `upsell` | `superadmin` passe, les autres reçoivent 403 |
