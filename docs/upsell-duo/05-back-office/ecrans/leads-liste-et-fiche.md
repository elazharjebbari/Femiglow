# Écrans existants complétés — Liste des leads et fiche d'un lead

Routes : `/admin/leads`, `/admin/leads/[id]` · Fichiers : `src/app/admin/leads/page.tsx`, `src/app/admin/leads/[id]/page.tsx`, `src/lib/db/queries/leads.ts` · Droit : celui d'aujourd'hui (`requireAdmin`), inchangé. Les liens vers l'atelier ne s'affichent qu'avec `upsell:read`.

## But

Que l'équipe voie d'un coup d'œil, avant d'appeler, qu'une commande contient un 2e kit, ou qu'une fiche abandonnée l'avait coché (principe E1).

## Constaté dans le code

- Liste : colonnes Identité, Source, Contact, Ville, Parcours, Webhook, Statut, Créé (`page.tsx`, bloc `<thead>`). Ni montant, ni quantité.
- Filtres en `GET` : recherche, statut, période, canal, tri.
- Fiche : bloc « Commande » avec le total, puis `nom ×quantité` et `prix × quantité` par ligne. Pas de prix de référence, pas de distinction entre lignes.

## Liste : ce qui s'ajoute

| Ajout | Contenu | Source |
|---|---|---|
| Colonne « Panier », entre Ville et Parcours | montant hors livraison, `tabular-nums` ; « — » sans panier | commande : `orders` (total des lignes) ; sinon `chat_lead.cart_snapshot` |
| Pastille « Duo » pleine (fond `emerald-50`, texte `emerald-800`) | commande passée avec le 2e kit ; info-bulle « +59 MAD · Duo maman » (« +99 MAD » pour une commande sans code promo) | `orders.upsell_cents > 0` |
| Pastille « Duo coché » en contour (bordure `stone-300`) | fiche sans commande dont la dernière action est une coche | `chat_lead.upsell_state.selected = true` et pas de commande |
| Filtre « Upsell » | « — Tous — », « Commande avec 2e kit » (`with`), « 2e kit coché, sans commande » (`checked`) | paramètre `?upsell=` ajouté à `listLeads` |
| Filtre caché `arm` | posé par le lien « voir les commandes » d'un bras ; affiché comme une étiquette retirable | `orders.upsell_arm_id` |

Le libellé de la pastille vient du type d'offre : « Duo » pour `extra_unit`, « +1 produit » pour `other_product`. La pastille n'utilise pas que la couleur : elle porte un mot.

### Mise en page de la liste

```
Leads
Recherche [        ] Statut [▾] Période [▾] Canal [▾] Upsell [Commande avec 2e kit ▾] Tri [▾]  [Appliquer]
┌──────────┬────────┬────────────┬────────────┬────────────────┬──────────┬─────────┬────────┬────────┐
│ Identité │ Source │ Contact    │ Ville      │ Panier         │ Parcours │ Webhook │ Statut │ Créé   │
├──────────┼────────┼────────────┼────────────┼────────────────┼──────────┼─────────┼────────┼────────┤
│ Salma    │ Meta   │ 06 12 …    │ Casablanca │ 158 MAD (Duo)  │ Achat    │ envoyé  │ new    │ 09/12  │
│ Fatima   │ TikTok │ 06 61 …    │ Rabat      │ 99 MAD         │ Achat    │ envoyé  │ new    │ 09/12  │
│ Khadija  │ Meta   │ 07 00 …    │ Fès        │ 158 MAD (Duo coché) │ Adresse │ abandon │ new │ 09/12 │
└──────────┴────────┴────────────┴────────────┴────────────────┴──────────┴─────────┴────────┴────────┘
```

## Fiche : ce qui s'ajoute

Dans le bloc « Commande » :

| Ajout | Contenu | Source |
|---|---|---|
| Ligne d'upsell distincte | « Kit duo ×1 » + pastille « Upsell », prix « 59,00 » et « 99,00 » barré | `order_items.line_kind = 'upsell'`, `unit_price_cents`, `compare_at_unit_price_cents` |
| Sous la ligne | « Offre : Duo maman · Bras A — Maman ou sœur · Expérience : Premier test duo » (liens) | `order_items.upsell_offer_id`, `orders.upsell_arm_id` → `upsell_arm`, `upsell_experiment` |
| Sous le total | « dont 2e kit : 59,00 MAD » · « Unités : 2 » | `orders.upsell_cents`, somme des quantités |
| Consigne pour l'appel | encadré discret : « À l'appel : annoncer 2 kits, 158 MAD plus la livraison. Si la cliente retire le 2e kit, poser l'étiquette Trello "2e kit retiré". » | texte fixe (E2, Q7), affiché si `upsell_cents > 0` |

Sans commande (abandon), un bloc « Upsell » remplace la ligne :

| Cas | Affichage | Source |
|---|---|---|
| Encadré vu, coché | « 2e kit coché · panier à 158 MAD · bras A » | `chat_lead.upsell_state` (`exposed`, `selected`, `upsellCents`, `armId`) |
| Encadré vu, non coché | « Encadré vu, non coché · bras A » | idem |
| Bras témoin | « Témoin : aucun encadré affiché » | `upsell_state.armId` → `is_control` |
| Pas d'état | rien (pas de bloc) | `upsell_state` nul |

Dans « Historique », les lignes `upsell_select` / `upsell_unselect` apparaissent si elles existent dans le journal d'événements ; la vérité reste `upsell_state` (D06).

### Mise en page de la fiche (bloc Commande)

```
┌ COMMANDE ────────────────────────────────────────────────────────────┐
│ Total : 193.00 MAD      dont 2e kit : 59.00 MAD · Unités : 2         │
│ Pack FemiGlow ×1                                             99.00   │
│ Kit duo ×1  (Upsell)                                 59.00   ̶9̶9̶.̶0̶0̶   │
│   Offre : Duo maman · Bras A — Maman ou sœur · Premier test duo      │
│ ┌ À l'appel ───────────────────────────────────────────────────────┐ │
│ │ Annoncer 2 kits, 158 MAD plus la livraison.                      │ │
│ └──────────────────────────────────────────────────────────────────┘ │
└──────────────────────────────────────────────────────────────────────┘
(montants d'exemple ; livraison 35 MAD supposée)
```

## Actions

Aucune action nouvelle : lecture seule. La fiche ne permet pas de retirer le 2e kit (le retrait se fait à l'appel et dans le CRM, hors site, K07).

## États vides et d'erreur

| Cas | Affichage |
|---|---|
| Filtre « Upsell » sans résultat | message existant : « Aucun lead ne correspond aux filtres. » |
| Offre ou bras introuvable (archivé, supprimé) | le nom est remplacé par l'identifiant (`uof_…`) sans lien ; la ligne reste affichée |
| Commande d'avant la migration | `line_kind = 'main'` par défaut : affichage identique à aujourd'hui |
| Upsell coupé | les colonnes restent (elles montrent l'historique) |

## Confirmations

Aucune.
