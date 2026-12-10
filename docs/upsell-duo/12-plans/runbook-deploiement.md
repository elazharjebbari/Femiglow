# Runbook de déploiement — avec migration

Modèle : `bin/deployer-stock.sh` (seul script du dépôt qui joue une migration), complété des contrôles de `bin/deployer-accuse.sh`. Le script de l'upsell, `bin/deployer-upsell.sh`, est écrit par UPS-056 et **n'est jamais lancé par un agent** : chaque sous-commande demande une confirmation tapée au clavier, dans un terminal, et refuse sans terminal.

Ordre : `verifier` → `preparer` → `migrer` → `bin/compiler-mac.sh` → `installer`. Retour : `annuler`.

| Sous-commande | Ce qu'elle change en production | Phrase à taper |
|---|---|---|
| `verifier` | Rien (lecture seule) | `verifier <7 premiers caractères du commit>` |
| `preparer` | La source du serveur passe sur la branche ; le site en ligne ne change pas | `preparer <commit>` |
| `migrer` | Une sauvegarde de la base, puis la migration `0089_upsell_init`, seule | `migrer <commit>` |
| `installer` | Le site en ligne est remplacé, après un essai sur le port 8019 | `installer <commit>` |
| `annuler` | Le site en ligne revient à `.next-prev` ; la base ne bouge pas | `annuler production` |

Le commit attendu est celui du Mac (`git rev-parse HEAD`, branche `feat/upsell-duo`, ou `BRANCH=<nom>` devant la commande si la fusion UPS-060 a changé la branche à déployer). Le script le compare à `origin/<branche>` vu du serveur, puis à la source du serveur : un écart arrête tout.

Sur le serveur, chaque passage tourne détaché, avec son propre fichier (`/root/deploy-upsell-<date>.sh`) et son propre journal (`/root/deploy-upsell-<étape>-<date>.log`). Une coupure ssh n'interrompt rien ; Ctrl-C sur le Mac arrête l'affichage, pas le travail. Deux passages en même temps : le second est refusé (code 7).

**Chaque étape marquée ⛔ touche la production. Elle demande l'accord explicite du propriétaire, donné pour cette étape, juste avant. Un accord donné pour une étape ne vaut pas pour la suivante.**

Constaté dans les scripts existants : serveur `alfenna`, code dans `/var/www/femiglow`, site en ligne sur le port 8011 (service `femiglow`), essai sur le port 8019, sauvegardes dans `/var/backups/femiglow`, compilation faite sur le Mac (`bin/compiler-mac.sh`) parce que le serveur n'a plus la mémoire, version précédente gardée dans `.next-prev`.

## 0. Préalables (aucun accès à la production)

| # | À constater | Comment | Sinon |
|---|---|---|---|
| 0.1 | UPS-059 vert, UPS-058 relu | `12-plans/comptes-rendus/` | Ne pas déployer |
| 0.2 | Branche fusionnée ou prête, à jour avec la branche servie | `git log --oneline -3` | UPS-060 |
| 0.3 | Numéro de la migration | Voir §6 | Renuméroter avant tout |
| 0.4 | Une seule migration nouvelle | `git diff --name-only <commit servi>..HEAD -- apps/web/drizzle/migrations` : un `.sql` et `meta/_journal.json` | Comprendre l'autre avant de continuer |
| 0.5 | `node scripts/_validate-migrations.mjs` vert | depuis `apps/web` | Corriger le journal |
| 0.6 | Aucun `apps/web/.env.local`, `.env.production`, `.env.production.local` sur le Mac | `bin/compiler-mac.sh` refuse sinon | Les déplacer hors du dépôt, par le propriétaire |
| 0.7 | Heure creuse choisie, propriétaire joignable pendant toute l'opération | — | Reporter |

## 1. Vérifier ⛔ (lecture seule sur le serveur)

```
bash bin/deployer-upsell.sh verifier
```

| Attendu | Sinon |
|---|---|
| Branche et commit servis affichés ; `BUILD_ID` en ligne et précédent | — |
| `origin/<branche>` vu du serveur = commit du Mac | « REFUS » : pousser la branche, ou remettre le Mac à jour |
| La version servie est contenue dans la branche | « REFUS » : la déployer retirerait du code en ligne |
| Commits à déployer : ceux de l'upsell, rien d'autre (liste affichée, à lire) | Arrêter : une autre branche s'est glissée |
| Migrations ajoutées : exactement `0089_upsell_init.sql` ; aucune migration en ligne modifiée | « REFUS » |
| Dépendances modifiées : aucune (`pnpm-lock.yaml`, tout `package.json`, `pnpm-workspace.yaml`, `.npmrc`) | « REFUS » : le serveur n'installe rien |
| Migrations en attente pour la branche : `0089_upsell_init`, seule (aperçu en lecture seule, même règle d'empreinte que le lanceur du projet) | « REFUS » |
| Taille de la base et place pour la sauvegarde | « ATTENTION » : faire de la place, `migrer` refuserait |
| « variable CHECKOUT_UPSELL posée : environnement du service en cours = non ; fichier d'environnement de l'application = non » (présence seulement : ni la valeur ni aucune autre ligne ne sort) | « oui » avant le palier P1 : le coupe-circuit du serveur n'est plus fermé, seul l'interrupteur de l'admin tient le service coupé. À constater par le propriétaire ; le script ne retire rien |
| « étape suivante : … » puis « VERIFICATION TERMINEE : rien n'a été modifié » | — |

`verifier` se relance à tout moment : après `preparer` il annonce « étape suivante : migrer », après `migrer` « compiler sur le Mac, puis installer », avec l'état de l'interrupteur.

## 2. Préparer, puis sauvegarder la base et migrer ⛔

Deux étapes, deux accords.

```
bash bin/deployer-upsell.sh preparer
```

| # | Étape | Attendu | Sinon |
|---|---|---|---|
| 2.0 | Les contrôles de `verifier`, rejoués | Aucun « REFUS » | Rien n'a changé |
| 2.1 | Source du serveur alignée sur la branche (`git checkout -B`) | Commit attendu affiché ; branche et commit d'avant notés dans `/root/deploy-upsell.avant` | Conflit avec un fichier modifié sur le serveur : le checkout échoue, rien n'a changé |
| — | « PREPARATION TERMINEE : aucune compilation, aucune migration, le site en ligne n'a pas changé » | — | — |

Un commit ajouté ensuite sur le Mac (un compte rendu, par exemple) déplace le commit attendu : pousser, puis relancer `preparer`.

```
bash bin/deployer-upsell.sh migrer
```

| # | Étape | Attendu | Sinon |
|---|---|---|---|
| 2.2 | Source du serveur = commit attendu | — | « REFUS » : lancer `preparer` |
| 2.3 | Place pour la sauvegarde, puis `pg_dump -Fc` vers `/var/backups/femiglow/pre-upsell-<date>.dump`, relu par `pg_restore -l` | Fichier non vide, lisible, taille affichée | « REFUS » : rien n'a été joué |
| 2.4 | Plan de migration, par le script du projet (`_migrate-safe.mjs --plan`). L'adresse de la base est lue par node dans le `.env` du serveur : elle n'est ni affichée ni copiée | **1** migration en attente, nommée exactement `0089_upsell_init` | « REFUS » (code 3) : rien n'est joué. La source du serveur reste sur la branche, le site en ligne ne change pas |
| 2.5 | Migration | « ✓ » ; durée de quelques secondes (`lock_timeout = 3s` : elle échoue plutôt que d'attendre un verrou) | « ECHEC de la migration » (code 6) : elle tourne dans une transaction, rien n'est appliqué. Détail dans `/root/deploy-upsell-migration-<date>.log`, lisible par root seul. Échec sur verrou : relancer à une heure plus creuse |
| 2.6 | Contrôles | `upsell_settings.enabled = f` ; 7 tables `upsell_*` ; `upsell_assignment` : 0 ligne ; plus aucune migration en attente ; `/api/health`, `/kit`, `/ar/kit` répondent 200 sur 8011 | « ETAT INATTENDU » (code 6) : le script ne corrige rien, lire le journal |

À ce stade, **l'ancien code tourne sur la nouvelle base** : c'est prévu (colonnes facultatives, D07). On peut s'arrêter là plusieurs jours.

Contrôle après migration, avant d'aller plus loin : passer une commande de test sur le site en ligne (ancien code), vérifier qu'elle arrive dans Trello. Les nouvelles colonnes valent leurs défauts.

## 3. Compiler sur le Mac (aucun accès en écriture à la production)

```
bash bin/compiler-mac.sh
```

| Attendu | Sinon |
|---|---|
| « compilé : <BUILD_ID> » | Lire l'erreur ; Node 22 obligatoire |
| Le script lit par ssh les seules variables `NEXT_PUBLIC_*` du serveur | — |

Cette étape est lancée par le propriétaire, ou par un agent sur son accord : elle ouvre une session ssh en lecture.

## 4. Installer : essai sur un port à part, puis bascule ⛔

```
bash bin/deployer-upsell.sh installer
```

| # | Étape | Attendu | Sinon |
|---|---|---|---|
| 4.1 | Contrôles de la compilation, sur le Mac | Aucun fichier suivi modifié dans `apps/web` (hors `tsconfig.json`, réécrit par la compilation) ; compilation plus récente que le dernier commit de l'application ; elle ne contient pas l'adresse de la base de test ; elle contient `wizard-upsell`, l'atelier `/admin/upsell`, « Ma ville » et l'accusé de l'étape 2 | « REFUS » (code 2) : recompiler |
| 4.2 | Envoi vers `.next-build` | — | Relancer |
| 4.3 | Contrôles sur le serveur | Source = commit attendu ; migration jouée, aucune en attente ; `upsell_settings.enabled = f` ; compilation reçue = compilation envoyée ; port 8019 libre | « REFUS » (code 3). Le script n'allume ni ne coupe le service : s'il est allumé, il refuse |
| 4.4 | **Essai sur le port 8019**, le site en ligne n'est pas touché | 200 sur `/api/health`, `/kit`, `/ar/kit`, `/`, `/legal/cgv`, `/sitemap.xml`, `/admin/login`, `/api/checkout/stock/<variante>`, la recherche de ville, un fichier `/_next/static/chunks/…` ; `/kit` contient la ligne livraison et le devis signé | « ESSAI EN ECHEC : aucune bascule » (code 4). Le site n'a pas changé |
| 4.5 | Contrôle propre à l'upsell, sur 8019 | `/admin/upsell` redirige vers la connexion ; `/kit` et `/ar/kit` ne contiennent **pas** `data-testid="wizard-upsell"` (service coupé) ; le fichier qui porte l'encadré est servi ; l'interrupteur vaut toujours `f` | Aucune bascule |
| 4.6 | Bascule : les fichiers statiques de la version en ligne sont d'abord recopiés dans `.next-build/static`, **sans écrasement** (revue B1 : une cliente en cours de formulaire sur l'ancien code charge encore ses morceaux à la demande, sans 404) ; puis `.next` → `.next-prev` (entier, pour `annuler`), `.next-build` → `.next`, redémarrage | Ligne « fichiers statiques : N dans la compilation, M après reprise… », M ≥ N | Copie en échec : aucune bascule (code 4), le site n'a pas changé |
| 4.7 | **Retour automatique** | Dans les 30 secondes, sur 8011 : `/kit` et `/ar/kit` répondent 200, `/kit` porte la ligne livraison et aucun encadré | Le script remet `.next-prev`, garde la version fautive dans `.next-failed` et redémarre ; code de retour 5 |
| 4.8 | Dernière ligne | « OK : … en ligne » puis `upsell_settings.enabled = f` et « FIN » | Interrupteur autre que `f` : « ETAT INATTENDU » (code 6), à constater |

## 5. Après la bascule

| # | À constater | Comment | Sinon |
|---|---|---|---|
| 5.1 | Le formulaire est celui d'avant | `/kit` et `/ar/kit` sur un téléphone : aucune carte, total inchangé | `bash bin/deployer-upsell.sh annuler` ⛔ |
| 5.2 | Une commande de test passe et arrive dans Trello | Numéro du propriétaire ; l'annuler ensuite | idem |
| 5.3 | L'atelier s'ouvre, tout est vide, interrupteur sur « coupé » ; les réglages disent que le serveur coupe le service (variable `CHECKOUT_UPSELL` absente : attendu jusqu'au palier P1) | `/admin/upsell`, `/admin/upsell/settings` | Lire les journaux |
| 5.4 | Droits : la matrice enregistrée connaît la ressource `upsell` | `/admin/settings`, éditeur des droits : enregistrer une fois | Seul le `superadmin` entre dans l'atelier, les autres reçoivent 403 (prévu par UPS-011) |
| 5.5 | Le lendemain : commandes du jour dans la norme, aucun journal `upsell.*` | `bash bin/deployer-accuse.sh mesurer` (lecture seule) ⛔ | Chercher avant d'ouvrir le palier P1 |

La suite est dans [mise-en-ligne.md](mise-en-ligne.md), palier P1.

## 6. Numéro de la migration : 0089 ou 0090

Constaté : la production s'arrête à `0088_stock_negatif_historique` (journal de cet arbre, `idx 88`). La branche `feat/assistant-vocal` porte une `0089_voice_init`, non déployée. La branche `feat/upsell-duo` part de la production : sa migration prend aussi le numéro 0089.

**Règle du référentiel : la branche fusionnée en second renumérote la sienne en 0090.**

| Cas | Geste, avant le déploiement |
|---|---|
| L'upsell fusionne en premier | Rien. La voix renumérotera |
| La voix a fusionné avant | 1. Renommer `0089_upsell_init.sql` en `0090_upsell_init.sql`. 2. Dans `meta/_journal.json` : garder l'entrée de la voix, donner à celle de l'upsell `idx 90`, `tag "0090_upsell_init"`, et un `when` supérieur à celui de la voix. 3. `node scripts/_validate-migrations.mjs`. 4. Relancer `pnpm exec vitest run src/lib/upsell/db/migration.pglite.integration.test.ts`. 5. Dans `bin/deployer-upsell.sh`, porter `MIGRATION=0090_upsell_init` (ligne en tête du script), dans le même commit |

Pourquoi c'est sans danger (`06-donnees/retour-arriere.md` §5, lu dans `scripts/_migrate-safe.mjs`) : le lanceur applique une migration d'après l'empreinte de son contenu, pas d'après son numéro ; renommer un fichier jamais appliqué ne change rien. Le conflit sur `_journal.json` à la fusion est attendu : on garde les deux entrées.

À vérifier le jour de la fusion, **non fait ici** : que `0089_voice_init.sql` ne touche ni `orders`, ni `order_items`, ni `chat_lead` (`rg -n "orders|order_items|chat_lead" apps/web/drizzle/migrations/0089_voice_init.sql` dans l'arbre vocal).

**Ce que fait le script.** Il attend une migration au nom exact (`MIGRATION=0089_upsell_init`), et il bloque, code 8, message « BLOCAGE : la branche vocale est passée avant », dès qu'il voit l'un de ces signes, sur le Mac, dans la version servie ou dans la branche à déployer : un fichier de migration `*_voice_*` alors que l'upsell porte encore le numéro 0089, ou un autre fichier qui porte le même numéro que la migration de l'upsell. Rien n'est modifié ; le message renvoie à ce paragraphe. Après la renumérotation (geste 5 du tableau), le script accepte `0090_upsell_init` et la voix à côté.

Trois autres garde-fous couvrent le même cas : une branche upsell qui ne contient pas la version servie est refusée (elle retirerait la voix) ; une migration de la voix encore en attente fait deux migrations en attente au lieu d'une, donc un refus ; et `migrer` ne joue que si le plan du projet rend une seule migration, au nom exact.

## 7. Annuler ⛔

```
bash bin/deployer-upsell.sh annuler
```

Remet `.next-prev` en ligne et redémarre ; la version retirée est gardée dans `.next-failed`, et ses fichiers statiques sont recopiés sans écrasement dans la version remise (les clientes arrivées sur la version retirée gardent leurs morceaux ; revue B1). Attendu : `/kit` et `/ar/kit` répondent 200 dans les 30 secondes, sinon code 5. La base reste telle quelle : les tables `upsell_*` et les six colonnes ne gênent pas l'ancien code. On n'efface rien, on ne joue aucune migration inverse. La source du serveur reste sur la branche de l'upsell (comme après `preparer`) ; la branche et le commit d'avant sont dans `/root/deploy-upsell.avant`.

Il n'y a qu'un cran de retour : une seconde installation remplace `.next-prev`. Avant de relancer `installer` après un `annuler`, comprendre pourquoi la première a été retirée.

La sauvegarde de l'étape 2.1 ne se restaure **pas** pour annuler l'upsell : elle effacerait les commandes passées depuis. Elle ne sert qu'en cas de base abîmée, sur décision du propriétaire.

## 8. Ce que le script ne fait pas

- Il n'allume pas le service : `upsell_settings.enabled` reste à `false` jusqu'au palier P1, depuis l'admin.
- Il ne pose ni ne retire aucune variable. Le coupe-circuit du serveur est **fermé par défaut** (revue B2, CO-41) : sans `CHECKOUT_UPSELL=on` (ou `true`, `1`, `yes`) dans l'environnement du service, l'upsell est coupé et ne lit rien en base, quel que soit l'interrupteur de l'admin. Après ce déploiement le service est donc coupé deux fois. L'ouverture, au palier P1, demande d'ajouter `CHECKOUT_UPSELL=on` à l'environnement du serveur puis de redémarrer le service : **c'est une action du propriétaire** (`mise-en-ligne.md` §1 bis). `verifier` et la fin d'`installer` disent seulement si la variable est posée.
- Il ne compile pas sur le serveur.
- Il ne tue aucun processus par son nom : seul celui qui écoute sur 8019 est arrêté, et seulement s'il l'a lancé (port déjà occupé : refus).
- Il n'installe aucune dépendance : un changement de `package.json` ou de `pnpm-lock.yaml` le fait refuser.
- Il n'affiche rien du `.env` du serveur : `node --env-file=.env` le charge pour le script de migration, et le contrôle de la variable `CHECKOUT_UPSELL` y compte les lignes qui commencent par ce nom, sans en sortir aucune (ni dans les autres fichiers `.env*` de l'application, ni dans l'environnement du processus du service). Les adresses qui apparaîtraient dans une erreur sont masquées avant affichage.
- Il ne se lance pas sans terminal : un agent ou une tâche planifiée est refusé avant toute connexion.

Codes de retour : 1 mode inconnu · 2 refus sur le Mac · 3 refus sur le serveur · 4 essai en échec, aucune bascule · 5 échec après bascule, retour arrière fait · 6 état inattendu ou migration en échec, à constater · 7 un autre passage est en cours · 8 la branche vocale est passée avant.

## 9. Non vérifié

- `bin/deployer-upsell.sh` est écrit (UPS-056) et **n'a jamais tourné** : ni contre le serveur, ni en local. Contrôlé par `bash -n` (partie Mac et partie serveur), par relecture contre `deployer-stock.sh` et `deployer-accuse.sh`, et par l'essai de quelques fragments isolés. `shellcheck` n'est pas installé sur le Mac. Le premier `verifier` est donc aussi le premier essai réel du script : le lire ligne à ligne.
- La reprise des fichiers statiques (revue B1) utilise `rsync -a --ignore-existing` sur le serveur ; la fonction a été essayée sur le Mac dans un dossier temporaire (`apps/web/scripts/__tests__/deployer-upsell.test.ts`), pas sur le serveur. Les fichiers statiques s'accumulent d'une installation à l'autre (quelques Mo par version) : rien ne les purge. Déployer reste à faire à l'heure creuse.
- Le contrôle de la variable (`variable_upsell`) lit `/proc/<processus du service>/environ` et les fichiers `.env*` de `apps/web` ; essayé sur le Mac avec de faux fichiers seulement. Si le service prend ses variables ailleurs (autre fichier d'environnement de systemd lu après le démarrage du processus, par exemple), le contrôle le verra dans l'environnement du processus, pas dans un fichier.
- Présents sur le serveur, supposés d'après les deux modèles ou non vus du tout : `rsync`, `flock`, `sha256sum`, `pg_restore`, `ss`, `df --output`, bash 4.4 ou plus, `node` dans le chemin de root, l'utilisateur `nodeapp`, le service `femiglow`.
- Le code de la redirection de `/admin/upsell` sans session (302, 303, 307 ou 308 acceptés) n'a pas été observé.
- Une migration de la voix déjà jouée en base alors que ni la source servie ni la branche ne portent son fichier ne serait pas vue par le garde-fou de renumérotation.
- Version de PostgreSQL en production, taille de `orders` et de `chat_lead`, espace disque : non lus.
- La migration n'a tourné que sur PGlite (`06-donnees/README.md`), pas sur un PostgreSQL réel.
- Le devis signé de l'offre a besoin d'un secret côté serveur (`07-prix-commande/devis-offre.md`) ; sa présence en production n'a pas été lue. Sans lui, le prix est recalculé depuis l'offre : la vente marche.
