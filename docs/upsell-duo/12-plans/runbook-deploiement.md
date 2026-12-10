# Runbook de déploiement — avec migration

Modèle : `bin/deployer-stock.sh` (seul script du dépôt qui joue une migration), complété des contrôles de `bin/deployer-accuse.sh`. Le script de l'upsell, `bin/deployer-upsell.sh`, est écrit par UPS-056 et **n'est jamais lancé par un agent sans accord**.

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
| Branche et commit servis affichés ; `BUILD_ID` en ligne | — |
| Commits à déployer : ceux de l'upsell, rien d'autre | Arrêter : une autre branche s'est glissée |
| Migrations ajoutées : exactement `*_upsell_init.sql` | Arrêter |
| Dépendances modifiées : aucune | Arrêter : le plan n'ajoute aucune dépendance |
| Disque libre suffisant pour la sauvegarde et une seconde compilation | Faire de la place d'abord |
| « VERIFICATION TERMINEE : rien n'a été modifié » | — |

## 2. Sauvegarder la base, puis migrer ⛔

```
bash bin/deployer-upsell.sh go
```

Le mode `go` enchaîne, sur le serveur, détaché (une coupure ssh ne l'interrompt pas) :

| # | Étape | Attendu | Sinon |
|---|---|---|---|
| 2.1 | `pg_dump -Fc` vers `/var/backups/femiglow/pre-upsell-<date>.dump` | Fichier non vide, taille affichée | Arrêt du script, rien n'a changé |
| 2.2 | Source alignée sur la branche | Commit attendu affiché | Arrêt |
| 2.3 | Plan de migration (`_migrate-safe.mjs --plan`) | **1** migration en attente, nommée `*_upsell_init` | « REFUS » : retour à la branche précédente, rien n'est joué |
| 2.4 | Migration | « ✓ » ; durée de quelques secondes (`lock_timeout = 3s` : elle échoue plutôt que d'attendre un verrou) | Échec sur verrou : relancer à une heure plus creuse. La migration est rejouable |
| 2.5 | Contrôle | `SELECT enabled FROM upsell_settings` rend `f` ; `SELECT count(*) FROM upsell_assignment` rend 0 | Arrêter et lire le journal |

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
| 4.1 | Contrôles de la compilation, sur le Mac | Elle ne contient pas l'adresse de la base de test ; elle contient `wizard-upsell` | « REFUS » : recompiler |
| 4.2 | Envoi vers `.next-build` | — | Relancer |
| 4.3 | **Essai sur le port 8019**, le site en ligne n'est pas touché | 200 sur `/api/health`, `/kit`, `/ar/kit`, `/`, `/admin/login`, un fichier `/_next/static/chunks/…`, et `/api/checkout/stock/<variante>` | « ESSAI EN ECHEC : aucune bascule ». Le site n'a pas changé |
| 4.4 | Contrôle propre à l'upsell, sur 8019 | `/admin/upsell` répond (redirection vers la connexion) ; `/kit` ne contient **pas** `data-testid="wizard-upsell"` (service coupé) | Aucune bascule |
| 4.5 | Bascule : `.next` → `.next-prev`, `.next-build` → `.next`, redémarrage | — | — |
| 4.6 | **Retour automatique** | `/kit` et `/ar/kit` répondent 200 sur 8011 dans les 30 secondes | Le script remet `.next-prev` et redémarre ; code de retour 5 |

## 5. Après la bascule

| # | À constater | Comment | Sinon |
|---|---|---|---|
| 5.1 | Le formulaire est celui d'avant | `/kit` et `/ar/kit` sur un téléphone : aucune carte, total inchangé | `bash bin/deployer-upsell.sh annuler` ⛔ |
| 5.2 | Une commande de test passe et arrive dans Trello | Numéro du propriétaire ; l'annuler ensuite | idem |
| 5.3 | L'atelier s'ouvre, tout est vide, interrupteur sur « coupé » | `/admin/upsell` | Lire les journaux |
| 5.4 | Droits : la matrice enregistrée connaît la ressource `upsell` | `/admin/settings`, éditeur des droits : enregistrer une fois | Seul le `superadmin` entre dans l'atelier, les autres reçoivent 403 (prévu par UPS-011) |
| 5.5 | Le lendemain : commandes du jour dans la norme, aucun journal `upsell.*` | `bash bin/deployer-accuse.sh mesurer` (lecture seule) ⛔ | Chercher avant d'ouvrir le palier P1 |

La suite est dans [mise-en-ligne.md](mise-en-ligne.md), palier P1.

## 6. Numéro de la migration : 0089 ou 0090

Constaté : la production s'arrête à `0088_stock_negatif_historique` (journal de cet arbre, `idx 88`). La branche `feat/assistant-vocal` porte une `0089_voice_init`, non déployée. La branche `feat/upsell-duo` part de la production : sa migration prend aussi le numéro 0089.

**Règle du référentiel : la branche fusionnée en second renumérote la sienne en 0090.**

| Cas | Geste, avant le déploiement |
|---|---|
| L'upsell fusionne en premier | Rien. La voix renumérotera |
| La voix a fusionné avant | 1. Renommer `0089_upsell_init.sql` en `0090_upsell_init.sql`. 2. Dans `meta/_journal.json` : garder l'entrée de la voix, donner à celle de l'upsell `idx 90`, `tag "0090_upsell_init"`, et un `when` supérieur à celui de la voix. 3. `node scripts/_validate-migrations.mjs`. 4. Relancer `pnpm exec vitest run src/lib/upsell/db/migration.pglite.integration.test.ts` |

Pourquoi c'est sans danger (`06-donnees/retour-arriere.md` §5, lu dans `scripts/_migrate-safe.mjs`) : le lanceur applique une migration d'après l'empreinte de son contenu, pas d'après son numéro ; renommer un fichier jamais appliqué ne change rien. Le conflit sur `_journal.json` à la fusion est attendu : on garde les deux entrées.

À vérifier le jour de la fusion, **non fait ici** : que `0089_voice_init.sql` ne touche ni `orders`, ni `order_items`, ni `chat_lead` (`rg -n "orders|order_items|chat_lead" apps/web/drizzle/migrations/0089_voice_init.sql` dans l'arbre vocal).

Le mode `go` refuse si la migration en attente ne s'appelle pas `*_upsell_init` : les deux numéros passent, une migration étrangère non.

## 7. Annuler ⛔

```
bash bin/deployer-upsell.sh annuler
```

Remet `.next-prev` en ligne et redémarre. La base reste telle quelle : les tables `upsell_*` et les six colonnes ne gênent pas l'ancien code. On n'efface rien, on ne joue aucune migration inverse.

La sauvegarde de l'étape 2.1 ne se restaure **pas** pour annuler l'upsell : elle effacerait les commandes passées depuis. Elle ne sert qu'en cas de base abîmée, sur décision du propriétaire.

## 8. Ce que le script ne fait pas

- Il n'allume pas le service : `upsell_settings.enabled` reste à `false` jusqu'au palier P1, depuis l'admin.
- Il ne pose aucune variable : `CHECKOUT_UPSELL` vaut « en marche » par défaut ; c'est l'interrupteur de l'admin qui tient le service coupé.
- Il ne compile pas sur le serveur.
- Il ne tue aucun processus par son nom : seul celui qui écoute sur 8019 est arrêté.

## 9. Non vérifié

- `bin/deployer-upsell.sh` n'existe pas encore : ce runbook décrit ce qu'il doit faire. À relire quand UPS-056 l'aura écrit.
- Version de PostgreSQL en production, taille de `orders` et de `chat_lead`, espace disque : non lus.
- La migration n'a tourné que sur PGlite (`06-donnees/README.md`), pas sur un PostgreSQL réel.
- Le devis signé de l'offre a besoin d'un secret côté serveur (`07-prix-commande/devis-offre.md`) ; sa présence en production n'a pas été lue. Sans lui, le prix est recalculé depuis l'offre : la vente marche.
