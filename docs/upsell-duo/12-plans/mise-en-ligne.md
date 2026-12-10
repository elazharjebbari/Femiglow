# Mise en ligne : ouverture par paliers

Le code arrive en production **coupé**. On ouvre ensuite par paliers, chacun avec ce qu'on regarde, ce qui l'arrête, et comment on revient. Déploiement lui-même : [runbook-deploiement.md](runbook-deploiement.md).

Toutes les actions de ce fichier sont faites par le propriétaire, ou par un agent **sur son accord explicite, étape par étape**.

## 1. Les paliers

| Palier | État | Qui voit la carte | Durée | Tâche |
|---|---|---|---|---|
| P0 | Déployé, **service coupé** : `upsell_settings.enabled = false` | Personne. Formulaire identique à aujourd'hui | 24 h au moins | UPS-061 |
| P1 | **Interne** : service en marche, expérience du premier test créée et laissée **en brouillon** | Seulement qui ouvre `/kit?upsell=<clé de bras>` | Le temps de la recette (un à deux jours) | UPS-062 |
| P2 | **Premier test** : parts fixes, témoin, `auto_switch` à faux, décision à la main (Q9, AR23) | Les fiches tirées dans un bras A, B ou C ; le témoin ne voit rien | 7 jours pleins au moins, 42 au plus | UPS-063 |
| P3 | **Décision à 7 jours** : gagnant déclaré à la main, test prolongé, ou arrêt | Après bascule : le gagnant, moins la part témoin gardée (10 %) | — | UPS-064 |
| P4 | **Bilan livraison à 14 jours** après la décision : K07 et K08 relevés dans Trello | Inchangé | — | UPS-065 |

### Décision ML-1, prise ici : la recette interne se fait sur un brouillon

L'arbitrage AR21 dit : `?upsell=<clé de bras>` force un bras, et il est ignoré quand le service est coupé. `09-experimentation/moteur.md` ne force un bras que sur une expérience **servie**. Or au palier P1 aucune expérience ne doit être servie au public.

Règle retenue : service en marche et aucune expérience servie sur l'emplacement, le paramètre `?upsell=<clé>` désigne un bras de l'expérience **en brouillon** la plus récente de cet emplacement, si ses présentations sont publiées et son offre active. Sans le paramètre, rien n'est servi. La fiche est marquée `forced` : hors statistiques. Portée par UPS-031 et UPS-032.

Conséquence acceptée : pendant P1, quelqu'un qui devine `?upsell=a` voit l'offre et peut commander un 2e kit à 59 MAD. C'est une vraie commande, à un prix voulu. P1 dure un à deux jours.

Si cette règle est refusée : la recette interne se fait sur un serveur local seulement, et P2 commence sans essai en production. Non recommandé : l'essai Baiti et Trello (Q5) demande la production.

## 2. Avant d'ouvrir chaque palier

| Palier | À constater avant |
|---|---|
| P0 | UPS-059 vert ; UPS-060 fait ; sauvegarde de la base ; une seule migration en attente |
| P1 | 24 h de P0 sans anomalie : nombre de commandes du jour dans la norme, aucun journal `upsell.*` (le service est coupé, il ne doit rien écrire) ; matrice des droits enregistrée complétée de la ressource `upsell` (`05-back-office/roles.md` §7) |
| P2 | Recette `11-qualite-tests/recette.md` passée sans ligne bloquante ; essai Baiti et Trello réussi (Q5) ; arabe relu (Q8) ; étiquette « 2e kit retiré » créée (Q7) ; trafic lu (Q3) et reporté dans `09-experimentation/premier-test.yaml` ; état du « lead compté comme achat » relevé (Q4, Q14) ; équipe d'appel prévenue (`10-crm-abandon/confirmation-telephonique.md`) |
| P3 | 7 jours pleins **et** 400 fiches mûres par bras ; contrôle de répartition sans alerte ; garde-fou lu |
| P4 | 14 jours depuis la décision ; commandes du test livrées ou retournées dans Trello |

## 3. Ce qu'on regarde pendant le premier test

| Quand | Quoi | Où |
|---|---|---|
| 1 h après le lancement | Des fiches dans chaque bras, témoin compris ; au moins une carte vue | requête R1 de `06-donnees/requetes.sql` ; `/admin/upsell/experiments/[id]` |
| 1 h | Une commande à 2 kits arrive lisible dans Trello | Trello |
| 24 h | Répartition conforme aux parts ; taux de vue (K05) plausible ; aucune erreur `upsell.*` de niveau `error` | admin ; journaux (`11-qualite-tests/debogage.md`) |
| Chaque jour | Alertes de l'atelier ; nombre de commandes du jour contre la semaine d'avant | `/admin/upsell` ; `bin/deployer-accuse.sh mesurer` (lecture seule) |
| 7 jours | Lecture complète | `08-suivi-analytique/plan-de-mesure.md` |

## 4. Critères d'arrêt

Arrêter veut dire : **couper l'interrupteur de l'admin** (`/admin/upsell/settings`). Effet immédiat, sans déploiement. On comprend ensuite.

| # | Signal | Seuil | Geste |
|---|---|---|---|
| S1 | Une commande échoue ou se perd à cause de l'upsell (journal `checkout.order.failed` sur une demande portant un 2e kit, sans commande d'un kit derrière) | 1 cas | Couper. C'est la règle R1 |
| S2 | Une cliente facturée d'un 2e kit qu'elle n'a pas coché, ou à un autre prix que celui affiché | 1 cas | Couper |
| S3 | Garde-fou du taux de commande | Alerte (probabilité d'une baisse de plus de 1,5 point > 90 %) : regarder le jour même. Pause du bras (97,5 %, après 400 fiches mûres) : faite par le système si `auto_switch`, sinon à la main | Mettre le bras en pause ; tous les bras touchés : couper |
| S4 | Baisse forte et visible des commandes du jour, sans autre cause (pub coupée, panne) | Jugement du propriétaire : le garde-fou statistique ne voit que les baisses de 5 points et plus (AR03) | Couper, comparer avec le témoin |
| S5 | Contrôle de répartition en alerte (`srm`) | p < 0,0005 | Mettre en pause : la mesure est faussée, pas la vente |
| S6 | Carte Trello illisible ou équipe d'appel perdue | 1 retour de l'équipe | Mettre en pause, corriger le libellé ou la consigne |
| S7 | Erreurs répétées `upsell.render_failed`, `upsell.template_unknown`, `upsell.state.failed` | Plus que quelques cas isolés par jour | Mettre en pause le bras concerné |
| S8 | 2e kits retirés à l'appel (K07) ou retours à la livraison (K08) nettement plus fréquents | Lu au bilan P4 ; pas de seuil chiffré avant d'avoir une première mesure | Changer le texte ou le prix, ou couper |

Ce qui **n'est pas** un critère d'arrêt : un taux de prise faible. Le test sert à le mesurer.

## 5. Retour arrière

Du plus léger au plus lourd (`06-donnees/retour-arriere.md`). La base n'est jamais touchée : aucune migration inverse.

| Niveau | Geste | Effet | Délai | Qui |
|---|---|---|---|---|
| 1 | `/admin/upsell/settings` : interrupteur sur « coupé » | Plus aucune carte. Formulaire identique à aujourd'hui | Immédiat | Compte avec `upsell:publish` |
| 1 bis | Mettre l'expérience en pause, ou un seul bras | La carte de ce bras disparaît ; les autres continuent | Immédiat | idem |
| 2 | Variable serveur `CHECKOUT_UPSELL=off`, puis redémarrage du service | Même effet que 1, sans l'admin ni la base | Un redémarrage | Propriétaire, sur le serveur |
| 3 | `bash bin/deployer-upsell.sh annuler` : remet `.next-prev` | L'ancien code tourne sur la nouvelle base | Quelques minutes | Propriétaire |

Après un niveau 3, une cliente dont l'onglet est resté ouvert avec la case cochée reçoit un refus `price_mismatch` ; son navigateur retire le 2e kit et renvoie la commande une fois. Elle commande un kit. Détail : `06-donnees/retour-arriere.md` §3.

Les commandes déjà passées avec un 2e kit restent telles quelles, à tous les niveaux.

## 6. Après le premier test

| Issue | Suite |
|---|---|
| Un bras gagne | Déclaré gagnant à la main : l'expérience passe à `completed` et reste servie (gagnant + 10 % de témoin, AR05). Le bilan P4 tranche pour de bon |
| Le témoin gagne, ou rien ne se détache à 42 jours | Arrêt. Le formulaire redevient celui d'aujourd'hui. On change l'offre ou le texte avant un nouveau test |
| Le test suivant | `auto_switch` peut être activé (Q9), stratégie par défaut `test_and_roll` (AR04, AR22) |

## 7. Non vérifié

- Le trafic réel de l'étape 2 (Q3) : la durée du palier P2 en dépend. Sous 100 fiches par jour, deux bras au lieu de trois (`09-experimentation/README.md`).
- Ce que Baiti fait d'une commande à 2 kits (Q5) : c'est l'objet de l'essai de P1.
- Le niveau 2 du retour arrière suppose que le service relit ses variables au redémarrage, comme les autres variables de `src/lib/env.ts`. Non essayé.
- La décision ML-1 n'est pas dans le référentiel : à valider.
