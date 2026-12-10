# Devis signé de la ligne d'upsell

Décision D04, règle R4. Fichier prévu : `src/lib/upsell/offer-quote.ts` (module serveur seulement), test `offer-quote.test.ts`. Modèle : `src/lib/checkout/price-quote.ts`, lu en entier.

## 1. À quoi il sert

Le serveur signe, au rendu de la page, le prix de la ligne d'upsell qu'il affiche. À la commande, un devis valide dit : « ce prix a bien été proposé par le serveur, pour cette offre, il y a moins de 6 heures ». Il évite un refus de prix quand tout va bien, et il empêche de fabriquer une ligne à 1 MAD.

Il ne remplace pas la règle de fond : **avec ou sans devis, le prix facturé est toujours celui de l'offre active en base**. Le devis ne peut qu'être confirmé par l'offre, jamais la contredire.

## 2. Champs

Jeton : `base64url(JSON) + "." + base64url(HMAC-SHA256)`, même forme que le devis du kit.

| Champ | Type | Contenu |
|---|---|---|
| `v` | `1` | Version du format |
| `k` | `"upsell"` | Nature du devis ; le devis du kit n'a pas ce champ |
| `off` | texte | Identifiant de l'offre (`uof_…`) |
| `sku` | texte | SKU de la ligne |
| `unit` | entier | Prix unitaire **sans code**, en centimes (`unitPriceCents`, 9900) |
| `unitc` | entier ou nul | Prix unitaire **avec code promo** (`unitPriceWithCodeCents`, 5900) ; nul = même prix. Le devis porte les deux prix (AR28) |
| `qty` | entier | Quantité de la ligne d'offre |
| `cmp` | entier ou nul | Prix de référence fixe de l'offre (`compareAtUnitPriceCents`), pour information |
| `cur` | texte | Devise |
| `exp` | entier | Expiration, millisecondes depuis l'époque |

Rien d'autre : ni fiche, ni bras, ni code. Le devis dit les deux prix de l'offre, pas lequel s'applique : c'est le serveur qui choisit, à la commande, d'après le code réellement validé.

## 3. Durée

6 heures : la constante `PRICE_QUOTE_TTL_MS` existante est réutilisée (`price-quote.ts:32`). Même raison que pour le kit : le panier est signé à chaque chargement de /kit ; un prix corrigé dans l'admin cesse d'être honoré au plus tard 6 heures après — et ici tout de suite, puisque le devis est comparé à l'offre (§5).

## 4. Secret

- **Réutilisé** : `PRICE_QUOTE_SECRET` (32 caractères au moins), sans nouvelle variable à poser sur le serveur.
- **Clé dérivée distincte** : `HMAC-SHA256(secret, "femiglow:upsell-quote:v1")`. Le devis du kit dérive sa clé de `"femiglow:price-quote:v1"` (`price-quote.ts:59`). Un devis du kit rejoué sur une ligne d'upsell ne vérifie donc pas, et l'inverse non plus (cas P30).
- Comparaison en temps constant (`timingSafeEqual`), comme l'existant.

## 5. Émission et vérification

```ts
export function signUpsellQuote(
  input: { off: string; sku: string; unit: number; unitc: number | null; qty: number; cmp: number | null; cur: string },
  now?: number,
): string | null;                       // null sans secret

export function verifyUpsellQuote(
  token: string | null | undefined,
  expected: { sku: string; currency: string },
  now?: number,
): UpsellQuote | null;                  // null : signature fausse, expiré, mal formé, autre article
```

Émission : `KitCommanderSectionBound.tsx` charge l'expérience en cours et ses offres ; chaque ligne d'offre reçoit son `priceQuote`. Les fonctions prennent `now` en argument facultatif pour être testées sans horloge.

Vérification à la commande, pour chaque ligne `kind: 'upsell'`, dans `order-repo.ts` :

| Étape | Condition | Sinon |
|---|---|---|
| 1 | Interrupteurs ouverts (`CHECKOUT_UPSELL`, `upsell_settings.enabled`) | 409 `upsell_unavailable`, `off` |
| 2 | Trouver l'offre, par **une seule source** (revue indépendante I4, 10/12/2026) : le bras écrit sur la fiche (`upsell_assignment`, tirage ou lien de recette signé) → présentation → offre. Bras témoin : 409 `not_eligible`. **Sans affectation : 409 `not_eligible`** — ni le `off` d'un devis (toute page servie porte les devis de toutes les offres, pour toutes les visiteuses), ni `upsell.armId` de la demande ne suffisent plus. La ligne est retirée par le chemin habituel : le navigateur renvoie la commande d'un kit | 409 `upsell_unavailable`, `offer_not_found` ou `not_eligible` |
| 3 | Offre `active`, ligne d'offre pour ce SKU, variante existante | 409 `upsell_unavailable`, `offer_inactive` ou `sku_unknown` |
| 4 | Quantité reçue = quantité de l'offre | 400 `invalid_input` |
| 5 | Prix facturé = prix **de l'offre en base** pour le cas en cours : `unitPriceWithCodeCents` si un code promo valide est appliqué à la commande et s'il n'est pas nul, sinon `unitPriceCents` (AR28). Un crédit de fidélité ne compte pas comme un code. Si un devis vérifie et que `unit` ou `unitc` diffère de l'offre : devis écarté, journal `checkout.order.upsell_quote_stale` | — |
| 6 | Total recalculé = `expectedTotalCents` | 422 `price_mismatch` |

Depuis la revue I4, le devis ne sert plus à retrouver l'offre : une fiche dont l'affectation n'a pas pu être écrite ne commande pas de 2e kit (elle n'a d'ailleurs pas vu la carte : sans réponse du tirage, la carte ne s'affiche pas, AR24).

## 6. Sans secret

| Situation | Comportement |
|---|---|
| `PRICE_QUOTE_SECRET` absent ou trop court | `signUpsellQuote` renvoie `null` ; la ligne part sans `priceQuote` ; `verifyUpsellQuote` renvoie `null` |
| À la commande | L'offre est retrouvée par le bras de la fiche, ou par `upsell.armId` (étape 2), et le prix recalculé. Même résultat (cas P16) |
| Risque | Aucun sur le prix. Seule perte : le journal `upsell_quote_stale` |

L'upsell ne dépend donc pas du secret pour fonctionner. Sa présence en production n'a pas été lue (fichiers d'environnement interdits) ; `bin/deployer-kit.sh` s'en occupe d'après la cartographie §9.3 **[non vérifié sur le serveur]**.

## 7. Devis expiré

Une cliente laisse l'onglet ouvert plus de 6 heures puis confirme : le devis ne vérifie plus, l'offre est retrouvée par le bras de la fiche, le prix est celui de l'offre du moment.

- Offre inchangée : commande acceptée, 158 MAD avec le code, 298 MAD sans (cas P13).
- Prix de l'offre changé : 422, puis commande d'un kit (cas P14).

Le devis du kit principal suit son propre chemin, inchangé (`order-repo.ts:222-238`).

## 8. Ce qu'un navigateur malveillant peut tenter

| Tentative | Résultat |
|---|---|
| Envoyer la ligne d'upsell à 1 MAD | Prix ignoré, total recalculé, 422 (cas P21) |
| Fiche du bras témoin qui envoie une ligne d'upsell avec un devis valide copié ailleurs | Étape 2 : le bras de la fiche fait autorité → 409 `not_eligible`. Le témoin reste propre |
| Rejouer un devis d'une offre archivée | Étape 3 → 409 |
| Envoyer deux lignes d'upsell | 400 |
| Marquer la ligne principale `kind: 'upsell'` pour payer le kit 59 MAD | Aucune ligne principale → 400 (cas P20) |
| Envoyer le total « avec code » sans code valide (code retiré, expiré, ou crédit de fidélité présenté comme code) | Le serveur chiffre au prix sans code → 422 (cas P33, P34) |

## 9. Tests

Signature et vérification (aller-retour, avec `unitc` renseigné et nul) ; expiration à `exp` exact ; jeton altéré ; mauvais SKU ; mauvaise devise ; devis du kit présenté comme devis d'offre et inversement ; absence de secret ; secret de 31 caractères.
