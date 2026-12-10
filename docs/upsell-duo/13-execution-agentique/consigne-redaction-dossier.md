# Consigne commune aux agents qui rédigent le dossier

Dossier : `docs/upsell-duo/` dans l'arbre de travail `/Users/ahmedelazharjebbari/PycharmProjects/Femiglow-upsell` (branche `feat/upsell-duo`, code = production `b51660cb`).

## À lire d'abord, dans cet ordre
1. `00-cadrage/referentiel.yaml` — FAIT FOI : noms de tables, colonnes, routes, événements, fichiers, prix, décisions D01–D22. N'invente aucun nom concurrent ; s'il manque un nom, crée-le dans l'esprit du référentiel et signale-le dans ton rapport.
2. `02-principes/principes.md` et `02-principes/regles.yaml`.
3. `03-propositions/proposition-finale.md`.
4. `01-recherche/cartographie-existant.md` (état du code, fichiers:lignes) et, si utile, `01-recherche/bibliographie.md`.
5. Pour le ton et le format : `docs/kit-etape2-accuse/README.md` et `docs/kolenda/FEMIGLOW-KIT-PLAYBOOK.md` (§2 invariants).

## Règles
- Écris seulement dans les sous-dossiers qui te sont attribués. Ne modifie aucun fichier de code, aucun autre sous-dossier, rien hors de `docs/upsell-duo/`.
- Tu peux lire le code de l'arbre de travail pour vérifier un fait (c'est le code de production). Ne lis jamais un fichier `.env*`. Pas de ssh, pas de serveur, pas de tests, pas de commit.
- Français, phrases courtes, tableaux, concret. Pas de remplissage. Chaque fichier dit ce qu'il décide, pas ce qu'on pourrait faire.
- Format adapté au contenu : `.md` pour l'explication, `.csv` pour les listes longues (séparateur virgule, en-tête, guillemets si besoin), `.yaml` pour la configuration, `.json` pour les exemples de données et les contrats, `.sql` pour la base, `.puml` pour les diagrammes (PlantUML, syntaxe soignée : on ne peut pas les rendre ici), `.html` pour les maquettes, `.txt` pour les consignes d'agent.
- Chaque sous-dossier a un `README.md` court : ce qu'il contient, les décisions, ce qui n'a pas été vérifié.
- Distingue toujours ce qui est constaté dans le code de ce qui est supposé. Aucun chiffre de performance inventé : les valeurs d'exemple sont marquées « exemple ».
- Voix des textes destinés à la cliente : règles C1–C9 et playbook (ni exclamation, ni emoji, vouvoiement).
- Qualité de code visée, à refléter dans les spécifications : modulaire, testable, déboguable (journaux nommés, codes d'erreur), robuste (l'échec de l'upsell ne bloque jamais la commande), coupe-circuit.
- Vérifie ce que tu peux par script : JSON et YAML qui se chargent, CSV au bon nombre de colonnes, HTML sans erreur de script (ouvre-le avec un outil sans réseau si tu en as un, sinon relis-le).

## Rapport final (250 mots au plus)
Fichiers écrits ; décisions prises au-delà du référentiel ; noms ajoutés ; contradictions trouvées avec le référentiel ou le code ; ce qui n'a pas été vérifié.
