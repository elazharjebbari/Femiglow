# Compte rendu — lot 2, voie C — la cliente (hook, UpsellSlot, envoi de la commande)

Date : 2026-12-10. Arbre : `/Users/ahmedelazharjebbari/PycharmProjects/Femiglow-upsell` (partagé). Branche : `feat/upsell-duo`. Premier et dernier commit : `b5742c78` → `5676e1d3`.

## 1. Résultat en trois lignes

Le hook de la carte, `UpsellSlot` et l'envoi de la commande avec le panier composé sont écrits et testés ; hors expérience, le corps de la commande est celui d'avant, à l'octet.
Rien n'est encore visible : personne ne monte `UpsellServedContext` ni `UpsellSlot` (lot 3), et rien n'a tourné dans un navigateur ni contre la vraie route.
À décider : fiche dans une expérience et case non cochée, la commande porte en plus le bras de la fiche (§5, §8).

## 2. Tâches

| Tâche | État | Commit | Critères vérifiés | Remarque |
|---|---|---|---|---|
| UPS-036 | fait | `b5742c78` | 5 sur 5 | route `PATCH` doublée dans les tests |
| UPS-038 | fait | `3da1494a` | 4 sur 4 | client HTTP réel, `fetch` doublé |
| UPS-037 | fait | `5676e1d3` | 4 sur 4 | hook simulé, gabarits réels |

## 3. Commandes lancées (depuis `apps/web`, après le dernier commit)

| Commande | Résultat |
|---|---|
| `pnpm exec vitest run …/upsell/use-upsell.test.tsx …/state/wizard-store.upsell.test.ts` | 69 réussis, 0 échoué (43 + 26) |
| `pnpm exec vitest run …/upsell/UpsellSlot.test.tsx` | 29 réussis, 0 échoué |
| `pnpm exec vitest run` des 5 fichiers de UPS-038 | 65 réussis, 0 échoué (dont 26 nouveaux) |
| Les 7 cas « identique » de UPS-038 rejoués sur `use-wizard-mutations.ts` d'AVANT la tâche (fichier remis ensuite, contrôlé par `cmp`) | 7 réussis : les corps et événements de référence sont bien ceux d'aujourd'hui |
| `pnpm exec eslint` sur mes 7 fichiers | 0 erreur ; 1 avertissement antérieur (`use-wizard-mutations.ts`, dépendances `leadDraft`, présent sur `HEAD` avant la tâche) |
| `tsc` restreint à mes fichiers (configuration temporaire hors dépôt) | aucune erreur dans mes fichiers |
| `pnpm typecheck`, `pnpm lint` complets | non lancés (décision du chef d'orchestre) |

La suite complète a-t-elle été lancée ? **non**.

## 4. Ce qui n'a PAS été vérifié

- Aucun navigateur : ni le repli et l'ouverture (240 ms), ni l'anneau de focus (4 px de marge ajoutés autour de la carte ouverte, à l'œil seulement dans le code), ni l'arabe.
- `IntersectionObserver` réel, hauteur du clavier (`visualViewport`), `keepalive` sur `pagehide` : simulés dans jsdom.
- La vraie route `PATCH …/upsell` (voie B) et la vraie route de commande : doublées. Leur forme a été relue, pas appelée.
- Aucun lecteur d'écran. `jest-axe` passe sur la carte au repos et cochée (sans contraste).
- Le cas « sélection d'une visite précédente + nouveau tirage qui répond un autre bras non témoin » : couvert pour le témoin seulement.

## 5. Écarts avec le dossier

| Document | Ce qu'il dit | Ce que le code montre | Ce qui a été fait |
|---|---|---|---|
| Consigne du chef d'orchestre | sans 2e kit coché : corps et événements strictement ceux d'aujourd'hui | `parcours.md` P1, `contrat-api.yaml`, `evenements.csv` : une fiche dans une expérience envoie `upsell {experimentId, armId}` et `purchase` porte trois clés, témoin compris | Hors expérience (service coupé, tirage sans réponse) : identique à l'octet. Dans une expérience, case non cochée : mêmes clés, même ordre, plus `upsell` en dernière clé et les trois clés de `purchase` |
| CO-19 | le store porte `upsell.armId` | le store refuse une sélection sans offre : le bras témoin n'y entre pas | état de la visite en mémoire dans `client.ts` (bras reçu, issue du tirage, refus, carte bloquée) |
| `qualite-code.md` D8 | `use-upsell.ts` seul appelle `composeCart` | l'envoi de la commande (`lib/`) doit appliquer la même règle | une seule fonction, `composeLiveCart` dans `client.ts`, appelée par le hook et par la commande |
| `qualite-code.md` §4 | journaux du navigateur par le canal existant | le formulaire n'en a pas ; `no-console` n'admet que `warn` et `error` | `console.warn` / `console.error` avec le nom du journal ; `upsell.media_failed` (info) écrit en avertissement |
| `composants.md` §3 | `useUpsell(placement)` | sans `IntersectionObserver`, l'exposition se compte « à l'ouverture » : le hook doit la connaître | second argument facultatif `{ open }` |
| `composants.md` §3 | le hook journalise `upsell.line_refused` | le composant peut être démonté avant | journal écrit par `signalUpsellLineRefused`, appelé par la commande |
| AR24 / E22 | sans réponse en 1,5 s : pas de carte ; au rechargement : carte dans l'état laissé | les deux se croisent pour une fiche qui a déjà reçu son bras | une sélection persistée qui concorde avec ce que la page sert s'affiche tout de suite et survit à un tirage sans réponse ; le serveur garde le dernier mot s'il répond |
| AR01 | tirage à l'entrée de l'étape 2 | la fiche est créée en tâche de fond | attente de l'écriture de la fiche (1,5 s au plus), puis 1,5 s pour le tirage |
| AR21 | `?upsell=<clé>` | la voie B le lit côté serveur (`served.forcedArmKey`) | le hook renvoie cette clé, il ne lit pas l'adresse |
| `erreurs.csv` | 429 et `storage_error` : nouvel essai au prochain changement | `etats-ecran.csv` E13 et le critère : 2 nouveaux essais | 429 : 2 essais ; `storage_error` (réponse 200) : pas d'essai |
| `idempotence-doublons.md` §3 | le renvoi sans 2e kit garde la clé | critère de UPS-038 : clé neuve | clé neuve |
| `compose-cart.md` §3 | panier composé envoyé avec la fiche à l'étape 1 | hors des critères de UPS-038 | fait : au retour à l'étape 1 avec le 2e kit coché ; `lead_capture` garde la valeur d'un kit |
| `accessibilite.md` §2 | annonce « … Total à la réception : 178 MAD. » | aucun texte ne fournit le séparateur | « : » précédé d'une espace en français, sans espace sinon, écrit dans le hook |

## 6. Fichiers touchés hors des listes

Aucun. `client.ts` importe `UpsellServed` (ajout de la voie B à `contracts.ts`, CO-08).

## 7. Noms ajoutés

| Nom | Nature | Pourquoi le référentiel ne suffisait pas |
|---|---|---|
| `UpsellServedContext` | contexte React (`client.ts`) | la forme passée au formulaire existe (CO-08), pas le moyen ; à monter au lot 3 |
| `patchUpsellState`, `UpsellStateSync` | fonction, classe | appel de la route, file d'un seul état |
| `composeLiveCart`, `resolveLiveUpsell`, `resolveUpsellTarget`, `readUpsellOrderRef` | fonctions | règle unique « la carte est-elle affichable » |
| `getUpsellSession`, `markUpsellAssigned`, `markUpsellAssignOff`, `blockUpsell`, `signalUpsellLineRefused`, `resetUpsellSession` | état de la visite | voir CO-19 ci-dessus ; `getUpsellSession().refusal` sert au remerciement (AR10) |
| `logUpsellClient` | fonction | journal du navigateur |
| `priceCase`, `exposed` dans `UpsellView` ; `data-upsell-price` | champs, attribut | E16, `data-upsell-viewed` |

## 8. Questions pour le propriétaire

1. Fiche dans une expérience, case non cochée : garde-t-on le bras dans la commande et les trois clés de `purchase` (dossier), ou rien du tout (consigne) ?
2. Le remerciement (lot 3) a besoin de `upsellCents` et `itemsCount` de la réponse : le store ne les garde pas. Les ajouter au store, ou à l'état de la visite ?
3. Un coupon d'accueil automatique, s'il était activé, serait vu comme un code promo par le navigateur (AR31) : rien ne les distingue dans le store.
