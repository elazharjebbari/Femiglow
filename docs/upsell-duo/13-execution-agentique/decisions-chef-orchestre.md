# Décisions du chef d'orchestre en cours d'exécution

Elles complètent `00-cadrage/referentiel.yaml`. À lire par tout agent après `note-arbre-unique.md`.

## Organisation (valable pour tous les lots)

- **Pas de `pnpm typecheck` ni de `pnpm lint` complets par les agents** : ils prennent 4 minutes chacun et plusieurs agents tournent en même temps. Chaque agent lance ses tests ciblés et `pnpm exec eslint <ses fichiers>`. Le chef d'orchestre lance typecheck et lint une fois au contrôle du lot et renvoie les erreurs à la voie concernée. Écrivez donc du TypeScript strict et relisez vos types.
- `contracts.ts` : un nom de journal ou un type manquant peut y être ajouté par la tâche qui en a besoin, en fin de fichier, dans son propre commit, en le signalant dans le compte rendu. Ne jamais modifier ni renommer l'existant.

## Après le lot 0 (10/12/2026)

| N° | Décision |
|---|---|
| CO-01 | `upsell.viewSent` n'est pas ajouté au store. Le marqueur `exposed` suffit : `upsell_view` est émis quand `exposed` passe de faux à vrai, une fois par fiche. |
| CO-02 | `upsellCents` et `itemsCount` restent dans la réponse de commande (facultatifs), comme le prévoit le référentiel. |
| CO-03 | Le coupe-circuit `CHECKOUT_UPSELL` coupe pour `off`, `false`, `0`, `no` (insensible à la casse). Toute autre valeur inconnue laisse en service, avec le journal `upsell.config.unknown_value`. À corriger dans `src/lib/upsell/config.ts` (lot 1, voie D). |
| CO-04 | En `compareAtSource = main_net`, le prix de référence n'est pas stocké : il est calculé (prix net du kit payé : 99 avec code, 199 sans). La contrainte « référence strictement supérieure au prix » ne vaut qu'en `fixed`. `exemples.json` et les données d'exemple ne doivent pas porter de référence figée en `main_net`. |
| CO-05 | La sélection porte trois booléens, dont `promoCodeApplied` (AR28, AR31). `compose-cart.md` est en retard sur ce point : le code fait foi. |
| CO-06 | Actions du `PATCH …/upsell` : `assign` et `state`, comme dans `contrat-api.yaml`. `arborescence.txt` est en retard. |
| CO-07 | `src/lib/upsell/admin/guard.ts` est rebranché sur `contracts.ts` (constantes locales supprimées) ; le journal `upsell.admin.rbac_unreadable` est gardé. Lot 1, voie D. |
| CO-08 | La forme de ce que la page passe au formulaire (expérience servie, présentations, devis) sera ajoutée à `contracts.ts` par la tâche du lot 2 qui écrit `serve.ts`. |
| CO-09 | `getAdminRole` rend `superadmin` quand la base ne répond pas ou que le rôle est vide : comportement antérieur à ce travail, laissé tel quel, signalé au propriétaire. |

## Après le lot 1 (10/12/2026)

| N° | Décision |
|---|---|
| CO-10 | Moteur : plusieurs bras au-delà du seuil de pause dans un même passage sont tous mis en pause. Si le dernier encadré est en pause, l'expérience passe en pause et le témoin seul est servi. Un bras en tête sous 400 fiches mûres est « respecté » pour le garde-fou (il ne peut de toute façon pas gagner avant 400). `test_size_per_arm` absent : 400. Égalité : témoin d'abord, puis clé croissante. Confirmé. |
| CO-11 | AR01 « hasard cryptographique » : c'est l'appelant (`assignment.ts`, lot 2) qui fournit à `allocate` une graine tirée par `crypto.randomUUID()` ou équivalent ; `allocate` reste pur. |
| CO-12 | Les alertes sont rendues par `decide` tant que la condition tient ; c'est `tick.ts` qui n'en journalise qu'une par jour et par code. |
| CO-13 | La ligne du 2e kit ne porte pas de prix barré dans le récapitulatif. Le prix barré n'existe que dans la carte (`resolveUpsellReference`). |
| CO-14 | Une fiche affichée en anglais voit l'offre (textes anglais) : pour l'éligibilité, `en` vaut `fr`, comme à l'envoi de la commande. À corriger dans `eligibility.ts` par la voie B du lot 2 (UPS-031), avec son test. |
| CO-15 | Règles de forme mesurées : D3 et D4 sont garanties par les gabarits et la liste fermée de styles (tests de gabarit) ; A3 (hauteur) est mesurée dans l'aperçu de l'éditeur (lot 3) ; D9 (image) est contrôlée à l'envoi de l'image dans l'éditeur (lot 3). `content-lint` n'a pas à les porter. |
| CO-16 | Clé d'offre, de présentation ou d'expérience déjà prise : 409 `upsell_key_taken`. À ajouter en fin de `contracts.ts` par la voie D du lot 2. |
| CO-17 | Pas de colonne « reprise » sur `upsell_assignment` : le contrôle de répartition porte sur toutes les fiches affectées non forcées. |
| CO-18 | Le lancement est refusé si le témoin pèse moins que la part témoin, y compris pour le premier test. Voulu. |
| CO-19 | `upsellArmId` n'entre pas dans le contexte du formulaire : le store porte déjà `upsell.armId`. |
| CO-20 | Hauteur de `carte_case` : le cas « sans code » mesure 95 px au lieu de 76 parce que la ligne de prix passe sur deux lignes. Correction : le prix de référence s'affiche comme un prix barré seul (« +99 MAD ~~199 MAD~~ ») ; les mots « au lieu de » restent dans le texte mais ne sont lus que par les lecteurs d'écran (`sr-only`). Vaut pour les quatre gabarits et les trois langues. Objectif : 76 px (88 pour `carte_photo`) dans les six cas (fr, ar, en × avec et sans code). |
| CO-21 | Un montant qui ne tombe pas sur un centime entier n'est pas affiché : voulu. |
| CO-22 | Pilote de base : les dépôts ouvrent des transactions. La production utilise postgres-js (transactions disponibles). Si un environnement utilisait `neon-http`, les écritures groupées échoueraient : à vérifier au lot 4 avec la vraie base de test. |
