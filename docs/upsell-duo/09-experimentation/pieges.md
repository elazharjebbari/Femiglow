# 09 — Pièges de mesure

Pour chaque piège : ce qui se passe, ce que fait le système, ce qui reste à la charge de la personne qui lit.

## 1. Le regard répété

**Le piège.** Regarder un test tous les jours et s'arrêter dès qu'un seuil est franchi multiplie les fausses alertes : à force de lancer le dé, il tombe. La tâche planifiée regarde 24 fois par jour.

**Mesuré par la simulation.** Garde-fou à 90 % regardé chaque jour dès 100 fiches : un bras sain est mis en pause dans 29 à 38 % des essais, alors qu'aucun encadré n'a d'effet.

| Parade | Où |
|---|---|
| Durée et effectif minimum avant toute décision (7 jours, 400 fiches par bras) | AR02 (ex-D11), conditions C1 et C2 |
| Seuil de pause relevé à 97,5 % ; 90 % ne déclenche qu'une alerte | [regle-arret-bascule.md](regle-arret-bascule.md) §3 |
| Critère de perte attendue : il mesure ce que coûte une erreur, pas la chance d'en faire une ; il supporte mieux les regards répétés | condition C4b |
| Une seule action lourde par passage, 24 h d'attente après une pause | condition C6 |
| Tout est annulable, et la part témoin continue de mesurer après la bascule | D08, AR02, AR05 |

**À la charge de la lectrice.** Ne pas déclarer un gagnant à la main avant le jour 7 parce qu'un bras « est devant ». Avant 400 fiches par bras, l'admin grise les probabilités.

## 2. L'effet de nouveauté

**Le piège.** Un élément nouveau attire l'œil des clientes qui reviennent ; l'effet retombe ensuite. À l'inverse, une habitude cassée peut faire baisser les commandes quelques jours, puis se résorber.

**Ici.** Le risque est faible : la plupart des fiches de l'étape 2 viennent de la publicité et voient le formulaire pour la première fois. Il existe pour les clientes qui reviennent (crédit de fidélité, relance).

| Parade | Où |
|---|---|
| Sept jours pleins au minimum | C1 |
| L'admin affiche K01 et K04 par semaine d'affectation, pas seulement en cumul | `08-suivi-analytique/tableaux-de-bord.md` |
| La part témoin après bascule montre si l'écart tient dans le temps | D08 |

**À la charge de la lectrice.** Si K01 de la semaine 2 est nettement sous celui de la semaine 1, attendre une semaine de plus.

## 3. Le changement de mix publicitaire

**Le piège.** Pendant le test, une campagne est coupée, une autre lancée, un budget doublé. Les clientes ne sont plus les mêmes : le taux de commande bouge pour tous les bras à la fois.

**Ce qui protège.** Le tirage se fait par visiteuse, pas par période (F1) : chaque jour, tous les bras reçoivent le même mélange de clientes. Un changement de mix déplace tous les bras ensemble ; les **écarts** entre bras restent justes, tant que les parts sont fixes.

**Ce qui ne protège pas.**

| Cas | Problème | Parade |
|---|---|---|
| Parts variables (`thompson`) | un bras qui reçoit plus de fiches la semaine où les clientes commandent moins paraît moins bon : voir §7 | préférer `fixed` quand un changement de campagne est prévu |
| Effet différent selon la source | un encadré peut plaire aux clientes de Meta et déplaire à celles de TikTok ; le gagnant d'aujourd'hui peut perdre avec le mix de demain | découpage par langue et appareil en lecture seule ; la part témoin après bascule |
| Comparaison avant / après | « le panier moyen a monté depuis l'upsell » ne prouve rien | on ne compare jamais qu'à un témoin tiré en même temps |

**À la charge de la lectrice.** Noter dans le journal de test tout changement de budget ou de campagne (`08-suivi-analytique/plan-de-mesure.md` §5). Éviter de lancer le test la semaine d'une grosse opération commerciale.

## 4. La récompense différée

**Le piège.** Trois délais, de plus en plus longs.

| Délai | Ordre de grandeur | Effet s'il est ignoré | Parade |
|---|---|---|---|
| De l'affectation à la commande | minutes ; parfois le lendemain | les fiches très récentes comptent pour 0 alors qu'elles vont commander ; avec des parts variables, le bras dont la part vient de monter est pénalisé | fiches mûres : on écarte les fiches de moins de 60 minutes (`maturity_minutes`). Une commande tardive est comptée quand elle arrive, au jour de l'affectation |
| De la commande à l'appel de confirmation | heures à jours | un 2e kit retiré à l'appel reste à 158 en base : le revenu commandé surestime | K07, relevé dans Trello ; correction écrite dans `08-suivi-analytique/plan-de-mesure.md` §4 |
| De la commande à la livraison | jours à semaines | un colis à 158 peut être plus souvent refusé qu'un colis à 99 : effet inconnu (principe E3) | K08 ; rappel à 14 jours ; annulation possible ; version 1.1 : retour du statut de livraison |

La bascule se fait sur le revenu **commandé** (F7). C'est la limite la plus importante du dispositif : le système peut choisir un encadré qui fait cocher beaucoup et livrer peu. Il n'a aucun moyen de le voir seul.

## 5. Les fiches en double

**Le piège.** La même personne produit deux fiches : elle revient le lendemain, change de téléphone, ou recommence le formulaire. Deux fiches, parfois deux bras, une seule commande.

Constaté dans le code : la fiche se crée ou se met à jour par identifiant (`lead-repo.ts:150-224`) ; le doublon de commande se détecte sur le téléphone et le kit en moins de 30 minutes (D15) et renvoie la **première** commande.

| Cas | Règle |
|---|---|
| Même navigateur, nouvelle fiche | même graine : même bras (reprise, [moteur.md](moteur.md) §3, étape 8). Deux lignes d'affectation, même bras. Les statistiques ne comptent que la **première** fiche de cette graine dans l'expérience ; la commande, d'où qu'elle vienne, lui est rattachée |
| Autre appareil, même téléphone | deux graines, peut-être deux bras. La personne est comptée dans le bras de sa **première** affectation (jointure sur le téléphone de `chat_lead`, dans la requête de statistiques seulement). La seconde fiche est marquée « contaminée » et sort des comptes |
| Une commande rattachée à deux fiches (règle du doublon) | comptée une fois, sur la première fiche |
| Deux personnes, un même téléphone (famille) | traitées comme une personne. Rare, sans parade |

L'admin affiche le nombre de fiches écartées pour doublon. S'il dépasse 5 % des fiches, c'est un signal à comprendre avant de lire le reste.

Coût : la jointure sur le téléphone se fait dans la requête de statistiques ; `upsell_assignment` ne stocke pas le téléphone.

## 6. Les robots et le trafic de recette

**Ce qui protège déjà.** L'affectation n'a lieu qu'après une étape 1 validée (prénom et téléphone au format marocain) : les robots d'exploration ne vont pas jusque-là. Les routes du formulaire ont un limiteur de débit (`checkoutRateLimit`).

| Source | Règle |
|---|---|
| Recette interne | toujours avec `?upsell=<clé de bras>` : ligne d'affectation marquée `forced`, exclue des statistiques (AR21) |
| Tests automatiques de bout en bout | sur une base de test, ou avec le bras forcé |
| Fiches de test saisies sans forçage | à écarter par leur téléphone : liste de numéros internes dans `upsell_settings` ? **Non prévu au référentiel** ; à défaut, l'équipe utilise toujours le forçage |
| Envois en rafale depuis un même navigateur | une fiche par identifiant ; la reprise de bras évite de gonfler un bras |
| Fausses commandes | même traitement que partout ailleurs sur le site : rien de propre à l'upsell. Une vague de fausses commandes touche tous les bras au prorata |

Contrôle : le contrôle de répartition (§4 de la règle) signale un bras qui reçoit trop ou trop peu.

## 7. Parts variables et moyennes cumulées

**Le piège, propre au bandit.** Semaine 1 : parts égales, les clientes commandent à 60 %. Semaine 2 : le bandit a monté A à 45 %, et une campagne moins bonne fait tomber tout le monde à 50 %. En cumul, A porte plus de fiches de la mauvaise semaine que B : sa moyenne cumulée baisse, sans qu'il soit moins bon.

| Parade | Limite |
|---|---|
| Part du témoin fixe : la comparaison de chaque encadré au témoin souffre du même défaut, mais le témoin ne « fuit » pas | le défaut reste entre encadrés |
| Plancher à 10 % : aucun bras n'est jugé sur une seule période | atténue, n'annule pas |
| Dans l'admin, tableau par semaine d'affectation : si l'ordre des bras s'inverse d'une semaine à l'autre, le cumul ne vaut rien | lecture à la main |
| Recommandation : `fixed` ou `test_and_roll` tant que le trafic est sous 400 fiches par jour | la simulation ne montre de toute façon aucun gain du bandit à ce trafic |

## 8. Trop de bras, trop de tranches

**Le piège.** Quatre bras, deux langues, trois appareils : 24 cases. L'une « gagne » toujours, par hasard.

| Parade | Où |
|---|---|
| Trois encadrés et un témoin au plus sous 300 fiches par jour | F3, avertissement de l'admin |
| Les découpages sont en lecture seule ; sous 400 fiches par bras dans une tranche, l'admin affiche « effectif trop faible » | `08-suivi-analytique/tableaux-de-bord.md` §2 |
| La décision se prend sur l'ensemble, jamais sur une tranche | AR02 (ex-D11) |

Encadré contre encadré : voir un écart de prise de 10 % contre 7,5 % demande 2 766 fiches par bras ([tailles-echantillon.csv](tailles-echantillon.csv)). À ce trafic, le test dit « l'encadré vaut la peine ou non », rarement « celui-ci bat celui-là ».

## 9. Les autres tests en cours

Constaté : trois tirages existent déjà sur `/kit` (défilement ou panneau, étape 2 V2, accusé), chacun avec sa clé (cartographie §7.1).

| Point | Règle |
|---|---|
| Indépendance | clés différentes : les tirages sont indépendants ; chaque bras d'upsell reçoit le même mélange des autres variantes |
| Périmètre | l'upsell n'existe que sur l'étape 2 V2. Si `step2V2SharePct` descend sous 100, les fiches du bras `control` de ce test ne sont pas affectées (`out_of_scope`) |
| À éviter | changer la part d'un autre test pendant le test d'upsell : cela réattribue des visiteuses (texte d'aide du registre des composants) et change la population en cours de route |
| Accusé « C'est noté » | il occupe le haut de l'étape 2 ; l'encadré est en bas. Les deux ensemble n'ont jamais été mesurés : c'est le premier test qui le dira |

## 10. La graine du tirage

Constaté par calcul : FNV-1a seul, tel qu'il est dans `ab-engine.ts`, répartit mal des graines qui se suivent (jusqu'à 3,6 points d'écart sur quatre bras égaux). Sans effet pour un `fg_aid` aléatoire. Le moteur d'upsell ajoute un tour de mélange ([moteur.md](moteur.md) §1 et §2) parce que sa graine de secours est un identifiant de fiche.

## 11. Ce que le système ne saura jamais

- Ce que la cliente aurait fait sans l'encadré : seul le témoin le dit, en moyenne.
- Si un 2e kit offert à une proche amène une nouvelle cliente : hors mesure.
- Si une cliente qui a pris 2 kits commande moins vite la fois suivante : la version 1 ne suit pas le réachat par bras.

## Non vérifié

- La part de clientes qui reviennent sur une même fiche ou avec un autre appareil : inconnue ; elle fixe l'importance réelle du §5.
- L'existence d'une liste de numéros internes à exclure : non trouvée dans le code lu.
- `lead-repo.ts:150-224` est cité d'après la cartographie, non relu ici.
