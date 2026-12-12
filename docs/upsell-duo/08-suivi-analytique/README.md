# 08 — Suivi analytique

Ce que le site enregistre sur l'upsell, ce qui part aux plateformes publicitaires, et comment lire les chiffres. Noms et décisions : [referentiel.yaml](../00-cadrage/referentiel.yaml) (D06, D09, D12, D21).

## En bref

- **La base fait foi.** Bras, vue, coche et commande sont écrits sur la fiche (`upsell_assignment`). Les événements ne couvrent que les visiteuses qui acceptent les cookies : ils servent au diagnostic.
- **Quatre événements internes** : `upsell_view`, `upsell_select`, `upsell_unselect`, `upsell_details_open`. Schémas stricts, jamais relayés.
- **`purchase` porte la valeur augmentée sans changement de formule** : la valeur est déjà le total du serveur. On ajoute trois clés facultatives et on corrige `num_items` chez Meta.
- **Aucun schéma strict existant n'est modifié.** Un retour arrière ne casse rien d'autre que les quatre événements nouveaux.
- **Le lead compté comme achat (Q4) a trois interrupteurs, pas un**, et l'export GTM montre qu'il touche aussi Google Ads.

## Fichiers

| Fichier | Contenu |
|---|---|
| [evenements.csv](evenements.csv) | Chaque événement et chaque paramètre : déclencheur, type, exemple, interne ou relayé, fichier à modifier |
| [schemas-evenements.md](schemas-evenements.md) | Code Zod à ajouter, constructeurs, compatibilité à la bascule et au retour arrière, tests |
| [valeur-achat-pixels.md](valeur-achat-pixels.md) | Ce que reçoivent Meta, TikTok, Google avant et après, exemples JSON ; question Q4 et solution chiffrée |
| [entonnoir.md](entonnoir.md), [entonnoir.puml](entonnoir.puml) | Marches ajoutées, K01 à K08, base contre événements |
| [tableaux-de-bord.md](tableaux-de-bord.md) | Définitions exactes des chiffres de `/admin/analytics/checkout` et de `/admin/upsell` |
| [plan-de-mesure.md](plan-de-mesure.md) | Lecture du premier test semaine par semaine ; relevés Trello K07 et K08 |

## Décisions prises ici, au-delà du référentiel

| N° | Décision | Raison |
|---|---|---|
| 1 | Paramètres propres à chaque événement : `ms_since_step_view`, `ms_since_view`, `ms_since_select`, `toggle_count` | diagnostiquer l'hésitation ; le référentiel ne donne que les paramètres communs |
| 2 | `upsell_price` en MAD, pas en centimes | comme `value` dans tous les événements existants |
| 3 | `locale` accepte `fr`, `ar`, `en` | c'est la langue affichée ; la langue de commande reste `fr` ou `ar` |
| 4 | Aucune clé d'upsell sur `address_completed`, `address_step_view`, `address_step_abandon` | schémas stricts : un serveur ancien rejetterait l'événement entier |
| 5 | `address_completed` et `add_payment_info` : la valeur devient le total du panier composé | sinon ces événements diraient 99 pendant que la commande dit 158 |
| 6 | `items` de `purchase` construit depuis `composeCart()` ; ligne d'upsell marquée `item_variant: "upsell"` | le panier du store ne contient pas le 2e kit (D05) |
| 7 | Chez Meta, `contents` regroupé par identifiant de produit, `num_items` en unités (confirmé par AR20) | deux entrées du même identifiant : cas non documenté |
| 8 | Les marches « vu » et « coché » s'affichent à côté de l'entonnoir du formulaire, pas dans la suite `CHECKOUT_STAGES` | le témoin ne les franchit pas ; les ratios voisins seraient faussés |
| 9 | « Panier moyen » et « unités par commande » de l'analytique lus en base | la valeur des événements contient la livraison |
| 10 | Fiches mûres : on écarte les fiches affectées depuis moins de 60 minutes | elles n'ont pas eu le temps de commander |
| 11 | K06 = fiches cochées puis **finalement** décochées / fiches cochées | une cliente qui décoche puis recoche n'a pas renoncé |
| 12 | Si Q4 = oui : événement relayé `purchase_upsell`, envoyé à Meta sous le nom personnalisé `UpsellAdded` | rendre le 2e kit visible sans changer le nombre d'achats comptés |

## Écarts relevés entre le référentiel et le code

| Sujet | Référentiel ou dossier | Code |
|---|---|---|
| Portée des clés ajoutées à `purchase` | D12 : « événements `upsell_*` internes » | `meta.ts` recopie aujourd'hui tous les paramètres dans `custom_data`. Tranché par AR20 : liste blanche ; les trois clés restent dans le `dataLayer` et ne partent pas chez Meta |
| Q4 | « le drapeau lead compté comme achat de Meta » | trois interrupteurs (serveur, navigateur, GTM) ; l'export GTM applique la même logique à la conversion d'achat Google Ads |
| Fichiers touchés | la liste ne cite pas `src/lib/tracking/providers/meta.test.ts` ni `use-upsell.ts` comme émetteur | à ajouter au plan |
| TikTok, navigateur | proposition finale : « la valeur d'achat est le total du serveur » | la balise TikTok de l'export GTM n'envoie aucune valeur ; seul l'envoi par le serveur la porte. Déjà vrai aujourd'hui |
| `num_items` | cartographie : « nombre de lignes » | exact (`meta.ts:61`) ; une commande à 2 lignes donnerait 2 par hasard, d'où la correction en somme des quantités |

## Non vérifié

- Valeurs de production : interrupteurs du lead compté comme achat, conteneur GTM en ligne, part de visiteuses qui consentent, prix réels.
- Comportement de `withWizardContext` sur les clés `undefined`.
- Rien n'a été exécuté côté site : ni test, ni serveur. Les extraits de code sont des spécifications, pas du code compilé.
- `evenements.csv` : 9 colonnes vérifiées par script.
