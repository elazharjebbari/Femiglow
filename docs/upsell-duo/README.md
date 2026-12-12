# Upsell « 2e kit » — dossier de conception

Dossier du 10/12/2026. Arbre de travail `Femiglow-upsell`, branche `feat/upsell-duo`, partie de `b51660cb` (code servi en production ce jour-là). **Aucun code du produit n'est écrit : c'est une conception, prête à être exécutée par des agents.**

## En bref

- **Le produit.** À l'étape 2 du formulaire de `/kit`, une fois la ville choisie, une carte propose un 2e kit, « pour maman ou ma sœur ». Une case, décochée par défaut. Avec le code GLOW99 : 99 + 59 = 158 MAD, livraison inchangée. Sans code promo : 199 + 99 = 298 MAD (AR27, AR28).
- **Une seule commande.** Le 2e kit est une ligne de plus dans la même commande, un seul colis, un seul appel, une seule carte Trello (quantité 2, sans champ nouveau).
- **Le prix est tenu par le serveur.** Il vient de l'offre en base, jamais du navigateur. Le code promo ne s'applique qu'au premier kit.
- **L'atelier Upsell** dans l'admin (`/admin/upsell`) : offres, présentations avec aperçu et contrôle de conformité, expériences avec témoin, résultats, bascule, alertes, mise en place guidée en 5 étapes.
- **Un moteur d'expériences** : le serveur tire le bras et l'écrit sur la fiche ; trois stratégies de trafic ; bascule automatique sous conditions ; un témoin toujours présent.
- **Deux coupe-circuits.** Coupé, le formulaire est strictement celui d'aujourd'hui. L'échec de l'upsell ne bloque jamais une commande.
- **Le plan.** 5 lots, 65 tâches fermées (58 pour des agents, 7 pour vous), 202 fichiers, 149 tests. Pendant le développement : tests ciblés seulement ; la suite complète tourne une fois, avant la fusion.
- **La mise en ligne.** Déployé coupé, puis interne par `?upsell=<bras>`, puis un premier test en parts fixes avec témoin, décision à 7 jours, bilan de livraison à 14 jours.

## Lire le dossier

| Dossier | Contenu | Formats |
|---|---|---|
| [00-cadrage](00-cadrage/) | Le besoin, 15 questions pour vous avec leur réponse par défaut, **le référentiel** : noms, prix, décisions D01 à D22, arbitrages AR01 à AR26 | md, yaml |
| [01-recherche](01-recherche/) | Bibliographie commentée (prix, offres groupées, ergonomie des ajouts au panier, paiement à la livraison, expérimentation) ; cartographie du code existant, fichier par fichier | md |
| [02-principes](02-principes/) | Les principes à respecter (moment, prix, message, forme, commande, expérience, code) et les mêmes en règles lisibles par une machine | md, yaml |
| [03-propositions](03-propositions/) | Trois propositions côté cliente, trois côté admin, comparatif, proposition retenue | md, csv |
| [04-experience-cliente](04-experience-cliente/) | 7 parcours, 28 états d'écran, 4 gabarits, textes en 3 langues, insertion dans l'étape 2, accessibilité, contrat des composants | md, csv, puml |
| [05-back-office](05-back-office/) | Navigation, 10 écrans, éditeur de présentation, mise en place guidée, pilotage d'une expérience, droits, tous les libellés, alertes | md, csv, puml |
| [06-donnees](06-donnees/) | 7 tables `upsell_*`, 6 colonnes ajoutées, dictionnaire, migration, 10 requêtes de lecture, jeu d'exemple, retour arrière | md, sql, csv, json, puml |
| [07-prix-commande](07-prix-commande/) | Règles de prix, 36 cas chiffrés, `composeCart`, devis signé, contrat des routes, erreurs, doublons, stock | md, csv, yaml, puml |
| [08-suivi-analytique](08-suivi-analytique/) | 4 événements internes, valeur d'achat envoyée aux plateformes, entonnoir, indicateurs K01 à K08, tableaux de bord, plan de mesure | md, csv, puml |
| [09-experimentation](09-experimentation/) | Tirage, 3 stratégies, règle d'arrêt et bascule, garde-fou, simulation et ses résultats, tailles d'échantillon, configuration du premier test, tâche planifiée, pièges | md, yaml, py, csv, sql |
| [10-crm-abandon](10-crm-abandon/) | Webhooks de commande et d'abandon avant et après, consigne pour l'équipe d'appel, e-mail de confirmation | md, json |
| [11-qualite-tests](11-qualite-tests/) | Qualité du code, arborescence des 202 fichiers, stratégie de tests, 149 tests, non-régression, débogage, recette sur téléphone | md, txt, csv |
| [12-plans](12-plans/) | Plan de développement, plan d'action, calendrier, ouverture par paliers, runbook de déploiement avec migration, 24 risques | md, csv, puml |
| [13-execution-agentique](13-execution-agentique/) | Règles pour agents, contexte de travail, 65 tâches, une consigne par lot, matrice de parallélisme, contrôle de lot, script de vérification | yaml, txt, md, csv, puml, py |
| [prototypes](prototypes/) | Deux maquettes cliquables : la cliente, l'atelier | html |

### Ordre de lecture

| Pour | Lire |
|---|---|
| Décider | Ce fichier ; `00-cadrage/besoin.md` ; `00-cadrage/questions-ouvertes.md` ; les deux maquettes ; `03-propositions/proposition-finale.md` ; `12-plans/mise-en-ligne.md` |
| Comprendre un choix | `00-cadrage/referentiel.yaml` (décisions, puis arbitrages) ; `02-principes/principes.md` ; le README du volet concerné |
| Lancer le développement | `13-execution-agentique/README.md`, puis `lots/lot-0.txt` |
| Mettre en ligne | `12-plans/runbook-deploiement.md`, `12-plans/mise-en-ligne.md`, `11-qualite-tests/recette.md` |
| Chercher une panne | `11-qualite-tests/debogage.md` |

En cas de divergence entre deux fichiers : `00-cadrage/referentiel.yaml` fait foi, et sa section finale `arbitrages` l'emporte sur le reste.

## Les deux maquettes

Ouvrir le fichier dans un navigateur, par un double-clic. Rien à installer, aucun réseau. Les données sont fictives.

| Fichier | Ce qu'il montre |
|---|---|
| [prototypes/cliente.html](prototypes/cliente.html) | L'étape 2 dans un cadre de téléphone : les 4 gabarits, 3 langues, 4 largeurs, 2 scénarios de prix (avec et sans code), les styles, le remerciement, un panneau des règles |
| [prototypes/admin.html](prototypes/admin.html) | L'atelier : vue d'ensemble, offres, présentations, éditeur avec aperçu et conformité, expériences et pilotage, mise en place guidée, réglages, filtre des leads |

Ce sont des maquettes : elles montrent l'intention, pas le rendu final. Les couleurs de la charte y sont approchées (`05-back-office/README.md`).

## Les choix principaux

| Sujet | Choix | Référence |
|---|---|---|
| Forme | Un encadré à cocher dans l'étape 2, après l'adresse, avant le bouton. Décoché par défaut ; aucun réglage ne permet de le précocher | D01 |
| Commande | Une seule commande ; le 2e kit est une ligne de plus, marquée `upsell`, au prix de l'offre | D02 |
| Prix | 59 MAD quand un code promo valide est appliqué au kit, 99 MAD sans code ; deux prix portés par l'offre, choisis par le serveur ; un crédit de fidélité ne compte pas comme un code. Prix de référence affiché : celui que la cliente paie pour son kit (99 ou 199) | AR27, AR28 (remplacent D03), AR19, AR30 |
| Confiance | Le serveur recalcule tout ; un écart donne un refus, puis la commande d'un kit part quand même | D04, AR10 |
| Panier | Le panier du serveur n'est pas modifié dans le navigateur ; le panier affiché et envoyé est calculé par une fonction pure, `composeCart` | D05 |
| Mesure | Bras, vue, coche et commande écrits en base, sur la fiche : les chiffres ne dépendent pas du consentement aux cookies | D06 |
| Tirage | Fait par le serveur à l'entrée de l'étape 2, collant par fiche | AR01, AR24 |
| Témoin | Toujours présent. Après une bascule, 10 % des fiches restent sans carte pour continuer à mesurer | D08 |
| Indicateur | Revenu commandé hors livraison par fiche entrée à l'étape 2. Garde-fou : le taux de commande de l'étape 2 | D09, AR03 |
| Décision | Gagnant à 7 jours pleins et 400 fiches mûres par bras, avec un seuil de probabilité ou de perte attendue. Premier test : parts fixes, décision à la main | AR02, AR22, AR23 |
| Plateformes | Les événements de l'upsell restent internes ; seul l'achat porte la valeur augmentée | D12, AR20 |
| CRM | Aucun champ nouveau : quantité 2, « Pack FemiGlow + Kit duo », montant à jour, mention dans la note | D13, AR08 |
| Sécurité de marche | Deux interrupteurs ; coupé = formulaire identique ; migration qui n'enlève rien, retour arrière sans migration inverse | D16, D07 |
| Voix | Ni exclamation, ni emoji, ni compte à rebours, ni fausse rareté, vouvoiement | D22 |
| Développement | Tests ciblés pendant le développement ; suite complète une fois, avant la fusion | D20 |
| Périmètre | Version 1 : `/kit`, étape 2 version V2, français et arabe. Pas l'ancienne étape 2, pas `/commander`, pas d'offre après la confirmation | référentiel, `perimetre_v1` |

## Ce qui a été vérifié, ce qui ne l'a pas été

Chaque volet a ses deux sections « Vérifié » et « Non vérifié ». Ce tableau reprend l'essentiel, tel que les volets l'écrivent. Pour les volets 04 à 10, il rapporte leurs README ; il n'ajoute aucune vérification.

### Vérifié

| Quoi | Comment | Volet |
|---|---|---|
| État du code existant | Fichiers lus dans l'arbre de travail, références `fichier:ligne` relues | 01, 04, 07, 10 |
| Maquette de la cliente | Chargée hors ligne dans Chrome sans interface, scénario automatique, 0 erreur de script | 04 |
| Maquette de l'atelier | Syntaxe contrôlée, 69 vérifications sous jsdom, sans erreur de script. **Pas ouverte dans un navigateur réel** | 05 |
| Textes de la cliente | Passés par script aux règles de contenu : 0 erreur bloquante | 04 |
| Migration | Jouée deux fois de suite sur PGlite (PostgreSQL 17.5 en WebAssembly) dans un schéma jetable, avec des tables factices ; dix écritures interdites refusées ; requêtes exécutées sur le jeu d'exemple | 06 |
| Les 36 cas de prix | Produits par un calcul, pas saisis à la main | 07 |
| Simulation des expériences | Script exécuté deux fois, mêmes chiffres (graine fixe) | 09 |
| Charges utiles des webhooks | Aucune clé hors du schéma strict (contrôle par script) | 10 |
| Fichiers de données du dossier | YAML et JSON qui se chargent, CSV au bon nombre de colonnes | 04 à 13 |
| Le plan d'exécution | Script `13-execution-agentique/verifier-plan.py` : dépendances sans cycle ; une commande de test ciblée par tâche d'agent, une seule tâche lance la suite complète ; aucune paire de tâches parallèles ne partage un fichier ; arborescence et tâches citent les mêmes 202 fichiers ; les 55 fichiers à modifier existent ; les tests existants à relancer existent | 11, 13 |

### Non vérifié

| Quoi | Conséquence | Qui lève le doute |
|---|---|---|
| **Aucun code du produit n'est écrit ; aucun test, aucun typecheck, aucun serveur n'a tourné.** `apps/web/node_modules` n'existe pas dans cet arbre | Tout ce qui est décrit est une spécification | Les lots 0 à 4 |
| Aucun vrai téléphone, aucun lecteur d'écran, aucun navigateur intégré d'Instagram ou de Facebook. Les hauteurs de l'étape 2 sont estimées | La carte « tient sans défilement » reste à mesurer | Parcours Playwright (UPS-054), recette (UPS-062) |
| L'arabe | Registre aligné sur le site existant : arabe standard adressé à une femme. Deux titres en darija (dont la phrase du brief) servent de bras de test. Tous les textes arabes restent une proposition | Relecture native toujours requise avant la mise en ligne (Q8) |
| Les valeurs de production : prix du kit, valeur de GLOW99, tarifs de livraison, `sell_when_out`, secret du devis, version de PostgreSQL, taille des tables | Les montants du dossier sont ceux du script de données | UPS-061 (`verifier`), vous |
| Le trafic et le taux de commande de l'étape 2 | La simulation suppose 100 à 400 fiches par jour et 57 % ; la durée du test en dépend | Q3, requête fournie |
| Le « lead compté comme achat » chez Meta et Google (trois interrupteurs) | S'il est actif, les plateformes ne voient pas la valeur du 2e kit | Q4, Q14 |
| Ce que Baiti et Trello font d'une commande à 2 kits ; l'étiquette « 2e kit retiré » | Hors dépôt | Essai du palier interne (Q5), Q7 |
| La migration sur un vrai PostgreSQL | Elle n'a tourné que sur PGlite : le conteneur de test était arrêté | UPS-004 si le conteneur démarre ; sinon le déploiement (sauvegarde, plan, migration rejouable) |
| Les diagrammes `.puml` | Pas de PlantUML ici : syntaxe relue, jamais rendue | À l'ouverture dans un outil PlantUML |
| `contrat-api.yaml` | Chargé comme YAML, pas passé dans un validateur OpenAPI | UPS-003 |
| Le pseudo-code TypeScript du moteur | Logique exécutée en Python seulement | UPS-016 à 019 |
| Les échecs de test antérieurs à ce travail | Liste reprise du dossier de l'assistant vocal (même base), non relancée | UPS-059 |
| Les tailles des tâches et le calendrier | Estimations de charge, sans date | Après le lot 0 |
| La migration de la branche vocale (`0089_voice_init`) | Non lue : il faut vérifier qu'elle ne touche pas `orders`, `order_items`, `chat_lead` | Le jour de la fusion |
| La décision ML-1 (recette interne sur une expérience en brouillon) | Prise dans `12-plans/mise-en-ligne.md`, absente du référentiel | Vous |

## Pour démarrer

1. Lire `00-cadrage/questions-ouvertes.md`. Sans avis contraire, les réponses par défaut s'appliquent ; trois points bloquent seulement le lancement du test : l'arabe relu (Q8), l'essai Trello (Q5), l'étiquette Trello (Q7).
2. Ouvrir les deux maquettes.
3. Dire si la décision ML-1 convient (`12-plans/mise-en-ligne.md` §1).
4. Lancer le lot 0 : `13-execution-agentique/README.md`, section « Comment lancer ». Un agent neuf par voie, la consigne `lots/lot-0.txt` telle quelle.
5. En parallèle, de votre côté : la tâche UPS-001 (trafic de l'étape 2, interrupteurs Meta, relecture de l'arabe, étiquette Trello, image de la vignette).

Rien de ce dossier ne touche la production. La première action sur la production est UPS-061, sur votre accord, étape par étape.
