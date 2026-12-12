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

## Après le lot 2 (10/12/2026)

Contrôle : typecheck et lint verts ; 4 140 tests ciblés verts sur l'upsell, le tunnel, les webhooks, le suivi ; 1 échec antérieur connu (`event-catalog.checkout.test.ts`, déjà en échec sur `b51660cb`).

| N° | Décision |
|---|---|
| CO-23 | Cumul code promo + crédit de fidélité : la demande de commande ne porte qu'un code ; le cumul n'existe pas dans le produit. Le cas P35 reste un cas de calcul de `composeCart`, pas un parcours. Rien à construire. |
| CO-24 | Langue, appareil et ville ne sont pas rejugés à la commande : le bras écrit sur la fiche et le devis signé suffisent. Accepté. |
| CO-25 | Une fiche déjà affectée peut commander son 2e kit même si l'expérience a été arrêtée entre-temps, tant que son devis est valide (6 h) : on honore ce qui a été montré. Une fiche d'un bras arrêté qui revient ne retrouve pas son encadré : accepté. |
| CO-26 | Fiche dans une expérience, case non cochée : le corps de commande porte `upsell {experimentId, armId}` et `purchase` porte ses trois clés. Voulu : c'est ce qui permet la mesure. « Identique à aujourd'hui » vaut hors expérience (service coupé, tirage sans réponse). |
| CO-27 | `upsellCents` et `itemsCount` de la réponse de commande sont gardés dans la session en mémoire de `src/components/checkout/upsell/client.ts` ; le remerciement (UPS-046) les lit là. |
| CO-28 | Le navigateur ne distingue pas un coupon automatique d'un code promo. Aucun coupon automatique n'est en service (AR31) ; le serveur reste seul juge du prix. Risque noté pour le jour où ce mécanisme serait activé. |
| CO-29 | Admin : la bascule automatique (`auto_switch`) d'une expérience en cours peut être changée (méthode de dépôt à ajouter, lot 3 voie C) ; la part témoin, non (elle changerait le tirage). `rollback` et `declare-winner` avant les seuils exigent un motif : voulu. Une présentation se désigne par son identifiant. L'aperçu rend le contenu résolu en JSON ; c'est l'éditeur qui l'affiche avec les vrais gabarits. |
| CO-30 | Alertes : une par jour, par code et par bras. Plafond de 120 appels du `PATCH …/upsell` par 10 minutes : accepté. Aucun canal d'alerte hors admin en version 1 : les alertes se lisent dans l'atelier ; question posée au propriétaire. |
| CO-31 | Le type de `chat_lead.cart_snapshot` gagne le champ facultatif `kind` sur ses lignes (lot 3, voie C). |
| CO-32 | Le journal `checkout.order.price_mismatch` est déplacé en fin de `contracts.ts` (lot 3, voie C). |

## Après le lot 3 (10/12/2026)

Contrôle : typecheck et lint verts ; 5 759 tests ciblés verts ; 18 échecs dans `src/lib/analytics/insights/{services,exports}.test.ts`, fichiers que ce travail n'a pas touchés (échecs antérieurs connus). Un test du lot 0 devenu faux (« pas d'entrée de menu ») a été mis à jour (`4911f991`).

Passe de finition avant le lot 4 :

| N° | Décision | Qui |
|---|---|---|
| CO-33 | Lecture de droits SANS journal pour l'affichage : `canUpsell(action)` dans `guard.ts` ; `requireUpsell` (qui journalise le refus) reste réservé aux routes et aux actions. Les pages et composants qui s'en servaient pour afficher ou griser passent à `canUpsell`. | Finition serveur |
| CO-34 | `GET /api/admin/upsell/stats` rend aussi, par bras, l'intervalle de l'écart au témoin à 95 % et les diagnostics de `decide` (bras en tête, probabilité, blocages). La lecture commune à `tick.ts` et à la page de détail est extraite dans un module de `src/lib/upsell/experiment/` ; la page ne rejoue plus de tirages. | Finition serveur |
| CO-35 | La route `publish` refuse une `carte_photo` sans image (422, code `upsell_*` existant de validation). Dans `serve.ts`, le bloc `image_alt` de la présentation l'emporte sur le texte alternatif de la médiathèque. | Finition serveur |
| CO-36 | Service coupé ET aucune donnée d'upsell en base : la colonne « Panier », le filtre « avec upsell », les tuiles et les deux marches de l'entonnoir ne s'affichent pas. Les écrans des leads et de l'analytique sont alors ceux d'aujourd'hui (règle G1). Dès qu'une commande avec upsell existe ou que le service est en marche, ils s'affichent. | Finition écrans |
| CO-37 | Vue d'ensemble : bras en tête et alertes A-UPS complètes, d'après CO-34. Assistant : l'étape 4 réutilise le formulaire d'expérience d'UPS-051 ; le premier test proposé est celui de `09-experimentation/premier-test.yaml` (témoin + A, B, C en parts fixes). | Finition écrans |
| CO-38 | `use-upsell.ts` ré-exporte `use-composed-cart.ts` au lieu d'en garder une copie ; `renderBlock` est extrait de `UpsellSlot.tsx` dans un module partagé, importé par `UpsellSlot` et par `PhonePreview`. | Finition écrans |
| CO-39 | « Le kit » d'une offre de départ : la variante du produit `le-kit` lue en base (celle que `/kit` vend), jamais un SKU en dur. | Finition écrans |
| CO-40 | Éléments non faits et NON attendus avant le premier test : saisie semi-automatique des variables, comparaison de versions, courbe du bandit, découpe par période, durée estimée. Ils sont listés dans le compte rendu final. | — |

## Après la revue indépendante (10/12/2026)

Rapport : `12-plans/revue-independante.md` ; suites données constat par constat en fin de ce rapport.

| N° | Décision |
|---|---|
| CO-41 | **Coupe-circuit fermé par défaut — remplace CO-03** (revue B2). Le serveur n'autorise l'upsell QUE si `CHECKOUT_UPSELL` vaut `on`, `true`, `1` ou `yes` (insensible à la casse, espaces ignorés). Variable absente, vide ou inconnue = COUPÉ ; une valeur inconnue laisse le journal `upsell.config.unknown_value` (`readAs: off`). Conséquence garantie par test (`src/lib/upsell/env-absent.pglite.integration.test.ts`) : variable absente, aucune requête sur une table `upsell_*` au rendu de `/kit`, à la commande, au tirage, à la coche ni dans la tâche planifiée. L'ouverture demande d'ajouter `CHECKOUT_UPSELL=on` à l'environnement du serveur puis de redémarrer le service : action du propriétaire (`12-plans/mise-en-ligne.md` §1 bis) ; `bin/deployer-upsell.sh` ne pose pas la variable, `verifier` dit seulement si elle est posée. La ligne `coupe_circuit_serveur` et la décision D16 du référentiel (« défaut : on ») sont remplacées sur ce point. |
