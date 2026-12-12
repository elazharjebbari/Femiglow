# E-mail de confirmation de commande

## 1. Il existe

Constaté dans le code :

| Élément | Où |
|---|---|
| Envoi après la création de la commande, **seulement si la fiche a une adresse e-mail** | `app/api/checkout/order/route.ts:424-461` |
| Gabarit `order-confirmation` | `lib/mail/templates/order-confirmation.tsx`, déclaré dans `lib/mail/catalog.ts:111-124` |
| Données envoyées au gabarit | `firstName`, `orderId`, `orderTotal`, `itemsCount`, `deliveryEstimate` |
| Clé anti-doublon | `order-confirm:<orderId>` |

Portée réelle : l'e-mail de la cliente est demandé, de façon facultative, **après** la commande, sur l'écran de remerciement (`use-wizard-mutations.ts:578-579`). Au moment où la commande est créée, la fiche n'a donc le plus souvent pas d'adresse : cet e-mail part rarement pour une commande de /kit. Le nombre d'envois réels n'a pas été mesuré.

## 2. Ce que la cliente lit

Le gabarit affiche quatre lignes : référence, **Articles : N**, **Total : X MAD**, livraison estimée. Il ne détaille pas les lignes et n'affiche aucun prix unitaire.

| Ligne | 1 kit (GLOW99, 35 MAD de livraison en exemple) | Avec le 2e kit |
|---|---|---|
| Articles | 1 | **2** |
| Total | 134.00 MAD | **193.00 MAD** |

## 3. Ce qui change

**Rien dans le gabarit. Une ligne dans la route.**

- `orderTotal` vient du total du serveur (`route.ts:430`) : il comprend déjà le 2e kit.
- `itemsCount` est la somme des quantités des lignes **reçues du navigateur** (`route.ts:429`, `input.items`). Avec le 2e kit elle vaut 2 : c'est juste. Mais elle doit suivre ce qui est écrit en base, pas ce qui est reçu : remplacer `input.items` par `createdItems ?? input.items`, comme le fait déjà le webhook quelques lignes plus haut (`route.ts:369`). Même correction pour `recordOrderPlaced` (`route.ts:434-441`).
- Le sujet (« Ta commande … est confirmée ») et l'en-tête (« N article(s) · livraison … ») ne changent pas.

Le détail « 1 Pack FemiGlow + 1 Kit duo à 59 MAD » n'est **pas** ajouté à l'e-mail en version 1 : le gabarit n'a pas de liste de lignes, et l'écran de remerciement le dit déjà.

## 4. Test

`app/api/checkout/order/__tests__/order-confirmation-email.integration.test.ts` (existant) : une commande à deux lignes envoie `itemsCount: 2` et le total du serveur.

## 5. Écart relevé, hors périmètre

Le gabarit tutoie (« Ta commande », « Merci pour ta confiance ») et porte un pictogramme dans le sujet et dans le texte (`catalog.ts:119`, `order-confirmation.tsx:27`). Les règles de voix du dossier (D22, C6 : vouvoiement, aucun emoji) ne s'appliquent qu'aux textes de l'upsell ; cet e-mail existant n'est pas modifié ici. À signaler si une mise en cohérence est voulue.

## 6. E-mail d'abandon

Un gabarit `cart-abandoned` existe dans le catalogue (`lib/mail/catalog.ts:21`). Son déclenchement et son contenu n'ont pas été lus : s'il affiche le panier de la fiche, il affichera le panier à deux lignes après la réécriture décrite dans [abandon.md](abandon.md). À vérifier au développement.
