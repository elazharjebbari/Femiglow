# Écran — Réglages

Route : `/admin/upsell/settings` · Composant : `src/components/admin/upsell/SettingsForm.tsx` · Droits : `upsell:read` pour voir, `upsell:publish` pour modifier (BO-07 : l'interrupteur change ce que voient les clientes).

## But

Couper ou remettre l'upsell en un geste, et fixer les deux valeurs par défaut du moteur.

## Données affichées

Source : `GET /api/admin/upsell/settings` (table `upsell_settings`, ligne `default`).

| Champ | Colonne | Règle | Défaut |
|---|---|---|---|
| Upsell en service | `enabled` | interrupteur | selon la mise en service |
| Part témoin par défaut | `holdout_default_pct` | entier de 5 à 50 | 10 |
| Seuil du garde-fou | `guardrail_drop_bp` | en points de base, affiché en points : 0,5 à 5,0 | 150 (1,5 point) |
| Dernière modification | `updated_at`, `updated_by` | lecture seule | — |
| Coupe-circuit du serveur | variable `CHECKOUT_UPSELL` | lecture seule : « actif » ou « coupé (off) » | on |

Bloc d'information, en lecture seule : ce que « coupé » veut dire (D16, G1) : « Le formulaire redevient strictement identique à celui d'avant. Les expériences restent dans leur état ; elles ne reçoivent plus de fiches. »

## Actions

| Action | Route | Droit |
|---|---|---|
| Couper / remettre en service | `PATCH /api/admin/upsell/settings {enabled}` | publish |
| Enregistrer les valeurs par défaut | `PATCH` | publish |

Chaque changement écrit une ligne dans `audit_events` (`upsell.settings.update`) et, si une expérience est en cours, une ligne `kind = manual` dans son journal (`detail.type = 'settings'`).

## États vides

Sans objet : la ligne `default` existe dès la migration.

## États d'erreur

| Cas | Affichage |
|---|---|
| Valeur hors bornes | message sous le champ : « Entre 5 et 50. » / « Entre 0,5 et 5 points. » |
| `PATCH` échoué | « Le réglage n'a pas été enregistré. L'état en service n'a pas changé. » + « Réessayer ». L'interrupteur revient à sa position réelle : il n'affiche jamais un état que le serveur n'a pas confirmé |
| Serveur sur `off` | bandeau : « Le coupe-circuit du serveur est sur off. L'interrupteur ci-dessous n'a pas d'effet tant que la variable n'est pas remise. » |

## Confirmations

| Action | Texte |
|---|---|
| Couper | « Couper l'upsell ? Plus aucune cliente ne verra d'encadré, dès maintenant. Les commandes déjà passées ne changent pas. » — bouton « Couper » |
| Remettre en service | « Remettre l'upsell en service ? L'expérience *nom* recommencera à recevoir des fiches. » S'il n'y a pas d'expérience en cours : « Aucune expérience n'est en cours : rien ne sera affiché tant que vous n'en lancez pas une. » |
| Changer le seuil du garde-fou pendant une expérience | « Le nouveau seuil s'applique à l'expérience en cours dès la prochaine heure. Le changement sera noté dans son journal. » |

Couper ne demande qu'un clic et une confirmation : pas de saisie du nom, pas de délai. C'est un geste d'urgence.

## Mise en page

```
Upsell › Réglages
Vue d'ensemble Offres Présentations Expériences [Réglages]
┌ Mise en service ──────────────────────────────────────────────────────┐
│ Upsell en service                                         [●━━] Oui   │
│ Coupé, le formulaire est strictement identique à celui d'avant.       │
│ Coupe-circuit du serveur (CHECKOUT_UPSELL) : actif                    │
└───────────────────────────────────────────────────────────────────────┘
┌ Valeurs par défaut ───────────────────────────────────────────────────┐
│ Part témoin gardée après une bascule        [10] %   (5 à 50)         │
│ Garde-fou : baisse tolérée du taux de commande [1,5] point (0,5 à 5)  │
│                                                       [Enregistrer]   │
└───────────────────────────────────────────────────────────────────────┘
Modifié le 05/12/2026 à 09:02 par admin@…
```
