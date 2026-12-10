# Compte rendu — lot 4, voie A — parcours de bout en bout (UPS-057, UPS-054, UPS-055)

Date : 2026-12-10. Arbre : `/Users/ahmedelazharjebbari/PycharmProjects/Femiglow-upsell`. Branche : `feat/upsell-duo`. Premier et dernier commit : `12658b07` → `d9f3beff` (plus le commit de ce compte rendu).

## 1. Résultat en trois lignes

Les deux parcours passent dans un vrai navigateur (Chromium), sur un serveur local et sur la vraie base PostgreSQL de test : 12 tests côté cliente, 4 côté atelier (plus la connexion). Deux défauts trouvés à l'écran sont corrigés (fondu de la coche, aperçu de l'éditeur qui perdait ses styles). Restent à trancher : la carte cachée sous la barre dans le panneau à 360 × 640, `carte_photo` en arabe trop haute de 3 px, le remerciement d'un doublon.

## 2. Tâches

| Tâche | État | Commit | Critères vérifiés | Remarque |
|---|---|---|---|---|
| UPS-057 | fait | aucun (rien à modifier) | 3 sur 3 | 3 265 réussis ; 2 échecs, voir §3 |
| UPS-054 | fait | `4cbc0d74`, `12658b07` | 5 sur 5, le premier avec une réserve | « Identique avec et sans le code de l'upsell » : comparé entre service coupé et fiche du témoin, pas contre `b51660cb` (§4) |
| UPS-055 | fait | `d9f3beff`, `650f1604` | 3 sur 3 | E2E-09 (compte `editor`) non couvert |
| UPS-058, UPS-059 | à faire | — | — | Hors de la consigne reçue |

## 3. Commandes lancées

| Commande | Résultat | Extrait |
|---|---|---|
| `test_cible` de UPS-057 (vitest, 12 chemins) | 3 265 réussis, 2 échoués, 20 sautés, 4 erreurs non rattrapées | `event-catalog.checkout.test.ts` (1) et les 4 erreurs de `AddressStep.tracking.test.tsx` : antérieurs, connus. `AddressStepV2.upsell.test.tsx` « fiche du témoin » : échec pendant que Next compilait sur le même poste ; relancé seul : 31 sur 31 |
| `playwright test e2e/upsell-step2.spec.ts --project=chromium --no-deps` | 12 réussis sur 12 (5 min 12) | serveur local 3220, base de test |
| `playwright test e2e/upsell-admin.spec.ts --project=chromium` | 5 réussis sur 5 (dont `setup`) | deux passages complets verts |
| `vitest run src/components/checkout/upsell/templates` | 118 réussis | après le fondu |
| `vitest run` `PhonePreview.styles.test.ts`, `PresentationEditor.test.tsx`, `render-block.test.tsx` | 3 + 46 + 4 réussis | après la correction de l'aperçu |
| `eslint` et `tsc --strict` sur mes fichiers | verts | |
| `pnpm typecheck`, `pnpm lint` complets | non lancés | règle du chef d'orchestre |

La suite complète a-t-elle été lancée ? **non** (attendu).

### Ce qui est prouvé dans le navigateur et en base

- **Service coupé** (`upsell_settings.enabled = false`) : `/kit` et `/ar/kit` sans nœud ni classe de carte, aucune requête `…/upsell`, `?upsell=a` sans effet ; commande d'un kit : une ligne `main`, `upsell_cents = 0`, pas d'affectation, `upsell_state` nul.
- **Témoin** : même arbre des rôles que service coupé (fichier `captures/coupe-fr-etape2-roles.txt`) ; commande liée à l'affectation (`order_net_cents = 19900`).
- **Carte** : repliée et hors de l'arbre d'accessibilité avant la ville, ouverte dès la ville, jamais cochée d'avance. Sans code : +99, 199 barré, total 234 → 333 MAD (298 + 35 de livraison), retour à 234 à la décoche. Avec `?code=GLOW99` : +59, 99 barré, 134 → 193 (158 + 35). Code saisi à l'étape 2, case cochée : prix et total suivent, case toujours cochée.
- **Commande à 2 kits** : une commande, deux lignes dont une `line_kind = 'upsell'` (5900 avec code, 9900 sans ; `compare_at` = prix net du kit payé), `orders.upsell_cents`, `orders.upsell_arm_id`, affectation liée (`selected_final`, `order_net_cents` 15800 ou 29800), remerciement « 2 kits · 298 MAD + livraison ».
- **D15** : même téléphone, même kit, quelques secondes après : même commande, toujours deux lignes.
- **Route de la coche en panne** : la commande passe avec le 2e kit.
- **Arabe** : direction `rtl`, montants dans `<bdi dir="ltr">`, « +59 درهم » : boîte du « + » à gauche du 59, « درهم » à droite du nombre ; idem prix barré et total de la carte ; aucun débordement à 360 px. La ligne existante « الرمز GLOW99: −100 درهم » a bien son « − » à gauche du 100.
- **axe**, étape 2 avec la carte cochée, français et arabe : aucune violation sérieuse ou critique.
- **Atelier** : assistant jusqu'au lancement (expérience `running`, offre `active`, service en marche, parts = 10 000, lignes d'audit) ; « ! » : champ en erreur, « Publier » grisé, `POST …/publish` 422 `upsell_content_lint_failed`, présentation restée en brouillon ; vue d'ensemble, détail, liste des leads (colonne « Panier », pastille « Duo »), fiche (« dont 2e kit : 99.00 MAD · Unités : 2 », consigne d'appel) ; interrupteur coupé dans l'admin : `/kit` sans carte ni requête.
- **Aperçu de l'éditeur** : cadre `srcdoc` de 270 px accepté par la CSP (aucun refus en console), 3 feuilles recopiées, police Inter chargée, fond sable, rayon 12 px, carte de 76 px ; « Hauteur repliée : 76 px sur 76 » est la hauteur réellement mesurée.
- **Envois** : aucun fichier `.env*` dans cet arbre, aucun point de webhook ni fournisseur de suivi dans la base de test ; journal `outbound.webhook.order.dispatch_result status=disabled` ; `webhook_deliveries` et `outbound_webhook_log` à 0 après les passages ; toute requête du navigateur hors du poste était coupée.

### Mesures A3 (360 × 640, clavier fermé, `captures/mesures-a3.json`)

| Gabarit | Hauteur de la carte | Plafond | De la ligne d'avancement au bas de la carte | Place entre l'en-tête et la barre | Tient |
|---|---|---|---|---|---|
| `carte_case` fr (avec ou sans code, cochée ou non) | 76 px | 76 | 395,1 | 409,7 | oui, 14,6 px de marge |
| `carte_photo` fr | 86 px | 88 | 405,1 | 409,7 | oui, 4,6 px |
| `ligne_discrete` fr | 56 px | 76 | 375,1 | 409,7 | oui |
| `bascule_duo` fr | 75 px | 76 | 394,1 | 409,7 | oui |
| `carte_case` ar | 76 px | 76 | 400,3 | 407,1 | oui, 6,8 px |
| `carte_photo` ar | 86 px | 88 | 410,3 | 407,1 | **non, 3,2 px de trop** |
| `ligne_discrete` ar / `bascule_duo` ar | 56 / 75 px | 76 | 380,3 / 399,3 | 407,1 | oui |
| Panneau, `carte_case` fr | 76 px (312 de large) | 76 | — | — | **non : la carte s'ouvre sous la barre d'action, le panneau défile de 173 px** |

Largeur de la carte : 270 px en mode page. La coche ne change pas la hauteur. Aucun défilement horizontal. En mode page, la carte entière est visible au-dessus de la barre dès la ville choisie, dans les 16 cas français et les 7 cas arabes. Fondu de la coche : 0 de recouvrement, fini en 255 ms ; mouvement réduit : immédiat.

## 4. Ce qui n'a PAS été vérifié

- `CHECKOUT_UPSELL=off` dans le navigateur : seul l'interrupteur de l'admin a été joué (un redémarrage du serveur aurait été nécessaire).
- « Identique à aujourd'hui » contre le code de `b51660cb` dans un navigateur : pas de second serveur (disque, un seul serveur à la fois). Les tests jsdom du lot 3 font cette comparaison.
- Le retrait d'un code promo à l'étape 2 : l'interface n'offre aucun moyen de le retirer une fois appliqué (le champ disparaît). Couvert sous jsdom seulement.
- Clavier virtuel, navigateurs intégrés d'Instagram et de Facebook, vrai téléphone, lecteur d'écran.
- A3 en mode panneau pour les trois autres gabarits et en arabe ; l'anglais.
- Tirage au hasard (tous les parcours forcent le bras par `?upsell=`, lignes `forced`, hors statistiques) : les chiffres de la vue d'ensemble et du détail sont donc restés vides ; `tick`, bascule, alertes chiffrées non joués.
- E2E-09 (rôle `editor`), image du bras B dans l'assistant (médiathèque), éditeur d'offre hors assistant.
- CO-22 : les transactions des dépôts ont tourné sur postgres-js contre le vrai PostgreSQL (assistant, affectations, commandes) ; `neon-http` non essayé.
- Aucun envoi réel à Baiti, Trello ou Meta (voulu).

## 5. Écarts avec le dossier

| Document | Ce qu'il dit | Ce que le code montre | Ce qui a été fait |
|---|---|---|---|
| `integration-etape2.md` §4 | A3 à mesurer en page et en panneau | Panneau : carte sous la barre à l'ouverture | Mesuré, non tranché (question 1) |
| `idempotence-doublons.md` §2 | « La réponse dit la vérité », le remerciement s'appuie dessus | Doublon d'une commande à 2 kits, case non cochée à la 2e visite : la réponse porte bien 2 kits, mais le remerciement n'affiche pas « 2 kits » et le récapitulatif montre 234 MAD (il exige une ligne d'upsell dans le panier du navigateur) | Décrit (question 3) |
| consigne du lot | « code saisi ou retiré à l'étape 2 » | Aucun chemin d'interface pour retirer un code promo | Saisie testée ; retrait noté non vérifiable |
| `gabarits.md` | fondu des deux textes | Fondu croisé : deux titres lisibles l'un sur l'autre pendant 240 ms | Corrigé (`12658b07`) |

Constats antérieurs à l'upsell, non corrigés : `/kit` échoue à l'hydratation en développement (styles du panneau ; corrigé sur la branche vocale par `9917d246`) ; axe sur la page `/kit` entière relève 3 règles sérieuses hors du formulaire (barre d'achat rapide `aria-hidden` avec bouton, contraste, zones défilantes). GLOW99 est expiré dans la base de test depuis le 30/11 : le helper le prolonge puis le remet.

En développement, une compilation à la demande peut dépasser les deux délais de 1 500 ms (lecture à la page, tirage du bras) : la fiche reste alors sans carte et hors expérience, comme prévu. Vu deux fois (`upsell.serve.failed step=timeout`). Les parcours réveillent les routes et rechargent ; à surveiller en production par ce journal.

## 6. Fichiers touchés hors des listes

| Fichier | Tâche | Pourquoi |
|---|---|---|
| `src/components/checkout/upsell/upsell.css`, `templates/CarteCase.test.tsx` | UPS-054 | Fondu simple, demandé par le chef d'orchestre après lecture d'une capture |
| `src/components/admin/upsell/PhonePreview.tsx`, `PhonePreview.styles.test.ts` (créé) | UPS-055 | Défaut d'intégration vu dans le navigateur : l'aperçu perdait ses styles et annonçait 95 px |
| `docs/upsell-duo/12-plans/captures/` (47 fichiers) | UPS-054, UPS-055 | Demandé par la consigne |

## 7. Noms ajoutés

| Nom | Nature | Pourquoi le référentiel ne suffisait pas |
|---|---|---|
| `mirrorStyles` (export) | fonction de `PhonePreview.tsx` | Exportée pour son test |
| `e2e-duo`, `e2e-parcours`, bras `temoin`, `a` à `d` | données posées puis retirées par `e2e/_helpers/upsell.ts` | Un bras par gabarit pour la mesure |
| `~/femiglow-upsell-local/config.sh` (mode 600, hors dépôt) | valeurs de test générées | Compte admin de test `e2e-upsell-…@femiglow.local`, resté dans la base de test avec 33 lignes d'audit `upsell.*` |

## 8. Questions pour le propriétaire

1. Panneau à 360 × 640 : la carte s'ouvre sous la barre d'action, la cliente doit faire défiler. Faire défiler le panneau à l'ouverture de la carte, ou masquer la réassurance de la barre comme le prévoit l'ordre des renoncements ?
2. `carte_photo` en arabe dépasse de 3,2 px en mode page (la ligne d'avancement passe sous l'en-tête ; la carte reste visible en entier). Accepté, ou ce gabarit est-il écarté en arabe ?
3. Doublon d'une commande à 2 kits repassée sans cocher : le remerciement doit-il dire « 2 kits · … » d'après la réponse du serveur ?
4. Réglages : « Coupe-circuit du serveur (CHECKOUT_UPSELL) : actif » s'affiche quand le service est permis. Le mot « actif » peut se lire à l'envers ; le reformuler ?
5. Total barré de la barre avec 2 kits : 423 MAD sans code, 333 avec (déjà posé au lot 3).
