# 04 — Parcours de la cliente

Diagramme : [parcours.puml](parcours.puml). États détaillés : [etats-ecran.csv](etats-ecran.csv). Montants d'exemple : kit à 99 MAD avec GLOW99, 2e kit à 59 MAD, livraison 20 MAD à Casablanca. Sans code promo : kit à 199 MAD, 2e kit à 99 MAD, total 298 MAD hors livraison (AR27, AR28).

## 1. Quand la carte apparaît

La carte apparaît quand **toutes** ces conditions sont vraies :

| # | Condition | Source |
|---|---|---|
| 1 | `CHECKOUT_UPSELL` n'est pas `off` et `upsell_settings.enabled` est vrai | D16 |
| 2 | Une expérience est servie sur `step2_inline` ; le serveur a tiré pour la fiche, à l'entrée de l'étape 2, un bras qui n'est pas le témoin, et sa réponse est arrivée (sans réponse en 1,5 s : la carte n'est pas affichée ; si le serveur a tout de même écrit un bras, la fiche reste comptée dans ce bras (intention de traiter), sans exposition ; si rien n'a été écrit, elle n'entre pas dans l'expérience (AR24)) | D08, F1, AR01, AR24 |
| 3 | L'offre du bras est éligible pour cette fiche (langue, appareil, présence d'un code) | `upsell_offer.eligibility` |
| 4 | **La ville est connue** : même condition que la ligne « Livraison » et que le total de la barre (`cityKnown`, `AddressStepV2.tsx:232`) | A4 |
| 5 | L'éligibilité par ville, si l'offre en a une, est satisfaite | `upsell_offer.eligibility` |

`cityKnown` est vrai dans deux cas, **lus dans le code** :
- la cliente a choisi une ville dans la liste, ou tapé le nom exact (`addressDraft.citySlug` rempli) ;
- la cliente a tapé une ville hors catalogue et quitté le champ (`revealed && !cityFocused && isAddressCityValid`).

La carte ne dépend **pas** de l'adresse saisie : l'adresse est facultative (`addressOptional: true`, `:169`).

Conséquence constatée : quand la ville est choisie dans la liste, le curseur passe tout de suite au champ adresse et le clavier reste ouvert (`onCityPicked`, `:199-203`). La carte s'ouvre donc **sous le champ adresse, clavier ouvert**. Elle peut être cachée par le clavier à cet instant. Elle devient visible quand le clavier se ferme. C'est pourquoi l'événement `upsell_view` exige 50 % de visibilité pendant 1 s : l'ouverture de la carte ne vaut pas vue.

Une fois affichée, la carte ne disparaît plus pendant la visite, même si la cliente efface la ville : pas de mise en page qui rebondit. Exception : refus du serveur (parcours 6 et 7).

## 2. Les huit parcours

### P1 — Elle ne coche pas

| Étape | Écran | Envoyé |
|---|---|---|
| Entrée à l'étape 2 | Rien de visible | `PATCH …/upsell`, action `assign` : le serveur tire le bras, une fois (AR01) |
| Ville choisie | Carte au repos sous l'adresse | — |
| Carte visible 1 s | — | `upsell_view` ; `PATCH …/upsell` : exposée |
| Confirmer | Rien ne change par rapport à aujourd'hui | `POST /api/checkout/order` : 1 ligne principale, champ `upsell {experimentId, armId}` |
| Remerciement | Identique à aujourd'hui | — |

Total affiché : 119 MAD du début à la fin. Aucun champ de plus, aucun appui de plus (R1).

### P2 — Elle coche

| Étape | Écran | Envoyé |
|---|---|---|
| Appui sur la carte | Coche dessinée en 300 ms. Titre : « 2e kit ajouté · vous économisez 40 MAD ». Détail : « 2 kits · 158 MAD + livraison ». Total 119 → 178 MAD partout où il est affiché (barre, bouton du formulaire, récapitulatif), sans animation (AR14, AR15). Annonce : « 2e kit ajouté. Total à la réception : 178 MAD. » | `upsell_select` ; `PATCH …/upsell` : cochée (le serveur réécrit `cart_snapshot`) |
| Confirmer | Bouton « Enregistrement… », carte figée | `POST /api/checkout/order` : ligne principale + ligne `kind:'upsell'` avec son devis signé ; `expectedTotalCents` = 15800 |
| Remerciement | En plus d'aujourd'hui, une seule ligne : « 2 kits · 158 MAD + livraison » (AR16) | `purchase` avec `upsell_selected: true`, `upsell_value: 59` |

### P3 — Elle coche puis décoche

| Étape | Écran | Envoyé |
|---|---|---|
| 2e appui | Retour exact à l'état de repos. Total 178 → 119 MAD. Annonce : « 2e kit retiré. Total à la réception : 119 MAD. » **Aucun message, aucune question** (R2) | `upsell_unselect` ; `PATCH …/upsell` : décochée |
| Confirmer | Comme P1 | Commande à 1 ligne |

Appuis rapprochés : l'écran suit chaque appui. Un seul `PATCH` part, 400 ms après le dernier appui, avec l'état final. L'annonce au lecteur d'écran suit la même règle : une seule, pour l'état final. Les événements `upsell_select` et `upsell_unselect` partent à chaque appui.

### P4 — Elle coche puis abandonne

| Étape | Ce qui se passe |
|---|---|
| Coche | `PATCH …/upsell` a réécrit `chat_lead.cart_snapshot` : 2 lignes, 158 MAD (D14) |
| Elle quitte la page | Si le `PATCH` n'est pas encore parti (fenêtre de 400 ms), il part sur `pagehide` et `visibilitychange`, avec `keepalive`, comme les brouillons d'adresse (`use-address-form.ts:130-144`) |
| 15 minutes plus tard | Le webhook `cart.abandoned` lit le panier de la fiche : `quantity: 2`, `total_price: 158` |
| Elle revient sur le même appareil | La sélection est relue du stockage local (store version 4) : la carte est cochée, le total est à 178 MAD. Rien n'est annoncé |

Si elle revient après la fin de validité du devis de l'offre (6 h), la carte se recharge avec un devis neuf ; la sélection est gardée si l'offre et son prix n'ont pas changé, sinon elle est remise à zéro sans message.

### P5 — Erreur réseau

Deux cas, traités différemment.

**5a. L'enregistrement de la coche échoue.** La cliente ne voit rien : la carte reste cochée, le total reste à 178 MAD. Le navigateur réessaie 2 fois (1 s, puis 3 s), puis abandonne et écrit le journal `upsell.patch_failed`. La commande n'en dépend pas : c'est le corps de `POST /api/checkout/order` qui porte la ligne. Seule perte possible : si elle abandonne, la fiche n'a pas le 2e kit. Le serveur rattrape l'exposition et la coche à la commande (voir [integration-etape2.md](integration-etape2.md) §7).

**5b. La commande échoue (hors ligne, délai dépassé).** Le bandeau bleu existant s'affiche (`networkBanner`, `AddressStepV2.tsx:456-464`). La carte reste dans son état, cochée ou non. La cliente appuie de nouveau sur Confirmer : même panier, même clé d'idempotence, donc pas de doublon.

### P6 — Le serveur refuse la ligne d'upsell à la commande

Cas : stock insuffisant pour 2 unités alors qu'il en reste 1 ; offre archivée ou prix changé depuis l'affichage ; devis expiré et offre introuvable.

| Étape | Écran |
|---|---|
| Réponse du serveur : 409 `upsell_unavailable` (ou 422 `price_mismatch` alors que la demande portait la ligne d'upsell). Le serveur a réservé d'abord les lignes principales ; rien n'est écrit | Rien de plus que l'envoi en cours : le bouton dit toujours « Enregistrement… » |
| Le navigateur retire la ligne d'upsell et renvoie la commande **une seule fois**, sans rien demander | La case se décoche, la carte se replie, le total revient à 119 MAD. Aucun bandeau |
| Commande à 1 kit créée | Remerciement, avec une seule ligne de plus : « 1 kit. Le 2e n'était plus disponible. » (`merci.indisponible`) |

**Décision (AR10).** La commande d'un kit n'est jamais perdue (R1) : aucun appui de plus n'est demandé. La cliente apprend au remerciement que sa commande porte un kit. Si le renvoi échoue à son tour, c'est le traitement d'erreur actuel de la commande qui s'applique (P5b). Le code `upsell_unavailable` (409) est défini dans [`07-prix-commande/erreurs.csv`](../07-prix-commande/erreurs.csv).

Le stock du kit seul reste traité comme aujourd'hui (`stock_insufficient`, `use-address-form.ts:275`).

### P8 — Elle saisit ou retire un code promo à l'étape 2

Le prix du 2e kit dépend du code promo réellement appliqué (AR28). Un crédit de fidélité ne compte pas comme un code.

| Moment | Écran | Envoyé |
|---|---|---|
| Code promo validé, case non cochée | La carte passe de « +99 MAD », « 199 MAD » barré à « +59 MAD », « 99 MAD » barré. Aucune annonce | `PATCH …/upsell` (état courant) |
| Code promo validé, case cochée | La case reste cochée. « vous économisez 40 MAD », « 2 kits · 158 MAD + livraison ». Total 318 → 178 MAD. Annonce : « Prix du 2e kit mis à jour. Total à la réception : 178 MAD. » | idem : le serveur réécrit `cart_snapshot` au prix avec code |
| Code retiré, case cochée | **La case reste cochée**, sans question. « vous économisez 100 MAD », « 2 kits · 298 MAD + livraison ». Total 178 → 318 MAD. Même annonce, avec 318 | idem, au prix sans code |
| Code retiré, case non cochée | La carte revient à « +99 MAD », « 199 MAD » barré | idem |

Le navigateur n'envoie jamais le prix : il affiche celui du cas en cours, lu dans l'offre (deux prix, devis signé qui porte les deux). À la commande, le serveur choisit d'après le code réellement validé. États E16 et E16b.

### P7 — Le service est coupé

| Moment de la coupure | Ce que voit la cliente |
|---|---|
| Avant le chargement de la page | Aucune carte. HTML, requêtes et événements identiques à aujourd'hui (G1) |
| Page chargée, carte pas encore affichée | La carte ne s'affiche pas si la page a été rendue après la coupure. Sinon elle s'affiche : la page porte l'offre qu'elle a reçue |
| Carte affichée, pas cochée | Rien. La commande à 1 kit passe |
| Carte cochée | `PATCH …/upsell` répond `applied: false` : la carte disparaît, le total revient à un kit. Si la commande part avant, le serveur refuse la ligne : parcours P6 |

Le coupe-circuit ne casse donc jamais une commande et ne coûte aucun appui : au pire, la commande d'un kit repart seule (P6).

## 3. Ce que la cliente ne voit jamais

- Une case précochée (D01).
- Un message quand elle décoche, ou quand elle confirme sans cocher (R2).
- Un second encadré, un carrousel, une fenêtre par-dessus (C8, R1).
- Un indicateur de chargement sur la carte : l'enregistrement de la coche est invisible.
- Un compte à rebours, un stock restant, un pourcentage de clientes (R3).
- La carte sur l'ancienne étape 2 ou sur `/commander` (hors périmètre v1).

## 4. Non vérifié

- Le comportement réel du clavier (iOS, Android, navigateurs d'Instagram et de Facebook) au moment où la carte s'ouvre.
- `fetch` avec `keepalive` sur `pagehide` dans les navigateurs intégrés.
- Le format exact du corps de `PATCH …/upsell` et les codes de refus : ils sont fixés par `07-prix-commande/contrat-api.yaml` et `erreurs.csv`.
