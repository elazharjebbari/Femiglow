# 12 — Plans

Dans quel ordre on construit, qui fait quoi, comment on met en ligne, ce qui peut mal tourner. La liste des tâches qui fait foi est `13-execution-agentique/taches.yaml`.

## Contenu

| Fichier | Ce qu'il fixe |
|---|---|
| [plan-developpement.md](plan-developpement.md) | Les 5 lots, ce que chacun livre de vérifiable, l'ordre, les voies parallèles, la charge estimée |
| [plan-action.csv](plan-action.csv) | Une ligne par tâche : action, qui (agent ou propriétaire), dépend de, livrable, critère de fin. Produit à partir de `taches.yaml` |
| [calendrier.puml](calendrier.puml) | Diagramme de Gantt en jours de travail, sans date |
| [mise-en-ligne.md](mise-en-ligne.md) | Les paliers P0 à P4, ce qu'on regarde, 8 critères d'arrêt, 4 niveaux de retour arrière |
| [runbook-deploiement.md](runbook-deploiement.md) | Déploiement avec migration, pas à pas, avec « attendu » et « sinon » ; numéro 0089 ou 0090 |
| [risques.csv](risques.csv) | 24 risques : probabilité, gravité, parade, signal d'alerte |
| [comptes-rendus/](comptes-rendus/) | Les comptes rendus des voies, à mesure de l'exécution (vide aujourd'hui) |

## Décisions prises ici

| N° | Décision |
|---|---|
| PL1 | Cinq lots par nature de dépendance (contrats, briques, assemblage, écrans, intégration), pas par domaine : un lot ne dépend que des précédents, et ses voies ne partagent aucun fichier |
| PL2 | Le code arrive en production coupé ; l'interrupteur de l'admin tient le service fermé, aucune variable n'est à poser au déploiement |
| PL3 | La migration peut précéder le code de plusieurs jours : seule, elle ne change rien |
| PL4 | Chaque étape qui touche la production demande un accord explicite, donné pour cette étape |
| PL5 | Arrêter = couper l'interrupteur de l'admin, puis comprendre. Un seul cas de commande perdue ou de 2e kit facturé à tort suffit |
| ML-1 | Recette interne : `?upsell=<clé>` désigne un bras de l'expérience **en brouillon** quand aucune n'est servie. Absente du référentiel, à valider |

## Non vérifié

- `bin/deployer-upsell.sh` n'existe pas : le runbook décrit ce que UPS-056 doit écrire. Les modes et les contrôles sont repris de `bin/deployer-stock.sh` et `bin/deployer-accuse.sh`, lus dans l'arbre de travail.
- Aucune commande du runbook n'a été lancée. Aucun accès à la production pour ce dossier.
- Les durées du calendrier sont des estimations de charge ; `calendrier.puml` n'a pas été rendu.
- Les seuils des critères d'arrêt S4, S7 et S8 ne sont pas chiffrés : il n'existe pas encore de mesure de référence.
