# Écran existant complété — Analytique du formulaire

Route : `/admin/analytics/checkout` · Fichiers : `src/app/admin/analytics/checkout/page.tsx`, `src/components/admin/analytics/checkout/`, `src/lib/analytics/queries/checkout.ts` · Droit : celui d'aujourd'hui, inchangé.

## But

Voir l'encadré à sa place dans l'entonnoir du formulaire, et l'effet sur le panier. Cet écran ne sert pas à juger une expérience : c'est le rôle de l'atelier.

## Constaté dans le code

- Six marches : `view_cart`, `begin_checkout`, `add_shipping`, `add_payment`, `submit`, `purchase` (`CHECKOUT_STAGES`, `checkout.ts`).
- `classifyEvent` range les événements dans une marche ; un événement inconnu est ignoré.
- Quatre tuiles (`CheckoutKpiGrid`) : vues panier, begin checkout, achats, abandons.
- L'entonnoir se lit dans le journal des événements : il dépend du consentement.

## Ce qui s'ajoute

| Ajout | Contenu | Source |
|---|---|---|
| Marche « Encadré vu » | visiteuses pour qui l'encadré a été visible | événement `upsell_view` → marche `upsell_view` |
| Marche « Encadré coché » | visiteuses qui ont coché au moins une fois | événement `upsell_select` → marche `upsell_select` |
| Tuile « Panier moyen » | hors livraison, sur la période | `orders` (K03) |
| Tuile « Unités par commande » | 1,00 sans upsell | `order_items.quantity` |
| Ligne « Commandes avec 2e kit » | nombre et part des achats | `orders.upsell_cents > 0` |
| Lien « Résultats par bras dans l'atelier Upsell » | vers `/admin/upsell` | — |

**Place des deux marches.** Elles sont dessinées en **dérivation** de l'entonnoir, entre `begin_checkout` et `submit`, pas dans la suite des marches : une cliente commande sans voir ni cocher l'encadré (témoin, encadré sous la ligne de flottaison). Les compter comme des marches obligatoires ferait croire à une fuite qui n'existe pas. Le pourcentage affiché est rapporté à `begin_checkout`.

**Deux mesures, un avertissement.** Sous la dérivation, une ligne fixe : « Ces deux chiffres viennent des événements : ils ne comptent que les visiteuses qui ont accepté les cookies. Les chiffres de l'atelier Upsell sont lus en base et comptent toutes les fiches. » (R6, D06). Les deux nombres ne sont pas faits pour coïncider.

## Actions

Celles d'aujourd'hui (filtres de période et de source). Les deux marches et les deux tuiles suivent les mêmes filtres.

## États vides

| Cas | Affichage |
|---|---|
| Upsell jamais en service sur la période | la dérivation et la ligne « Commandes avec 2e kit » ne sont pas dessinées ; les tuiles « Panier moyen » et « Unités par commande » restent (elles valent sans upsell) |
| Upsell en service, aucun événement | marches à 0, mention « aucun événement reçu : voir les chiffres en base dans l'atelier » |

## États d'erreur

Ceux d'aujourd'hui. Si la requête des deux tuiles ajoutées échoue, elles affichent « — » ; l'entonnoir existant n'est pas touché (une panne de l'ajout ne casse pas l'écran).

## Confirmations

Aucune.

## Mise en page

```
Analytics › Checkout                                   Période [▾]  Source [▾]
┌ Vues panier ┐ ┌ Begin checkout ┐ ┌ Achats ┐ ┌ Abandons ┐ ┌ Panier moyen ┐ ┌ Unités / cmd ┐
└─────────────┘ └────────────────┘ └────────┘ └──────────┘ └──────────────┘ └──────────────┘
Entonnoir
 view_cart ─► begin_checkout ─► add_shipping ─► add_payment ─► submit ─► purchase
                    │
                    └─► Encadré vu  62 % ─► Encadré coché  9 %        (dérivation, exemple)
 Ces deux chiffres viennent des événements […]      Résultats par bras dans l'atelier Upsell ›
 Commandes avec 2e kit : 47 sur 412 (11,4 %)                                    (exemple)
```

## Fichiers à toucher (rappel du référentiel)

`src/lib/analytics/queries/checkout.ts` (deux valeurs de plus dans `CHECKOUT_STAGES` ou une liste à part `UPSELL_STAGES` — **retenu : liste à part**, pour ne pas décaler les taux de passage existants ni leurs tests), `CheckoutFunnelStepper.tsx`, `CheckoutKpiGrid.tsx`.
