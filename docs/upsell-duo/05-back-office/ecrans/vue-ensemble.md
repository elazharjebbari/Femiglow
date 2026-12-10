# Écran — Vue d'ensemble

Route : `/admin/upsell` · Composant : `src/components/admin/upsell/Overview.tsx` · Droit : `upsell:read`.

## But

Répondre en dix secondes à trois questions : l'upsell est-il en service, rapporte-t-il plus que le témoin, quelque chose demande mon attention.

## Données affichées

| Zone | Donnée | Source |
|---|---|---|
| Bandeau d'état | En service / coupé par l'admin / coupé par le serveur | `upsell_settings.enabled` ; variable `CHECKOUT_UPSELL` (lue côté serveur, valeur `off` affichée, jamais modifiable ici) |
| Alertes | Liste des alertes ouvertes `A-UPS-*` | calculées, voir [interface-proactive.md](../interface-proactive.md) |
| Tuile 1 | Revenu par fiche (K02), bras exposés contre témoin, écart avec intervalle | `GET /api/admin/upsell/stats` (`upsell_assignment.order_net_cents`, compte des fiches affectées) |
| Tuile 2 | Taux de prise (K01) | stats : `selected_final` et `order_id` non nul |
| Tuile 3 | Taux de commande de l'étape 2 (K04), écart au témoin, seuil du garde-fou | stats ; seuil `upsell_settings.guardrail_drop_bp` |
| Tuile 4 | Panier moyen hors livraison (K03) | stats : `order_net_cents` des commandes |
| Carte « Expérience en cours » | nom, stratégie, jour *n*, fiches par bras, bras en tête, probabilité d'être le meilleur, état des seuils | `GET /api/admin/upsell/experiments?status=running` + stats |
| Carte « Dernières décisions » | 5 dernières lignes du journal | `upsell_decision_log` (via `GET …/experiments/[id]`) |
| Carte « À suivre hors site » | K07 retrait à l'appel, K08 livraison 2 kits contre 1 kit : rappel, pas de chiffre | texte fixe + date du prochain rappel (BO-11) |

Chaque tuile écrit son dénominateur (« sur 1 240 fiches ») et sa période. Sous 400 fiches par bras ou avant 7 jours, l'écart est affiché en gris avec la mention « trop tôt pour conclure » : pas de flèche verte ou rouge.

## Actions

| Action | Effet | Droit |
|---|---|---|
| Choisir la période (7, 14, 30 jours, tout) | recharge les chiffres (`?period=`) | read |
| Ouvrir l'expérience | `/admin/upsell/experiments/[id]` | read |
| Mise en place guidée | `/admin/upsell/setup` | write |
| Couper / remettre en service | renvoie vers Réglages (pas d'interrupteur ici : un seul endroit pour couper) | publish |
| Ouvrir une alerte | va à l'objet concerné | read |

## États vides

| Cas | Affichage |
|---|---|
| Aucune offre | Carte centrale : « Aucune offre pour l'instant. La mise en place guidée crée la première en cinq étapes. » + bouton « Commencer » |
| Offre et présentation, pas d'expérience en cours | Tuiles en « — », carte : « Aucune expérience en cours. Sans expérience, aucun encadré n'est affiché. » + lien « Créer une expérience » |
| Expérience en cours, moins de 24 h | Tuiles avec les comptes, écarts masqués : « Premiers chiffres demain. » |
| Coupé (`enabled = false` ou serveur `off`) | Bandeau gris : « L'upsell est coupé. Le formulaire est identique à celui d'avant. » ; les chiffres passés restent lisibles |

## États d'erreur

| Cas | Affichage |
|---|---|
| `GET /stats` échoue | Les tuiles affichent « Chiffres indisponibles » + « Réessayer » ; le reste de la page reste utilisable. Journal serveur `upsell.admin.stats_failed` |
| 403 `upsell_forbidden` | Redirection vers `/admin` |

## Confirmations

Aucune : l'écran ne modifie rien.

## Mise en page

```
Upsell
[Vue d'ensemble] Offres  Présentations  Expériences  Réglages        [Mise en place guidée]
┌───────────────────────────────────────────────────────────────────────────────────────┐
│ ● En service · 1 expérience en cours                      Période [14 jours ▾]        │
└───────────────────────────────────────────────────────────────────────────────────────┘
┌ Alertes ──────────────────────────────────────────────────────────────────────────────┐
│ ▲ A-UPS-01b Bras B à surveiller (garde-fou, pas de pause) · il y a 2 h     [Voir]      │
└───────────────────────────────────────────────────────────────────────────────────────┘
┌ Revenu par fiche ─┐ ┌ Taux de prise ────┐ ┌ Taux de commande ─┐ ┌ Panier moyen ─────┐
│ 41,20 MAD         │ │ 11,4 %            │ │ 38,9 %            │ │ 105,90 MAD        │
│ témoin 38,60      │ │ 47 sur 412 cmd    │ │ témoin 39,3 %     │ │ hors livraison    │
│ +2,60 [−0,4 ; 5,6]│ │                   │ │ −0,4 pt (seuil 1,5)│ │                   │
│ trop tôt pour     │ │                   │ │ garde-fou respecté│ │                   │
│ conclure          │ │                   │ │                   │ │                   │
└───────────────────┘ └───────────────────┘ └───────────────────┘ └───────────────────┘
┌ Expérience en cours ───────────────────────────┐ ┌ Dernières décisions ───────────────┐
│ Premier test duo · parts fixes · jour 5 sur 7  │ │ 09/12 12:02  alerte B garde-fou    │
│ Fiches par bras : 310 · 305 · 298 · 312 (/400) │ │ 05/12 09:10  lancée  vous          │
│ En tête : A · 71 % d'être le meilleur          │ │                                    │
│ [Ouvrir l'expérience]                          │ │                                    │
└────────────────────────────────────────────────┘ └────────────────────────────────────┘
┌ À suivre hors site ───────────────────────────────────────────────────────────────────┐
│ Retrait du 2e kit à l'appel et livraison des commandes à 2 kits : à relever dans Trello│
└───────────────────────────────────────────────────────────────────────────────────────┘
(les chiffres de ce schéma sont des exemples)
```
