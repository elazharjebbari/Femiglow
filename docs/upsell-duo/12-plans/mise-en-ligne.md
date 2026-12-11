# Mise en ligne : ouverture par paliers

Le code arrive en production **coupé**. On ouvre ensuite par paliers, chacun avec ce qu'on regarde, ce qui l'arrête, et comment on revient. Déploiement lui-même : [runbook-deploiement.md](runbook-deploiement.md).

Toutes les actions de ce fichier sont faites par le propriétaire, ou par un agent **sur son accord explicite, étape par étape**.

## 1. Les paliers

| Palier | État | Qui voit la carte | Durée | Tâche |
|---|---|---|---|---|
| P0 | Déployé, **service coupé deux fois** : variable `CHECKOUT_UPSELL` absente de l'environnement du serveur (coupe-circuit fermé par défaut, CO-41 : l'upsell ne lit alors rien en base) et `upsell_settings.enabled = false` | Personne. Formulaire identique à aujourd'hui | 24 h au moins | UPS-061 |
| P1 | **Interne** : le propriétaire a ajouté `CHECKOUT_UPSELL=on` à l'environnement du serveur et redémarré le service (§1 bis), puis ouvert l'interrupteur de l'admin ; expérience du premier test créée et laissée **en brouillon** | Seulement qui ouvre un **lien de recette signé** `/kit?upsell=<clé de bras>&k=<jeton>`, copié dans l'atelier (détail de l'expérience, « Copier le lien de recette », droit `write`) | Le temps de la recette (un à deux jours) | UPS-062 |
| P2 | **Premier test** : parts fixes, témoin, `auto_switch` à faux, décision à la main (Q9, AR23) | Les fiches tirées dans un bras A, B ou C ; le témoin ne voit rien | 7 jours pleins au moins, 42 au plus | UPS-063 |
| P3 | **Décision à 7 jours** : gagnant déclaré à la main, test prolongé, ou arrêt | Après bascule : le gagnant, moins la part témoin gardée (10 %) | — | UPS-064 |
| P4 | **Bilan livraison à 14 jours** après la décision : K07 et K08 relevés dans Trello | Inchangé | — | UPS-065 |

### 1 bis. Ouvrir le coupe-circuit du serveur (revue B2, décision CO-41)

Le serveur n'autorise l'upsell **que** si `CHECKOUT_UPSELL` vaut `on`, `true`, `1` ou `yes` (casse indifférente). Variable absente, vide ou mal écrite : coupé, sans aucune lecture en base pour l'upsell (rendu de `/kit`, commande, renvoi de l'étape 1, tâche planifiée). Une valeur inconnue laisse en plus le journal `upsell.config.unknown_value`.

Ouvrir est une **action du propriétaire, sur le serveur** ; ni un agent, ni `bin/deployer-upsell.sh` ne la font :

1. ajouter la ligne `CHECKOUT_UPSELL=on` à l'environnement du service (là où sont déjà les autres variables de `src/lib/env.ts`) ;
2. redémarrer le service `femiglow` (la variable est lue une fois, au démarrage) ;
3. constater : `bash bin/deployer-upsell.sh verifier` écrit « variable CHECKOUT_UPSELL posée : … = oui » (présence seulement, la valeur n'est pas affichée), et `/admin/upsell/settings` écrit « Variable du serveur (CHECKOUT_UPSELL) : service autorisé » ;
4. alors seulement, ouvrir l'interrupteur de l'admin.

Tant que la variable n'est pas posée, l'interrupteur de l'admin n'a aucun effet : un compte d'admin ne peut pas ouvrir le service à lui seul.

### Décision ML-1, prise ici : la recette interne se fait sur un brouillon

L'arbitrage AR21 dit : `?upsell=<clé de bras>` force un bras, et il est ignoré quand le service est coupé. `09-experimentation/moteur.md` ne force un bras que sur une expérience **servie**. Or au palier P1 aucune expérience ne doit être servie au public.

Règle retenue : service en marche et aucune expérience servie sur l'emplacement, un **lien de recette signé** désigne un bras de l'expérience **en brouillon** la plus récente de cet emplacement, si ses présentations sont publiées et son offre active. Sans lien signé, rien n'est servi. La fiche est marquée `forced` : hors statistiques. Portée par UPS-031 et UPS-032.

**Modifiée le 10/12/2026 après la revue indépendante (constat I3) : le forçage est signé.** `?upsell=<clé>` seul ne force plus rien (`?upsell=off`, lui, reste permis à tous : il masque la carte). Le lien de recette est `?upsell=<clé>&k=<jeton>` ; le jeton est un HMAC de la clé de bras, dans son expérience, par le secret du devis de prix (`PRICE_QUOTE_SECRET`), vérifié en temps constant au rendu de la page et au tirage (`PATCH …/upsell`). Sans secret sur le serveur : aucun forçage. Les liens se copient dans l'atelier, détail de l'expérience, un bouton « Copier le lien de recette » par bras, pour un compte qui a `upsell: write`. Un lien de recette ne réécrit jamais le bras d'une fiche déjà tirée au sort (une fiche du témoin reste au témoin, AR01) ; seule une fiche de recette, déjà forcée, peut changer de bras par un autre lien.

La conséquence acceptée à l'origine (« quelqu'un qui devine `?upsell=a` voit l'offre ») ne tient plus : il faut le lien. Un lien de recette qui fuit (recopié dans une publicité) reste utilisable par qui l'a, pour cette expérience seulement : ne pas le diffuser ; changer de secret l'invalide, avec les devis en cours.

Si cette règle est refusée : la recette interne se fait sur un serveur local seulement, et P2 commence sans essai en production. Non recommandé : l'essai Baiti et Trello (Q5) demande la production.

### 1 ter. Avant d'ouvrir le service à un autre compte que le propriétaire

Deux constats de la revue indépendante (`revue-independante.md`, I2 et I7) ne sont **pas** corrigés par cette branche. Ils ne gênent pas la recette du propriétaire seul ; ils doivent être levés, ou acceptés par écrit, avant qu'un autre compte d'admin travaille dans l'atelier.

| Constat | Ce qui se passe aujourd'hui | Ce qu'il faut faire avant |
|---|---|---|
| **I2 — tout admin connecté est `superadmin`** (antérieur à l'upsell : coupons, pages légales) | `getAdminRole` (`src/lib/legal/permissions.ts`) rend `superadmin` quand `admin_users.role` est vide, quand la colonne n'existe pas (aucune migration du dépôt ne l'ajoute) et quand la lecture échoue (décision CO-09). Les droits `upsell` (`read`, `write`, `publish`, `delete`, D17) ne filtrent donc rien : n'importe quel compte d'admin peut ouvrir l'interrupteur, lancer ou arrêter une expérience, changer le prix d'une offre, supprimer. La variable `CHECKOUT_UPSELL` (§1 bis) reste la seule barrière qu'un compte d'admin ne lève pas. | Soit ajouter la colonne `role` et donner à chaque compte son rôle, et lire un rôle inconnu ou illisible comme `viewer` pour l'upsell ; soit acter par écrit que tous les comptes d'admin ont tous les droits sur l'upsell. Décision du propriétaire. |
| **I7 — contrôle de même origine des routes d'admin** | `checkSameOrigin` (`src/lib/legal/csrf.ts`) refuse (403) toute écriture dont l'en-tête `Origin` n'est pas exactement `NEXT_PUBLIC_SITE_URL`. L'admin est servi sur `admin.femiglow-maroc.com` ; si `NEXT_PUBLIC_SITE_URL` désigne le site public, toutes les écritures de l'atelier (offre, présentation, expérience, réglages, interrupteur) répondraient 403. Sans effet sur les clientes. **Constaté sur le poste le 11/12/2026** : sans `NEXT_PUBLIC_SITE_URL`, `env.ts` lui donne la valeur `http://localhost:3000` ; un serveur local servi sur `127.0.0.1:3220` refusait donc l'enregistrement d'une offre (`POST /api/admin/upsell/offers` 403), et l'atelier affichait « Votre rôle ne permet pas cette action. », message trompeur (c'est l'origine qui est refusée, pas le rôle). Avec `NEXT_PUBLIC_SITE_URL=http://127.0.0.1:3220`, le parcours de l'atelier passe. Non essayé sur l'hôte réel. | À essayer au palier P1, sur `admin.femiglow-maroc.com` : enregistrer un réglage sans effet (par exemple la part témoin par défaut, remise ensuite) et constater 200 et une ligne d'audit. En cas de 403 `origin_mismatch` : rien n'est cassé côté cliente ; corriger le contrôle (liste des origines admises) dans une tâche dédiée avant d'aller plus loin. |

## 2. Avant d'ouvrir chaque palier

| Palier | À constater avant |
|---|---|
| P0 | UPS-059 vert ; UPS-060 fait ; sauvegarde de la base ; une seule migration en attente |
| P1 | `CHECKOUT_UPSELL=on` posée par le propriétaire et service redémarré (§1 bis) ; 24 h de P0 sans anomalie : nombre de commandes du jour dans la norme, aucun journal `upsell.*` (le service est coupé, il ne doit rien écrire) ; matrice des droits enregistrée complétée de la ressource `upsell` (`05-back-office/roles.md` §7) |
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
| 2 | Retirer la ligne `CHECKOUT_UPSELL=on` de l'environnement du serveur (ou écrire `CHECKOUT_UPSELL=off` ; toute valeur autre que `on`, `true`, `1`, `yes` coupe, une faute de frappe aussi), puis redémarrage du service | Même effet que 1, sans l'admin ni la base : plus aucune lecture en base pour l'upsell | Un redémarrage | Propriétaire, sur le serveur |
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
- L'ouverture (§1 bis) et le niveau 2 du retour arrière supposent que le service relit ses variables au redémarrage, comme les autres variables de `src/lib/env.ts`. Non essayé. L'endroit où le service `femiglow` prend ses variables (unité systemd, fichier d'environnement) n'a pas été lu : c'est le propriétaire qui le sait.
- Le libellé des réglages de l'atelier dit « La variable du serveur (CHECKOUT_UPSELL) est sur off » quand le serveur coupe ; depuis CO-41 c'est aussi le cas quand la variable est simplement absente. Libellé à reformuler (« n'autorise pas le service »), non modifié ici.
- La décision ML-1 n'est pas dans le référentiel : à valider. L'arbitrage AR21 du référentiel (« `?upsell=<clé de bras>` ») est précisé par le forçage signé (revue I3) : le référentiel n'a pas été retouché.
- Les parcours Playwright qui choisissent un bras par l'adresse doivent passer par `recipeQuery()` (`e2e/_helpers/upsell.ts`), avec `PRICE_QUOTE_SECRET` donné à Playwright comme au serveur de test. `e2e/upsell-admin.spec.ts` est converti ; `e2e/upsell-step2.spec.ts` ne l'est pas encore (fichier en cours de modification par une autre voie le 10/12/2026). Aucun des deux n'a été relancé après ce changement.
