# 03 — Écran de la cliente : trois propositions

Les numéros entre parenthèses renvoient à [principes.md](../02-principes/principes.md). Notes de 1 à 5 ; le détail du calcul est dans [comparatif.csv](comparatif.csv).

## Proposition A — « L'encadré »

Une carte à cocher dans l'étape 2, sous l'adresse, juste au-dessus du bouton. C'est le format du brief.

```
┌──────────────────────────────────────────────┐
│ Ville        [ Casablanca              ▾ ]   │
│ Livraison 24–48 h · 20 MAD                   │
│ Adresse      [ Quartier, rue, n°         ]   │
│                                              │
│ ┌──────────────────────────────────────────┐ │
│ │ ☐  Un 2e kit pour maman ou ma sœur       │ │
│ │    +59 MAD ̶9̶9̶ ̶M̶A̶D̶                        │ │
│ │    Même colis, même livraison.           │ │
│ └──────────────────────────────────────────┘ │
│                                              │
│ [   Confirmer ma commande · 119 MAD       ]  │
└──────────────────────────────────────────────┘
        une fois cochée
│ ┌──────────────────────────────────────────┐ │
│ │ ☑ 2e kit ajouté · vous économisez 40 MAD │ │
│ │    2 kits · 158 MAD + livraison          │ │
│ └──────────────────────────────────────────┘ │
│ [   Confirmer ma commande · 178 MAD       ]  │
```

| | |
|---|---|
| **Forces** | N'ajoute ni écran ni étape (R1, A5). Décision en un appui, réversible (R2). Supplément et prix de référence côte à côte (B1, B2). Profite de l'élan d'achat (A1). Simple à mesurer : vue, coche, commande. |
| **Faiblesses** | Prend 76 px sur un écran réglé pour tenir sans défilement (A3). Peut passer inaperçu : la cliente près du but ne lit plus (gradient de but). Persuasion limitée à deux lignes. |
| **Pertinence** | Très forte : c'est le seul format que Baymard ne critique pas, et le seul qui garde la commande d'un kit strictement inchangée. |
| **Améliorations** | État coché qui « récompense » (B5) ; vignette facultative de deux kits (D9) ; apparition dès la ville choisie (A4) ; animation courte du total (D6). |

## Proposition B — « Le choix »

En tête de l'étape 2, deux pastilles côte à côte : « 1 kit » déjà choisie, « 2 kits » avec le prix par kit. La cliente passe de « est-ce que j'ajoute » à « lequel je prends ».

```
┌──────────────────────────────────────────────┐
│  Votre commande                              │
│ ┌───────────────────┐ ┌────────────────────┐ │
│ │ ◉ 1 kit           │ │ ○ 2 kits           │ │
│ │   99 MAD        │ │   158 MAD          │ │
│ │                   │ │   79 MAD le kit    │ │
│ │                   │ │   Un pour maman    │ │
│ └───────────────────┘ └────────────────────┘ │
│ Ville        [ …                        ]    │
│ Adresse      [ …                        ]    │
│ [   Confirmer ma commande · 119 MAD       ]  │
└──────────────────────────────────────────────┘
```

| | |
|---|---|
| **Forces** | L'offre est vue par toutes (en haut). Le prix par kit rend la remise évidente (playbook, lots divisibles). Format familier des pages produit. |
| **Faiblesses** | Remet le prix sous les yeux à l'étape où il était réglé : rouvre la délibération (contraire à A1). Affiche le total, pas le supplément (contraire à B1). Pousse les champs vers le bas : la ville sort de l'écran sur petit téléphone (A3). Une cliente peut croire qu'elle doit choisir (R1). 158 ÷ 2 = 79, pas 80 : il faut soit mentir d'un demi-dirham, soit vendre le duo 160. |
| **Pertinence** | Moyenne à l'étape 2 ; bonne plus haut dans la page (section « Le pack »), ce qui est un autre chantier. |
| **Améliorations** | Garder l'idée du prix par kit comme variante de texte de l'état coché de A, ou comme gabarit `bascule_duo` à tester contre `carte_case`. |

## Proposition C — « L'offre d'après »

Rien ne change à l'étape 2. Après l'appui sur « Confirmer », la commande est enregistrée, puis un panneau propose le 2e kit avec deux boutons. L'envoi au CRM attend la réponse, 60 secondes au plus.

```
┌──────────────────────────────────────────────┐
│  ✓ Votre commande est notée.                 │
│                                              │
│  Avant de fermer : un 2e kit pour maman      │
│  ou votre sœur, dans le même colis.          │
│                                              │
│   [ photo : deux kits ]                      │
│                                              │
│   +59 MAD ̶9̶9̶ ̶M̶A̶D̶  ·  même livraison          │
│                                              │
│  [  Oui, j'ajoute un 2e kit · 158 MAD     ]  │
│  [  Non merci, un seul kit                ]  │
└──────────────────────────────────────────────┘
```

| | |
|---|---|
| **Forces** | La commande d'un kit est déjà acquise : risque nul pour l'étape 2 (R1). Tout l'écran sert l'offre : image, texte, prix. C'est le vrai « un clic » après l'achat. Élan d'achat au plus haut. |
| **Faiblesses** | Un écran qui exige une réponse : c'est exactement le format que Baymard décrit comme agressif (66 % de frustration extrême sur l'étape séparée d'Amazon). Deux écritures pour une commande : il faut retenir l'envoi au CRM, modifier la commande, le stock, le total, puis envoyer ; si la cliente ferme l'onglet, le délai doit libérer l'envoi. La valeur d'achat des pixels part après la décision, donc plus tard. Le remerciement, où l'accusé « C'est noté, on vous appelle » vient d'être travaillé, est repoussé d'un écran. |
| **Pertinence** | Forte en potentiel de prise, faible en respect du parcours et en risque technique. À garder comme second temps, quand le socle (prix, mesure, moteur) aura fait ses preuves. |
| **Améliorations** | Le fondre dans la page de remerciement plutôt que d'en faire un écran : une carte « Ajouter un 2e kit à cette commande » active quelques minutes, sans bloquer (emplacement `thank_you`). |

## Comparaison

| Critère | Poids | A — L'encadré | B — Le choix | C — L'offre d'après |
|---|---|---|---|---|
| Protège la commande d'un kit (R1) | 20 | 4 | 3 | 5 |
| Force de persuasion | 15 | 3 | 4 | 5 |
| Clarté, peu à lire | 10 | 5 | 3 | 4 |
| Liberté de choix, honnêteté (R2, R3) | 10 | 5 | 4 | 4 |
| Tient sur un petit écran (A3) | 10 | 4 | 3 | 5 |
| Risque technique faible | 15 | 4 | 4 | 2 |
| Facile à mesurer | 5 | 5 | 5 | 4 |
| Une seule commande, CRM simple | 10 | 5 | 5 | 3 |
| Se prête aux variantes | 5 | 4 | 3 | 3 |
| **Total sur 100** | | **84** | **74** | **80** |

**A est retenue comme socle.** C a le meilleur potentiel brut mais cumule le défaut d'ergonomie le mieux documenté et le plus gros risque technique. B affaiblit l'étape la plus fragile du tunnel.

La proposition finale ([proposition-finale.md](proposition-finale.md)) part de A et reprend le meilleur des deux autres : le prix par kit de B dans l'état coché et comme gabarit à tester ; l'idée de C, adoucie, comme emplacement de la version 1.1.
