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
