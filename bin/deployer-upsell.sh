#!/usr/bin/env bash
# Mise en production de l'upsell « Kit duo » (migration 0089_upsell_init), depuis le Mac.
# Runbook : docs/upsell-duo/12-plans/runbook-deploiement.md
#
#   bash bin/deployer-upsell.sh verifier    état du serveur et contrôles, rien n'est modifié
#   bash bin/deployer-upsell.sh preparer    source du serveur alignée sur la branche (aucune compilation,
#                                           aucune migration, le site en ligne ne change pas)
#   bash bin/deployer-upsell.sh migrer      sauvegarde de la base, puis la migration de l'upsell, seule
#   bash bin/deployer-upsell.sh installer   envoie le .next compilé sur le Mac (bin/compiler-mac.sh),
#                                           l'essaie sur le port 8029, puis bascule ; retour automatique
#                                           à l'ancienne version en cas d'échec
#   bash bin/deployer-upsell.sh annuler     remet la version précédente (.next-prev) ; la base ne bouge pas
#
# À la bascule (et au retour arrière), les fichiers statiques de la version quittée sont recopiés
# dans la version servie, sans écrasement : une cliente en cours de formulaire sur l'ancien code
# ne reçoit pas de 404 sur un morceau chargé à la demande (revue B1).
#
# Ordre : verifier → preparer → migrer → (bin/compiler-mac.sh) → installer.
#
# Ce que le script ne fait jamais : allumer le service (upsell_settings.enabled reste à false ; la
# variable CHECKOUT_UPSELL, sans laquelle le serveur tient l'upsell coupé, n'est ni posée ni retirée :
# « verifier » dit seulement si elle est posée ; l'ouverture est un geste du propriétaire, palier P1),
# installer une dépendance,
# compiler sur le serveur, jouer une migration inverse, afficher un secret.
#
# Chaque sous-commande ouvre une session sur le serveur de production : elle demande une
# confirmation tapée au clavier, dans un terminal. Sans terminal (agent, tâche planifiée),
# le script refuse. Sur le serveur, le travail tourne détaché : une coupure SSH ne l'interrompt pas.
#
# Codes de retour : 1 mode inconnu · 2 refus sur le Mac · 3 refus sur le serveur · 4 essai en échec
# (aucune bascule) · 5 échec après bascule (retour arrière fait) · 6 état inattendu à constater
# · 7 un autre passage est en cours · 8 la branche vocale est passée avant (renumérotation).
set -euo pipefail
MODE="${1:-verifier}"
BRANCH="${BRANCH:-feat/upsell-duo}"
HOST="${HOST:-alfenna}"
# Nom exact de la migration attendue. Si la branche vocale est déployée avant, la migration est
# renumérotée (runbook §6) et cette ligne est corrigée dans le même commit.
MIGRATION=0089_upsell_init
MIG=apps/web/drizzle/migrations

case "$MODE" in verifier|preparer|migrer|installer|annuler) ;; *) echo "mode inconnu : $MODE"; exit 1 ;; esac
# Ces trois valeurs partent dans une ligne de commande distante : caractères simples seulement.
[[ "$BRANCH" =~ ^[A-Za-z0-9._/-]+$ ]] || { echo "REFUS : nom de branche inattendu."; exit 2; }
[[ "$HOST" =~ ^[A-Za-z0-9._-]+$ ]] || { echo "REFUS : nom de serveur inattendu."; exit 2; }
[[ "$MIGRATION" =~ ^[0-9]{4}_upsell_init$ ]] || { echo "REFUS : nom de migration inattendu."; exit 2; }

HERE="$(cd "$(dirname "$0")" && pwd)"
RACINE="$(cd "$HERE/.." && pwd)"
DOSSIER="$RACINE/apps/web/.next"
COMMIT=-
BUILD=-
SUJET=""

voix_passee() { # où
  echo "BLOCAGE : la branche vocale est passée avant ($1)."
  echo "  La migration de l'upsell doit être renumérotée en 0090_upsell_init AVANT tout déploiement :"
  echo "  runbook docs/upsell-duo/12-plans/runbook-deploiement.md, §6 (renommer le fichier, corriger"
  echo "  le journal, valider, relancer le test de la migration), puis corriger MIGRATION en tête de"
  echo "  bin/deployer-upsell.sh dans le même commit. Rien n'a été modifié."
  exit 8
}

if [ "$MODE" != annuler ]; then
  ICI="$(git -C "$RACINE" branch --show-current)"
  [ "$ICI" = "$BRANCH" ] || { echo "REFUS : le Mac est sur « $ICI », la branche attendue est « $BRANCH »."; exit 2; }
  COMMIT="$(git -C "$RACINE" rev-parse HEAD)"
  [[ "$COMMIT" =~ ^[0-9a-f]{40}$ ]] || { echo "REFUS : commit illisible."; exit 2; }
  SUJET="$(git -C "$RACINE" log -1 --format='%h %s' | cut -c1-100)"
  # La migration attendue est bien dans ce commit, et elle est seule à porter son numéro.
  NOMS="$(git -C "$RACINE" ls-tree --name-only HEAD "$MIG/" | sed 's#.*/##' | grep -E '\.sql$' || true)"
  NUMERO="${MIGRATION%%_*}"
  AUTRES="$(grep -E "^${NUMERO}_" <<<"$NOMS" | grep -vxF "$MIGRATION.sql" || true)"
  if [ "$NUMERO" = 0089 ] && grep -q '_voice_' <<<"$NOMS"; then voix_passee "une migration de la voix est dans ce commit"; fi
  [ -z "$AUTRES" ] || voix_passee "le numéro $NUMERO est déjà pris par $(tr '\n' ' ' <<<"$AUTRES")"
  grep -qxF "$MIGRATION.sql" <<<"$NOMS" || { echo "REFUS : $MIG/$MIGRATION.sql absent de ce commit."; exit 2; }
fi

if [ "$MODE" = installer ]; then
  [ -s "$DOSSIER/BUILD_ID" ] || { echo "Aucune compilation dans $DOSSIER : lancer bin/compiler-mac.sh"; exit 2; }
  BUILD="$(cat "$DOSSIER/BUILD_ID")"
  [[ "$BUILD" =~ ^[A-Za-z0-9_-]+$ ]] || { echo "REFUS : BUILD_ID inattendu."; exit 2; }
  # La compilation doit être celle du commit attendu : aucun fichier suivi modifié dans
  # l'application, et aucun commit de l'application plus récent que la compilation.
  # (tsconfig.json mis à part : « next build » le réécrit lui-même.)
  SALE="$(git -C "$RACINE" status --porcelain --untracked-files=no -- apps/web package.json pnpm-lock.yaml | grep -v ' apps/web/tsconfig.json$' || true)"
  [ -z "$SALE" ] || { echo "REFUS : fichiers suivis modifiés, la compilation ne correspond pas au commit :"; echo "$SALE"; exit 2; }
  DERNIER="$(git -C "$RACINE" log -1 --format=%ct -- apps/web package.json pnpm-lock.yaml)"
  COMPILE="$(stat -f %m "$DOSSIER/BUILD_ID" 2>/dev/null || stat -c %Y "$DOSSIER/BUILD_ID")"
  [ "$COMPILE" -ge "$DERNIER" ] || { echo "REFUS : la compilation est plus ancienne que le dernier commit de l'application. Recompiler."; exit 2; }
  # Une compilation faite avec la config locale embarquerait la base de test.
  if grep -rqsl "55432\|femiglow_test" "$DOSSIER/server" "$DOSSIER/static"; then
    echo "REFUS : la compilation contient l'adresse de la base de test. Recompiler sans .env.production.local."
    exit 2
  fi
  grep -rqsl 'wizard-upsell' "$DOSSIER/static" || { echo "REFUS : compilation sans l'upsell (wizard-upsell introuvable)."; exit 2; }
  [ -d "$DOSSIER/server/app/admin/upsell" ] || { echo "REFUS : compilation sans l'atelier /admin/upsell."; exit 2; }
  grep -rqsl 'delivery-estimate' "$DOSSIER/static" || { echo "REFUS : compilation sans « Ma ville »."; exit 2; }
  grep -rqsl 'wizard-lead-ack' "$DOSSIER/static" || { echo "REFUS : compilation sans l'accusé de l'étape 2."; exit 2; }
fi

# ── Confirmation tapée par le propriétaire, pour cette étape seulement ───────
case "$MODE" in
  verifier)  EFFET="lecture seule sur le serveur de production ($HOST), rien n'est modifié" ;;
  preparer)  EFFET="aligne la source du serveur de production sur $BRANCH ; le site en ligne ne change pas" ;;
  migrer)    EFFET="sauvegarde la base de production, puis joue la migration $MIGRATION" ;;
  installer) EFFET="envoie la compilation $BUILD, l'essaie sur le port 8029, puis REMPLACE le site en ligne" ;;
  annuler)   EFFET="REMPLACE le site en ligne par la version précédente (.next-prev) ; la base ne bouge pas" ;;
esac
if [ "$MODE" = annuler ]; then PHRASE="annuler production"; else PHRASE="$MODE ${COMMIT:0:7}"; fi
if [ ! -t 0 ] || [ ! -t 1 ]; then
  echo "REFUS : ce script se lance à la main, dans un terminal, par le propriétaire (confirmation tapée)."
  exit 2
fi
echo "Étape : $MODE — $EFFET."
[ -z "$SUJET" ] || echo "Commit attendu : $SUJET (branche $BRANCH)"
printf 'Pour continuer, taper exactement « %s » puis Entrée : ' "$PHRASE"
read -r REPONSE < /dev/tty
[ "$REPONSE" = "$PHRASE" ] || { echo "Confirmation non reçue : rien n'a été fait."; exit 2; }

STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
DISTANT_SH="/root/deploy-upsell-$STAMP.sh"
LOG="/root/deploy-upsell-$MODE-$STAMP.log"

if [ "$MODE" = installer ]; then
  # Pas d'envoi pendant qu'un autre passage travaille sur le serveur.
  ssh -o ConnectTimeout=20 "$HOST" "flock -n /root/deploy-upsell.lock true" \
    || { echo "REFUS : un autre passage est en cours sur le serveur (ou serveur injoignable)."; exit 7; }
  echo "envoi de la compilation ${BUILD}…"
  rsync -a --delete --exclude cache -e ssh "$DOSSIER/" "$HOST:/var/www/femiglow/apps/web/.next-build/"
fi

# Un fichier par passage : un script en cours de lecture n'est jamais réécrit.
ssh -o ConnectTimeout=20 "$HOST" "cat > $DISTANT_SH" <<'DISTANT'
#!/usr/bin/env bash
set -euo pipefail
shopt -s inherit_errexit 2>/dev/null || true
export LC_ALL=C.UTF-8 LANG=C.UTF-8
MODE="$1"; BRANCH="$2"; COMMIT="$3"; MIGRATION="$4"; BUILD="$5"
MIG=apps/web/drizzle/migrations
SAUVEGARDES=/var/backups/femiglow
cd /var/www/femiglow
log() { echo "[upsell $(date -u +%H:%M:%S)] $*"; }
refus() { log "REFUS : $*"; exit 3; }
# Aucune adresse (base, cache, webhook) ne sort dans le journal.
masque() { sed -E 's#[A-Za-z][A-Za-z0-9+.-]*://[^[:space:]"]*#***#g'; }
# Lecture seule garantie par la session elle-même.
lecture() { sudo -u postgres env PGOPTIONS='-c default_transaction_read_only=on' psql -d femiglow -XAt -c "$1"; }

exec 9> /root/deploy-upsell.lock
flock -n 9 || { log "REFUS : un autre passage est en cours"; exit 7; }

voix_passee() { # où
  log "BLOCAGE : la branche vocale est passée avant ($1)."
  log "  La migration de l'upsell doit être renumérotée en 0090_upsell_init AVANT tout déploiement :"
  log "  runbook docs/upsell-duo/12-plans/runbook-deploiement.md, §6, puis MIGRATION corrigée en tête"
  log "  de bin/deployer-upsell.sh dans le même commit. Rien n'a été modifié."
  exit 8
}
garde_voix() { # référence-git libellé
  local noms numero autres
  noms=$(git ls-tree --name-only "$1" "$MIG/" | sed 's#.*/##' | grep -E '\.sql$' || true)
  numero=${MIGRATION%%_*}
  autres=$(grep -E "^${numero}_" <<<"$noms" | grep -vxF "$MIGRATION.sql" || true)
  if [ "$numero" = 0089 ] && grep -q '_voice_' <<<"$noms"; then voix_passee "migration de la voix dans $2"; fi
  [ -z "$autres" ] || voix_passee "numéro $numero déjà pris dans $2 par $(tr '\n' ' ' <<<"$autres")"
}
# Migrations de la référence dont l'empreinte n'est pas enregistrée en base. Même règle que
# scripts/_migrate-safe.mjs (sha256 du contenu), mais sans rien écrire : sert d'aperçu.
# Le plan qui fait foi reste celui du script du projet, dans « migrer ».
en_attente() { # référence-git
  local faites tag h
  faites=$(lecture "SELECT hash FROM drizzle.__drizzle_migrations") || return 1
  git show "$1:$MIG/meta/_journal.json" | grep -oE '"tag": *"[^"]+"' | sed -E 's/^"tag": *"//; s/"$//' \
    | while read -r tag; do
        h=$(git show "$1:$MIG/$tag.sql" 2>/dev/null | sha256sum | cut -d' ' -f1)
        grep -qxF "$h" <<<"$faites" || echo "$tag"
      done
}
table_upsell() { lecture "SELECT to_regclass('public.upsell_settings') IS NOT NULL"; }
interrupteur() { lecture "SELECT enabled FROM upsell_settings WHERE id = 'default'"; }
# [revue B2, CO-41] Le coupe-circuit du serveur est fermé par défaut : sans CHECKOUT_UPSELL=on
# (ou true, 1, yes) dans l'environnement du service, l'upsell ne lit rien et ne sert rien.
# Ici on dit seulement si la variable est POSÉE : ni sa valeur, ni aucune autre ligne des
# fichiers regardés ne sort. Le script ne la pose jamais : c'est un geste du propriétaire.
variable_upsell() {
  local pid service=non fichier=non f n
  pid=$(systemctl show -p MainPID --value femiglow 2>/dev/null || true)
  if [[ "$pid" =~ ^[1-9][0-9]*$ ]] && [ -r "/proc/$pid/environ" ]; then
    n=$(tr '\0' '\n' < "/proc/$pid/environ" | grep -c '^CHECKOUT_UPSELL=' || true)
    [ "${n:-0}" = 0 ] || service=oui
  else
    service=illisible
  fi
  for f in apps/web/.env apps/web/.env.production apps/web/.env.local apps/web/.env.production.local; do
    [ -f "$f" ] || continue
    n=$(grep -cE '^[[:space:]]*(export[[:space:]]+)?CHECKOUT_UPSELL=' "$f" || true)
    [ "${n:-0}" = 0 ] || fichier=oui
  done
  log "variable CHECKOUT_UPSELL posée : environnement du service en cours = $service ; fichier d'environnement de l'application = $fichier (présence seulement, valeur non lue)"
  if [ "$service" != oui ] && [ "$fichier" = non ]; then
    log "  non trouvée : sans elle, l'upsell est coupé par le serveur, quel que soit l'interrupteur de l'admin (attendu jusqu'au palier P1)"
  fi
  log "  ouverture (palier P1) : le propriétaire ajoute CHECKOUT_UPSELL=on à l'environnement du serveur puis redémarre le service ; ce script ne pose ni ne retire la variable"
}
code_http() { # adresse [délai] — 000 si aucune réponse
  local code
  code=$(curl -s -o /dev/null -m "${2:-10}" -w '%{http_code}' "$1") || true
  echo "${code:-000}"
}
# Page lue EN ENTIER avant la recherche : avec « set -o pipefail », un « curl | grep -q »
# échoue quand grep s'arrête au premier résultat — faux négatif constaté le 11/11/2026.
page() { curl -s -m 30 "$1" || true; }
# [revue B1] Fichiers statiques d'une version recopiés dans une autre, SANS écrasement. Une cliente
# qui a ouvert /kit avant une bascule charge encore, à l'étape 2, des morceaux à la demande de
# l'ancienne version (noms à empreinte) : ils doivent rester servis après la bascule, sinon 404
# et commande perdue. Un fichier déjà présent à l'arrivée n'est jamais remplacé.
garder_statiques() { # dossier-source dossier-arrivée (deux dossiers de compilation)
  [ -d "$1/static" ] || return 0
  mkdir -p "$2/static"
  rsync -a --ignore-existing "$1/static/" "$2/static/"
}
exiger_source() {
  [ "$(git rev-parse HEAD)" = "$COMMIT" ] \
    || refus "la source du serveur est à $(git rev-parse --short HEAD), le commit attendu est ${COMMIT:0:8}. Lancer « preparer »."
  [ "$(git branch --show-current)" = "$BRANCH" ] || refus "la source du serveur n'est pas sur $BRANCH. Lancer « preparer »."
}
# Contrôles de la branche à déployer, avant tout changement. Rien n'est écrit.
controler_cible() {
  local cible ajouts ajouts_attendus touchees deps attente
  git fetch -q origin "$BRANCH"
  cible=$(git rev-parse FETCH_HEAD)
  [ "$cible" = "$COMMIT" ] \
    || refus "origin/$BRANCH est à ${cible:0:8}, le Mac attend ${COMMIT:0:8} : pousser la branche, ou remettre le Mac à jour."
  garde_voix HEAD "la version servie"
  garde_voix FETCH_HEAD "la branche à déployer"
  git merge-base --is-ancestor HEAD FETCH_HEAD \
    || refus "la version servie ($(git rev-parse --short HEAD)) n'est pas contenue dans $BRANCH : la déployer retirerait du code en ligne."
  log "commits à déployer : $(git rev-list --count HEAD..FETCH_HEAD)"; git log --oneline HEAD..FETCH_HEAD | cut -c1-110
  ajouts=$(git diff --name-only --diff-filter=A HEAD FETCH_HEAD -- "$MIG" | grep -E '\.sql$' || true)
  # Source déjà préparée une première fois (un commit est venu depuis) : la migration y est déjà.
  if git cat-file -e "HEAD:$MIG/$MIGRATION.sql" 2>/dev/null; then ajouts_attendus=""; else ajouts_attendus="$MIG/$MIGRATION.sql"; fi
  log "migrations ajoutées (attendu : ${ajouts_attendus:-aucune}) : $(tr '\n' ' ' <<<"${ajouts:-aucune}")"
  [ "$ajouts" = "$ajouts_attendus" ] || refus "les migrations ajoutées ne sont pas exactement celle de l'upsell ($MIGRATION.sql, une fois)."
  touchees=$(git diff --name-only --diff-filter=a HEAD FETCH_HEAD -- "$MIG" | grep -E '\.sql$' || true)
  [ -z "$touchees" ] || refus "des migrations déjà en ligne sont modifiées ou retirées : $(tr '\n' ' ' <<<"$touchees")"
  deps=$(git diff --name-only HEAD FETCH_HEAD -- pnpm-lock.yaml pnpm-workspace.yaml .npmrc '*package.json' || true)
  log "dépendances modifiées (attendu : aucune) : $(tr '\n' ' ' <<<"${deps:-aucune}")"
  [ -z "$deps" ] || refus "les dépendances changent ; le serveur n'installe rien et le plan n'en ajoute aucune."
  attente=$(en_attente FETCH_HEAD) || refus "suivi des migrations illisible en base."
  log "migrations en attente pour cette branche (attendu : $MIGRATION, seule) : $(tr '\n' ' ' <<<"${attente:-aucune}")"
  if [ -z "$attente" ] && [ "$(table_upsell)" = t ]; then
    log "  aucune : la migration $MIGRATION est déjà jouée"
  else
    [ "$attente" = "$MIGRATION" ] || refus "une autre migration que $MIGRATION est en attente, ou elle manque."
  fi
}

log "source : $(git branch --show-current) $(git log --oneline -1 | cut -c1-90)"
log "build en ligne : $(cat apps/web/.next/BUILD_ID 2>/dev/null || echo ?) ; précédent gardé : $(cat apps/web/.next-prev/BUILD_ID 2>/dev/null || echo aucun)"
log "disque libre : $(df -h /var/www/femiglow | awk 'NR==2{print $4}')"

if [ "$MODE" = verifier ]; then
  log "fichiers suivis modifiés sur le serveur :"; git status --short --untracked-files=no
  TAILLE=$(lecture "SELECT pg_database_size('femiglow')")
  LIBRE=$(df -B1 --output=avail "$SAUVEGARDES" | tail -1 | tr -d ' ')
  log "base : $((TAILLE / 1048576)) Mo ; place pour la sauvegarde : $((LIBRE / 1048576)) Mo"
  [ "$LIBRE" -gt "$TAILLE" ] || log "ATTENTION : pas assez de place pour la sauvegarde, « migrer » refusera"
  if [ "$(git rev-parse HEAD)" != "$COMMIT" ]; then
    controler_cible
    log "étape suivante : preparer (la source du serveur n'est pas encore au commit attendu)"
  else
    garde_voix HEAD "la version servie"
    ATTENTE=$(en_attente HEAD) || refus "suivi des migrations illisible en base."
    if [ "$ATTENTE" = "$MIGRATION" ]; then
      log "source déjà alignée, migration $MIGRATION en attente, seule ; étape suivante : migrer"
    elif [ -z "$ATTENTE" ] && [ "$(table_upsell)" = t ]; then
      log "source déjà alignée, migration déjà jouée ; interrupteur upsell_settings.enabled = $(interrupteur) (attendu : f)"
      log "étape suivante : compiler sur le Mac, puis installer"
    else
      refus "migrations en attente inattendues : $(tr '\n' ' ' <<<"${ATTENTE:-aucune, et la table upsell_settings manque}")"
    fi
  fi
  variable_upsell
  log "VERIFICATION TERMINEE : rien n'a été modifié"; exit 0
fi

if [ "$MODE" = preparer ]; then
  if [ "$(git rev-parse HEAD)" = "$COMMIT" ] && [ "$(git branch --show-current)" = "$BRANCH" ]; then
    log "PREPARATION DEJA FAITE : la source est au commit attendu"; exit 0
  fi
  controler_cible
  AVANT="$(git branch --show-current) $(git rev-parse HEAD)"
  # tsconfig.json et settings.local.json sont modifiés de longue date sur le serveur ; un
  # conflit réel ferait échouer le checkout, sans rien changer.
  git checkout -q -B "$BRANCH" FETCH_HEAD
  echo "$AVANT" >> /root/deploy-upsell.avant
  log "source précédente notée dans /root/deploy-upsell.avant : $AVANT"
  log "source : $(git log --oneline -1 | cut -c1-90)"
  log "PREPARATION TERMINEE : aucune compilation, aucune migration, le site en ligne n'a pas changé"; exit 0
fi

if [ "$MODE" = migrer ]; then
  exiger_source
  garde_voix HEAD "la source du serveur"
  test -s "$MIG/$MIGRATION.sql" || refus "$MIGRATION.sql absent de la source."
  # 1. Sauvegarde, avant toute écriture en base.
  TAILLE=$(lecture "SELECT pg_database_size('femiglow')")
  LIBRE=$(df -B1 --output=avail "$SAUVEGARDES" | tail -1 | tr -d ' ')
  [ "$LIBRE" -gt "$TAILLE" ] || refus "place insuffisante pour la sauvegarde ($((LIBRE / 1048576)) Mo libres, base de $((TAILLE / 1048576)) Mo)."
  DUMP="$SAUVEGARDES/pre-upsell-$(date -u +%Y%m%dT%H%M%SZ).dump"
  sudo -u postgres pg_dump -Fc femiglow > "$DUMP"
  chmod 600 "$DUMP"
  test -s "$DUMP" || refus "sauvegarde vide : rien n'a été joué."
  pg_restore -l "$DUMP" > /dev/null || refus "sauvegarde illisible : rien n'a été joué."
  log "sauvegarde : $DUMP ($(du -h "$DUMP" | cut -f1))"
  # 2. Plan, par le script de migration du projet. L'adresse de la base est lue par node dans
  #    le .env du serveur : elle n'est ni affichée ni copiée. Seules les lignes du plan sortent.
  cd apps/web
  PLAN=$(node --env-file=.env scripts/_migrate-safe.mjs --plan 2>/dev/null) || refus "le plan de migration a échoué : rien n'a été joué."
  grep -E '^(Applied|Pending): |^ +→ ' <<<"$PLAN" || true
  ATTENTE=$(grep -E '^ +→ ' <<<"$PLAN" | sed -E 's/^ +→ +//; s/ +\[@no-transaction\]$//' || true)
  NOMBRE=$(grep -cE '^ +→ ' <<<"$PLAN" || true)
  if [ "$NOMBRE" != 1 ] || [ "$ATTENTE" != "$MIGRATION" ]; then
    log "REFUS : $NOMBRE migration(s) en attente au lieu de 1 nommée $MIGRATION. Rien n'a été joué."
    [ "$NOMBRE" != 0 ] || log "  aucune en attente : si la migration est déjà passée, l'étape suivante est « installer »."
    exit 3
  fi
  # 3. Migration. Le détail complet reste sur le serveur, lisible par root seul.
  DETAIL="/root/deploy-upsell-migration-$(date -u +%Y%m%dT%H%M%SZ).log"
  ( umask 077; : > "$DETAIL" )
  set +e
  node --env-file=.env scripts/_migrate-safe.mjs > "$DETAIL" 2>&1
  RC=$?
  set -e
  grep -E '^Applying |✓|✗|code=' "$DETAIL" | masque | cut -c1-300 || true
  if [ "$RC" != 0 ]; then
    log "ECHEC de la migration (code $RC). Elle tourne dans une transaction : rien n'est appliqué."
    log "  détail sur le serveur : $DETAIL (non affiché). Échec sur verrou (lock_timeout 3 s) : relancer à une heure plus creuse."
    exit 6
  fi
  log "migration appliquée"
  cd ../..
  # 4. Contrôles : service coupé, aucune affectation, l'ancien code répond toujours.
  ETAT=0
  ENABLED=$(interrupteur || echo "?")
  log "upsell_settings.enabled = $ENABLED (attendu : f)"; [ "$ENABLED" = f ] || ETAT=6
  TABLES=$(lecture "SELECT count(*) FROM information_schema.tables WHERE table_schema = 'public' AND table_name LIKE 'upsell\_%'" || echo "?")
  log "tables upsell_* : $TABLES (attendu : 7)"; [ "$TABLES" = 7 ] || ETAT=6
  AFFECTATIONS=$(lecture "SELECT count(*) FROM upsell_assignment" || echo "?")
  log "upsell_assignment : $AFFECTATIONS ligne(s) (attendu : 0)"; [ "$AFFECTATIONS" = 0 ] || ETAT=6
  RESTE=$(en_attente HEAD || echo "?")
  log "migrations encore en attente (attendu : aucune) : $(tr '\n' ' ' <<<"${RESTE:-aucune}")"; [ -z "$RESTE" ] || ETAT=6
  for chemin in /api/health /kit /ar/kit; do
    code=$(code_http "http://127.0.0.1:8011$chemin")
    log "site en ligne (ancien code, nouvelle base) $chemin → $code (attendu 200)"; [ "$code" = 200 ] || ETAT=6
  done
  if [ "$ETAT" != 0 ]; then
    log "ETAT INATTENDU après la migration : le script ne corrige rien, à constater par le propriétaire."
    exit "$ETAT"
  fi
  log "MIGRATION TERMINEE : le service est coupé, le site en ligne n'a pas changé de version"; exit 0
fi

if [ "$MODE" = annuler ]; then
  cd apps/web
  test -s .next-prev/BUILD_ID || refus "aucune version précédente (.next-prev)."
  log "en ligne : $(cat .next/BUILD_ID) ; retour à : $(cat .next-prev/BUILD_ID)"
  # Les clientes arrivées sur la version retirée gardent ses fichiers statiques (revue B1).
  garder_statiques .next .next-prev || log "ATTENTION : fichiers statiques de la version retirée non recopiés"
  rm -rf .next-failed; mv .next .next-failed; mv .next-prev .next
  rm -rf .next/cache/fetch-cache
  systemctl restart femiglow || log "redémarrage : code $?"
  for _ in $(seq 1 30); do
    sleep 1
    if [ "$(code_http http://127.0.0.1:8011/kit)" = 200 ] && [ "$(code_http http://127.0.0.1:8011/ar/kit)" = 200 ]; then
      log "OK : $(cat .next/BUILD_ID) en ligne, version retirée gardée dans .next-failed"
      log "la base n'a pas été touchée : tables upsell_* et colonnes restent, l'ancien code les ignore"
      log "FIN"; exit 0
    fi
  done
  log "ECHEC : /kit ou /ar/kit ne répond pas après le retour arrière"; exit 5
fi

# ── installer ────────────────────────────────────────────────────────────────
exiger_source
[ "$(table_upsell)" = t ] || { rm -rf apps/web/.next-build; refus "la table upsell_settings n'existe pas : lancer « migrer » d'abord."; }
ATTENTE=$(en_attente HEAD) || refus "suivi des migrations illisible en base."
[ -z "$ATTENTE" ] || { rm -rf apps/web/.next-build; refus "migrations en attente : $(tr '\n' ' ' <<<"$ATTENTE")"; }
# Le script n'allume ni ne coupe rien : il refuse d'installer si le service n'est pas coupé.
ENABLED=$(interrupteur)
[ "$ENABLED" = f ] || { rm -rf apps/web/.next-build; refus "upsell_settings.enabled = ${ENABLED:-absent} : le service doit être coupé avant l'installation."; }
cd apps/web
test -s .next-build/BUILD_ID || refus "aucune compilation reçue (.next-build)."
[ "$(cat .next-build/BUILD_ID)" = "$BUILD" ] || { rm -rf .next-build; refus "la compilation reçue n'est pas celle envoyée ($BUILD) : relancer."; }
[ "$(cat .next/BUILD_ID 2>/dev/null || true)" != "$BUILD" ] || { rm -rf .next-build; refus "la compilation $BUILD est déjà en ligne."; }
log "version à installer : $BUILD"
# Sitemap et robots sont figés à la compilation : on garde ceux de la production,
# générés avec la base, que le Mac n'a pas.
cp .next/server/app/sitemap.xml.body .next-build/server/app/sitemap.xml.body
cp .next/server/app/robots.txt.body .next-build/server/app/robots.txt.body
chown -R --reference=.next .next-build

ecoute_8029() { ss -Hltnp 'sport = :8029' 2>/dev/null | grep -oE 'pid=[0-9]+' | head -1 | cut -d= -f2 || true; }
[ -z "$(ecoute_8029)" ] || { rm -rf .next-build; refus "le port 8029 est déjà occupé : rien n'est arrêté, à regarder d'abord."; }
log "essai sur le port 8029, le site en ligne n'est pas touché"
# Revue M14 : journal de l'essai à nom aléatoire, lisible par son seul
# propriétaire (mktemp crée le fichier en 0600), au lieu d'un nom fixe.
ESSAI_LOG=$(mktemp /tmp/essai-8029.XXXXXX)
sudo -u nodeapp env NODE_ENV=production NEXT_DIST_DIR=.next-build PORT=8029 \
  node node_modules/next/dist/bin/next start -H 127.0.0.1 -p 8029 > "$ESSAI_LOG" 2>&1 9>&- &
# Jamais de pkill par nom : next devient « next-server », comme le site en ligne.
# Seul le processus à l'écoute sur 8029 est visé.
arreter() {
  local pid
  pid=$(ecoute_8029)
  [ -n "$pid" ] && kill "$pid" 2>/dev/null || true
}
trap arreter EXIT
for _ in $(seq 1 40); do
  [ "$(code_http http://127.0.0.1:8029/api/health 3)" = 200 ] && break
  sleep 1
done
OK=1
essai() { # chemin code-attendu
  local code
  code=$(code_http "http://127.0.0.1:8029$1" 30)
  log "  $1 → $code (attendu $2)"; [ "$code" = "$2" ] || OK=0
}
contient() { # chemin motif libellé
  local html; html=$(page "http://127.0.0.1:8029$1")
  if grep -qF "$2" <<<"$html"; then log "  $1 contient $3 : oui"; else log "  $1 contient $3 : NON"; OK=0; fi
}
sans() { # chemin motif libellé — la page doit être lue, et ne pas contenir le motif
  local html; html=$(page "http://127.0.0.1:8029$1")
  if [ -z "$html" ]; then log "  $1 : page vide, contrôle impossible"; OK=0
  elif grep -qF "$2" <<<"$html"; then log "  $1 sans $3 : NON, présent"; OK=0
  else log "  $1 sans $3 : oui"; fi
}
essai /api/health 200
essai /kit 200
essai /ar/kit 200
essai / 200
essai /legal/cgv 200
essai /sitemap.xml 200
essai /admin/login 200
essai /api/checkout/stock/pvar_ukmyfpxwh7tpp79z 200
essai "/api/delivery-cities/search?q=rab&limit=3&countryCode=MA" 200
CHUNK=$(page http://127.0.0.1:8029/kit | grep -oE '/_next/static/chunks/[^"]+\.js' | head -1 || true)
if [ -n "$CHUNK" ]; then essai "$CHUNK" 200; else log "  aucun fichier /_next/static/chunks dans /kit"; OK=0; fi
# Non-régression du formulaire existant.
contient /kit 'data-testid="delivery-estimate"' "la ligne livraison"
contient /kit 'priceQuote' "le devis signé (secret chargé)"
contient /ar/kit 'data-testid="delivery-estimate"' "la ligne livraison (arabe)"
# Propre à l'upsell : l'atelier existe et reste derrière la connexion ; service coupé,
# aucun encadré n'est servi ; le code de l'encadré, lui, est bien dans la compilation.
ATELIER=$(code_http http://127.0.0.1:8029/admin/upsell 30)
log "  /admin/upsell → $ATELIER (attendu : redirection vers la connexion, 302, 303, 307 ou 308)"
case "$ATELIER" in 302|303|307|308) ;; *) OK=0 ;; esac
sans /kit 'data-testid="wizard-upsell"' "l'encadré du 2e kit (service coupé)"
sans /ar/kit 'data-testid="wizard-upsell"' "l'encadré du 2e kit (service coupé, arabe)"
ENCADRE=$(grep -rl 'wizard-upsell' .next-build/static/chunks | head -1 | sed 's#^.next-build/static#/_next/static#' || true)
if [ -n "$ENCADRE" ]; then essai "$ENCADRE" 200; else log "  code de l'encadré introuvable dans la compilation"; OK=0; fi
ENABLED=$(interrupteur || echo "?")
log "  upsell_settings.enabled après l'essai = $ENABLED (attendu : f)"; [ "$ENABLED" = f ] || OK=0
arreter; trap - EXIT
if [ "$OK" != 1 ]; then
  log "ESSAI EN ECHEC : aucune bascule, le site n'a pas changé (journal : $ESSAI_LOG)"; tail -15 "$ESSAI_LOG" | masque || true
  rm -rf .next-build; exit 4
fi

rm -f "$ESSAI_LOG"
log "essai réussi : bascule"
# Revue B1 : les fichiers statiques de la version en ligne restent servis par la nouvelle (copie
# sans écrasement, après l'essai : l'essai a porté sur la compilation telle qu'envoyée). En cas
# d'échec de la copie : aucune bascule. L'ancienne version reste entière dans .next-prev pour « annuler ».
AVANT_COPIE=$(find .next-build/static -type f | wc -l)
if ! garder_statiques .next .next-build; then
  log "ECHEC : fichiers statiques de la version en ligne non recopiés ; aucune bascule, le site n'a pas changé"
  rm -rf .next-build; exit 4
fi
chown -R --reference=.next .next-build/static
log "fichiers statiques : $AVANT_COPIE dans la compilation, $(find .next-build/static -type f | wc -l) après reprise de ceux de la version en ligne"
rm -rf .next-prev
mv .next .next-prev
if ! mv .next-build .next; then
  log "ECHEC de la bascule : la version précédente est remise en place"
  [ -e .next ] || mv .next-prev .next
  exit 5
fi
rm -rf .next/cache/fetch-cache || true
systemctl restart femiglow || log "redémarrage : code $?"
for _ in $(seq 1 30); do
  sleep 1
  if [ "$(code_http http://127.0.0.1:8011/kit)" = 200 ] && [ "$(code_http http://127.0.0.1:8011/ar/kit)" = 200 ]; then
    HTML=$(page http://127.0.0.1:8011/kit)
    if grep -qF 'data-testid="delivery-estimate"' <<<"$HTML" && ! grep -qF 'data-testid="wizard-upsell"' <<<"$HTML"; then
      log "OK : $(cat .next/BUILD_ID) en ligne, précédent gardé dans .next-prev"
      ENABLED=$(interrupteur || echo "?")
      log "upsell_settings.enabled = $ENABLED (attendu : f) ; le script n'allume rien : ouverture au palier P1 (variable CHECKOUT_UPSELL=on posée par le propriétaire, puis interrupteur de l'admin)"
      variable_upsell
      log "retour arrière : bash bin/deployer-upsell.sh annuler"
      [ "$ENABLED" = f ] || { log "ETAT INATTENDU : l'interrupteur n'est pas sur « coupé », à constater par le propriétaire."; exit 6; }
      log "FIN"; exit 0
    fi
  fi
done
log "ECHEC après bascule : retour à la version précédente"
garder_statiques .next .next-prev || log "ATTENTION : fichiers statiques de la version retirée non recopiés"
rm -rf .next-failed; mv .next .next-failed; mv .next-prev .next
systemctl restart femiglow || log "redémarrage : code $?"
sleep 5
log "retour : /kit → $(code_http http://127.0.0.1:8011/kit) ; /ar/kit → $(code_http http://127.0.0.1:8011/ar/kit)"
exit 5
DISTANT

# Détaché : le travail continue sur le serveur même si la session SSH tombe.
# shellcheck disable=SC2029  # les valeurs sont développées ici, exprès, et validées plus haut
ssh "$HOST" "(nohup bash -c 'bash $DISTANT_SH $MODE $BRANCH $COMMIT $MIGRATION $BUILD; echo code retour : \$?' > $LOG 2>&1 &) < /dev/null"
echo "journal sur le serveur : $LOG"

# Suit le journal. Une coupure SSH n'arrête rien : la boucle reprend au prochain essai.
# Ctrl-C arrête l'affichage, pas le travail sur le serveur.
n=1
while :; do
  sleep 5
  out="$(ssh -o ConnectTimeout=20 "$HOST" "tail -n +$n $LOG" 2>/dev/null || true)"
  [ -z "$out" ] && continue
  printf '%s\n' "$out"
  n=$((n + $(printf '%s\n' "$out" | wc -l)))
  printf '%s\n' "$out" | LC_ALL=C grep -q '^code retour : ' && break
done
# LC_ALL=C : le journal peut contenir un caractère UTF-8 coupé (titres de commit tronqués) ; le sed
# du Mac refuse alors la ligne (« illegal byte sequence ») et le code retour serait perdu.
RETOUR="$(printf '%s\n' "$out" | LC_ALL=C sed -n 's/^code retour : //p' | tail -1)"
[[ "$RETOUR" =~ ^[0-9]+$ ]] || RETOUR=1
exit "$RETOUR"
