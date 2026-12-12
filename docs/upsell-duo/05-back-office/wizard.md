# Mise en place guidée

Route : `/admin/upsell/setup` · Composant : `src/components/admin/upsell/SetupWizard.tsx` · Droits : `upsell:write` pour les étapes 1 à 4, `upsell:publish` pour publier la présentation (étape 3) et lancer (étape 5). Diagramme : [wizard.puml](wizard.puml).

## 1. But

Mettre en ligne la première offre du brief en cinq étapes, sans connaître l'atelier. L'assistant ne fait rien que les écrans ne sachent faire : il enchaîne les mêmes routes, avec des valeurs préremplies.

## 2. Règles communes

| Règle | Détail |
|---|---|
| Pas d'état propre (BO-06) | chaque étape enregistre un brouillon réel. L'URL porte `step`, `offer`, `presentation`, `experiment` |
| Reprise | en rouvrant `/setup`, l'assistant retrouve les brouillons créés par lui (les plus récents) et propose « Reprendre à l'étape *n* » ou « Recommencer » |
| Rien n'est en ligne avant l'étape 5 | bandeau fixe : « Rien n'est visible par les clientes avant le lancement. » |
| Retour arrière | toujours possible ; revenir à une étape ne détruit rien |
| Sortie | « Quitter » garde les brouillons ; ils apparaissent dans les listes |
| Barre d'étapes | 5 pastilles numérotées avec leur nom ; faite = coche ; courante = pleine ; à venir = contour |
| Bouton « Continuer » | désactivé tant qu'une vérification bloquante échoue ; la raison est écrite à côté |
| Deuxième passage | si une expérience a déjà tourné, l'assistant propose de partir d'une offre existante au lieu d'en créer une |

## 3. Les cinq étapes

### Étape 1 — Offre

« Qu'ajoute-t-on à la commande, et à quel prix ? »

| Champ | Valeur préremplie (brief) |
|---|---|
| Nom | Duo maman |
| Clé | `duo-maman` |
| Type | Unité supplémentaire (`extra_unit`) |
| Variante | le kit |
| Nom de ligne | Kit duo |
| Quantité | 1 |
| Prix sans code promo | 99 MAD (`duo_prix_sans_code_centimes` 9900, `lines[].unitPriceCents`) |
| Prix avec code promo | 59 MAD (`duo_prix_avec_code_centimes` 5900, `lines[].unitPriceWithCodeCents`) |
| Prix de référence | prix net du kit payé : 99 MAD avec le code, 199 MAD sans ; source « prix net du kit payé » (`compareAtSource = main_net`, AR19) |
| Libellé CRM | Kit duo |
| Maximum par commande | 1 |
| Conditions | toutes langues, tous appareils, toutes villes, code indifférent |

| Vérification | Niveau |
|---|---|
| `PRIX-COHERENT` : prix > 0, référence vide ou supérieure | bloquant |
| `SKU-EXISTE` : la variante existe et est active | bloquant |
| Clé libre | bloquant |
| Stock de la variante > 0 | bloquant ici (on ne lance pas une offre en rupture) |
| `B10-seuil` : avec code 99 + 59 = 158, sous 200 ; sans code 199 + 99 = 298, sous 300 | avertissement |
| `PRIX-COHERENT` : prix avec code ≤ prix sans code | bloquant |

Sortie : `POST /api/admin/upsell/offers` (brouillon), ou `PATCH` si reprise. L'offre reste en brouillon jusqu'à l'étape 5.

### Étape 2 — Présentation

« Comment est-ce montré ? »

Choix du gabarit (4 cartes, « Carte à cocher » choisie), puis l'éditeur en version courte : textes, aperçu, conformité. Image et style sont repliés sous « Plus de réglages ».

| Bloc | Français | Arabe |
|---|---|---|
| Titre | Un 2e kit pour maman ou ma sœur | كيت ثانٍ لوالدتكِ أو لأختكِ |
| Prix | +{{prix}} | +{{prix}} |
| Prix de référence | au lieu de {{prix_reference}} | بدل {{prix_reference}} |
| Assurance | Même colis, même livraison. | في نفس الطلب، بنفس التوصيل. |
| Titre coché | 2e kit ajouté · vous économisez {{economie}} | أُضيف الكيت الثاني · وفّرتِ {{economie}} |
| Détail coché | {{nb_kits}} kits · {{total}} + livraison | كيتان · {{total}} + التوصيل |

Style prérempli : fond sable, bordure aucune, accent sauge profond.

| Vérification | Niveau |
|---|---|
| Toutes les règles bloquantes de `regles.yaml` > `contenu` et `forme` | bloquant |
| `LANGUES` : français et arabe remplis | bloquant |
| Avertissements (`B1`, `B2`, `B9`, `A3`, `C3`) | affichés, non bloquants |
| Arabe relu par une personne native (Q8) | avertissement |

Sortie : `POST /api/admin/upsell/presentations` (brouillon).

### Étape 3 — Aperçu

« Regardez-la comme la cliente la verra. »

La planche des huit combinaisons (français et arabe × décochée et cochée × 360 et 390 px), plus un téléphone cliquable. Une liste de relecture à cocher par l'auteur :

| À confirmer | Pourquoi |
|---|---|
| Le total affiché est juste : 158 MAD hors livraison avec le code, 298 MAD sans | R2, B4 |
| L'arabe se lit de droite à gauche, les montants restent lisibles | D7 |
| L'encadré ne prend pas le pas sur le bouton | R7 |
| L'état coché dit clairement que le 2e kit est ajouté | D5 |

| Vérification | Niveau |
|---|---|
| Les quatre cases cochées | bloquant |
| `POST /api/admin/upsell/preview` répond et ne signale aucune erreur | bloquant |
| Droit `publish` | bloquant : sans lui, message « Demandez à un administrateur de publier cette présentation », l'assistant s'arrête ici et garde les brouillons |

Sortie : `POST …/presentations/[id]/publish`. C'est la seule action irréversible avant le lancement (une publiée ne se modifie plus) : la confirmation le dit.

### Étape 4 — Expérience

« Contre quoi la compare-t-on, et quand décide-t-on ? »

| Champ | Valeur préremplie |
|---|---|
| Nom | Premier test duo |
| Clé | `premier-test-duo` |
| Emplacement | Étape 2 (`step2_inline`) |
| Bras | Témoin (aucun encadré) · A — la présentation de l'étape 2 |
| Parts | 50 % / 50 % |
| Stratégie | Parts fixes (`fixed`) — exception du premier test (AR23, Q9 : il sert aussi à vérifier la mesure ; décision à la main). Hors assistant, le choix par défaut est « Essai puis bascule » (`test_and_roll`, AR04) |
| Jours minimum | 7 |
| Fiches minimum par bras | 400 |
| Bascule automatique | Non — Q9 |
| Part témoin gardée après bascule | 10 % |

« Ajouter un bras » permet d'ajouter B et C (proposition finale §2.4) en dupliquant la présentation en variante : l'assistant ouvre alors l'éditeur dans une fenêtre et revient. Rappel F3 au-delà de trois encadrés.

Bloc « Durée estimée » : « Avec 2 bras et le trafic des 14 derniers jours (*n* fiches par jour à l'étape 2), 400 fiches par bras demandent environ *j* jours. » Si le trafic ne peut pas être lu : « Trafic non lu : durée inconnue. »

| Vérification | Niveau |
|---|---|
| `F2-temoin` : exactement un témoin, part ≥ part témoin | bloquant |
| `F8-fige` : chaque bras vise une présentation publiée | bloquant |
| Somme des parts = 100 | bloquant |
| Jours ≥ 7, fiches par bras ≥ 400 | bloquant (les champs refusent moins) |
| `F3-nombre-de-bras` | avertissement avec la durée estimée |
| Durée estimée > 30 jours | avertissement : « Réduisez le nombre de bras. » |

Sortie : `POST /api/admin/upsell/experiments` (brouillon).

### Étape 5 — Lancement

« Dernière vérification, puis mise en ligne. »

Récapitulatif en une page : l'offre, l'aperçu de chaque bras, les parts, la règle d'arrêt écrite en clair (« Décision au plus tôt le *date*, quand chaque bras aura 400 fiches »). Puis la liste de contrôle, calculée par le serveur :

| Contrôle | Source | Bloque |
|---|---|---|
| Coupe-circuit du serveur actif (`CHECKOUT_UPSELL` ≠ off) | variable serveur | oui |
| Aucune autre expérience en cours sur l'étape 2 (`UNE-SEULE`) | `upsell_experiment` | oui |
| Offre valide, variante en stock | `upsell_offer`, `product_stock` | oui |
| Présentations publiées, conformes | `upsell_presentation` | oui |
| Droit `publish` | rôle | oui |
| Commande de test passée au CRM avec 2 kits (Q5) | case à cocher par l'auteur | oui |
| Équipe prévenue : annonce « 2 kits, 158 MAD plus la livraison », étiquette Trello « 2e kit retiré » (E2, Q7) | case à cocher par l'auteur | oui |
| Arabe relu | case de l'étape 2 | non (avertissement) |
| Upsell en service dans les réglages | `upsell_settings.enabled` | non : le lancement propose de l'activer en même temps |

Bouton « Lancer l'expérience ». Confirmation : « Lancer *Premier test duo* ? Dès maintenant, la moitié des visiteuses de l'étape 2 verront l'encadré. Vous pourrez mettre en pause à tout moment. »

Enchaînement, dans cet ordre, chaque appel n'étant fait que si le précédent a réussi :

1. `PATCH /offers/[id] {status:'active'}`
2. `PATCH /settings {enabled:true}` (si demandé)
3. `POST /experiments/[id]/start`

En cas d'échec à l'étape 3 de l'enchaînement, l'offre reste active et l'upsell en service, mais sans expérience en cours rien n'est affiché : l'état est sûr. L'écran dit exactement ce qui a été fait et ce qui ne l'a pas été, avec « Réessayer le lancement ».

Écran de fin : « L'expérience est lancée. Premiers chiffres demain, décision au plus tôt le *date*. » + « Ouvrir l'expérience » + rappel : « D'ici là, relevez dans Trello les retraits du 2e kit à l'appel. »

## 4. Ce qui bloque, en résumé

| Étape | Bloque | Ne bloque pas |
|---|---|---|
| 1 Offre | prix incohérent, variante absente ou en rupture, clé prise | seuil rond franchi |
| 2 Présentation | toute règle bloquante, une langue manquante | avertissements, arabe non relu |
| 3 Aperçu | relecture non cochée, aperçu serveur en erreur, pas le droit de publier | — |
| 4 Expérience | pas de témoin, bras non publié, parts ≠ 100, seuils sous 7 jours ou 400 fiches | plus de 4 bras, durée longue |
| 5 Lancement | serveur coupé, autre expérience en cours, rupture, pas le droit de publier, test CRM ou équipe non confirmés | arabe non relu, upsell non en service (proposé) |

## 5. Erreurs

| Cas | Comportement |
|---|---|
| Un `POST` ou `PATCH` échoue | l'étape reste affichée, saisie intacte, message et « Réessayer » ; journal `upsell.admin.setup.step_failed` avec le numéro d'étape et le code |
| Un brouillon a été supprimé ailleurs | « Le brouillon de l'étape *n* n'existe plus. » + retour à cette étape |
| Session expirée | redirection vers la connexion, puis retour à l'URL de l'assistant (les brouillons sont en base) |
