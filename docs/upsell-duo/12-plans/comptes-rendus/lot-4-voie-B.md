# Compte rendu — lot 4, voie B — script de mise en ligne (UPS-056)

Date : 2026-12-10. Arbre : `/Users/ahmedelazharjebbari/PycharmProjects/Femiglow-upsell`. Branche : `feat/upsell-duo`. Premier et dernier commit : `7e717f3d` → `7e717f3d` (plus le commit de ce compte rendu).

## 1. Résultat en trois lignes

`bin/deployer-upsell.sh` est écrit, avec ses cinq sous-commandes et ses garde-fous, et le runbook est aligné dessus. Il n'a **jamais tourné** : ni contre le serveur, ni en local ; seule sa syntaxe est contrôlée. UPS-057 n'était pas dans la consigne de cette voie : non faite ici.

## 2. Tâches

| Tâche | État | Commit | Critères vérifiés | Remarque |
|---|---|---|---|---|
| UPS-056 | fait | `7e717f3d` | 4 sur 4, par lecture et `bash -n` | Aucun critère n'est vérifié par exécution : c'est la règle de la tâche |
| UPS-057 | à faire | — | — | Hors de la consigne reçue |

## 3. Commandes lancées

| Commande | Résultat | Extrait |
|---|---|---|
| `bash -n bin/deployer-upsell.sh` (bash 3.2 du Mac) | vert | — |
| `bash -n` sur la partie serveur, extraite du script | vert | 318 lignes |
| `shellcheck` | non lancé | absent du Mac, non installé |
| Fragments isolés, hors script : lecture du plan, masque des adresses, garde de numérotation, liste des étiquettes du journal | conformes | plan « 1 → 0089_upsell_init » lu ; `postgres://…` rendu `***` |
| Empreinte `git show … \| sha256` contre celle de node (règle de `_migrate-safe.mjs`) | identiques | `a536bc82…` |
| Garde-fous git contre `feat/kit-etape2-accuse` : migrations ajoutées, dépendances | 1 ajoutée (`0089_upsell_init.sql`), 0 dépendance | — |
| `pnpm typecheck`, `pnpm lint` | non lancés | aucun fichier TypeScript touché |

La suite complète a-t-elle été lancée ? **non** (attendu).

## 4. Ce qui n'a PAS été vérifié

- Le script entier, sur un serveur ou en local : aucune exécution, aucune session ssh.
- Les outils du serveur : `flock`, `sha256sum`, `pg_restore`, `ss`, `df --output`, bash 4.4 ou plus, `node` pour root.
- Le code de la redirection de `/admin/upsell` sans session (302, 303, 307, 308 acceptés).
- La branche réellement servie aujourd'hui : supposée `feat/kit-etape2-accuse`, non lue.
- Une migration de la voix jouée en base sans son fichier dans la source : non détectée.

## 5. Écarts avec le dossier

| Document | Ce qu'il dit | Ce que le code montre | Ce qui a été fait |
|---|---|---|---|
| `runbook-deploiement.md` §2 | Mode `go` : sauvegarde, alignement, migration | La consigne demande `preparer` puis `migrer` | Deux sous-commandes ; runbook réécrit |
| `runbook-deploiement.md` §2.3 | Refus : retour à la branche précédente | La source est alignée par `preparer`, avant | Pas de retour de branche ; le site ne change pas |
| `runbook-deploiement.md` §6 | « les deux numéros passent » | La consigne veut un blocage si la voix est passée avant | Nom exact `0089_upsell_init` ; blocage code 8 ; `MIGRATION` à corriger après renumérotation |
| `mise-en-ligne.md` (non touché) | Peut citer le mode `go` | — | À relire par le chef d'orchestre |

Écarts avec les deux modèles, tous voulus : partie serveur dans un bloc non interprété, valeurs passées en arguments ; un fichier et un journal par passage, verrou contre deux passages ; confirmation tapée, refus sans terminal ; aperçu des migrations en lecture seule dès `verifier` ; sauvegarde relue par `pg_restore -l` ; sortie de la migration filtrée et masquée ; port 8019 occupé = refus ; redémarrage en échec = retour arrière au lieu d'un arrêt ; aucune copie du `.env` ; pas de mode `reprendre` ni `mesurer` ; le code de retour du serveur devient celui du script.

## 6. Fichiers touchés hors des listes

| Fichier | Tâche | Pourquoi |
|---|---|---|
| `docs/upsell-duo/12-plans/runbook-deploiement.md` | UPS-056 | Demandé par la consigne du chef d'orchestre |

## 7. Noms ajoutés

| Nom | Nature | Pourquoi le référentiel ne suffisait pas |
|---|---|---|
| `/root/deploy-upsell.lock`, `.avant`, `deploy-upsell-*.log` | Fichiers sur le serveur | Verrou, source d'avant, journaux par passage |

## 8. Questions pour le propriétaire

1. Installer `shellcheck` sur le Mac pour un contrôle de plus avant UPS-061 ?
2. Après la fusion UPS-060, quelle branche déployer : `feat/upsell-duo`, ou une autre (`BRANCH=<nom>` devant la commande) ?
