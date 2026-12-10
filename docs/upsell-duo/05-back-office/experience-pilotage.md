# Piloter une expérience sans se tromper

Écran : `/admin/upsell/experiments/[id]`, onglet « Résultats ». Fiche d'écran : [ecrans/experience-detail.md](ecrans/experience-detail.md). Méthode de calcul : `09-experimentation/` ; ce fichier fixe **ce qui est montré, quand, et avec quels mots**.

## 1. Cinq règles d'affichage

| N° | Règle | Raison |
|---|---|---|
| P1 | Aucun chiffre sans son dénominateur. « 11,4 % » s'écrit « 11,4 % · 47 sur 412 ». | Un taux sur 12 commandes ne dit rien |
| P2 | Avant les seuils, pas de verdict : ni couleur, ni flèche, ni mot « gagnant », ni tri par performance. | F4 : pas de décision à l'œil avant 7 jours pleins |
| P3 | L'indicateur principal est le revenu par fiche (K02). Le taux de prise est montré, mais pas mis en avant : colonne étroite, pas de gras. | R5 |
| P4 | Un écart s'écrit toujours avec son intervalle. Un intervalle qui contient zéro s'écrit « pas de différence établie ». | Honnêteté de lecture |
| P5 | Tout ce que le système a décidé seul est écrit au journal avec les chiffres qui ont motivé la décision. | AR02 (ex-D11) |

## 2. Tableau par bras

Source : `GET /api/admin/upsell/stats?experiment=uex_…` ; table `upsell_assignment`.

| Colonne | Définition | Source |
|---|---|---|
| Bras | lettre, libellé, vignette de la présentation (lien) ; « Témoin — aucun encadré » | `upsell_arm.key`, `label`, `is_control`, `presentation_id` |
| Part | part actuelle ; part de base en petit si elle diffère | `weight_bp`, `base_weight_bp` |
| Fiches | fiches affectées au bras | compte de lignes |
| Vues | fiches où l'encadré a été visible ; taux de vue (K05) | `exposed_at` non nul |
| Coches | fiches qui ont coché au moins une fois ; décochées ensuite (K06) en petit | `selected_at`, `unselected_at` |
| Commandes | fiches avec commande ; taux de commande (K04) | `order_id` non nul |
| Taux de prise | commandes avec upsell ÷ commandes (K01) | `selected_final` et `order_id` |
| Revenu par fiche | somme de `order_net_cents` ÷ fiches (K02) | `order_net_cents` |
| Écart au témoin | différence de revenu par fiche, en MAD, avec intervalle à 95 % | calcul de `stats/queries.ts` |
| Probabilité d'être le meilleur | sur le revenu par fiche | idem |
| Garde-fou | écart de taux de commande au témoin, en points, contre le seuil | K04, `upsell_settings.guardrail_drop_bp` |
| État | Actif · En pause · Gagnant · Arrêté | `upsell_arm.status` |

Détails de lecture :

- **Témoin.** Vues, coches, taux de prise, écart, probabilité : « — » (pas « 0 »). Sa ligne est en tête et porte un fond `stone-50`.
- **Ordre des lignes.** Témoin, puis A, B, C dans l'ordre de création. Jamais trié par résultat avant les seuils (P2). Après les seuils, un tri par colonne devient possible.
- **Écart.** « +2,60 MAD [−0,40 ; +5,60] ». Si l'intervalle contient 0 : texte gris et « pas de différence établie ». Sinon : texte plein, sans vert ni rouge criard (`emerald-700` / `rose-700`, avec le signe).
- **Probabilité.** Barre horizontale et nombre entier (« 71 % »). Avant les seuils : barre grise et mention « indicatif ». Le seuil de 95 % est une encoche sur la barre. À côté, la perte attendue en % du revenu par fiche : sous 1 %, le bras remplit aussi la condition de certitude (AR02).
- **Garde-fou (AR03).** Trois états, chacun avec un mot et l'écart observé : « Respecté (−0,4 pt) » · « À surveiller (−1,2 pt) » quand la probabilité d'une baisse de plus de 1,5 point dépasse 90 % (alerte A-UPS-01b, aucune action) · « Franchi (−1,9 pt) : bras mis en pause » quand elle dépasse 97,5 %, jamais avant 400 fiches mûres dans le bras et dans le témoin. Avant 400 fiches mûres : « pas encore jugé ». Note fixe sous le tableau : « Le garde-fou protège des fortes baisses. Une baisse de 1,5 point n'est pas mesurable avec certitude à ce trafic. »
- **Ligne de total** sous le tableau : toutes fiches, toutes commandes, taux de prise global.
- **Vues inférieures à 60 % des fiches** sur un bras : note sous le tableau « Sur le bras B, 4 fiches sur 10 n'ont pas vu l'encadré (il est sous l'écran ou la ville n'a pas été choisie). Le revenu par fiche les compte quand même : c'est voulu. »
- **Découpes** (langue, appareil) : mention « Une découpe divise les fiches : les seuils ne s'appliquent plus, lecture indicative. » Probabilité et écart sont masqués en vue découpée.

```
┌──────────────────────┬──────┬───────┬───────────┬──────────┬────────────┬────────┬───────────┬──────────────────────┬──────────────┬──────────────────┬────────┐
│ Bras                 │ Part │ Fiches│ Vues      │ Coches   │ Commandes  │ Prise  │ Revenu    │ Écart au témoin      │ P(meilleur)  │ Garde-fou        │ État   │
│                      │      │       │           │          │            │        │ par fiche │                      │              │                  │        │
├──────────────────────┼──────┼───────┼───────────┼──────────┼────────────┼────────┼───────────┼──────────────────────┼──────────────┼──────────────────┼────────┤
│ Témoin — aucun encadré│ 25 % │ 310   │ —         │ —        │ 122 · 39,4%│ —      │ 38,60 MAD │ —                    │ —            │ référence        │ Actif  │
│ A Maman ou sœur · v2 │ 25 % │ 305   │ 262 · 86 %│ 41 (−5)  │ 119 · 39,0%│ 12,6 % │ 41,20 MAD │ +2,60 [−0,40 ; +5,60]│ ▓▓▓▓▓░░ 71 % │ Respecté −0,4 pt │ Actif  │
│ B Avec photo · v1    │ 25 % │ 298   │ 251 · 84 %│ 44 (−6)  │ 111 · 37,2%│ 14,4 % │ 40,10 MAD │ +1,50 [−1,60 ; +4,60]│ ▓▓░░░░░ 22 % │ À surveiller −2,2│ Actif  │
│ C Pour vous ou offrir│ 25 % │ 312   │ 270 · 87 %│ 33 (−4)  │ 123 · 39,4%│ 9,8 %  │ 39,30 MAD │ +0,70 [−2,30 ; +3,70]│ ▓░░░░░░  7 % │ Respecté  0,0 pt │ Actif  │
└──────────────────────┴──────┴───────┴───────────┴──────────┴────────────┴────────┴───────────┴──────────────────────┴──────────────┴──────────────────┴────────┘
(chiffres d'exemple, inventés pour le schéma ; B est en alerte de garde-fou et garde sa part : la pause automatique n'intervient qu'à 97,5 %, et pas avant 400 fiches mûres — AR03, AR25)
```

## 3. Avertissement « trop tôt pour conclure »

Bandeau ambre en tête de l'onglet, tant qu'un des deux seuils manque (`min_days`, 7 au moins ; `min_per_arm`, 400 au moins) :

> **Trop tôt pour conclure.** Jour 5 sur 7 · plus petit bras : 298 fiches sur 400. Les écarts ci-dessous bougeront encore. Décision au plus tôt le 12/12.

Tant que le bandeau est là :

| Élément | Comportement |
|---|---|
| Écart, probabilité | en gris, mention « indicatif » |
| Bouton « Déclarer un gagnant » | présent mais ouvre une confirmation renforcée (§6) |
| Bascule automatique | ne peut pas se déclencher (AR02) |
| Vue d'ensemble, liste | « trop tôt pour conclure » à la place du bras en tête |

Deux barres de progression (jours, fiches du plus petit bras) montrent ce qui manque. La date « au plus tôt » est le plus tardif de : lancement + `min_days`, et la date estimée des 400 fiches mûres (affectées depuis 60 minutes au moins) au rythme observé.

Quand les seuils sont atteints, le bandeau devient neutre : « Seuils atteints le 12/12. » Puis, selon le cas :

| Cas | Texte |
|---|---|
| Un bras ≥ 95 % ou de perte attendue ≤ 1 % du revenu par fiche (AR02), garde-fou respecté, bascule automatique active | « Le bras A a été déclaré gagnant automatiquement le 12/12 à 14:00. [Revenir en arrière] » |
| Idem, bascule automatique inactive | « Le bras A remplit les conditions : 96 % d'être le meilleur, garde-fou respecté. [Déclarer A gagnant] » |
| Aucun bras ≥ 95 % ni de perte attendue ≤ 1 % | « Aucun bras ne se détache. Vous pouvez continuer, ou arrêter sans gagnant : dans ce cas le témoin (aucun encadré) redevient la règle. » |
| Meilleur bras en pause par le garde-fou | « Le bras au meilleur revenu fait baisser les commandes : il ne peut pas être déclaré gagnant. » |

## 4. Alerte de déséquilibre de répartition

Chaque jour (F5), le moteur compare les fiches reçues par bras aux parts voulues. Si p < 0,0005, bandeau **rouge**, placé au-dessus de tout le reste :

> **Répartition anormale.** Les bras n'ont pas reçu les parts prévues (attendu 25 / 25 / 25 / 25 %, observé 31 / 23 / 23 / 23 %). Les résultats ne sont pas fiables tant que la cause n'est pas trouvée. Ne déclarez pas de gagnant.

| Effet | Détail |
|---|---|
| Bascule automatique | suspendue ; ligne au journal |
| « Déclarer un gagnant » | désactivé pour `admin` ; possible pour `superadmin` avec saisie du motif |
| Tableau | reste visible, avec un filet rouge et la mention « non fiable » sur Écart et Probabilité |
| Aide | lien « Causes fréquentes » : bras mis en pause en cours de route (les parts ont changé : le contrôle se fait par période de parts constantes), fiches de robots, erreur du tirage |
| Alerte | A-UPS-07 |

Avec le bandit (`thompson`), les parts changent chaque heure : le contrôle compare, pour chaque période de parts constantes, l'observé à l'attendu. L'écran l'écrit : « Contrôle fait par période de parts constantes. »

## 5. Journal des décisions

Onglet « Journal », et les 3 dernières lignes sous le tableau. Source : `upsell_decision_log`.

| Colonne | Contenu | Source |
|---|---|---|
| Date | jour et heure, heure du Maroc | `at` |
| Décision | libellé selon `kind` | `kind` |
| Par | « Système » ou l'adresse de l'admin | `actor` |
| Détail | une phrase lisible, puis les chiffres dépliables | `detail` |

| `kind` | Libellé | Phrase type |
|---|---|---|
| `weights` | Parts mises à jour | « A 41 % · B 10 % · C 24 % · témoin 25 % (avant : 25 / 25 / 25 / 25) » |
| `pause_arm` | Bras mis en pause | « B : taux de commande 37,2 % contre 39,4 % au témoin (−2,2 pt, seuil 1,5) » |
| `winner` | Gagnant déclaré | « A : 96 % d'être le meilleur, +2,90 MAD par fiche [+0,30 ; +5,50], 8 jours, 420 fiches au plus petit bras. Part témoin gardée : 10 % » |
| `rollback` | Retour en arrière | « Parts d'avant le 12/12 14:00 rétablies. Motif : *texte saisi* » |
| `manual` | Action manuelle | selon `detail.type` : lancement, pause, reprise, arrêt, réglage changé, vérification de livraison |

- Les lignes du système portent une pastille « auto » ; celles d'une personne, son adresse.
- Les mises à jour de parts du bandit (une par heure) sont regroupées par jour, dépliables, pour ne pas noyer les décisions.
- Le journal ne se modifie pas et ne se vide pas. Export CSV (droit `read`).
- Chaque ligne `winner` automatique porte le bouton « Revenir en arrière ».

## 6. Boutons et confirmations

| Bouton | Visible quand | Route | Droit | Effet |
|---|---|---|---|---|
| Lancer | brouillon | `POST …/start` | publish | `status = running`, `started_at` |
| Mettre en pause | en cours | `POST …/pause` | publish | plus aucun encadré servi ; les fiches déjà affectées gardent leur bras |
| Reprendre | en pause | `POST …/resume` | publish | reprend avec les mêmes bras et parts |
| Arrêter | en cours, en pause, terminée mais encore servie | `POST …/stop` | publish | `status = completed`, `ended_at`, tous les poids à 0 : plus rien n'est servi ; définitif |
| Déclarer un gagnant | en cours | `POST …/declare-winner {armId}` | publish | bras `winner`, parts = 100 − part témoin pour lui, part témoin pour le témoin, autres bras `stopped` |
| Revenir en arrière | après un gagnant (auto ou manuel) | `POST …/rollback` | publish | rétablit les parts et les états d'avant la décision ; `winner_arm_id` vidé |
| Mettre un bras en pause / le reprendre | en cours | `PATCH … {arms:[{id,status}]}` | publish | sa part est répartie sur les autres bras d'encadré ; le témoin garde la sienne |

Confirmations. Chaque fenêtre dit : ce qui va se passer, pour qui, si c'est réversible.

| Action | Texte | Bouton |
|---|---|---|
| Lancer | « Lancer *nom* ? Dès maintenant, *75 %* des visiteuses de l'étape 2 verront un encadré (3 bras), *25 %* n'en verront pas (témoin). Décision au plus tôt le *date*. » | Lancer |
| Mettre en pause | « Mettre en pause ? Plus aucune cliente ne verra d'encadré. Les chiffres sont gardés. Vous pourrez reprendre. » | Mettre en pause |
| Reprendre | « Reprendre ? Les encadrés seront de nouveau affichés avec les mêmes parts. La durée de pause (*n* h) sera notée au journal. » | Reprendre |
| Arrêter | « Arrêter définitivement ? Plus aucun encadré ne sera affiché. Une expérience arrêtée ne se relance pas : il faudra en créer une nouvelle. » + champ « Motif » (facultatif) | Arrêter |
| Déclarer gagnant, seuils atteints | « Déclarer A gagnant ? A recevra 90 % des visiteuses, le témoin 10 %. Les bras B et C seront arrêtés. Réversible par "Revenir en arrière". » | Déclarer A gagnant |
| Déclarer gagnant, **seuils non atteints** | fenêtre ambre : « Les seuils ne sont pas atteints (jour 5 sur 7, 298 fiches sur 400). À ce stade, un écart de cette taille apparaît souvent par hasard. » + champ « Motif » obligatoire + case « Je décide avant les seuils, en connaissance de cause ». Noté au journal avec la mention « avant seuils » | Déclarer quand même |
| Déclarer gagnant un bras dont le garde-fou est franchi | refusé : « Ce bras fait baisser les commandes de plus de 1,5 point. Il ne peut pas être déclaré gagnant. » | — |
| Revenir en arrière | « Annuler la décision du *12/12 14:00* ? Les parts d'avant seront rétablies : témoin 25 %, A 25 %, B 25 %, C 25 %. » + champ « Motif » obligatoire | Revenir en arrière |
| Mettre un bras en pause | « Mettre B en pause ? Sa part (25 %) sera répartie sur A et C. Ses chiffres sont gardés. » | Mettre B en pause |
| Reprendre un bras mis en pause par le garde-fou | « B a été mis en pause par le garde-fou (−2,6 pt sur 430 fiches mûres). Le reprendre remet ses compteurs de garde-fou à zéro à partir de maintenant. » + motif obligatoire | Reprendre B |

Règles communes : le bouton de confirmation répète le verbe (jamais « OK ») ; la touche Échap et « Annuler » ferment sans rien faire ; pendant l'appel le bouton affiche « En cours… » et se désactive ; en cas d'échec la fenêtre reste ouverte avec le message (codes en [roles.md](roles.md) §4) ; un double clic n'envoie qu'un appel.

## 7. Choix de la stratégie

Trois cartes radio (onglet « Réglage », et rappel en lecture seule sous le tableau) :

| Stratégie | Carte | Paramètres (`strategy_config`) |
|---|---|---|
| `fixed` | **Parts fixes.** Chaque bras garde sa part jusqu'à l'arrêt. Lecture simple. Retenu pour le premier test, avec décision à la main (AR23, Q9). | — |
| `test_and_roll` | **Essai puis bascule.** Parts égales pendant une durée fixée à l'avance, puis tout le trafic (moins le témoin) au meilleur. **Choisie par défaut après le premier test (AR04, AR23).** À la fin de l'essai, le bras au meilleur revenu par fiche attendu est retenu sans seuil de probabilité, garde-fou respecté (AR22). | durée de l'essai en jours (≥ 7) ou nombre de fiches par bras (≥ 400) |
| `thompson` | **Bandit.** Chaque heure, la part de chaque bras suit sa probabilité d'être le meilleur. 10 % au moins par bras. Pour écarter vite de nombreuses variantes. La carte porte la mention : « Sous 400 fiches par jour, la simulation ne lui trouve aucun avantage. » (AR04) | plancher par bras (10 à 25 %) |

La stratégie se choisit en brouillon. En cours, elle est verrouillée : la changer fausserait la lecture. Pour en changer, on arrête et on crée une nouvelle expérience (bouton « Dupliquer en brouillon »).

Sous `thompson`, une courbe des parts par jour s'affiche sous le tableau, pour voir où le trafic est allé.

## 8. Rappel livraison à 14 jours

Le site décide sur le revenu **commandé**. Il ne sait pas ce qui est livré (F7, E3).

| Moment | Ce que fait l'admin |
|---|---|
| À la déclaration d'un gagnant | encadré permanent dans l'expérience : « Décision prise sur le revenu commandé. À confirmer sur le revenu livré le *26/12* (14 jours). » |
| J+14 après la ligne `winner` | alerte A-UPS-08 : bandeau sur la vue d'ensemble et dans l'expérience, pastille sur le menu |
| Contenu du rappel | « Comparez dans Trello, pour les commandes du *12/12* au *26/12* : taux de livraison des commandes à 2 kits contre 1 kit (K08), et nombre de 2e kits retirés à l'appel (K07, étiquette "2e kit retiré"). » + lien « Voir ces commandes » (`/admin/leads?upsell=with&arm=…`) |
| Clôture | formulaire court : livraison 2 kits (%), livraison 1 kit (%), retraits à l'appel (nombre), verdict (« Je confirme le gagnant » / « Je reviens en arrière »), note. Enregistré comme ligne `kind = manual`, `detail.type = 'delivery_check'` |
| Sans réponse | le rappel reste ouvert ; il est répété chaque lundi dans la vue d'ensemble. Il ne se ferme pas tout seul |
| « Je reviens en arrière » | ouvre la confirmation de retour en arrière, motif prérempli « livraison » |

Les deux taux sont saisis à la main : en version 1, aucun retour du CRM (hors périmètre). L'écran l'écrit : « Chiffres saisis par vous d'après Trello. »

## 9. États de l'expérience

| De | Action | Vers |
|---|---|---|
| Brouillon | Lancer | En cours |
| En cours | Mettre en pause | En pause |
| En pause | Reprendre | En cours |
| En cours, en pause | Arrêter | Terminée |
| En cours | Déclarer gagnant (auto ou manuel) | En cours, avec un bras « Gagnant » (elle continue de mesurer contre le témoin, D08) |
| En cours avec gagnant | Revenir en arrière | En cours, parts d'avant |

Une expérience avec gagnant reste « En cours » : elle sert le gagnant et garde le témoin. Son en-tête dit « En cours · gagnant : A depuis le 12/12 ». Toute autre transition renvoie 409 `upsell_bad_transition`.
